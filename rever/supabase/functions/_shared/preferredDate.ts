/**
 * "תאריך מועדף" (טקסט חופשי מהשאלון / מהשיחה) → טווח משוער. טהור, לתצוגה / מיון / סינון בלבד:
 * לא נכתב אוטומטית ל-event_date ולא לגוגל. הטקסט המקורי נשמר תמיד.
 *
 *   "12/8/27", "12.8.2027", "2027-08-12"           → day
 *   "08/2027", "אוגוסט 27", "באוג׳", "אוגוסט"       → month (בלי שנה: המופע הבא אחרי תאריך הפניה)
 *   "ספטמבר-אוקטובר 2027", "יולי או אוגוסט", 2 תאריכים → range
 *   "קיץ 2027" (יוני–אוגוסט), סתיו (ספט–נוב), חורף (דצמ–פבר), אביב (מרץ–מאי) → season
 *   "2027"                                           → year
 *   כל השאר                                          → unknown
 */
export type Precision = "day" | "month" | "range" | "season" | "year" | "unknown";
export interface Preferred {
  /** YYYY-MM-DD (כולל) או null */
  from: string | null;
  to: string | null;
  precision: Precision;
  raw: string;
}

const MONTHS: [RegExp, number][] = [
  [/ינו(?:אר)?/, 1], [/פבר(?:ואר)?/, 2], [/מר[צץס]/, 3], [/אפר(?:יל)?/, 4], [/מאי/, 5], [/יונ(?:י)?/, 6],
  [/יול(?:י)?/, 7], [/אוג(?:וסט)?/, 8], [/ספט(?:מבר)?/, 9], [/אוק(?:טובר)?/, 10], [/נוב(?:מבר)?/, 11], [/דצמ(?:בר)?/, 12],
];
const SEASONS: [RegExp, number, number][] = [[/קיץ/, 6, 8], [/סתיו/, 9, 11], [/חורף/, 12, 2], [/אביב/, 3, 5]];
export const SHORT_MONTH = ["ינו׳", "פבר׳", "מרץ", "אפר׳", "מאי", "יוני", "יולי", "אוג׳", "ספט׳", "אוק׳", "נוב׳", "דצמ׳"];
const SEASON_NAME: Record<string, string> = { "6": "קיץ", "9": "סתיו", "12": "חורף", "3": "אביב" };

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const year = (s: string) => (s.length === 2 ? 2000 + +s : +s);
const validDay = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m) && y >= 2000 && y <= 2100;

/** תאריך הפניה → [שנה, חודש] (בלי: היום) */
function base(inquiry?: string | null, now = new Date()): [number, number] {
  const m = /^(\d{4})-(\d{2})/.exec(String(inquiry ?? ""));
  return m ? [+m[1], +m[2]] : [now.getFullYear(), now.getMonth() + 1];
}
/** חודש בלי שנה: המופע הבא מתאריך הפניה (אותו חודש = אותה שנה) */
const nextYear = (month: number, [by, bm]: [number, number]) => (month >= bm ? by : by + 1);

export function parsePreferred(text: unknown, inquiryDate?: string | null, now = new Date()): Preferred {
  const raw = String(text ?? "").trim();
  const out = (from: string | null, to: string | null, precision: Precision): Preferred => ({ from, to, precision, raw });
  if (!raw) return out(null, null, "unknown");
  const s = raw.replace(/[׳']/g, "").replace(/\s+/g, " ");
  const b = base(inquiryDate, now);

  // תאריכים מלאים (יום / חודש / שנה, או ISO). שניים או יותר = טווח
  const days: string[] = [];
  for (const m of s.matchAll(/(\d{4})-(\d{1,2})-(\d{1,2})/g)) if (validDay(+m[1], +m[2], +m[3])) days.push(iso(+m[1], +m[2], +m[3]));
  for (const m of s.matchAll(/(?<![\d./])(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})(?![\d./])/g)) {
    const y = year(m[3]);
    if (validDay(y, +m[2], +m[1])) days.push(iso(y, +m[2], +m[1]));
  }
  // יום / חודש בלי שנה ("15/8"): המופע הבא
  if (!days.length)
    for (const m of s.matchAll(/(?<![\d./])(\d{1,2})[./](\d{1,2})(?![\d./])/g)) {
      const mo = +m[2], d = +m[1];
      if (mo < 1 || mo > 12) continue;
      const y = nextYear(mo, b);
      if (validDay(y, mo, d)) days.push(iso(y, mo, d));
    }
  if (days.length) {
    const sorted = [...new Set(days)].sort();
    return out(sorted[0], sorted[sorted.length - 1], sorted.length > 1 ? "range" : "day");
  }

  // חודש / שנה מספריים: "08/2027", "8.27"? (רק עם שנה של 4 ספרות, כדי לא להתבלבל עם יום / חודש)
  const my = /(?<![\d./])(\d{1,2})[./](\d{4})(?![\d./])/.exec(s);
  if (my && +my[1] >= 1 && +my[1] <= 12) {
    const y = +my[2], mo = +my[1];
    return out(iso(y, mo, 1), iso(y, mo, lastDay(y, mo)), "month");
  }

  const yearM = /(?<!\d)(20\d{2})(?!\d)/.exec(s) ?? /(?:^|[\s-])(2\d)(?!\d)/.exec(s);
  const yr = yearM ? year(yearM[1]) : null;

  // חודשים בשם (לפי סדר הופעה)
  const found: { at: number; m: number }[] = [];
  for (const [re, m] of MONTHS) {
    const g = new RegExp(re.source, "g");
    for (const x of s.matchAll(g)) found.push({ at: x.index ?? 0, m });
  }
  found.sort((a, b) => a.at - b.at);
  if (found.length) {
    const first = found[0].m, last = found[found.length - 1].m;
    const y1 = yr ?? nextYear(first, b);
    // טווח שחוצה שנה ("דצמבר-ינואר"): החודש השני בשנה שאחרי
    const y2 = last < first ? y1 + 1 : y1;
    return out(iso(y1, first, 1), iso(y2, last, lastDay(y2, last)), found.length > 1 && (first !== last || y1 !== y2) ? "range" : "month");
  }

  // עונות
  for (const [re, a, z] of SEASONS) {
    if (!re.test(s)) continue;
    // עם שנה: העונה בשנה הזו (חורף 2027 = דצמבר 2026 – פברואר 2027, רוב החודשים ב-2027).
    // בלי שנה: העונה הקרובה שעוד לא נגמרה מתאריך הפניה
    const wraps = z < a;
    let y1: number;
    if (yr !== null) y1 = wraps ? yr - 1 : yr;
    else {
      const endKey = (y: number) => (wraps ? y + 1 : y) * 12 + z;
      const now0 = b[0] * 12 + b[1];
      y1 = endKey(b[0] - 1) >= now0 ? b[0] - 1 : endKey(b[0]) >= now0 ? b[0] : b[0] + 1;
    }
    const y2 = z < a ? y1 + 1 : y1;
    return out(iso(y1, a, 1), iso(y2, z, lastDay(y2, z)), "season");
  }

  if (yr !== null && /^\D*(20)?\d{2}\D*$/.test(s)) return out(iso(yr, 1, 1), iso(yr, 12, 31), "year");
  return out(null, null, "unknown");
}

const yy = (d: string) => d.slice(2, 4);
/** תצוגה קצרה: "12.8.27" / "אוג׳ 27" / "ספט׳–אוק׳ 27" / "קיץ 27" / "2027" / הטקסט עצמו */
export function preferredLabel(p: Preferred): string {
  if (!p.from || !p.to) return p.raw;
  const [y1, m1, d1] = p.from.split("-").map(Number);
  const [y2, m2] = p.to.split("-").map(Number);
  if (p.precision === "day") return `${d1}.${m1}.${yy(p.from)}`;
  if (p.precision === "month") return `${SHORT_MONTH[m1 - 1]} ${yy(p.from)}`;
  if (p.precision === "season") return `${SEASON_NAME[String(m1)] ?? ""} ${yy(p.from)}`.trim();
  if (p.precision === "year") return String(y1);
  if (p.from.slice(0, 7) === p.to.slice(0, 7)) return `${d1}–${+p.to.slice(8)}.${m1}.${yy(p.from)}`;
  return `${SHORT_MONTH[m1 - 1]}${y1 !== y2 ? " " + yy(p.from) : ""}–${SHORT_MONTH[m2 - 1]} ${yy(p.to)}`;
}

/** ms (UTC חצות) לטווח; NaN אם אין */
export const rangeMs = (p: Preferred): [number, number] => [p.from ? Date.parse(p.from + "T00:00:00Z") : NaN, p.to ? Date.parse(p.to + "T00:00:00Z") : NaN];
/** התאריך המשוער כבר עבר (הסוף לפני היום) */
export const preferredPast = (p: Preferred, now = new Date()) => !!p.to && p.to < iso(now.getFullYear(), now.getMonth() + 1, now.getDate());

/** אמצע טווח מוזמנים ("בין 100-200" → 150, "עד 100" → 100, "300+" → 300). להצעה בלבד */
export function guestsMid(text?: string | null): number | null {
  const n = String(text ?? "").match(/\d+/g)?.map(Number).filter((x) => x > 0 && x < 5000) ?? [];
  if (!n.length) return null;
  return n.length >= 2 ? Math.round((n[0] + n[1]) / 2) : n[0];
}
