/** רשימת האירועים: כותרות חודש, התנגשות סוף שבוע, וחיפוש באירועים שעברו. טהור, לבדיקה */
import type { Lead } from "./types";

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
export const monthLabel = (ymd: string) => `${MONTHS[+ymd.slice(5, 7) - 1]} ${ymd.slice(0, 4)}`;

/** קבוצות רצופות לפי חודש, בסדר שהרשימה כבר ממוינת בו */
export function byMonth<T>(list: T[], date: (x: T) => string): { key: string; label: string; items: T[] }[] {
  const out: { key: string; label: string; items: T[] }[] = [];
  for (const x of list) {
    const key = date(x).slice(0, 7);
    if (out[out.length - 1]?.key !== key) out.push({ key, label: monthLabel(date(x)), items: [] });
    out[out.length - 1].items.push(x);
  }
  return out;
}

/** סוף שבוע = חמישי–שבת. המפתח: תאריך יום חמישי של אותו סוף שבוע. ימים אחרים: אין */
export function weekendKey(ymd: string): string | null {
  const d = new Date(ymd + "T12:00:00Z");
  const wd = d.getUTCDay(); // 4 חמישי, 5 שישי, 6 שבת
  if (wd < 4) return null;
  d.setUTCDate(d.getUTCDate() - (wd - 4));
  return d.toISOString().slice(0, 10);
}

/** לכל אירוע בסוף שבוע עם עוד אירוע: כמה אחרים, ואם זה אותו יום */
export function weekendConflicts(leads: Pick<Lead, "id" | "event_date">[]): Map<string, { others: number; sameDay: boolean }> {
  const groups = new Map<string, Pick<Lead, "id" | "event_date">[]>();
  for (const l of leads) {
    const k = l.event_date && weekendKey(l.event_date);
    if (k) groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  const out = new Map<string, { others: number; sameDay: boolean }>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    for (const l of g) out.set(l.id, { others: g.length - 1, sameDay: g.some((o) => o.id !== l.id && o.event_date === l.event_date) });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[\s\-–־]/g, "");
/** חיפוש: שם, מקום, טלפון, סוג אירוע. כמה מילים = כל המילים (בכל סדר, בכל שדה); טלפון גם עם רווחים / מקפים */
export function matchEvent(l: Pick<Lead, "name" | "venue" | "phone" | "event_type">, q: string) {
  if (!norm(q)) return true;
  const hay = [l.name, l.venue, l.phone, l.event_type].map((x) => norm(String(x ?? "")));
  if (hay.some((h) => h.includes(norm(q)))) return true; // הביטוי כולו (גם טלפון "050 123 4567")
  const words = q.trim().split(/\s+/).map(norm).filter(Boolean);
  return words.length > 1 && words.every((w) => hay.some((h) => h.includes(w)));
}
