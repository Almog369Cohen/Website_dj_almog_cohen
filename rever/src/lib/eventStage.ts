/**
 * שלב האירוע לפי הימים שנשארו: אילו חלקים בכרטיס פתוחים כברירת מחדל, ו"יום האירוע" (לו"ז לקריאה עם ספקים וטלפונים).
 * טהור (בלי React), כדי שאפשר לבדוק.
 */
import type { Supplier, TimelineItem } from "./types";
import { byTime } from "./events";

export type EventStage = "far" | "mid" | "near" | "day" | "past";
export type FoldId = "timeline" | "suppliers" | "prep" | "tasks" | "guests" | "docs" | "payments" | "portal";

/** אין תאריך / מעל 60 → רחוק · 15–60 → אמצע · 2–14 → קרוב · 0–1 → יום האירוע · עבר → אחרי */
export function eventStage(days: number | null): EventStage {
  if (days === null || days > 60) return "far";
  if (days < 0) return "past";
  if (days <= 1) return "day";
  if (days <= 14) return "near";
  return "mid";
}

const OPEN: Record<EventStage, FoldId[]> = {
  far: ["prep"],
  mid: ["prep", "suppliers"],
  near: ["timeline", "suppliers", "prep"],
  day: [], // כרטיס "יום האירוע" מעל החלקים מחליף אותם
  past: ["prep", "payments"], // "אחרי האירוע" בתוך ההכנה + כסף
};

/** החלקים הפתוחים כברירת מחדל בשלב הזה (מה שפתחת/סגרת בכרטיס הזה נזכר בנפרד) */
export function stageFolds(stage: EventStage): Record<FoldId, boolean> {
  const ids: FoldId[] = ["timeline", "suppliers", "prep", "tasks", "guests", "docs", "payments", "portal"];
  return Object.fromEntries(ids.map((id) => [id, OPEN[stage].includes(id)])) as Record<FoldId, boolean>;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[״"׳']/g, "");

/** "מי" בשורת לו"ז → הספקים של האירוע שמתאימים (לפי שם או תפקיד, בשני הכיוונים) */
export function matchWho(who: string | undefined, suppliers: Supplier[]): Supplier[] {
  const w = norm(who ?? "");
  if (!w) return [];
  return suppliers.filter((s) => {
    const keys = [s.name, s.role, s.category].filter(Boolean).map((x) => norm(x!));
    return keys.some((k) => k.length > 1 && (w.includes(k) || k.includes(w)));
  });
}

const mins = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  if (!Number.isFinite(h)) return NaN;
  return ((h < 6 ? h + 24 : h) * 60) + (m || 0);
};

export interface ShowRow { item: TimelineItem; who: Supplier[] }
/**
 * הלו"ז ביום האירוע: ממוין, עם הספקים לכל שורה, ו-now = האינדקס של השורה הנוכחית (האחרונה שכבר התחילה), או -1 לפני הראשונה.
 * nowHm: "HH:MM" (שעון ישראל). רק כשזה היום עצמו; ביום שלפני — -1.
 */
export function runOfShow(timeline: TimelineItem[], suppliers: Supplier[], nowHm: string | null) {
  const rows: ShowRow[] = [...timeline].filter((t) => t.title || t.time).sort(byTime).map((item) => ({ item, who: matchWho(item.who, suppliers) }));
  let now = -1;
  if (nowHm) {
    const n = mins(nowHm);
    rows.forEach((r, i) => {
      if (mins(r.item.time) <= n) now = i;
    });
  }
  const arrivals = suppliers.filter((s) => s.arrival_time).sort((a, b) => mins(a.arrival_time!) - mins(b.arrival_time!));
  return { rows, now, arrivals };
}
