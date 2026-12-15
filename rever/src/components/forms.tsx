"use client";
import { DateChips } from "./DateChips";
import { closingChoice } from "@/lib/money";
import { wonPatch } from "@/lib/leads";
import { askConfirm } from "@/lib/confirm";
import { NewLeadForm } from "./NewLeadForm";
import { guestsMid, parsePreferred } from "@/lib/preferredDate";
import { H_LOST, H_WON, handlingOf, leadStatuses, normHandling, statusFromHandling } from "@/lib/leadSheet";
import { UnlockModal, useAdminMode } from "./AdminMode";
import { FeeFields } from "./ProductionFee";
import { LiveText } from "./ui";
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { Field, Modal } from "./ui";
import type { CalendarItem, CalendarKind, Lead } from "@/lib/types";
import { EVENT_TYPES, LOST_REASONS, SOURCES, STATUSES, statusLabel } from "@/lib/types";
import { calendarCats, isManualWedding } from "@/lib/agenda";
import { fromLocalInput, nis, toLocalInput, todayYmd, uid } from "@/lib/format";
import { markStep } from "@/lib/onboarding";

const num = (v: string) => (v === "" ? undefined : Number(v));

/* ---------------- ליד ---------------- */
export function LeadModal({ lead, onClose, onSaved }: { lead?: Lead; onClose: () => void; onSaved?: (l: Lead) => void }) {
  // ליד חדש: הטופס האחד (NewLeadForm, גם בכפתור ＋). כאן: עריכה
  if (!lead) return <NewLeadForm onClose={onClose} onSaved={onSaved} />;
  return <LeadEdit lead={lead} onClose={onClose} onSaved={onSaved} />;
}
function LeadEdit({ lead, onClose, onSaved }: { lead: Lead; onClose: () => void; onSaved?: (l: Lead) => void }) {
  const { db, save, log, can, me, settings } = useStore();
  const [f, setF] = useState<Lead>(
    lead ?? {
      id: uid(),
      name: "",
      phone: "",
      event_type: "חתונה",
      source: "פייסבוק",
      status: "new",
      created_at: new Date().toISOString(),
      next_followup: (() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 10, 0, 0).toISOString(); })(), // מחר ב-10:00
      followup_note: "לשלוח הודעת היכרות",
      assigned_to: me?.id, // מי מטפל: מי שפתח את הליד (אפשר לשנות)
    },
  );
  const set = (p: Partial<Lead>) => setF((x) => ({ ...x, ...p }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // עריכה במקביל: הליד כפי שהיה כשהחלון נפתח, ומה שבשרת עכשיו. שדה: "✎ גל מקליד", נעילה, "גל שינה ל-…"
  const [opened] = useState(lead);
  const cur = lead ? db.leads.find((x) => x.id === lead.id) : undefined;
  const lt = (k: keyof Lead) =>
    opened ? { live: `lead:${opened.id}:${k}`, current: String(cur?.[k] ?? ""), initial: String(opened[k] ?? "") } : {};
  return (
    <Modal title={lead ? "עריכת ליד" : "ליד חדש"} onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (f.status === "lost" && lead?.status !== "lost" && !(await askConfirm({ title: "לסמן כלא רלוונטי?", body: "אם נשלח לזוג קישור, הוא יפסיק לעבוד.", verb: "לא רלוונטי" }))) return;
          setBusy(true);
          setErr("");
          // נכשל: החלון נשאר פתוח עם מה שהוקלד, ושמירה חוזרת משתמשת באותו מזהה (בלי כפילות)
          const ok = await save("leads", f, opened); // עריכה: רק מה ששיניתי בחלון (לא דורס שדות שמישהו אחר שינה בינתיים)
          setBusy(false);
          if (ok === false) return setErr("הליד לא נשמר. בדקו את החיבור ונסו שוב");
          if (!lead) await log(f.id, "created", `ליד חדש נוסף (${f.source})`);
          onSaved?.(f);
          onClose();
        }}
      >
        <Field label="שם *" full>
          <LiveText {...lt("name")} required value={f.name} onChange={(v) => set({ name: v })} autoComplete="name" placeholder="למשל: דנה ויובל" />
        </Field>
        <Field label="טלפון *">
          <LiveText {...lt("phone")} value={f.phone} onChange={(v) => set({ phone: v })} dir="ltr" type="tel" inputMode="tel" autoComplete="tel" />
        </Field>
        <Field label="אימייל">
          <LiveText {...lt("email")} type="email" autoComplete="email" value={f.email ?? ""} onChange={(v) => set({ email: v || undefined })} dir="ltr" />
        </Field>
        <Field label="סוג אירוע">
          <select value={f.event_type} onChange={(e) => set({ event_type: e.target.value })}>
            {EVENT_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <Field label="תאריך אירוע">
          <input type="date" lang="he-IL" value={f.event_date ?? ""} onChange={(e) => set({ event_date: e.target.value || undefined })} />
        </Field>
        <Field label="מספר מוזמנים">
          <LiveText {...lt("guests")} type="number" min={0} value={f.guests === undefined || f.guests === null ? "" : String(f.guests)} onChange={(v) => set({ guests: num(v) })} />
        </Field>
        <Field label="מקום">
          <LiveText {...lt("venue")} value={f.venue ?? ""} onChange={(v) => set({ venue: v || undefined })} />
        </Field>
        <Field label="הגיעו דרך">
          <select value={f.source} onChange={(e) => set({ source: e.target.value })}>
            {SOURCES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <Field label="מי מטפל">
          <select value={f.assigned_to ?? ""} onChange={(e) => set({ assigned_to: e.target.value || undefined })}>
            <option value="">— לא משויך</option>
            {db.members
              .filter((m) => m.active)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="מצב טיפול">
          <select
            value={handlingOf(f)}
            onChange={(e) => {
              const h = normHandling(e.target.value);
              set({ handling_status: h || undefined, status: statusFromHandling(h) });
            }}
          >
            <option value="">חדש</option>
            {[...leadStatuses(settings), ...(handlingOf(f) && !leadStatuses(settings).includes(handlingOf(f)) ? [handlingOf(f)] : [])]
              .filter((h) => h !== H_WON || f.status === "won")
              .map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
          </select>
        </Field>
        {can("prices") && (
          <Field label="סכום מוערך לאירוע (₪)">
            <LiveText {...lt("price")} type="number" min={0} value={f.price === undefined || f.price === null ? "" : String(f.price)} onChange={(v) => set({ price: num(v) })} />
          </Field>
        )}
        <Field label="פולואפ הבא">
          <input type="datetime-local" value={toLocalInput(f.next_followup)} onChange={(e) => set({ next_followup: fromLocalInput(e.target.value) })} />
          <DateChips kind="datetime" value={toLocalInput(f.next_followup)} onChange={(v) => set({ next_followup: fromLocalInput(v) })} label="פולואפ מהיר" />
        </Field>
        <Field label="מה לעשות בפולואפ" full>
          <LiveText {...lt("followup_note")} value={f.followup_note ?? ""} onChange={(v) => set({ followup_note: v || undefined })} />
        </Field>
        <Field label="הערות" full>
          <LiveText {...lt("notes")} multiline maxLength={5000} value={f.notes ?? ""} onChange={(v) => set({ notes: v || undefined })} />
        </Field>
        {err && <div className="banner err full" role="alert">{err}</div>}
        <div className="mfoot full">
          <button className="btn pri" disabled={busy}>{busy ? "שומר…" : "שמירה"}</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- פולואפ ---------------- */
/** תווית קצרה לזמן הפולואפ: "מחר 10:00" / "יום ה׳ 10:00" / "12.3 10:00" */
export function followupLabel(iso: string, now = new Date()) {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86400000);
  const hm = d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", hour12: false });
  const when = diff === 0 ? "היום" : diff === 1 ? "מחר" : diff > 1 && diff < 7 ? d.toLocaleDateString("he-IL", { weekday: "long" }) : `${d.getDate()}.${d.getMonth() + 1}`;
  return `${when} ${hm}`;
}

/** מה קרה בשיחה (לא חובה): נרשם בהיסטוריה כשיחה וקובע "קשר אחרון". "לא ענו" מסמן גם "עוד יומיים" */
export const FOLLOW_OUTCOMES = [
  { id: "answered", label: "📞 ענו", log: "שיחה: ענו" },
  { id: "no_answer", label: "📵 לא ענו", log: "שיחה: לא ענו", days: 2 },
  { id: "call_back", label: "🔁 ביקשו לחזור", log: "שיחה: ביקשו לחזור" },
  { id: "lost", label: "✕ לא רלוונטי", log: "שיחה: לא רלוונטי" },
] as const;

/** פולואפ: צ'יפ אחד = נשמר מיד (10:00) עם "ביטול"; תאריך אחר / הערה = למטה. בטלפון גיליון מלמטה. למעלה: מה קרה בשיחה */
export function FollowupModal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { updateLead, toast, log } = useStore();
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(10, 0, 0, 0);
  const [when, setWhen] = useState(toLocalInput(lead.next_followup ?? tomorrow.toISOString()));
  const [note, setNote] = useState(lead.followup_note ?? "");
  const [outcome, setOutcome] = useState<(typeof FOLLOW_OUTCOMES)[number]["id"] | "">("");
  const [lost, setLost] = useState(false);
  const prev = { next_followup: lead.next_followup, followup_note: lead.followup_note, last_contact: lead.last_contact };
  /** תוצאת השיחה: נרשמת מיד ("שיחה" בהיסטוריה) וקובעת "קשר אחרון" */
  const logOutcome = async (o: (typeof FOLLOW_OUTCOMES)[number]) => {
    setOutcome(o.id);
    await log(lead.id, "call", o.log);
    await updateLead(lead, { last_contact: new Date().toISOString() });
  };
  const commit = async (iso: string, n = note) => {
    const patch = { next_followup: iso, followup_note: n || undefined };
    await updateLead(lead, patch);
    onClose();
    toast(`נקבע ל${followupLabel(iso)}`, { undo: () => void updateLead({ ...lead, ...patch }, prev) });
  };
  const quick = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(10, 0, 0, 0);
    return d.toISOString();
  };
  const cur = lead.next_followup ? new Date(lead.next_followup).getTime() : 0;
  if (lost) return <LostModal lead={lead} onClose={onClose} />;
  return (
    <Modal title={`פולואפ: ${lead.name}`} onClose={onClose} sheet>
      <div className="row fu-outcome" style={{ flexWrap: "wrap", gap: 6, marginBottom: 8 }} role="group" aria-label="מה קרה בשיחה">
        <span className="muted">מה קרה?</span>
        {FOLLOW_OUTCOMES.map((o) => (
          <button
            key={o.id}
            type="button"
            className={"chip" + (outcome === o.id ? " on" : "")}
            aria-pressed={outcome === o.id}
            disabled={!!outcome && outcome !== o.id}
            onClick={async () => {
              if (outcome === o.id) return; // נרשם כבר
              await logOutcome(o);
              if (o.id === "lost") return setLost(true); // הסיבה
              if ("days" in o) return void commit(quick(o.days), note || "לא ענו, לנסות שוב"); // נשמר מיד, עם ביטול
              if (o.id === "call_back" && !note) setNote("ביקשו שנחזור אליהם");
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
      <div className="fu-quick" role="group" aria-label="מתי (נשמר מיד)">
        {(
          [
            ["מחר", 1],
            ["עוד יומיים", 2],
            ["שבוע", 7],
          ] as const
        ).map(([l, d]) => {
          const iso = quick(d);
          const on = cur === new Date(iso).getTime();
          return (
            <button key={l} type="button" className={"chip" + (on ? " on" : "")} aria-pressed={on} onClick={() => void commit(iso)}>
              {l}
            </button>
          );
        })}
      </div>
      <p className="muted fu-hint">לחיצה שומרת מיד (10:00). אפשר לבטל בהודעה שלמטה.</p>
      <Field label="מה לעשות">
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: לבדוק אם ראו את ההצעה" />
      </Field>
      <Field label="תאריך ושעה אחרים">
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </Field>
      <div className="mfoot">
        <button className="btn pri" onClick={() => void commit(fromLocalInput(when) ?? quick(1))}>
          שמירה
        </button>
        <button
          className="btn"
          onClick={async () => {
            const patch = { next_followup: undefined, followup_note: undefined, pending_message: undefined };
            await updateLead(lead, patch);
            onClose();
            toast("בלי פולואפ", { undo: () => void updateLead({ ...lead, ...patch }, { ...prev, pending_message: lead.pending_message }) });
          }}
        >
          ללא פולואפ
        </button>
      </div>
    </Modal>
  );
}

/* ---------------- פריט ביומן ---------------- */
export function CalendarModal({
  item,
  date,
  hour,
  leadId,
  defaultKind = "meeting",
  onClose,
}: {
  item?: CalendarItem;
  date?: string;
  hour?: number; // מתצוגת שעות: לחיצה על משבצת
  leadId?: string;
  defaultKind?: CalendarKind;
  onClose: () => void;
}) {
  const { db, save, remove, lead, log, setStatus, can, settings } = useStore();
  const cats = calendarCats(settings);
  const start0 = date ? new Date(`${date}T${String(hour ?? 18).padStart(2, "0")}:00:00`).toISOString() : new Date().toISOString();
  const l0 = lead(leadId);
  const [f, setF] = useState<CalendarItem>(
    item ?? { id: uid(), kind: defaultKind, title: l0 ? `פגישה: ${l0.name}` : "", start: start0, lead_id: leadId },
  );
  const set = (p: Partial<CalendarItem>) => setF((x) => ({ ...x, ...p }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // יום חתונה שנרשם ידנית ב"רבר הפקה" ("אירוע …"): עורכים בגוגל, המערכת לא דורסת
  const wedding = !!item && isManualWedding(item);
  // ⓖ כשהסנכרון בקריאה בלבד (ברירת המחדל): עורכים בגוגל. השרת אוכף גם הוא
  const fromGoogleRO = !!item && item.source === "google" && db.settings[0]?.gcal_read_only !== false;
  const locked = wedding || fromGoogleRO;
  return (
    <Modal title={item ? (wedding ? "יום חתונה מיומן גוגל" : fromGoogleRO ? "מיומן גוגל" : "עריכת פריט ביומן") : "הוספה ליומן"} onClose={onClose}>
      {item && (
        <div className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
          {wedding
            ? "נרשם ידנית ביומן \"רבר הפקה\". עורכים ומוחקים אותו בגוגל; המערכת לא משנה אותו"
            : fromGoogleRO
              ? "מגיע מיומן גוגל – עורכים שם"
              : item.source === "google"
                ? "מגוגל: שינוי כאן מתעדכן גם ביומן גוגל"
                : db.settings[0]?.gcal_read_only !== false
                  ? "רק במערכת (לא נשלח ליומן גוגל)"
                  : "מהמערכת"}
        </div>
      )}
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || locked) return;
          setBusy(true);
          setErr("");
          const ok = await save("calendar_items", { ...f, ends_at: f.ends_at && +new Date(f.ends_at) > +new Date(f.start) ? f.ends_at : undefined }, item);
          setBusy(false);
          if (ok === false) return setErr("לא נשמר. בדקו את החיבור ונסו שוב");
          if (!item && f.kind === "meeting") markStep("meeting"); // היכרות: "הוספת פגישה ביומן"
          const l = lead(f.lead_id);
          if (!item && l && f.kind === "meeting") {
            await log(l.id, "meeting", `נקבעה פגישה${f.location ? " (" + f.location + ")" : ""}`);
            if (["new", "talk"].includes(l.status)) await setStatus(l, "meeting");
          }
          onClose();
        }}
      >
        <fieldset disabled={locked} style={{ display: "contents" }}>
        <Field label="סוג">
          <select value={f.kind} onChange={(e) => set({ kind: e.target.value as CalendarKind })}>
            <option value="meeting">פגישה</option>
            <option value="event">יום אירוע</option>
            <option value="followup">תזכורת</option>
          </select>
        </Field>
        <Field label="קטגוריה (צבע ביומן)">
          <select value={f.cat ?? f.kind} onChange={(e) => set({ cat: e.target.value === f.kind ? undefined : e.target.value })}>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="מתי">
          <input type="datetime-local" required value={toLocalInput(f.start)} onChange={(e) => set({ start: fromLocalInput(e.target.value)! })} />
          <DateChips kind="datetime" value={toLocalInput(f.start)} onChange={(v) => set({ start: fromLocalInput(v)!, ...(f.ends_at ? { ends_at: fromLocalInput(v.slice(0, 11) + toLocalInput(f.ends_at).slice(11, 16)) } : {}) })} label="תאריך מהיר" />
        </Field>
        <Field label="עד שעה (לא חובה)">
          <input
            type="time"
            dir="ltr"
            value={f.ends_at ? toLocalInput(f.ends_at).slice(11, 16) : ""}
            onChange={(e) => set({ ends_at: e.target.value ? fromLocalInput(toLocalInput(f.start).slice(0, 11) + e.target.value) : undefined })}
          />
        </Field>
        <Field label="כותרת *" full>
          <input required value={f.title} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label="מקום / זום">
          <input value={f.location ?? ""} onChange={(e) => set({ location: e.target.value || undefined })} />
        </Field>
        <Field label="ליד קשור">
          <select value={f.lead_id ?? ""} onChange={(e) => set({ lead_id: e.target.value || undefined })}>
            <option value="">—</option>
            {db.leads.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        </fieldset>
        {err && <div className="banner err full" role="alert">{err}</div>}
        <div className="mfoot full">
          {locked ? (
            <button type="button" className="btn" onClick={onClose}>
              סגירה
            </button>
          ) : (
            <button className="btn pri" disabled={busy}>{busy ? "שומר…" : "שמירה"}</button>
          )}
          {item && !locked && can("delete") && (
            <button
              type="button"
              className="btn danger"
              onClick={async () => {
                await remove("calendar_items", item.id);
                onClose();
              }}
            >
              מחיקה
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- "לקוח סגור": תאריך (אפשר לדלג), מי מטפל, מחיר ---------------- */
export function WonModal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { db, updateLead, log, me, settings } = useStore();
  // תאריך: מה שכבר נקבע, או התאריך המועדף רק אם הזוג כתב יום מדויק. אחרת רק רמז ("הזוג כתב: 'אוגוסט 27'")
  const pref = parsePreferred(lead.preferred_date, lead.inquiry_at || lead.created_at);
  const [date, setDate] = useState(lead.event_date ?? (pref.precision === "day" ? pref.from ?? "" : ""));
  const [guests, setGuests] = useState(lead.guests ? String(lead.guests) : "");
  const guestHint = lead.guests ? null : guestsMid(lead.guests_text);
  const [owner, setOwner] = useState(lead.assigned_to || me?.id || "");
  const am = useAdminMode();
  const [askPin, setAskPin] = useState(false);
  const [fee, setFee] = useState<Pick<Lead, "fee_type" | "fee_value" | "fee_vat">>(() => closingChoice(lead)); // מה שנסגר, אחרת הבחירה הצפויה מהליד
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  if (done)
    return (
      <Modal title="נפתח כרטיס אירוע ✓" onClose={onClose}>
        <p style={{ marginBottom: 12 }}>
          {lead.name} עכשיו לקוח סגור. בכרטיס האירוע: לו״ז, ספקים, מוזמנים, הכנה וקישור לזוג.
        </p>
        {!date && <div className="banner warn" style={{ marginBottom: 12 }}>⏳ עדיין אין תאריך. האירוע מחכה ברשימת האירועים תחת "ממתינים לתאריך" עד שתקבעו.</div>}
        <div className="mfoot">
          <Link className="btn pri" href={`/events/view?id=${encodeURIComponent(lead.id)}`} onClick={onClose}>
            לכרטיס האירוע
          </Link>
          <button className="btn" onClick={onClose}>
            סגירה
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title={`לקוח סגור: ${lead.name}`} onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setErr("");
          const patch = wonPatch({ date, owner, guests, fee, adminOn: am.on }); // אותו patch כמו "➕ אירוע חדש" (src/lib/leads.ts)
          const ok = await updateLead(lead, patch);
          setBusy(false);
          if (ok === false) return setErr("לא נשמר. בדקו את החיבור ונסו שוב");
          await log(lead.id, "status", `שלב שונה ל"${statusLabel("won")}"`);
          setDone(true);
        }}
      >
        <Field label="תאריך האירוע (אפשר לקבוע אחר כך)">
          <input type="date" lang="he-IL" value={date} onChange={(e) => setDate(e.target.value)} />
          {!lead.event_date && pref.raw && pref.precision !== "day" && <small className="muted">הזוג כתב: &quot;{pref.raw}&quot;</small>}
        </Field>
        <Field label="כמות מוזמנים">
          <input type="number" min={0} inputMode="numeric" value={guests} placeholder={guestHint ? `הצעה: ~${guestHint}` : ""} onChange={(e) => setGuests(e.target.value)} />
          {guestHint && !guests && (
            <small className="muted">
              כתבו &quot;{lead.guests_text}&quot;.{" "}
              <button type="button" className="link" onClick={() => setGuests(String(guestHint))}>
                להשתמש ב-{guestHint}
              </button>
            </small>
          )}
        </Field>
        <Field label="מי מטפל">
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">—</option>
            {db.members
              .filter((m) => m.active)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </Field>
        {am.allowed && (
          <Field label="כמה נסגר שכר ההפקה?" full>
            {am.on ? (
              <FeeFields value={fee} price={lead.price} vat={Number(settings.vat_rate) || 18} onChange={setFee} />
            ) : (
              <button type="button" className="btn" onClick={() => setAskPin(true)}>
                🔒 מצב מנהל להזנת שכר ההפקה
              </button>
            )}
          </Field>
        )}
        {err && <div className="banner err full" role="alert">{err}</div>}
        <div className="mfoot full">
          <button className="btn pri" disabled={busy}>{busy ? "שומר…" : "פתיחת כרטיס אירוע"}</button>
        </div>
      </form>
      {askPin && <UnlockModal onClose={() => setAskPin(false)} />}
    </Modal>
  );
}

/* ---------------- "לא רלוונטי": אישור + סיבה ---------------- */
export function LostModal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { db, updateLead, log } = useStore();
  const plan = db.event_plans.find((p) => p.id === lead.id);
  const [reason, setReason] = useState(lead.lost_reason ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <Modal title={`לסמן "לא רלוונטי": ${lead.name}?`} onClose={onClose}>
      <form
        className="form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          const ok = await updateLead(lead, { status: "lost", handling_status: H_LOST, lost_reason: reason || undefined });
          setBusy(false);
          if (ok === false) return setErr("לא נשמר. בדקו את החיבור ונסו שוב");
          await log(lead.id, "status", `שלב שונה ל"${statusLabel("lost")}"${reason ? ` (${reason})` : ""}`);
          onClose();
        }}
      >
        {plan?.portal_enabled && (
          <div className="banner full" role="alert">
            ⚠️ הקישור האישי של הזוג יפסיק לעבוד. כשמחזירים ל"נסגר", הוא חוזר לעבוד.
          </div>
        )}
        <Field label="למה לא סגרנו" full>
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">— לבחור</option>
            {LOST_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        {err && <div className="banner err full" role="alert">{err}</div>}
        <div className="mfoot full">
          <button className="btn danger" disabled={busy}>{busy ? "שומר…" : "סימון כלא רלוונטי"}</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </Modal>
  );
}
