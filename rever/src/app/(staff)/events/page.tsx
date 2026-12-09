"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { DateSuggest } from "@/components/DateSuggest";
import { shortDate } from "@/lib/format";
import { checkItems, daysUntil, eventProgress, planOf } from "@/lib/events";

export default function EventsPage() {
  const { db, me } = useStore();
  const router = useRouter();
  const [past, setPast] = useState(false);

  const all = db.leads.filter((l) => l.status === "won" && l.event_date);
  const pastCount = all.filter((l) => daysUntil(l.event_date)! < 0).length;
  // אירועים שעברו: "תיקייה" נפרדת וסגורה כברירת מחדל. לא ארכיון: הדף של הזוג נשאר פעיל (כולל "אחרי האירוע")
  const events = all
    .map((l) => {
      const v = planOf(db, l);
      const days = daysUntil(l.event_date)!;
      return { l, v, r: eventProgress(v, days), days };
    })
    .filter((e) => (past ? e.days < 0 : e.days >= 0))
    .sort((a, b) => (past ? b.days - a.days : a.days - b.days));

  // מנהל: כמה אירועים שנסגרו עוד בלי תיק במערכת (רובם בדרייב) → לייבוא
  const noPlan = db.leads.filter((l) => l.status === "won" && !db.event_plans.some((p) => p.id === l.id)).length;
  // לקוח סגור בלי תאריך: לא נעלם (לא ביומן ולא ברשימה לפי תאריך), אלא מקטע משלו
  const noDate = db.leads.filter((l) => l.status === "won" && !l.event_date);

  return (
    <>
      <div className="top">
        <div>
          <h1>אירועים</h1>
          <div className="sub">כל אירוע שנסגר מקבל כרטיס אירוע: לו"ז, ספקים וצ'קליסט הכנה</div>
        </div>
        <span className="seg ml">
          <button className={!past ? "on" : ""} onClick={() => setPast(false)}>
            קרובים
          </button>
          <button className={past ? "on" : ""} onClick={() => setPast(true)}>
            📁 עברו ({pastCount})
          </button>
        </span>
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
      {events.length === 0 && (
        <div className="card empty">
          {past ? "אין אירועים שעברו" : "אין אירועים קרובים. ליד שמסומן \"נסגר\" עם תאריך יופיע כאן."}{" "}
          {!past && (
            <Link className="link" href="/leads?pipe=quote">
              ללידים בהצעת מחיר ←
            </Link>
          )}
        </div>
      )}
      <div className="evlist">
        {events.map(({ l, v, r, days }) => {
          const missing = checkItems(v).filter((c) => !c.done && c.section === (r.phase === "after" ? "after" : "before")).slice(0, 3); // לפי הסדר שנקבע בכרטיס
          const pct = r.pct ?? 0;
          const urgent = !past && days <= 14 && pct < 100;
          return (
            <button key={l.id} className="card evcard" onClick={() => router.push(`/events/view?id=${l.id}`)}>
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
                    {" · "}לו"ז: {v.timeline.length ? `${v.timeline.length} שורות` : "אין"} · ספקים: {v.suppliers.filter((s) => s.confirmed).length}/{v.suppliers.length}
                  </div>
                </>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}
