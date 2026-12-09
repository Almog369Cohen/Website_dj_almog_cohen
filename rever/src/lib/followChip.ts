/**
 * עמודת "📅 פולואפ": הטקסט בתא ובכפתור השמירה, ולוח החודש בחלון. שעון מקומי (ישראל). בלי React
 */
const DL = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const pad = (n: number) => String(n).padStart(2, "0");
const sod = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const dayDiff = (d: Date, now: Date) => Math.round((+sod(d) - +sod(now)) / 86400000);

/** "מחר 10:00" / "יום ה׳ 16:30" (השבוע) / "11.12 12:00"; באיחור (לפני היום): "באיחור · אתמול 10:00" */
export function fuChip(iso: string | undefined, now = new Date()): { text: string; late: boolean } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(+d)) return null;
  const diff = dayDiff(d, now);
  const day = diff === 0 ? "היום" : diff === 1 ? "מחר" : diff === -1 ? "אתמול" : diff > 1 && diff < 7 ? `יום ${DL[d.getDay()]}` : `${d.getDate()}.${d.getMonth() + 1}`;
  const late = diff < 0;
  return { text: `${late ? "באיחור · " : ""}${day} ${hm(d)}`, late };
}
/** כפתור השמירה: "יום ו׳ 11.12 12:00" */
export const fuFull = (d: Date) => `יום ${DL[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1} ${hm(d)}`;
/** בעוד n ימים, 10:00 */
export function quickAt(days: number, now = new Date(), hour = 10): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour, 0, 0, 0);
}
/** יום + "HH:MM" → תאריך מקומי */
export function atTime(day: Date, t: string): Date {
  const [h, m] = (/^(\d{1,2}):(\d{2})$/.exec(t) ?? [, "10", "00"]).slice(1).map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}
export const TIME_CHIPS = ["10:00", "12:00", "16:00", "19:00"] as const;
export const DAY_HEADS = DL;
/** לוח חודש: שבועות של 7 (ראשון → שבת), null = משבצת ריקה */
export function monthGrid(year: number, month: number): (Date | null)[][] {
  const first = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => new Date(year, month, i + 1))];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
export const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
