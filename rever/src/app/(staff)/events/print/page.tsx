"use client";
import { BackBar } from "@/components/BackBar";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { useStore } from "@/lib/store";
import { clientView, forStaffPreview } from "@/lib/portal";
import { nis, shortDate } from "@/lib/format";
import { VAT_NOTE } from "@/lib/money";
import { PAY_METHODS, type PayMethod } from "@/lib/types";
import { planOf } from "@/lib/events";
import { runOfShow } from "@/lib/eventStage";

/**
 * כרטיס הלקוח להדפסה / PDF: בדיוק מה שהזוג רואה (אותו clientView, אותם מסכים שמוצגים לו), בעיצוב להדפסה.
 * "שמירה כ-PDF" מחלון ההדפסה של הדפדפן. כסף: רק למי שרואה מחירים, ורק אם הלשונית מוצגת לזוג.
 */
export default function PrintPage() {
  return (
    <Suspense>
      <ClientPrint />
    </Suspense>
  );
}

function ClientPrint() {
  const q = useSearchParams();
  if (q.get("mode") === "staff") return <StaffPrint id={q.get("id") ?? ""} />;
  return <CouplePrint id={q.get("id") ?? ""} />;
}

/** דף הפקה לצוות (?mode=staff): עמוד A4 אחד. לו"ז עם אחראים וטלפונים, ספקים + שעות הגעה, איש קשר, הערות פנימיות. לא נשלח ללקוח */
function StaffPrint({ id }: { id: string }) {
  const { db, ready } = useStore();
  const lead = db.leads.find((l) => l.id === id);
  useEffect(() => {
    if (!lead || new URLSearchParams(window.location.search).get("auto") !== "1") return;
    const t = setTimeout(() => window.print(), 600);
    return () => clearTimeout(t);
  }, [!!lead]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return <div className="empty">טוען…</div>;
  if (!lead) return <div className="empty">האירוע לא נמצא. <Link className="link" href="/events">לאירועים</Link></div>;
  const v = planOf(db, lead);
  const { rows, arrivals } = runOfShow(v.timeline, v.suppliers, null);
  const notes = [v.plan.internal_notes, v.plan.requests && `בקשות: ${v.plan.requests}`].filter(Boolean) as string[];
  return (
    <div className="client-print staff-print" data-testid="staff-print">
      <BackBar parent={`/events/view?id=${encodeURIComponent(id)}`} parentLabel="כרטיס האירוע" title={`דף הפקה: ${lead.name}`} section="אירועים" />
      <div className="cp-bar no-print">
        <button className="btn pri" onClick={() => window.print()}>
          🖨️ הדפסה
        </button>
        <small className="muted">דף הפקה לצוות: כולל טלפונים והערות פנימיות. לא לשלוח לזוג</small>
      </div>
      <header className="cp-head">
        <div className="cp-biz">דף הפקה · לצוות בלבד</div>
        <h1>
          {lead.event_type}: {lead.name}
        </h1>
        <div className="cp-sub">{[lead.event_date ? shortDate(lead.event_date) : "", lead.venue, lead.guests ? `${lead.guests} אורחים` : ""].filter(Boolean).join(" · ")}</div>
        {(v.plan.contact_name || lead.phone) && (
          <div className="sp-contact">
            איש קשר ביום האירוע: <b>{v.plan.contact_name || lead.name}</b> <bdi dir="ltr">{v.plan.contact_phone || lead.phone}</bdi>
          </div>
        )}
      </header>
      <section className="cp-sec">
        <h2>🕒 לו״ז</h2>
        {rows.length ? (
          <table className="cp-tbl">
            <thead>
              <tr>
                <th>שעה</th>
                <th>מה</th>
                <th>מי</th>
                <th>טלפון</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.item.id}>
                  <td className="cp-time">{r.item.time}</td>
                  <td>{r.item.title}</td>
                  <td>{r.item.who ?? ""}</td>
                  <td>
                    {r.who.filter((x) => x.phone).map((x) => (
                      <bdi key={x.id} dir="ltr" className="sp-ph">
                        {x.phone}
                      </bdi>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">אין לו״ז עדיין</p>
        )}
      </section>
      <section className="cp-sec">
        <h2>🤝 ספקים</h2>
        {v.suppliers.length ? (
          <table className="cp-tbl">
            <thead>
              <tr>
                <th>תפקיד</th>
                <th>ספק</th>
                <th>טלפון</th>
                <th>הגעה</th>
              </tr>
            </thead>
            <tbody>
              {[...arrivals, ...v.suppliers.filter((x) => !x.arrival_time)].map((x) => (
                <tr key={x.id}>
                  <td>{x.role}</td>
                  <td>
                    {x.name}
                    {x.confirmed ? " ✓" : ""}
                  </td>
                  <td>
                    <bdi dir="ltr">{x.phone ?? ""}</bdi>
                  </td>
                  <td>{[x.arrival_time, x.arrival_note].filter(Boolean).join(" · ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">אין ספקים באירוע</p>
        )}
      </section>
      {notes.length > 0 && (
        <section className="cp-sec">
          <h2>📝 הערות פנימיות</h2>
          {notes.map((n, i) => (
            <p key={i} className="cp-req">
              {n}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}

function CouplePrint({ id }: { id: string }) {
  const { db, can, ready } = useStore();
  const lead = db.leads.find((l) => l.id === id);
  const plan = db.event_plans.find((p) => p.id === id) ?? { id };
  const v = lead ? forStaffPreview(clientView({ lead, plan, db }), can("prices")) : null;
  const nothing = !!v && !Object.values(v.sections).some(Boolean); // לא נבחר מה הזוג רואה: אין מה להדפיס
  useEffect(() => {
    if (!v || nothing || new URLSearchParams(window.location.search).get("auto") !== "1") return;
    const t = setTimeout(() => window.print(), 600);
    return () => clearTimeout(t);
  }, [!!v]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return <div className="empty">טוען…</div>;
  if (!lead || !v) return <div className="empty">האירוע לא נמצא. <Link className="link" href="/events">לאירועים</Link></div>;
  if (nothing)
    return (
      <>
      <BackBar parent={`/events/view?id=${encodeURIComponent(id)}`} parentLabel="כרטיס האירוע" title={`PDF ללקוח: ${lead.name}`} section="אירועים" />
      <div className="card empty print-empty" data-testid="print-empty">
        <h2>אין עדיין מה להדפיס</h2>
        <p className="muted">הדף של הזוג ריק: עוד לא נבחר מה הם רואים.</p>
        <Link className="btn pri" href={`/events/view?id=${encodeURIComponent(id)}#portal`}>
          לבחור מה מוצג ←
        </Link>
      </div>
      </>
    );
  const s = v.sections;
  return (
    <div className="client-print">
      <BackBar parent={`/events/view?id=${encodeURIComponent(id)}`} parentLabel="כרטיס האירוע" title={`PDF ללקוח: ${v.event.name}`} section="אירועים" />
      <div className="cp-bar no-print">
        <button className="btn pri" onClick={() => window.print()}>
          🖨️ הדפסה / שמירה כ-PDF
        </button>
        <small className="muted">מה שהזוג רואה בדף שלו, לפי מה שמוצג לו בלשונית &quot;קישור ללקוח&quot;</small>
      </div>
      <header className="cp-head">
        <div className="cp-biz">{v.business}</div>
        <h1>
          {v.event.type}: {v.event.name}
        </h1>
        <div className="cp-sub">
          {[v.event.date ? shortDate(v.event.date) : "", v.event.venue, v.event.guests ? `${v.event.guests} אורחים` : ""].filter(Boolean).join(" · ")}
        </div>
      </header>

      {s.tasks && v.tasks && v.tasks.gantt.length > 0 && (
        <section className="cp-sec">
          <h2>✅ המשימות שלכם · מתעדכן מתיק האירוע</h2>
          <ul className="cp-steps">
            {v.tasks.gantt.map((x, i) => (
              <li key={i} className={x.status === "done" ? "done" : ""}>
                {x.status === "done" ? "✓" : x.status === "none" ? "•" : "○"} {x.title}
                {x.due ? ` · עד ${shortDate(x.due)}` : x.dueText ? ` · ${x.dueText}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.timeline && v.timeline && v.timeline.length > 0 && (
        <section className="cp-sec">
          <h2>🕒 לו״ז הערב</h2>
          <table className="cp-tbl">
            <tbody>
              {v.timeline.map((t, i) => (
                <tr key={i}>
                  <td className="cp-time">{t.time}</td>
                  <td>{t.title}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {s.suppliers && v.suppliers && v.suppliers.length > 0 && (
        <section className="cp-sec">
          <h2>🤝 הספקים</h2>
          {v.suppliers.map((g) => (
            <div key={g.category} className="cp-supgroup">
              <b>
                {g.icon} {g.category}
              </b>
              {g.items.map((x) => (
                <div key={x.name} className="cp-sup">
                  <span>
                    {x.name}
                    {x.closed ? " ✓" : ""}
                    {x.price ? <span className="cp-tag">{x.price}</span> : null}
                  </span>
                  {x.includes && <small>כולל: {x.includes}</small>}
                  {x.instagram && <small dir="ltr">instagram.com/{x.instagram}</small>}
                </div>
              ))}
            </div>
          ))}
        </section>
      )}

      {s.payments && v.payments && (
        <section className="cp-sec">
          <h2>💳 התשלומים</h2>
          <table className="cp-tbl">
            <thead>
              <tr>
                <th>שירות</th>
                <th>ספק</th>
                <th>מחיר</th>
                <th>פרטי תשלום</th>
              </tr>
            </thead>
            <tbody>
              {v.payments.items.map((i, k) => (
                <tr key={k}>
                  <td>{i.service}</td>
                  <td>{i.supplier ?? ""}</td>
                  <td>{nis(i.price)}</td>
                  <td className="cp-pay">
                    {i.deposit !== undefined
                      ? [`מקדמה ${nis(i.deposit)}`, `נותר ${nis(i.remaining ?? 0)}`, i.due ? `עד ${shortDate(i.due)}` : "", i.method ? PAY_METHODS[i.method as PayMethod] ?? "" : ""].filter(Boolean).join(" · ")
                      : ""}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>
                  <b>סה״כ</b>
                  {v.payments.vat_included && <small> ({VAT_NOTE})</small>}
                </td>
                <td>
                  <b>{nis(v.payments.total)}</b>
                </td>
                <td>{v.payments.paid !== undefined ? `שולם ${nis(v.payments.paid)} · נותר ${nis(v.payments.balance ?? 0)}` : ""}</td>
              </tr>
            </tfoot>
          </table>
          {v.payments.plan.length > 0 && (
            <ul className="cp-plan">
              {v.payments.plan.map((p, k) => (
                <li key={k}>
                  {p.paid ? "✓" : "○"} {p.name}
                  {p.amount !== undefined ? ` · ${nis(p.amount)}` : ""}
                  {p.due ? ` · עד ${shortDate(p.due)}` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {s.details && v.details && (v.details.venue || v.details.arrival || v.details.guests || v.details.day_contact || v.details.requests) && (
        <section className="cp-sec">
          <h2>📍 פרטי האירוע ומה שסיכמנו</h2>
          <dl className="cp-dl">
            {v.details.venue && (
              <>
                <dt>מקום</dt>
                <dd>{v.details.venue}</dd>
              </>
            )}
            {v.details.arrival && (
              <>
                <dt>הגעה</dt>
                <dd>{v.details.arrival}</dd>
              </>
            )}
            {v.details.guests ? (
              <>
                <dt>אורחים</dt>
                <dd>{v.details.guests}</dd>
              </>
            ) : null}
            {v.details.day_contact && (
              <>
                <dt>איש קשר ביום האירוע</dt>
                <dd>{v.details.day_contact}</dd>
              </>
            )}
          </dl>
          {v.details.requests && <p className="cp-req">{v.details.requests}</p>}
        </section>
      )}

      <footer className="cp-foot">
        <span>{v.contact.name}</span>
        {v.contact.phone ? (
          <>
            <span aria-hidden="true">·</span>
            <bdi dir="ltr">{v.contact.phone}</bdi>
          </>
        ) : null}
      </footer>
    </div>
  );
}
