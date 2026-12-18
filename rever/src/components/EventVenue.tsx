"use client";
import Link from "next/link";
import { useStore } from "@/lib/store";
import { eventVenue, venueRows } from "@/lib/eventVenue";
import type { PlanView } from "@/lib/events";
import type { Lead } from "@/lib/types";

/** "🏛️ האולם" בכרטיס האירוע: פרטי האולם מהקטלוג (קריאה בלבד, עריכה בקטלוג הספקים) */
export function EventVenue({ l, v, prices }: { l: Lead; v: PlanView; prices: boolean }) {
  const { db } = useStore();
  const hit = eventVenue(l, v.suppliers, db.suppliers);
  if (!hit) return (
    <div className="muted ev-venue-empty">
      אין אולם מהקטלוג באירוע. בוחרים אולם ב"קטלוג ספקים" למטה ולוחצים "נסגר", והפרטים שלו יופיעו כאן.
    </div>
  );
  const rows = venueRows(hit.venue, l, prices);
  return (
    <div className="ev-venue">
      <div className="ev-venue-head">
        <b>{hit.venue.name}</b>
        {hit.by === "name" && <span className="muted"> · לפי שם המקום בליד</span>}
        <Link className="link r" href="/suppliers">לעריכה בקטלוג</Link>
      </div>
      {rows.length ? (
        <dl className="ev-venue-rows">
          {rows.map((r) => (
            <div key={r.label} className={r.warn ? "warn" : undefined}>
              <dt>{r.label}</dt>
              <dd>{r.link ? <a className="link" href={r.value} target="_blank" rel="noopener noreferrer">פתיחה</a> : r.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="muted">אין עוד פרטים על האולם בקטלוג.</div>
      )}
    </div>
  );
}
