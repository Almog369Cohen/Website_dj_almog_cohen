"use client";
import { BackBar } from "@/components/BackBar";
import { friendlyError } from "@/lib/errors";
import { Suspense, useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import type { ClientGanttItem, ClientView } from "@/lib/portal";
import { cleanPhone } from "@/lib/format";
import * as api from "@/lib/portalClient";
import { framedCrossOrigin } from "@/lib/frame";
import { clientSession, PortalError } from "@/lib/portalClient";
import { PAY_METHODS, type Guest, type PayMethod } from "@/lib/types";
import { hhmm as tlTime } from "@/lib/supplierView";
import { clientText } from "@/lib/labels";
import { ClientSuppliers } from "./Suppliers";

/** רשימת המוזמנים (הרכיב הכבד בדף): נטענת רק כשהחלק פתוח, אחרי שהדף עצמו כבר מוצג (3G איטי) */
const GuestList = dynamic(() => import("@/components/GuestList").then((m) => m.GuestList), { ssr: false, loading: () => <p className="muted">טוענים את הרשימה…</p> });

/** המותג לפני שיש נתונים (ה-HTML הסטטי ומסך הטעינה). אחרי הכניסה: שם העסק מהשרת */
const BRAND = "רבר הפקות";

/** דף הלקוח: "האירוע שלכם". כניסה מהקישור האישי + קוד מרבר. הזוג עורך רק את המשימות שלו. */
export default function PortalPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Portal />
    </Suspense>
  );
}

/** מסך טעינה: גם ה-HTML הסטטי (לפני ה-JS, ב-3G איטי) מציג אותו, לא דף לבן */
function Loading() {
  return (
    <div className="p-state" data-testid="portal-loading">
      <div className="box" role="status">
        <span className="mono" style={{ margin: "0 auto" }} aria-hidden="true">ר</span>
        <div className="p-brand">{BRAND}</div>
        <p style={{ marginTop: 10 }}>טוענים את האירוע שלכם…</p>
      </div>
    </div>
  );
}

const KICKER: Record<string, string> = { חתונה: "החתונה של", "בר מצווה": "בר המצווה של", "בת מצווה": "בת המצווה של", חינה: "החינה של" };
const nis = (n: number) => "₪" + Math.round(n).toLocaleString("he-IL");
/**
 * מעצב תאריכים אחד לכל הדף: "short" = 5.1 (יעד, תשלום, משימה), "long" = יום חמישי, 5 בינואר 2027 (תאריך האירוע),
 * "stamp" = 5.1.27 (עודכן לאחרונה, מ-ISO מלא לפי שעון ישראל)
 */
function fmtDate(d: string | undefined, kind: "short" | "long" | "stamp" = "short"): string {
  if (!d) return "";
  if (kind === "stamp") {
    const t = new Date(d);
    return isNaN(+t) ? "" : t.toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit", timeZone: "Asia/Jerusalem" });
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(d)) return "";
  if (kind === "long") return new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}`;
}
const dm = (d?: string) => fmtDate(d);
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
  const [solo, setSolo] = useState(false); // התצוגה המקדימה לצוות בחלון משלה (לא בתוך הכרטיס): עם "→ חזרה"
  useEffect(() => setSolo(local && window.parent === window), [local]);
  // לצוות בלבד (?preview=1, לא הקישור של הזוג): חזרה לכרטיס האירוע שפתח את החלון
  const pvBar = solo ? (
    <BackBar
      parent="/events"
      parentLabel="כרטיס האירוע"
      title="תצוגה מקדימה"
      section="כך הזוג רואה"
      search={false}
      onBack={() => {
        if (window.opener && !window.opener.closed) return window.close();
        if (history.length > 1) return history.back();
        location.href = (process.env.NEXT_PUBLIC_REVER_BASE || "") + "/events";
      }}
      className="pv-backbar"
    />
  ) : null;
  const [inactive, setInactive] = useState(""); // ליד "לא רלוונטי": מסך הודעה, בלי לנתק את הזוג // בתוך מסגרת של אתר אחר: לא טוענים ולא מציגים כלום

  const load = useCallback(async () => {
    if (local) return; // מגיע ב-postMessage
    if (preview) return setView(await api.preview(token));
    const k = clientSession.key(urlKey); // רק מהכתובת: בלי ?k= אין אירוע (מכשיר משותף)
    setKey(k);
    if (!k) return setNeedLogin(true); // מסך "פתחו את הקישור האישי", בלי שום נתון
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
  if (needLogin) return key ? <Login token={key} onDone={(s, shared) => (clientSession.set(key, s, { shared }), setNeedLogin(false), setView(undefined), load())} /> : <NoLink />;
  if (view === undefined) return <Loading />;
  if (!view)
    return (
      <div className="p-state">
        {pvBar}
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
  const longDate = fmtDate(v.event.date, "long");
  const phone = v.contact.phone ? cleanPhone(v.contact.phone) : "";
  // מי מלווה (כרטיס כהה): המפיק כשהצוות הדליק אותו, אחרת העסק. אף פעם לא שני "אנשי קשר" סותרים
  const pr = v.producer;
  const prPhone = pr?.phone ? cleanPhone(pr.phone) : "";
  /** וואטסאפ לשאלה על משימה: למפיק (אם יש לו טלפון בדף), אחרת לעסק */
  const taskPhone = prPhone || phone;
  const p = v.payments;
  const tx = (k: Parameters<typeof clientText>[1]) => clientText(v.labels, k); // טקסטים שגל וליאל ערכו (src/lib/labels.ts)
  const who = pr?.name || v.contact.name || v.business; // המפיק, ואם אין: שם העסק
  // contact.name הוא תמיד שם העסק: "מלווה את האירוע" רק כשזה באמת אדם אחר (לא אותו שם)
  const personal = !pr && !!v.contact.name && v.contact.name.trim() !== (v.business || "").trim();
  const d = v.details;
  const hasDetails = !!d && !!(d.venue || d.arrival || d.guests || d.day_contact || d.requests);
  const empty = !v.tasks && !v.sections?.guests && !v.timeline && !p && !v.suppliers && !hasDetails;
  const logout = () => (clientSession.set(key, null), location.reload());

  return (
    <>
      {pvBar}
      {preview && <div className="p-preview">תצוגה מקדימה · כך הלקוח רואה את הדף</div>}
      <main className="wrap">
        <header className="hero">
          <div>
            <div className="brandline">
              <span className="mono" aria-hidden="true">{(v.business || "ר").trim()[0]}</span>
              <span className="bl-t">{v.business} · {tx("client.brandline")}</span>
              {!preview && (
                <button className="p-out" data-testid="portal-logout" onClick={logout}>
                  יציאה
                </button>
              )}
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
            <div className="count" role="group" aria-label="ספירה לאחור">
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
                  <small>מי שמפיק את האירוע שלכם</small>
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
                {v.next_step.start && <span>עד {dm(v.next_step.start)}</span>}
              </div>
            )}
          </div>
        )}

        <div className="colA">
          {empty && (
            <section className="sec soon" data-testid="portal-empty">
              <h2 className="serif"><span className="ic" aria-hidden="true">✨</span>הדף של האירוע שלכם</h2>
              <p>הדף יתמלא ככל שנתקדם יחד.</p>
            </section>
          )}

          {v.tasks && <TasksSection view={v} waPhone={taskPhone} />}

          {v.timeline && v.timeline.length === 0 && (
            <section className="sec soon" id="timeline">
              <h2 className="serif"><span className="ic" aria-hidden="true">🕒</span>{tx("client.timeline")}</h2>
              <p>{tx("client.timeline_soon")}</p>
            </section>
          )}

          {v.timeline && v.timeline.length > 0 && (
            <section className="sec" id="timeline">
              <h2 className="serif"><span className="ic" aria-hidden="true">🕒</span>{tx("client.timeline")}<span className="r">{tx("client.timeline_note")}</span></h2>
              <div className="tl">
                {v.timeline.map((t, i) => (
                  <div key={i} className={"tli" + (KEY.test(t.title) ? " key" : "")}>
                    <time>{tlTime(t.time) ?? t.time}</time>
                    <div><b>{t.title}</b></div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* המוזמנים אחרי הלו"ז: בטלפון הרשימה הארוכה לא דוחפת את שאר הדף למטה */}
          {v.sections?.guests && <GuestsSection view={v} preview={preview} onReload={load} sessionKey={key} />}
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
                    <div><small>סה״כ</small><b>{nis(p.total)}</b>{p.vat_included && <small className="vat">כולל מע״מ</small>}</div>
                  </div>
                  {p.pending && <p className="pay-note">{tx("client.payments_pending")}</p>}
                </>
              ) : (
                <>
                  <div className="pay3">
                    <div><small>סה״כ</small><b>{nis(p.total)}</b>{p.vat_included && <small className="vat">כולל מע״מ</small>}</div>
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
                        <span className="pi" aria-hidden="true">{x.paid ? "✓" : next ? "⏳" : "•"}</span>
                        <div><b>{x.name}</b><span>{x.paid ? "שולם" : x.due ? `עד ${dm(x.due)}` : ""}</span></div>
                        {x.amount !== undefined && <div className="amt">{nis(x.amount)}{next && <small>הבא בתור</small>}</div>}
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
                {v.details.arrival && <div><small>הגעת אורחים</small><b>{tlTime(v.details.arrival) ?? v.details.arrival}</b></div>}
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

          <section className="sec contact" data-testid="client-contact">
            <h2 className="serif"><span className="ic" aria-hidden="true">💬</span>{tx("client.contact")}</h2>
            <div className="person">
              <div className="av" aria-hidden="true">{(who || "ר").trim()[0]}</div>
              <div>
                <b>{who}</b>
                <span>{pr ? (pr.title ? `${pr.title} · מי שמפיק את האירוע שלכם` : "מי שמפיק את האירוע שלכם") : personal ? `מלווה את האירוע שלכם ב${v.business}` : "אנחנו כאן לכל שאלה"}</span>
              </div>
            </div>
            {(pr ? prPhone || phone : phone) && (
              <div className="cbtns">
                <a className="w" href={`https://wa.me/${pr ? prPhone || phone : phone}?text=${encodeURIComponent(`היי${pr && prPhone ? " " + pr.name : personal ? " " + v.contact.name : ""}, לגבי האירוע של ${v.event.name}: `)}`} target="_blank" rel="noreferrer"><span aria-hidden="true">💬 </span>וואטסאפ</a>
                <a className="c" href={`tel:${pr && pr.phone ? pr.phone : v.contact.phone}`}><span aria-hidden="true">📞 </span>שיחה</a>
              </div>
            )}
            {pr && v.contact.phone && (
              <div className="office" data-testid="client-office">
                המשרד: <a href={`tel:${v.contact.phone}`} dir="ltr">{v.contact.phone}</a>
              </div>
            )}
          </section>
          <footer className="foot">
            {v.business} · הדף מתעדכן אוטומטית
            {v.updated_at && <span data-testid="client-updated"> · עודכן לאחרונה ב-{fmtDate(v.updated_at, "stamp")}</span>}
          </footer>
        </div>
      </main>
    </>
  );
}

/** כניסה: הקישור האישי כבר בכתובת, נשאר רק הקוד מרבר */
function Login({ token, onDone }: { token: string; onDone(session: string, shared: boolean): void }) {
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState(false);
  // שם העסק וטלפון העסק (ציבורי, לפני הקוד): "שכחתי קוד" = וואטסאפ אלינו, לא מבוי סתום
  const [pub, setPub] = useState<{ business: string; phone?: string } | null>(null);
  useEffect(() => {
    let on = true;
    api.publicInfo().then((r) => on && setPub(r));
    return () => {
      on = false;
    };
  }, []);
  const business = pub?.business || "";
  const wa = pub?.phone ? cleanPhone(pub.phone) : "";
  return (
    <div className="p-state">
      <form
        className="box p-login"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr("");
          try {
            onDone(await api.login(token, code), shared);
          } catch (x) {
            setErr(friendlyError(x));
          } finally {
            setBusy(false);
          }
        }}
      >
        <span className="mono" style={{ margin: "0 auto" }} aria-hidden="true">{(business || "ר").trim()[0]}</span>
        <div className="p-brand" data-testid="login-business">{business || BRAND}</div>
        <h1 className="serif">הדף של האירוע שלכם</h1>
        <p>מקלידים את הקוד שקיבלתם מאיתנו בוואטסאפ, יחד עם הקישור הזה.</p>
        <label>
          קוד אישי
          <input inputMode="numeric" autoComplete="one-time-code" dir="ltr" required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="••••••" />
        </label>
        <label className="p-shared">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} data-testid="login-shared" />
          <span>מכשיר משותף? לא לזכור אותי</span>
        </label>
        {err && <div className="p-err" role="alert">{err}</div>}
        <button className="p-btn" disabled={busy || code.length !== 6}>
          {busy ? "נכנסים…" : "כניסה"}
        </button>
        {wa ? (
          <a className="p-wa" data-testid="login-forgot" href={`https://wa.me/${wa}?text=${encodeURIComponent("היי, נשמח לקבל את הקוד לדף האירוע שלנו")}`} target="_blank" rel="noreferrer">
            <span aria-hidden="true">💬 </span>שלחו לנו וואטסאפ לקבלת קוד
          </a>
        ) : (
          <small>אין לכם קוד? בקשו אותו מאיש הקשר שלכם.</small>
        )}
      </form>
    </div>
  );
}

/** "/e" בלי הקישור האישי: מסך ניטרלי, בלי שום נתון של אירוע (גם אם נכנסו פעם מהמכשיר הזה) */
function NoLink() {
  return (
    <div className="p-state">
      <div className="box" data-testid="portal-nolink">
        <span className="mono" style={{ margin: "0 auto" }} aria-hidden="true">ר</span>
        <h1 className="serif">הדף של האירוע שלכם</h1>
        <p>פתחו את הקישור האישי ששלחנו לכם בוואטסאפ. אם אתם לא מוצאים אותו, בקשו אותו מאיש הקשר שלכם.</p>
      </div>
    </div>
  );
}

const GANTT_LABEL: Record<ClientGanttItem["status"], string> = { done: "הושלמה", doing: "בעבודה", todo: "לא התחילה", none: "" };
const GANTT_ICON: Record<ClientGanttItem["status"], string> = { done: "✓", doing: "◐", todo: "○", none: "•" };

/** "המשימות שלנו" (ב23 / ג7): שורות הגאנט "ע"י הזוג" מתיק האירוע, לקריאה בלבד. עורכים רק בשיטס */
function TasksSection({ view, waPhone }: { view: ClientView; waPhone: string }) {
  const list = view.tasks!.gantt;
  const today = new Date().toLocaleDateString("en-CA");
  return (
    <section className="sec" id="tasks" data-testid="couple-gantt">
      <h2 className="serif">
        <span className="ic" aria-hidden="true">✅</span>{clientText(view.labels, "client.tasks")}
      </h2>
      <p className="g-note" data-testid="couple-gantt-src">אנחנו מעדכנים את הסטטוס. סיימתם משימה? כתבו לנו</p>
      {list.length === 0 ? (
        <p className="muted">עוד אין משימות שלכם. הן יופיעו כאן כשיתעדכן תיק האירוע.</p>
      ) : (
        <ul className="gtasks">
          {list.map((t, i) => {
            const late = t.status !== "done" && t.status !== "none" && !!t.due && t.due < today; // בלי סטטוס: לא "עבר המועד"
            return (
              <li key={i} className={"g-" + t.status}>
                <span className="gi" aria-hidden="true">{GANTT_ICON[t.status]}</span>
                <div>
                  <b>{t.title}</b>
                  {t.due ? <span className={late ? "late" : undefined}>עד {dm(t.due)}{late ? " · עבר המועד" : ""}</span> : t.dueText ? <span data-testid="couple-gantt-duetext">{t.dueText}</span> : null}
                </div>
                {t.status !== "none" && <em className="gs">{GANTT_LABEL[t.status]}</em>}
                {t.status !== "done" && waPhone && (
                  <a className="g-wa" data-testid="couple-gantt-wa" href={`https://wa.me/${waPhone}?text=${encodeURIComponent(`סיימנו את: ${t.title}`)}`} target="_blank" rel="noreferrer" aria-label={`כתבו לנו שסיימתם את: ${t.title}`}>
                    <span aria-hidden="true">💬 </span>סיימנו
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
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
        <p className="muted">טוענים…</p>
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
