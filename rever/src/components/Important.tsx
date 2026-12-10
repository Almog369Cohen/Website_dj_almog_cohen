"use client";
/**
 * "⭐ חשוב": ליד במצב טיפול "פולו אפ" / "לא זמין" ב-14 הימים מאז (חוק של Rever, lib/leads.ts → followupWatch)
 */
import { useStore } from "@/lib/store";
import { watchMap, type Watch } from "@/lib/leads";
import type { DB, Lead } from "@/lib/types";

// חישוב אחד לכל גרסה של הלידים + הפעולות (לא לכל שורה ברשימה)
let memo: { leads: unknown; acts: unknown; day: number; map: Map<string, Watch> } | null = null;
export function watchOf(db: Pick<DB, "leads" | "activities">): Map<string, Watch> {
  const day = Math.floor(Date.now() / 3600000); // רענון לפחות פעם בשעה (הספירה לאחור)
  if (!memo || memo.leads !== db.leads || memo.acts !== db.activities || memo.day !== day) memo = { leads: db.leads, acts: db.activities, day, map: watchMap(db) };
  return memo.map;
}
export function useWatch(): Map<string, Watch> {
  const { db } = useStore();
  return watchOf(db);
}

export function ImportantBadge({ l, left, icon }: { l: Lead; left?: boolean; icon?: boolean }) {
  const w = useWatch().get(l.id);
  if (!w) return null;
  // ברשימה: אייקון קטן בלבד (לא שובר את השורה)
  if (icon)
    return (
      <span className="imp-ico" role="img" aria-label={`⭐ חשוב · נשארו ${w.left} ימים`} title={`⭐ חשוב: פולואפ / לא זמין · נשארו ${w.left} ימים`}>
        ⭐
      </span>
    );
  return (
    <>
      <span className="tag imp-tag" title={`מצב טיפול פולואפ / לא זמין: נקודה חשובה ל-14 יום (נשארו ${w.left})`}>⭐ חשוב</span>
      {left && <span className="tag imp-left">נשאר {w.left === 1 ? "יום אחד" : `${w.left} ימים`}</span>}
    </>
  );
}
