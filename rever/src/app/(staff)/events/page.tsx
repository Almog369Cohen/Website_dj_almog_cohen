"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useState } from "react";
import { useDocTitle } from "@/components/BackBar";
import { urlParam, useListRestore, useUrlWriter } from "@/lib/nav";
import { useStore } from "@/lib/store";
import { DateSuggest } from "@/components/DateSuggest";
import { shortDate } from "@/lib/format";
import { checkItems, daysUntil, eventProgress, planOf } from "@/lib/events";
import { byMonth, matchEvent, weekendConflicts } from "@/lib/eventList";
import { nextUp } from "@/lib/cardSummary";
import { useNarrow } from "@/components/SectionJump";
import { todayYmd } from "@/lib/format";
import { NewEventButton } from "@/components/NewEvent";
import { AddDocumentButton } from "@/components/AddDocument";
import { HELP, HelpTip } from "@/components/Onboarding";

export default function EventsPage() {
  const { db, me, can, ready } = useStore();
  const router = useRouter();
  const [past, setPastState] = useState(false);
  const [q, setQ] = useState("");
  // הלשונית (קרובים / עברו) והחיפוש בכתובת: "אחורה" מכרטיס אירוע מחזיר לאותה לשונית, גלילה ושורה
  const replaceUrl = useCallback((h: string) => router.replace(h, { scroll: false }), [router]);
  const writeUrl = useUrlWriter(replaceUrl);
  const writeQ = useUrlWriter(replaceUrl, 300);
  useEffect(() => {
    if (urlParam("tab") === "past") setPastState(true);
    setQ(urlParam("q") ?? "");
  }, []);
  const setPast = (v: boolean) => (setPastState(v), writeUrl({ tab: v ? "past" : null }));
  const onQ = (v: string) => (setQ(v), writeQ({ q: v.trim() || null }));
  useListRestore("/events", ready);
  useDocTitle(past ? "אירועים שעברו" : "אירועים");
  const wide = useNarrow(1279) === false; // מחשב רחב: טבלה צפופה במקום כרטיסים
  const today = todayYmd();

  const all = db.leads.filter((l) => l.status === "won" && l.event_date);
  const pastCount = all.filter((l) => daysUntil(l.event_date)! < 0).length;
  // אירועים שעברו: "תיקייה" נפרדת וסגורה כברירת מחדל. לא ארכיון: הדף של הזוג נשאר פעיל (כולל "אחרי האירוע")
  const events = all
    .map((l) => {
      const v = planOf(db, l);
      const days = daysUntil(l.event_date)!;
      return { l, v, r: eventProgress(v, days), days };
    })
    .filter((e) => (past ? e.days < 0 : e.days >= 0) && matchEvent(e.l, q)) // 16.12 (ספיר): חיפוש גם בקרובים
    .sort((a, b) => (past ? b.days - a.days : a.days - b.days));

  // מנהל: כמה אירועים שנסגרו עוד בלי תיק במערכת (רובם בדרייב) → לייבוא
  const noPlan = db.leads.filter((l) => l.status === "won" && !db.event_plans.some((p) => p.id === l.id)).length;
  // לקוח סגור בלי תאריך: לא נעלם (לא ביומן ולא ברשימה לפי תאריך), אלא מקטע משלו
  const noDate = db.leads.filter((l) => l.status === "won" && !l.event_date);
  // שני אירועים באותו סוף שבוע (חמישי–שבת): תג, כדי לא לגלות את זה ברגע האחרון
  const clash = weekendConflicts(all.filter((l) => daysUntil(l.event_date)! >= 0));
  const months = byMonth(events, (e) => e.l.event_date!);
  const member = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const clashTag = (id: string) => {
    const c = clash.get(id);
    if (!c || past) return null;
    return (
      <span className="tag ev-clash" data-testid="ev-clash" title="עוד אירוע באותו סוף שבוע (חמישי–שבת)">
        ⚠ {c.sameDay ? "עוד אירוע באותו יום" : c.others === 1 ? "עוד אירוע בסוף השבוע" : `עוד ${c.others} אירועים בסוף השבוע`}
      </span>
    );
  };

  return (
    <>
      <div className="top">
        <div>
          <h1>אירועים</h1><HelpTip text={HELP.events} />
          <div className="sub">כל אירוע שנסגר מקבל כרטיס אירוע: לו״ז, ספקים וצ'קליסט הכנה</div>
        </div>
        <span className="seg ml">
          <button className={!past ? "on" : ""} onClick={() => setPast(false)}>
            קרובים
          </button>
          <button className={past ? "on" : ""} onClick={() => setPast(true)}>
            📁 עברו ({pastCount})
          </button>
        </span>
        {can("portal") && (
          <Link className="btn" href="/events/links" data-testid="ev-links-btn">
            🔗 לינקים לזוגות
          </Link>
        )}
        <AddDocumentButton />
        <NewEventButton />
      </div>
      {me?.role === "admin" && noPlan > 0 && (
        <div className="banner ev-noplan" data-testid="ev-noplan">
          📂 {noPlan === 1 ? "אירוע אחד" : `${noPlan} אירועים`} בלי תיק במערכת ·{" "}
          <Link className="link" href="/settings#events-import">
            לייבוא
          </Link>
        </div>
      )}
      {noDate.length > 0 && (
        <div className="card nodate" style={{ marginBottom: 14 }}>
          <h2>⏳ ממתינים לתאריך ({noDate.length})</h2>
          <p className="muted" style={{ fontSize: 13.5, marginBottom: 6 }}>אירועים סגורים שעוד לא נקבע להם תאריך. עד שיהיה תאריך הם לא מופיעים ביומן.</p>
          {noDate.map((l) => (
            <div key={l.id} className="row" style={{ justifyContent: "space-between", padding: "6px 0", borderTop: "1px solid var(--line2)" }}>
              <span className="row" style={{ gap: 8 }}>
                <b>{l.name}</b>
                <span className="tag nodate-tag">⏳ אין תאריך</span>
                <DateSuggest l={l} />
              </span>
              <button className="btn sm" onClick={() => router.push(`/events/view?id=${encodeURIComponent(l.id)}`)}>
                לכרטיס ולקביעת תאריך
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="ev-search-w">
        <input className="ev-search" type="search" aria-label={past ? "חיפוש באירועים שעברו" : "חיפוש באירועים"} placeholder={past ? "🔍 חיפוש באירועים שעברו: שם, מקום, טלפון" : "🔍 חיפוש זוג: שם, מקום, טלפון"} value={q} onChange={(e) => onQ(e.target.value)} />
      </div>
      {events.length === 0 && (
        <div className="card empty">
          {q ? "לא נמצאו אירועים" : past ? "אין אירועים שעברו" : "אין אירועים קרובים. ליד שמסומן \"נסגר\" עם תאריך יופיע כאן."}{" "}
          {!past && (
            <Link className="link" href="/leads?pipe=quote">
              ללידים בהצעת מחיר ←
            </Link>
          )}
        </div>
      )}
      {wide && events.length > 0 ? (
        <table className="tbl ev-tbl" data-testid="ev-table">
          <thead>
            <tr>
              <th>תאריך</th>
              <th>זוג</th>
              <th>מקום</th>
              <th>{past ? "עבר" : "בעוד"}</th>
              <th>מוכנות</th>
              <th>ספקים</th>
              <th>הפעולה הבאה</th>
              <th>אחראי</th>
            </tr>
          </thead>
          {months.map((m) => (
            <tbody key={m.key}>
              <tr className="ev-month-r">
                <th colSpan={8} scope="colgroup">
                  {m.label} <span className="ev-cnt">{m.items.length}</span>
                </th>
              </tr>
              {m.items.map(({ l, v, r, days }) => {
                const n = nextUp(db.tasks, l, today);
                const pct = r.pct ?? 0;
                return (
                  <tr key={l.id} data-row-id={l.id} tabIndex={-1} className="ev-tr" onClick={() => router.push(`/events/view?id=${l.id}`)}>
                    <td className="ev-td-date">{shortDate(l.event_date)}</td>
                    <td>
                      <Link href={`/events/view?id=${l.id}`} onClick={(e) => e.stopPropagation()}>
                        <b>{l.name}</b>
                      </Link>
                      {clashTag(l.id)}
                    </td>
                    <td className="muted">{l.venue ?? ""}</td>
                    <td>{past ? `לפני ${-days} ימים` : days === 0 ? "היום!" : `${days} ימים`}</td>
                    <td>
                      {r.phase === "empty" ? (
                        <small className="muted" data-testid="ev-empty">
                          {l.event_file_url ? "📂 תיק בדרייב · עוד לא יובא" : "עוד לא התחלנו"}
                        </small>
                      ) : (
                        <span className="ev-td-pct">
                          <span className="progress" aria-hidden="true">
                            <span style={{ width: `${pct}%`, background: pct === 100 ? "var(--green)" : pct >= 50 ? "var(--gold)" : "var(--orange)" }} />
                          </span>
                          <span data-testid="ev-progress">{r.phase === "after" ? r.label : `${r.short} · ${r.done}/${r.total}`}</span>
                        </span>
                      )}
                    </td>
                    <td>
                      {v.suppliers.filter((x) => x.confirmed).length}/{v.suppliers.length}
                    </td>
                    <td className={"ev-td-next" + (n && n.late ? " late" : "")}>{n ? (n.kind === "task" ? n.task.title : n.note || "פולואפ") : <span className="muted">—</span>}</td>
                    <td>{member(l.assigned_to) ?? <span className="muted">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      ) : (
        <div className="evlist">
          {months.map((m) => (
            <Fragment key={m.key}>
              <h2 className="ev-month">
                {m.label} <span className="ev-cnt">{m.items.length}</span>
              </h2>
            {m.items.map(({ l, v, r, days }) => {
              const missing = checkItems(v).filter((c) => !c.done && c.section === (r.phase === "after" ? "after" : "before")).slice(0, 3); // לפי הסדר שנקבע בכרטיס
              const pct = r.pct ?? 0;
              const urgent = !past && days <= 14 && pct < 100;
              return (
                <button key={l.id} data-row-id={l.id} className="card evcard" onClick={() => router.push(`/events/view?id=${l.id}`)}>
                  <div className="row" style={{ alignItems: "flex-start" }}>
                    <div className="evdate">
                      <b>{new Date(l.event_date + "T00:00:00").getDate()}</b>
                      <small>{shortDate(l.event_date).slice(3)}</small>
                    </div>
                    <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>
                      <b style={{ fontSize: 17 }}>{l.name}</b>
                      <div className="muted" style={{ fontSize: 13.5 }}>
                        {l.event_type}
                        {l.venue ? ` · ${l.venue}` : ""}
                        {l.guests ? ` · ${l.guests} איש` : ""}
                      </div>
                    </div>
                    {clashTag(l.id)}
                    <span className={"tag " + (past ? "t-gray" : urgent ? "t-red" : "t-gold")}>{past ? "עבר" : days === 0 ? "היום!" : `בעוד ${days} ימים`}</span>
                  </div>
                  {r.phase === "empty" ? (
                    <div className="muted ev-empty-line" data-testid="ev-empty">
                      {l.event_file_url ? "📂 תיק בדרייב · עוד לא יובא" : "עוד לא התחלנו"}
                    </div>
                  ) : (
                    <>
                      <div className="row" style={{ marginTop: 12, gap: 10 }}>
                        <div className="progress" style={{ flex: 1, width: "auto" }} aria-hidden="true">
                          <span style={{ width: `${pct}%`, background: pct === 100 ? "var(--green)" : pct >= 50 ? "var(--gold)" : "var(--orange)" }} />
                        </div>
                        <b style={{ fontSize: 13.5 }} data-testid="ev-progress">{r.phase === "after" ? r.label : `${r.short} · ${r.done}/${r.total}`}</b>
                      </div>
                      <div className="muted" style={{ fontSize: 13, marginTop: 8, textAlign: "right" }}>
                        {pct === 100 ? "✓ הכל מוכן" : "חסר: " + missing.map((c) => c.label).join(" · ")}
                        {" · "}לו״ז: {v.timeline.length ? `${v.timeline.length} שורות` : "אין"} · ספקים: {v.suppliers.filter((s) => s.confirmed).length}/{v.suppliers.length}
                      </div>
                    </>
                  )}
                </button>
              );
            })}
            </Fragment>
          ))}
        </div>
      )}
    </>
  );
}
