"use client";
import { QUICK_DAYS, applyQuick, quickOn } from "@/lib/dateChips";

/**
 * "היום / מחר / בעוד שבוע" ליד שדה תאריך (src/lib/dateChips.ts). value / onChange = הערך של השדה עצמו:
 * date = "YYYY-MM-DD", datetime = "YYYY-MM-DDTHH:MM" (השעה נשארת). במגע: 44px.
 */
export function DateChips({ value, onChange, kind = "date", label = "תאריך מהיר" }: { value: string; onChange(v: string): void; kind?: "date" | "datetime"; label?: string }) {
  return (
    <span className="date-chips" role="group" aria-label={label} data-testid="date-chips">
      {QUICK_DAYS.map((q) => {
        const on = quickOn(value, q.days);
        return (
          <button key={q.id} type="button" className={"chip" + (on ? " on" : "")} aria-pressed={on} onClick={() => onChange(applyQuick(value, q.days, kind))}>
            {q.label}
          </button>
        );
      })}
    </span>
  );
}
