"use client";
import { useStore } from "@/lib/store";
import { dateSuggestions, dmy } from "@/lib/dateSuggest";
import type { Lead } from "@/lib/types";

/** "נראה כמו 14.03.27 · לאשר": לחיצה אחת כותבת את תאריך האירוע ברבר (עם ביטול). אף פעם לא אוטומטי */
export function DateSuggest({ l }: { l: Lead }) {
  const { db, updateLead, log, toast } = useStore();
  const list = dateSuggestions(l, db.calendar_items);
  if (!list.length) return null;
  return (
    <span className="date-sugg" data-testid="date-sugg">
      {list.map((s) => (
        <button
          key={s.date}
          type="button"
          className="chip date-sugg-b"
          title={s.why}
          onClick={async () => {
            await updateLead(l, { event_date: s.date });
            void log(l.id, "note", `תאריך האירוע נקבע ל-${dmy(s.date)} (${s.why})`);
            toast(`תאריך האירוע: ${dmy(s.date)}`, { undo: () => void updateLead({ ...l, event_date: s.date }, { event_date: undefined }) });
          }}
        >
          נראה כמו {dmy(s.date)} · לאשר
        </button>
      ))}
    </span>
  );
}
