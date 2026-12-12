"use client";
import { friendlyError } from "@/lib/errors";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { ClientView } from "@/lib/portal";
import { cleanPhone } from "@/lib/format";
import * as api from "@/lib/portalClient";
import { framedCrossOrigin } from "@/lib/frame";
import { clientSession, PortalError } from "@/lib/portalClient";
import { TaskList, type SaveState } from "@/components/TaskList";
import { tplKindOf, type ClientTask } from "@/lib/tasks";
import { PAY_METHODS, type Guest, type PayMethod } from "@/lib/types";
import { GuestList } from "@/components/GuestList";
import { clientText } from "@/lib/labels";
import { ClientSuppliers } from "./Suppliers";

/** דף הלקוח: "האירוע שלכם". כניסה מהקישור האישי + קוד מרבר. הזוג עורך רק את המשימות שלו. */
export default function PortalPage() {
  return (
    <Suspense>
      <Portal />
    </Suspense>
  );
}

const KICKER: Record<string, string> = { חתונה: "החתונה של", "בר מצווה": "בר המצווה של", "בת מצווה": "בת המצווה של", חינה: "החינה של" };
const nis = (n: number) => "₪" + Math.round(n).toLocaleString("he-IL");
const dm = (d?: string) => (d ? `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}` : "");
const KEY = /חופה|כניסה|טקס|הדלקת|ריקוד ראשון/;
/** "9:00" → "09:00", כדי שהשוואה ובניית תאריך יעבדו גם בלי אפס בהתחלה */
const hhmm = (t?: string) => (t && /^\d{1,2}:\d{2}$/.test(t.trim()) ? t.trim().padStart(5, "0") : undefined);

function Portal() {
  const sp = useSearchParams();
  const token = sp.get("t") ?? ""; // תצוגה מקדימה ישנה לפי טוקן (קריאה בלבד). נשאר לקישורים קיימים
  const local = sp.get("preview") === "1"; // תצוגה מקדימה לצוות: התצוגה מגיעה מכרטיס האירוע שפתח את הדף (postMessage מאותו אתר)
  const preview = !!token || local;
  const urlKey = sp.get("k") ?? ""; // הקישור האישי של הזוג
  const [key, setKey] = useState("");
  const [view, setView] = useState<ClientView | null | undefined>(undefined);
  const [needLogin, setNeedLogin] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [framed, setFramed] = useState(false);
  const [inactive, setInactive] = useState(""); // ליד "לא רלוונטי": מסך הודעה, בלי לנתק את הזוג // בתוך מסגרת של אתר אחר: לא טוענים ולא מציגים כלום

  const load = useCallback(async () => {
    if (local) return; // מגיע ב-postMessage
    if (preview) return setView(await api.preview(token));
    const k = clientSession.key(urlKey);
    setKey(k);
    const s = clientSession.get(k);
    if (!s) return setNeedLogin(true);
    try {
      setView(await api.view(s));
      setNeedLogin(false);
      setInactive("");
    } catch (e) {
      if (e instanceof PortalError && e.code === "inactive") return setInactive(e.message); // הכניסה נשמרת
      if (e instanceof PortalError && e.code === "auth") {
        clientSession.set(k, null);
        return setNeedLogin(true);
      }
      setView(null); // תקלה זמנית: לא מנתקים את הזוג, מציעים לנסות שוב
    }
  }, [preview, local, token, urlKey]);

  useEffect(() => {
    if (!local) return;
    const host = window.parent !== window ? window.parent : (window.opener as Window | null);
    if (!host) return setView(null);
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== host || e.data?.type !== "rever-preview") return;
      setView(e.data.view as ClientView);
    };
    window.addEventListener("message", on);
    host.postMessage({ type: "rever-preview-ready" }, window.location.origin);
    return () => window.removeEventListener("message", on);
  }, [local]);

  useEffect(() => {
    if (framedCrossOrigin(window)) return setFramed(true);
    load();
  }, [load]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (framed)
    return (
      <div className="p-state">
        <div className="box">
          <span className="mono" style={{ margin: "0 auto" }}>ר</span>
          <h1 className="serif">הדף של האירוע שלכם</h1>
          <p>מטעמי אבטחה הדף נפתח רק בחלון משלו.</p>
          <a className="p-btn" href={typeof window === "undefined" ? "#" : window.location.href} target="_blank" rel="noopener noreferrer">לפתוח בחלון נפרד</a>
        </div>
      </div>
    );
  if (inactive)
    return (
      <div className="p-state">
        <div className="box" role="status">
          <span className="mono" style={{ margin: "0 auto" }}>ר</span>
          <h1 className="serif">הדף של האירוע שלכם</h1>
          <p>{inactive}</p>
          <button className="p-btn" onClick={() => (setInactive(""), setView(undefined), load())}>
            לבדוק שוב
          </button>
        </div>
      </div>
    );
  if (needLogin) return key ? <Login token={key} onDone={(s) => (clientSession.set(key, s), setNeedLogin(false), setView(undefined), load())} /> : <NoLink />;
  if (view === undefined)
    return (
      <div className="p-state">
        <div className="box">
          <span className="mono" style={{ margin: "0 auto" }}>ר</span>
          <p style={{ marginTop: 14 }}>טוען את האירוע שלכם…</p>
        </div>
      </div>
    );
  if (!view)
    return (
      <div className="p-state">
        <div className="box">
          <span className="mono" style={{ margin: "0 auto" }}>ר</span>
          <h1 className="serif">{local ? "תצוגה מקדימה" : preview ? "הקישור לא פעיל" : "משהו השתבש"}</h1>
          <p>{local ? "התצוגה המקדימה נפתחת מכרטיס האירוע (\"לראות כמו הלקוח\")." : preview ? "ייתכן שהקישור שונה, או שצריך להיכנס למערכת." : "לא הצלחנו לטעון את הדף. בדקו את החיבור לאינטרנט ונסו שוב."}</p>
          {!preview && (
            <button className="p-btn" onClick={() => (setView(undefined), load())}>
              לנסות שוב
            </button>
          )}
        </div>
      </div>
    );

  const v = view;
  const startTime = hhmm(v.details?.arrival) || v.timeline?.map((t) => hhmm(t.time)).find((t) => t && t >= "17:00") || "19:00";
  const start = v.event.date ? new Date(`${v.event.date}T${startTime}:00`).getTime() || 0 : 0;
  const left = Math.max(0, start - now);
  const cd = { d: Math.floor(left / 864e5), h: Math.floor((left % 864e5) / 36e5), m: Math.floor((left % 36e5) / 6e4) };
  const longDate = v.event.date ? new Date(v.event.date + "T12:00:00").toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "";
  const phone = v.contact.phone ? cleanPhone(v.contact.phone) : "";
  const p = v.payments;
  const tx = (k: Parameters<typeof clientText>[1]) => clientText(v.labels, k); // טקסטים שגל וליאל ערכו (src/lib/labels.ts)
  const who = v.contact.name || v.business; // אם עוד לא שויך מלווה: שם העסק
  const d = v.details;
  const hasDetails = !!d && !!(d.venue || d.arrival || d.guests || d.day_contact || d.requests);
  const fresh = !!v.steps && (v.readiness ?? 0) === 0 && v.steps.every((s) => !s.done); // יום ראשון: עוד כלום לא סומן

  return (
    <>
      {preview && <div className="p-preview">תצוגה מקדימה · כך הלקוח רואה את הדף</div>}
      <div className="wrap">
        <header className="hero">
          <div>
            <div className="brandline">
              <span className="mono">{(v.business || "ר").trim()[0]}</span>
              {v.business} · {tx("client.brandline")}
            </div>
            <div className="kicker">{KICKER[v.event.type] ?? "האירוע של"}</div>
            <h1 className="title serif">{v.event.name}</h1>
            <div className="meta">
              {longDate && <span><span aria-hidden="true">📅 </span>{longDate}</span>}
              {v.event.venue && <span><span aria-hidden="true">📍 </span>{v.event.venue}</span>}
              {v.event.guests ? <span><span aria-hidden="true">👥 </span>{v.event.guests} אורחים</span> : null}
            </div>
          </div>
          {start > 0 && left > 0 && (
            <div className="count" aria-label="ספירה לאחור">
              <div><b>{cd.d}</b><small>ימים</small></div>
              <div><b>{cd.h}</b><small>שעות</small></div>
              <div><b>{cd.m}</b><small>דקות</small></div>
            </div>
          )}
          {start > 0 && left === 0 && <div className="kicker">מזל טוב! <span aria-hidden="true">🥂</span></div>}
        </header>

        {(v.producer || v.next_step) && (
          <div className="trust" data-testid="client-trust">
            {v.producer && (
              <div className="trust-p">
                <div className="av" aria-hidden="true">{v.producer.name.trim()[0]}</div>
                <div>
                  <small>המפיק/ה שלכם</small>
                  <b>{v.producer.name}</b>
                  {v.producer.title && <span>{v.producer.title}</span>}
                </div>
                {v.producer.phone && (
                  <span className="trust-btns">
                    <a className="w" href={`https://wa.me/${cleanPhone(v.producer.phone)}?text=${encodeURIComponent(`היי ${v.producer.name}, לגבי האירוע של ${v.event.name}: `)}`} target="_blank" rel="noreferrer" aria-label={`וואטסאפ ל${v.producer.name}`}>
                      💬
                    </a>
                    <a className="c" href={`tel:${v.producer.phone}`} aria-label={`שיחה עם ${v.producer.name}`}>
                      📞
                    </a>
                  </span>
                )}
              </div>
            )}
            {v.next_step && (
              <div className="trust-n">
                <small>הצעד הבא שלכם</small>
                <b>{v.next_step.title}</b>
                {v.next_step.start && <span>עד {new Date(v.next_step.start + "T12:00:00").toLocaleDateString("he-IL", { day: "numeric", month: "long" })}</span>}
              </div>
            )}
          </div>
        )}

        <div className="colA">
          {v.steps && (
            <section className="sec">
              <h2 className="serif"><span className="ic" aria-hidden="true">✨</span>{tx("client.status")}</h2>
              {fresh ? (
                <p className="welcome">
                  <b>ברוכים הבאים!</b>
                  זה הדף של האירוע שלכם. ככל שנתקדם יחד, תראו כאן את ההכנות, הלו״ז, הספקים והתשלומים.
                </p>
              ) : (
                <div className="ready">
                  <div className="ring" style={{ ["--p" as string]: `${v.readiness ?? 0}%` }}><span>{v.readiness ?? 0}%</span></div>
                  <p>
                    <b>{(v.readiness ?? 0) >= 100 ? tx("client.ready_done") : tx("client.ready_progress")}</b>
                    {tx("client.ready_sub")}
                  </p>
                </div>
              )}
              <ul className="steps">
                {v.steps.map((s) => (
                  <li key={s.label} className={s.done ? "done" : "wait"}>
                    <span className="st" aria-hidden="true">{s.done ? "✓" : "⏳"}</span>
                    {s.label}
                    {!s.done && <small>בתהליך</small>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {v.tasks && <TasksSection key={v.tasks.rev} view={v} readOnly={preview} onReload={load} sessionKey={key} />}

          {v.sections?.guests && <GuestsSection view={v} preview={preview} onReload={load} sessionKey={key} />}

          {v.timeline && v.timeline.length === 0 && (
            <section className="sec soon">
              <h2 className="serif"><span className="ic" aria-hidden="true">🕒</span>{tx("client.timeline")}</h2>
              <p>{tx("client.timeline_soon")}</p>
            </section>
          )}

          {v.timeline && v.timeline.length > 0 && (
            <section className="sec">
              <h2 className="serif"><span className="ic" aria-hidden="true">🕒</span>{tx("client.timeline")}<span className="r">{tx("client.timeline_note")}</span></h2>
              <div className="tl">
                {v.timeline.map((t, i) => (
                  <div key={i} className={"tli" + (KEY.test(t.title) ? " key" : "")}>
                    <time>{t.time}</time>
                    <div><b>{t.title}</b></div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        <div className="colB">
          {p && !(p.total > 0 || p.plan.length > 0) && (
            <section className="sec soon">
              <h2 className="serif"><span className="ic" aria-hidden="true">💳</span>{tx("client.payments")}</h2>
              <p>כשנסגור את הפרטים, הסכומים ותוכנית התשלומים יופיעו כאן.</p>
            </section>
          )}

          {p && (p.total > 0 || p.plan.length > 0) && (
            <section className="sec">
              <h2 className="serif"><span className="ic" aria-hidden="true">💳</span>{tx("client.payments")}</h2>
              {p.pending || p.paid === undefined ? (
                <>
                  <div className="pay3">
                    <div><small>סה״כ</small><b>{nis(p.total)}</b></div>
                  </div>
                  {p.pending && <p className="pay-note">{tx("client.payments_pending")}</p>}
                </>
              ) : (
                <>
                  <div className="pay3">
                    <div><small>סה״כ</small><b>{nis(p.total)}</b></div>
                    <div><small>שולם</small><b style={{ color: "var(--green)" }}>{nis(p.paid ?? 0)}</b></div>
                    <div><small>נותר לתשלום</small><b>{nis(p.balance ?? 0)}</b></div>
                  </div>
                  <div className="bar"><span style={{ ["--w" as string]: `${p.total ? Math.min(100, ((p.paid ?? 0) / p.total) * 100) : 0}%` }} /></div>
                </>
              )}
              {p.plan.length > 0 && (
                <ul className="plan">
                  {p.plan.map((x, i) => {
                    const next = !p.pending && !x.paid && p.plan.slice(0, i).every((y) => y.paid);
                    return (
                      <li key={i} className={x.paid ? "paid" : next ? "next" : "later"}>
                        <span className="pi">{x.paid ? "✓" : next ? "⏳" : "•"}</span>
                        <div><b>{x.name}</b><span>{x.paid ? "שולם" : x.due ? `עד ${dm(x.due)}` : ""}</span></div>
                        {x.amount !== undefined && <div className="amt">{nis(x.amount)}<small>{x.paid ? "שולם" : next ? "הבא בתור" : ""}</small></div>}
                      </li>
                    );
                  })}
                </ul>
              )}
              {p.items.length > 0 && (
                <table className="exp">
                  <thead>
                    <tr>
                      <th>שירות</th>
                      <th>ספק</th>
                      <th>מחיר</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.items.map((it, i) => (
                      <tr key={i}>
                        <td>
                          {it.service}
                          {/* "להראות ללקוח" (show_pay) בטבלת הכספים: מקדמה, נותר, מועד ושיטה */}
                          {it.deposit !== undefined && (
                            <small className="exp-pay" data-testid="client-pay">
                              {[it.deposit > 0 ? `מקדמה ${nis(it.deposit)}` : "", `נותר ${nis(it.remaining ?? 0)}`, it.due ? `עד ${dm(it.due)}` : "", it.method ? PAY_METHODS[it.method as PayMethod] ?? "" : ""].filter(Boolean).join(" · ")}
                            </small>
                          )}
                        </td>
                        <td>{it.supplier ?? ""}</td>
                        <td>{nis(it.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={2}>סה״כ</td>
                      <td>{nis(p.items.reduce((x, it) => x + it.price, 0))}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </section>
          )}

          {v.suppliers && v.suppliers.length === 0 && (
            <section className="sec soon">
              <h2 className="serif"><span className="ic" aria-hidden="true">🤝</span>{tx("client.suppliers")}</h2>
              <p>הספקים שנמליץ ונבחר יחד יופיעו כאן.</p>
            </section>
          )}

          {/* 4 תצוגות לבחירה (מנהל בוחר בכרטיס האירוע ← קישור ללקוח): src/app/e/Suppliers.tsx */}
          {v.suppliers && v.suppliers.length > 0 && <ClientSuppliers v={v} title={tx("client.suppliers")} />}

          {hasDetails && v.details && (
            <section className="sec">
              <h2 className="serif"><span className="ic" aria-hidden="true">📍</span>{tx("client.details")}</h2>
              <div className="det">
                {v.details.venue && <div><small>מקום</small><b>{v.details.venue}</b></div>}
                {v.details.arrival && <div><small>הגעת אורחים</small><b>{v.details.arrival}</b></div>}
                {v.details.guests ? <div><small>אורחים</small><b>{v.details.guests}</b></div> : null}
                {v.details.day_contact && <div><small>איש קשר ביום</small><b>{v.details.day_contact}</b></div>}
              </div>
              {v.details.venue && (
                <div className="navbtns">
                  <a href={`https://waze.com/ul?q=${encodeURIComponent(v.details.venue)}&navigate=yes`} target="_blank" rel="noreferrer">🧭 Waze</a>
                  <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.details.venue)}`} target="_blank" rel="noreferrer">🗺️ Google Maps</a>
                </div>
              )}
              {v.details.requests && <div className="req"><b>מה שסיכמנו:</b> {v.details.requests}</div>}
            </section>
          )}

          <section className="sec contact">
            <h2 className="serif"><span className="ic" aria-hidden="true">💬</span>{tx("client.contact")}</h2>
            <div className="person">
              <div className="av" aria-hidden="true">{(who || "ר").trim()[0]}</div>
              <div><b>{who}</b><span>{v.contact.name ? `מלווה את האירוע שלכם ב${v.business}` : "אנחנו כאן לכל שאלה"}</span></div>
            </div>
            {phone && (
              <div className="cbtns">
                <a className="w" href={`https://wa.me/${phone}?text=${encodeURIComponent(`היי${v.contact.name ? " " + v.contact.name : ""}, לגבי האירוע של ${v.event.name}: `)}`} target="_blank" rel="noreferrer"><span aria-hidden="true">💬 </span>וואטסאפ</a>
                <a className="c" href={`tel:${v.contact.phone}`}><span aria-hidden="true">📞 </span>שיחה</a>
              </div>
            )}
          </section>
          <div className="foot">
            {v.business} · הדף מתעדכן אוטומטית
            {v.updated_at && <span data-testid="client-updated"> · עודכן לאחרונה ב-{new Date(v.updated_at).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit", timeZone: "Asia/Jerusalem" })}</span>}
            {!preview && (
              <button className="p-out" onClick={() => (clientSession.set(key, null), location.reload())}>
                יציאה
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/** כניסה: הקישור האישי כבר בכתובת, נשאר רק הקוד מרבר */
function Login({ token, onDone }: { token: string; onDone(session: string): void }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="p-state">
      <form
        className="box p-login"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr("");
          try {
            onDone(await api.login(token, code));
          } catch (x) {
            setErr(friendlyError(x));
          } finally {
            setBusy(false);
          }
        }}
      >
        <span className="mono" style={{ margin: "0 auto" }}>ר</span>
        <h1 className="serif">הדף של האירוע שלכם</h1>
        <p>מקלידים את הקוד שקיבלתם מאיתנו בוואטסאפ, יחד עם הקישור הזה.</p>
        <label>
          קוד אישי
          <input inputMode="numeric" autoComplete="one-time-code" dir="ltr" required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••••" />
        </label>
        {err && <div className="p-err" role="alert">{err}</div>}
        <button className="p-btn" disabled={busy || code.length !== 6}>
          {busy ? "נכנסים…" : "כניסה"}
        </button>
        <small>אין לכם קוד? בקשו אותו מאיש הקשר שלכם.</small>
      </form>
    </div>
  );
}

/** "/e" בלי קישור אישי, במכשיר שעוד לא נכנסו ממנו */
function NoLink() {
  return (
    <div className="p-state">
      <div className="box">
        <span className="mono" style={{ margin: "0 auto" }}>ר</span>
        <h1 className="serif">הדף של האירוע שלכם</h1>
        <p>נכנסים מהקישור האישי ששלחנו לכם בוואטסאפ. אם אתם לא מוצאים אותו, בקשו אותו מאיש הקשר שלכם.</p>
      </div>
    </div>
  );
}

/** "המשימות שלנו": שמירה מיידית, אחת-אחת, עם חיווי. התנגשות = טוענים מחדש. */
function TasksSection({ view, readOnly, onReload, sessionKey }: { view: ClientView; readOnly: boolean; onReload(): void; sessionKey: string }) {
  const t = view.tasks!;
  const [tasks, setTasks] = useState<ClientTask[]>(t.list);
  const [dismissed, setDismissed] = useState<string[]>(t.dismissed);
  const [save, setSave] = useState<SaveState>("idle");
  const rev = useRef(t.rev);
  const pending = useRef<{ tasks: ClientTask[]; dismissed: string[] } | null>(null);
  const busy = useRef(false);

  const flush = useCallback(async () => {
    if (busy.current || !pending.current) return;
    busy.current = true;
    const s = clientSession.get(sessionKey);
    while (pending.current) {
      const next = pending.current;
      pending.current = null;
      setSave("saving");
      try {
        rev.current = await api.saveTasks(s ?? "", { ...next, rev: rev.current });
        setSave("saved");
      } catch (e) {
        busy.current = false;
        if (e instanceof PortalError && (e.code === "conflict" || e.code === "auth" || e.code === "inactive")) return onReload();
        pending.current = pending.current ?? next;
        setSave("error");
        return;
      }
    }
    busy.current = false;
    setTimeout(() => setSave((x) => (x === "saved" ? "idle" : x)), 1800);
  }, [onReload, sessionKey]);

  return (
    <section className="sec" id="tasks">
      <h2 className="serif">
        <span className="ic" aria-hidden="true">✅</span>{clientText(view.labels, "client.tasks")}
      </h2>
      <TaskList
        tasks={tasks}
        dismissed={dismissed}
        partners={t.partners}
        eventType={view.event.type}
        eventDate={view.event.date}
        template={t.suggest ? { [tplKindOf(view.event.type)]: { base: [], suggest: t.suggest } } : undefined}
        readOnly={readOnly}
        save={save}
        onRetry={flush}
        onChange={(nt, nd) => {
          setTasks(nt);
          setDismissed(nd);
          pending.current = { tasks: nt, dismissed: nd };
          flush();
        }}
      />
    </section>
  );
}

/** "המוזמנים שלנו": נטען בבקשה נפרדת (לא חלק מהדף), רק של האירוע של הזוג */
function GuestsSection({ view, preview, onReload, sessionKey }: { view: ClientView; preview: boolean; onReload(): void; sessionKey: string }) {
  const [data, setData] = useState<{ guests: Guest[]; max: number } | null>(null);
  const [err, setErr] = useState("");
  const session = clientSession.get(sessionKey) ?? "";
  const fetchList = useCallback(async () => {
    try {
      setData(await api.guests(session));
      setErr("");
    } catch (e) {
      if (e instanceof PortalError && (e.code === "auth" || e.code === "inactive")) return onReload();
      setErr(friendlyError(e));
    }
  }, [session, onReload]);
  useEffect(() => {
    if (!preview) fetchList();
  }, [preview, fetchList]);
  return (
    <section className="sec" id="guests">
      <h2 className="serif">
        <span className="ic" aria-hidden="true">👥</span>{clientText(view.labels, "client.guests")}
      </h2>
      {preview ? (
        <p className="muted">כאן הזוג מנהל את רשימת המוזמנים שלו. הצוות רואה אותה בכרטיס האירוע, בלשונית "מוזמנים".</p>
      ) : err ? (
        <p className="muted">
          {err} <button className="gl-btn" onClick={fetchList}>ניסיון חוזר</button>
        </p>
      ) : !data ? (
        <p className="muted">טוען…</p>
      ) : (
        <GuestList
          variant="portal"
          list={data.guests}
          max={data.max}
          eventName={view.event.name || "האירוע שלנו"}
          canImport
          onSave={async (input) => {
            try {
              await api.saveGuests(session, input);
            } finally {
              await fetchList();
            }
          }}
        />
      )}
    </section>
  );
}
