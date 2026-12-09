"use client";
import { IconButton } from "@/components/ui";
import { MoreActions } from "@/components/MoreActions";
import { DupPanel } from "@/components/Dupes";
import { LiveCard, LivePeers } from "@/components/LiveCard";
import { HandlingSelect, LeadSheetFields } from "@/components/LeadSheet";
import { ProductionFee } from "@/components/ProductionFee";
import { useAdminModeScope } from "@/components/AdminMode";
import { ArchiveActions } from "@/components/Archive";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { LOST_REASONS, statusLabel } from "@/lib/types";
import type { ActivityKind, Contact, Lead } from "@/lib/types";
import { fromLocalInput, isOverdue, nis, relDay, toLocalInput, uid } from "@/lib/format";
import { fillTemplate, sendWhatsApp, waLink } from "@/lib/whatsapp";
import { CalendarModal, FollowupModal, LeadModal, LostModal, WonModal } from "@/components/forms";
import { moneyOf } from "@/lib/money";
import { Fold, useFolds } from "@/components/Fold";
import { useNarrow } from "@/components/SectionJump";
import { moneyLine } from "@/lib/cardSummary";
import { handlingOf, stageOf } from "@/lib/leadSheet";

const DOT: Record<ActivityKind, string> = {
  created: "var(--blue)",
  message: "var(--wa)",
  call: "var(--text)",
  status: "var(--gold)",
  note: "var(--muted)",
  meeting: "var(--violet)",
  payment: "var(--green)",
};

export default function LeadPage() {
  return (
    <Suspense>
      <LeadById />
    </Suspense>
  );
}

function LeadById() {
  const id = useSearchParams().get("id") ?? "";
  const { lead } = useStore();
  const l = lead(id);
  if (!l)
    return (
      <div className="empty">
        הליד לא נמצא. <Link href="/leads" className="link">חזרה ללידים</Link>
      </div>
    );
  return <LeadView l={l} />;
}

/** כרטיס ליד: "פרטי הליד" פתוח, השאר מקופלים (Fold, נזכר לכל מכשיר) */
const LEAD_FOLDS = { details: true, contacts: false, money: false, history: false };

function LeadView({ l }: { l: Lead }) {
  const { db, settings, setStatus, updateLead, log, toast, can, me } = useStore();
  useAdminModeScope(); // מצב מנהל נסגר כשיוצאים מהכרטיס
  const router = useRouter();
  const [modal, setModal] = useState<null | "edit" | "followup" | "meeting" | "payment" | "doc" | "won" | "lost">(null);
  const [tplId, setTplId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [when, setWhen] = useState<"now" | "later">("now");
  const [laterAt, setLaterAt] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return toLocalInput(d.toISOString());
  });
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const waRef = useRef<HTMLDivElement>(null);
  // "אקורדיון ולא קיר": הפרטים פתוחים, השאר מקופלים עם שורת סיכום. המכשיר זוכר מה פתחת
  const narrow = useNarrow();
  // בטלפון: הפרטים מקופלים (הפולואפ הבא כבר בראש הכרטיס)
  const folds = useFolds(narrow ? { ...LEAD_FOLDS, details: false } : LEAD_FOLDS);
  // בטלפון: חלון ההודעה מקופל עד שלוחצים (לא ממלא את המסך הראשון). הודעה מתוזמנת / טקסט = פתוח
  const [composeOpen, setComposeOpen] = useState(false);
  const showCompose = narrow === false || composeOpen || !!l.pending_message; // הצעת תבנית מוכנה מחכה בפנים
  const openCompose = () => {
    setComposeOpen(true);
    requestAnimationFrame(() => {
      waRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      waRef.current?.querySelector<HTMLTextAreaElement>("textarea.compose")?.focus({ preventScroll: true });
    });
  };
  // פס הפעולות בטלפון יושב מעל התפריט התחתון: לפי הגובה שלו בפועל
  // (הסרגל התחתון: .tabbar; בגרסה קודמת .side). הכפתור ＋ הצף וההודעות עולים מעל הפס, כדי לא לכסות את "סטטוס"
  useEffect(() => {
    if (!narrow) return;
    const nav = [".tabbar", ".side"].map((q) => document.querySelector<HTMLElement>(q)).find((el) => el && el.offsetHeight > 0);
    document.documentElement.style.setProperty("--navh", (nav?.offsetHeight ?? 0) + "px");
    document.body.classList.add("has-lead-bar");
    const bar = document.querySelector<HTMLElement>(".lead-bar");
    const fit = () => document.documentElement.style.setProperty("--leadbar", (bar?.offsetHeight ?? 72) + "px");
    fit();
    const ro = bar ? new ResizeObserver(fit) : null;
    if (bar) ro!.observe(bar);
    return () => {
      ro?.disconnect();
      document.body.classList.remove("has-lead-bar");
    };
  }, [narrow]);
  const call = () => log(l.id, "call", "שיחת טלפון").then(() => updateLead(l, { last_contact: new Date().toISOString() }));

  const templates = [...db.templates].sort((a, b) => a.sort - b.sort);
  const acts = db.activities.filter((a) => a.lead_id === l.id && (a.kind !== "payment" || can("prices"))).sort((a, b) => +new Date(b.at) - +new Date(a.at));
  const messages = [...acts].filter((a) => a.kind === "message").reverse();
  const meeting = db.calendar_items
    .filter((c) => c.lead_id === l.id && c.kind === "meeting" && new Date(c.start) >= new Date())
    .sort((a, b) => +new Date(a.start) - +new Date(b.start))[0];
  const money = moneyOf(l);

  // תבנית מוצעת לפי מצב הליד
  const suggested = useMemo(() => {
    const byName = (s: string) => templates.find((t) => t.name.includes(s));
    if (l.status === "new" && !messages.length) return byName("היכרות");
    if (l.status === "meeting") return byName("אישור פגישה");
    if (l.status === "quote") return byName("הצעת מחיר");
    if (l.status === "won") return byName("מקדמה");
    return byName("לא ענו");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [l.id, l.status, messages.length, db.templates]);

  useEffect(() => {
    if (l.pending_message) {
      setText(l.pending_message);
      setTplId(null);
    } else if (suggested) {
      setTplId(suggested.id);
      setText(fillTemplate(suggested.body, can("prices") ? l : { ...l, price: undefined }, settings, meeting));
    }
    if (typeof window !== "undefined" && window.location.hash === "#wa") setTimeout(() => waRef.current?.scrollIntoView({ block: "start" }), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [l.id]);

  const pick = (id: string) => {
    const t = templates.find((x) => x.id === id)!;
    setTplId(id);
    setText(fillTemplate(t.body, can("prices") ? l : { ...l, price: undefined }, settings, meeting));
  };

  const send = async () => {
    if (!text.trim()) return;
    setSending(true);
    const sendAt = when === "later" ? fromLocalInput(laterAt) : undefined;
    try {
      if (when === "later" && settings.whatsapp_mode !== "webhook") {
        // בלי חיבור API: שומרים את ההודעה ומזכירים לשלוח אותה בזמן שנקבע
        await updateLead(l, { pending_message: text, next_followup: sendAt, followup_note: "לשלוח הודעה מתוזמנת" });
        await log(l.id, "note", `הודעה תוזמנה ל${relDay(sendAt)}`);
        toast(`ההודעה נשמרה. תופיע ברשימת הפולואפ של ${relDay(sendAt)} ותישלח בלחיצה אחת`);
        return;
      }
      const r = await sendWhatsApp(l, text, settings, sendAt);
      if (!r.ok) {
        toast("השליחה נכשלה: " + r.error);
        return;
      }
      const isOpen = !["won", "lost"].includes(l.status);
      const followup = new Date();
      followup.setDate(followup.getDate() + 2);
      followup.setHours(10, 0, 0, 0);
      await updateLead(l, {
        last_contact: new Date().toISOString(),
        pending_message: undefined,
        status: l.status === "new" ? "talk" : l.status,
        ...(isOpen ? { next_followup: followup.toISOString(), followup_note: "לבדוק אם ענו להודעה" } : { next_followup: undefined, followup_note: undefined }),
      });
      await log(l.id, "message", text);
      if (l.status === "new") await log(l.id, "status", `שלב שונה ל"${statusLabel("talk")}"`);
      toast(
        r.via === "webhook"
          ? when === "later"
            ? "ההודעה תוזמנה ותישלח אוטומטית"
            : "ההודעה נשלחה ✓"
          : "וואטסאפ נפתח עם ההודעה. לחצו שם על שליחה" + (isOpen ? " · פולואפ נקבע לעוד יומיים" : ""),
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <LiveCard leadId={l.id} by={l.updated_by}>
      <div className="lead-page">
      {l.archived_at && (
        <div className="banner" role="status" style={{ marginBottom: 12 }}>
          🗄️ הליד הזה בארכיון: הוא לא מופיע באף רשימה, והקישור של הזוג לא פעיל. <Link className="link" href="/leads?view=archive">לארכיון</Link>
          <ArchiveActions l={l} />
        </div>
      )}
      <DupPanel l={l} />
      <div className="top">
        <div>
          <div className="crumb">
            <Link href="/leads">לידים</Link> ‹ כרטיס ליד
          </div>
          <LivePeers />
          <h1 className="row" style={{ flexWrap: "wrap" }}>
            {l.name}
            <HandlingSelect l={l} onWon={() => setModal("won")} onLost={() => setModal("lost")} className={"tag s-" + l.status} style={{ border: "none", fontSize: 15, cursor: "pointer", outline: "none" }} />
          </h1>
        </div>
        {/* בטלפון: "שיחה" בסרגל התחתון (לא שלוש פעמים באותו מסך) */}
        <a className="btn ml desk-only" href={`tel:${l.phone}`} onClick={call}>
          📞 להתקשר
        </a>
        {l.status === "won" && (
          <Link className="btn pri" href={`/events/view?id=${l.id}`}>
            📋 כרטיס אירוע
          </Link>
        )}
        {/* בטלפון: "⋯" (חוסך שורה של כפתורים) */}
        <MoreActions>
          <button className="btn" onClick={() => setModal("meeting")}>
            📅 לקבוע פגישה
          </button>
          <button className="btn" onClick={() => setModal("edit")}>
            ✏️ עריכה
          </button>
        </MoreActions>
      </div>

      {/* הפולואפ הבא: בראש הכרטיס, עם "בוצע" (מנקה, עם ביטול) ו"דחה" (חלון הפולואפ) */}
      <div className={"fu-strip" + (l.next_followup && isOverdue(l.next_followup) ? " late" : "")} data-testid="fu-strip">
        <span className="fu-strip-t">
          <span aria-hidden="true">📌</span>{" "}
          {l.next_followup ? (
            <>
              <b>פולואפ {relDay(l.next_followup)}</b>
              {isOverdue(l.next_followup) ? " · באיחור" : ""}
              {l.followup_note ? <span className="muted"> · {l.followup_note}</span> : null}
            </>
          ) : (
            <span className="muted">אין פולואפ</span>
          )}
        </span>
        {l.next_followup ? (
          <span className="fu-strip-a">
            <button
              type="button"
              className="btn sm"
              onClick={async () => {
                const prev = { next_followup: l.next_followup, followup_note: l.followup_note };
                const next = { ...l, next_followup: undefined, followup_note: undefined };
                await updateLead(l, { next_followup: undefined, followup_note: undefined });
                toast("✓ הפולואפ בוצע", { undo: () => void updateLead(next, prev) });
              }}
            >
              ✓ בוצע
            </button>
            <button type="button" className="btn sm" onClick={() => setModal("followup")}>
              ↻ דחה
            </button>
          </span>
        ) : (
          <button type="button" className="btn sm" onClick={() => setModal("followup")}>
            + לקבוע
          </button>
        )}
      </div>

      <div className="leadgrid">
        {/* ---- פרטים: חלקים מקופלים ---- */}
        <div className="lead-acc">
          {folds.ready && (
          <>
          <Fold id="details" lazy title="📋 פרטי הליד" summary={[handlingOf(l) || statusLabel(stageOf(l)), l.event_date ? `📅 ${l.event_date.split("-").reverse().join(".")}` : "", l.next_followup ? `פולואפ ${relDay(l.next_followup)}` : "בלי פולואפ"].filter(Boolean).join(" · ")} open={folds.isOpen("details")} onToggle={(o) => folds.set("details", o)}>
          <div className="card">
          <LeadSheetFields l={l} onWon={() => setModal("won")} onLost={() => setModal("lost")} />
          <div className="field">
            <span>סוג אירוע</span>
            <b>{l.event_type}</b>
          </div>
          {l.status === "lost" && (
            <div className="field">
              <span>למה לא סגרנו</span>
              <select className="inline-select" value={l.lost_reason ?? ""} onChange={(e) => updateLead(l, { lost_reason: e.target.value || undefined })}>
                <option value="">— לבחור</option>
                {LOST_REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </div>
          )}
          {l.price && can("prices") ? (
            <div className="field">
              <span>סכום מוערך לאירוע</span>
              <b>{nis(l.price)}</b>
            </div>
          ) : null}
          <div className="field" style={{ border: "none" }}>
            <span>פולואפ הבא</span>
            <button onClick={() => setModal("followup")} style={{ textAlign: "left" }}>
              {l.next_followup ? (
                <b className={isOverdue(l.next_followup) || relDay(l.next_followup).startsWith("היום") ? "late" : ""}>
                  {relDay(l.next_followup)} {isOverdue(l.next_followup) ? "⚠" : ""} ✏️
                </b>
              ) : (
                <span className="link">+ לקבוע</span>
              )}
            </button>
          </div>
          {l.followup_note && l.next_followup && <div className="muted" style={{ fontSize: 14, marginTop: -4 }}>{l.followup_note}</div>}
          <ProductionFee l={l} />
          </div>
          </Fold>

          <Fold id="contacts" lazy title="👥 אנשי קשר" summary={(() => { const n = parseContacts(l.contacts).length; return n ? `${n} אנשי קשר` : "עוד אין"; })()} open={folds.isOpen("contacts")} onToggle={(o) => folds.set("contacts", o)}>
            <div className="card">
              <Contacts l={l} />
            </div>
          </Fold>

          {can("prices") && (l.status === "won" || l.money_items || l.money_plan) && (
            <Fold id="money" lazy title="💳 כספים" summary={moneyLine(l)} open={folds.isOpen("money")} onToggle={(o) => folds.set("money", o)}>
            <div className="card">
              <h2>
                💳 כספים
                <Link className="r link" href={`/events/view?id=${l.id}#payments`}>
                  פירוט ותשלומים ←
                </Link>
              </h2>
              <div className="field">
                <span>סה״כ ללקוח</span>
                <b>{nis(money.total)}</b>
              </div>
              {can("prices") && ( // שולם / נותר: עם "מחירים"
                <>
                  <div className="field">
                    <span>שולם</span>
                    <b style={{ color: "var(--green)" }}>{nis(money.paid)}</b>
                  </div>
                  <div className="field">
                    <span>נותר לתשלום</span>
                    <b className={money.remaining > 0 ? "late" : ""}>
                      {nis(money.remaining)}
                      {money.late ? ` · ${money.late} באיחור` : ""}
                    </b>
                  </div>
                </>
              )}
            </div>
            </Fold>
          )}

          <Fold id="history" lazy title="🕘 היסטוריה" summary={acts.length ? `${acts.length} · אחרונה ${relDay(acts[0].at)}` : "עוד אין"} open={folds.isOpen("history")} onToggle={(o) => folds.set("history", o)}>
          <div className="card">
          <form
            className="row"
            style={{ marginBottom: 6 }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!note.trim()) return;
              await log(l.id, "note", note.trim());
              setNote("");
            }}
          >
            <input className="search" style={{ minWidth: 0, flex: 1 }} enterKeyHint="send" placeholder="הוספת הערה…" value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="btn">הוספה</button>
          </form>
          {acts.map((a) => (
            <div key={a.id} className="tli">
              <span className="dt" style={{ background: DOT[a.kind] }} />
              <div style={{ minWidth: 0 }}>
                {a.kind === "message" ? "נשלחה הודעת וואטסאפ" : can("prices") ? a.text : a.text.replace(/₪[\d,]+/g, "₪•••")}
                <small>
                  {new Date(a.at).toLocaleString("he-IL", { weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}
                  {a.by && <span className="by"> · {db.members.find((m) => m.id === a.by)?.name ?? "עובד שהוסר"}</span>}
                </small>
              </div>
            </div>
          ))}
          {!l.archived_at && <ArchiveActions l={l} />}
          </div>
          </Fold>
          </>
          )}
        </div>

        {/* ---- וואטסאפ ---- */}
        <div className="card" id="wa" ref={waRef} style={{ display: "flex", flexDirection: "column" }}>
          <h2>
            💬 וואטסאפ
            <span className="r muted" style={{ fontSize: 13, fontWeight: 400 }}>
              {settings.whatsapp_mode === "webhook" && settings.make_webhook_url ? "נשלח אוטומטית" : "נפתח בוואטסאפ לשליחה"}
            </span>
          </h2>
          <div className="chat">
            {messages.length === 0 && <div className="muted" style={{ textAlign: "center", fontSize: 14 }}>עוד לא נשלחו הודעות</div>}
            {messages.map((m) => (
              <div key={m.id} className="bubble">
                {m.text}
                <small>{new Date(m.at).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}
                  {m.by ? ` · ${db.members.find((x) => x.id === m.by)?.name ?? ""}` : ""} ✓✓
                </small>
              </div>
            ))}
            {l.pending_message && <div className="banner">יש הודעה מתוזמנת ל{relDay(l.next_followup)}. היא מוכנה למטה, רק לשלוח.</div>}
            {!showCompose ? (
              <button type="button" className="btn compose-open" onClick={openCompose}>
                ✍️ כתיבת הודעה
              </button>
            ) : (
            <>
            <textarea maxLength={5000} className="compose" value={text} onChange={(e) => setText(e.target.value)} placeholder="כתבו הודעה או בחרו תבנית…" />
            <div className="row" style={{ flexWrap: "wrap", gap: 14 }}>
              <label className="radio">
                <input type="radio" checked={when === "now"} onChange={() => setWhen("now")} />
                לשלוח עכשיו
              </label>
              <label className="radio">
                <input type="radio" checked={when === "later"} onChange={() => setWhen("later")} />
                לתזמן:
                <input
                  type="datetime-local"
                  value={laterAt}
                  onChange={(e) => (setLaterAt(e.target.value), setWhen("later"))}
                  style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "4px 8px", background: "#fff", minWidth: 190, height: 34 }}
                />
              </label>
              <button className="btn wa ml" disabled={sending || !text.trim()} onClick={send}>
                {when === "later" ? "תזמון ⏰" : "שליחה ➤"}
              </button>
            </div>
            </>
            )}
          </div>
        </div>

        {/* ---- תבניות ---- */}
        <Fold id="templates" title="תבניות הודעה" summary={`${templates.length} תבניות · לחיצה ממלאת את ההודעה`}>
          {can("templates") && (
            <Link href="/messages" className="link">
              עריכת התבניות
            </Link>
          )}
          {templates.map((t) => (
            <button key={t.id} className={"tpl" + (tplId === t.id ? " on" : "")} onClick={() => pick(t.id)}>
              <b>{t.name}</b>
              <span>{t.description}</span>
            </button>
          ))}
        </Fold>
      </div>

      {narrow && (
        <div className="lead-bar" role="toolbar" aria-label="פעולות מהירות">
          <a href={`tel:${l.phone}`} onClick={call}>
            <span className="e" aria-hidden>📞</span>שיחה
          </a>
          <button type="button" className="wa" onClick={openCompose}>
            <span className="e" aria-hidden>💬</span>וואטסאפ
          </button>
          <button type="button" onClick={() => setModal("followup")}>
            <span className="e" aria-hidden>📌</span>פולואפ
          </button>
          <label>
            <span className="e" aria-hidden>🏷</span>
            <HandlingSelect l={l} onWon={() => setModal("won")} onLost={() => setModal("lost")} emptyLabel="סטטוס" />
          </label>
        </div>
      )}
      {modal === "edit" && <LeadModal lead={l} onClose={() => setModal(null)} />}
      {modal === "won" && <WonModal lead={l} onClose={() => setModal(null)} />}
      {modal === "lost" && <LostModal lead={l} onClose={() => setModal(null)} />}
      {modal === "followup" && <FollowupModal lead={l} onClose={() => setModal(null)} />}
      {modal === "meeting" && <CalendarModal leadId={l.id} onClose={() => setModal(null)} />}
      </div>
    </LiveCard>
  );
}

/** אנשי קשר נוספים לאירוע (חתן, כלה, הורים…). הטלפון הראשי של הליד נשאר בשדה הטלפון. */
function Contacts({ l }: { l: Lead }) {
  const { updateLead } = useStore();
  const list = parseContacts(l.contacts);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState<Contact>({ id: "", name: "", role: "", phone: "" });
  const saveList = (next: Contact[]) => updateLead(l, { contacts: next.length ? JSON.stringify(next) : undefined });
  return (
    <>
      <h2 style={{ marginTop: 20 }}>
        👥 אנשי קשר נוספים
        {!adding && (
          <button className="r link" onClick={() => (setF({ id: uid(), name: "", role: "", phone: "" }), setAdding(true))}>
            + איש קשר
          </button>
        )}
      </h2>
      {list.length === 0 && !adding && <div className="muted" style={{ fontSize: 13.5 }}>למשל: החתן, הכלה, אמא של הכלה.</div>}
      {list.map((c) => (
        <div key={c.id} className="field contact">
          <span>
            <b style={{ fontWeight: 600 }}>{c.name}</b>
            {c.role ? <small className="muted"> · {c.role}</small> : null}
          </span>
          <span className="row" style={{ gap: 6 }}>
            {c.phone && (
              <>
                <a className="ib sm" href={`tel:${c.phone}`} aria-label={`שיחה ל${c.name}`}>
                  📞
                </a>
                <a className="ib sm wa" href={waLink(c.phone, `היי ${c.name}, `)} target="_blank" rel="noreferrer" aria-label={`וואטסאפ ל${c.name}`}>
                  💬
                </a>
              </>
            )}
            <IconButton size="sm" tone="danger" label={`הסרת ${c.name}`} onClick={() => confirm(`להסיר את ${c.name}?`) && saveList(list.filter((x) => x.id !== c.id))} />
          </span>
        </div>
      ))}
      {adding && (
        <form
          className="contact-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!f.name.trim()) return;
            saveList([...list, { id: f.id, name: f.name.trim(), role: f.role?.trim() || undefined, phone: f.phone?.trim() || undefined }]);
            setAdding(false);
          }}
        >
          <input className="search" required autoFocus placeholder="שם" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <input className="search" placeholder="תפקיד (חתן, אמא של הכלה…)" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />
          <input className="search" dir="ltr" type="tel" inputMode="tel" autoComplete="tel" placeholder="טלפון" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <div className="row">
            <button className="btn sm pri">שמירה</button>
            <button type="button" className="btn sm" onClick={() => setAdding(false)}>
              ביטול
            </button>
          </div>
        </form>
      )}
    </>
  );
}

const parseContacts = (s?: string): Contact[] => {
  try {
    const v = s ? JSON.parse(s) : [];
    return Array.isArray(v) ? v.filter((c) => c && typeof c.name === "string") : [];
  } catch {
    return [];
  }
};
