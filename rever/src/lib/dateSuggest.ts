/**
 * אירוע שנסגר בלי תאריך: הצעות לתאריך ("נראה כמו 14.03.27 · לאשר"). אף פעם לא נכתב לבד — רק בלחיצה.
 * מקורות: "תאריך מועדף" (parsePreferred של dev1, רק כשהוא ברמת יום) + פריט חתונה ידני ביומן Google עם שם תואם.
 */
import { parsePreferred } from "./preferredDate";
import { isManualWedding } from "./agenda";
import { sameWedding } from "../../supabase/functions/_shared/calCats";
import type { CalendarItem, Lead } from "./types";

export interface DateSuggestion { date: string; why: string; source: "preferred" | "google" }

const ilDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(iso));
export const dmy = (ymd: string) => `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(2, 4)}`;

export function dateSuggestions(l: Pick<Lead, "event_date" | "preferred_date" | "inquiry_at" | "name">, calendar: Pick<CalendarItem, "source" | "kind" | "title" | "start">[], now = new Date()): DateSuggestion[] {
  if (l.event_date) return [];
  const out: DateSuggestion[] = [];
  const today = ilDay(now.toISOString());
  const p = parsePreferred(l.preferred_date, l.inquiry_at, now);
  if (p.precision === "day" && p.from && p.from >= today) out.push({ date: p.from, why: `תאריך מועדף: "${p.raw.trim()}"`, source: "preferred" });
  for (const c of calendar) {
    if (!c.start || !isManualWedding(c as { source?: string; kind?: string; title?: string }) || !sameWedding(c.title, l.name)) continue;
    const d = ilDay(c.start);
    if (d >= today && !out.some((x) => x.date === d)) out.push({ date: d, why: `ביומן Google: ${c.title}`, source: "google" });
  }
  return out.slice(0, 3);
}
