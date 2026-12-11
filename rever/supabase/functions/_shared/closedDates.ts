/**
 * "תאריכים מאירועים סגורים": גיליון של רבר (קריאה בלבד) → הצעות לתאריך אירוע ללידים שנסגרו (won, לא בארכיון).
 * טהור: זיהוי עמודות (תאריך / טלפון / שם), פענוח תאריכים ישראליים (parseDay: dd/mm/yyyy, dd.mm.yy, מספר סידורי),
 * התאמה: קודם טלפון מנורמל, אחר כך שם מלא מנורמל. כמה התאמות / אף אחת = לא מציעים (לבדיקה ידנית).
 * משותף לשרת (rever-gcal/closedDates.ts) ולמצב הדמו במסך. נבדק ב-tests/closed-dates.test.ts
 */
import { nameTokens, parseDay, phoneKey } from "./leadSheet.ts";

export const CLOSED_SHEET_KEY = "closed_events_sheet";
/** הגיליון של רבר (ממולא מראש במסך) */
export const DEFAULT_CLOSED_SHEET = "https://docs.google.com/spreadsheets/d/1xScDJ2lD5Ae2J50YbVX0nWNhMo-T4PVXDpRN1HMN6hM/edit#gid=1949784332";

/** קישור / מזהה → מזהה הגיליון ו-gid (הלשונית). לא תקין = null */
export function parseSheetLink(raw: unknown): { id: string; gid: number | null } | null {
  const s = String(raw ?? "").trim();
  const id = s.match(/\/spreadsheets\/d\/([\w-]{20,})/)?.[1] ?? (/^[\w-]{20,}$/.test(s) ? s : "");
  if (!id) return null;
  const g = s.match(/[#?&]gid=(\d+)/)?.[1];
  return { id, gid: g !== undefined ? Number(g) : null };
}

const hk = (h: unknown) => String(h ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const isPhone = (v: string) => {
  const d = String(v ?? "").replace(/\D/g, "");
  return /^(972|0)?5\d{8}$/.test(d) || /^(972|0)?[2-9]\d{7}$/.test(d);
};
export interface Columns {
  /** שורת הכותרת (-1 = אין כותרת, הנתונים מהשורה הראשונה) */
  header: number;
  date: number;
  phone: number | null;
  name: number | null;
  /** הכותרות שזוהו (לדוח במסך; ריק אם זוהה לפי הערכים) */
  labels: { date: string; phone: string; name: string };
}

/**
 * זיהוי עמודות. כותרת: השורה (מבין 10 הראשונות) עם הכי הרבה כותרות מוכרות.
 * תאריך: כותרת עם "תאריך" (עדיפות ל"אירוע" / "חתונה"), אחרת העמודה שרוב הערכים בה תאריכים.
 * טלפון: כותרת טלפון / נייד, אחרת רוב הערכים טלפונים. שם: כותרת "שם" (עדיפות ל"זוג"), בלי "ספק" / "קובץ"
 */
export function detectColumns(rows: string[][]): Columns | null {
  const H_DATE = /תאריך/, H_PHONE = /טלפון|נייד|פלאפון|phone|mobile/i, H_NAME = /שם|זוג|name|couple/i;
  let header = -1, best = 0;
  rows.slice(0, 10).forEach((r, i) => {
    const hits = (r ?? []).filter((c) => H_DATE.test(hk(c)) || H_PHONE.test(hk(c)) || (H_NAME.test(hk(c)) && hk(c).length <= 30)).length;
    if (hits > best) (best = hits), (header = i);
  });
  const head = header >= 0 ? rows[header].map(hk) : [];
  const data = rows.slice(header + 1).filter((r) => (r ?? []).some((c) => String(c ?? "").trim()));
  const width = Math.max(0, ...rows.map((r) => (r ?? []).length));
  const share = (col: number, test: (v: string) => boolean) => {
    const vals = data.map((r) => String(r[col] ?? "").trim()).filter(Boolean);
    return vals.length ? vals.filter(test).length / vals.length : 0;
  };
  const pick = (re: RegExp, prefer?: RegExp, avoid?: RegExp) => {
    const cands = head.map((h, i) => ({ h, i })).filter(({ h }) => h && re.test(h) && !(avoid && avoid.test(h)));
    return (prefer && cands.find(({ h }) => prefer.test(h))) || cands[0];
  };
  let date = pick(H_DATE, /אירוע|חתונה|event/i, /פניה|יצירה|תשלום|חוזה|עדכון/)?.i ?? -1;
  if (date < 0) {
    let top = 0.5;
    for (let c = 0; c < width; c++) {
      const sh = share(c, (v) => !!parseDay(v) && !isPhone(v));
      if (sh > top) (top = sh), (date = c);
    }
  }
  if (date < 0) return null;
  let phone: number | null = pick(H_PHONE)?.i ?? null;
  if (phone === null)
    for (let c = 0; c < width; c++) if (c !== date && share(c, isPhone) > 0.5) {
      phone = c;
      break;
    }
  let name: number | null = pick(H_NAME, /זוג|couple/i, /ספק|קובץ|תיק|אולם|מקום|לוקיישן/)?.i ?? null;
  if (name === date || name === phone) name = null;
  if (name === null && header < 0) {
    let top = 0.5;
    for (let c = 0; c < width; c++) {
      if (c === date || c === phone) continue;
      const sh = share(c, (v) => nameTokens(v).length >= 1 && !/\d/.test(v));
      if (sh > top) (top = sh), (name = c);
    }
  }
  const lab = (i: number | null) => (i !== null && i >= 0 && header >= 0 ? String(rows[header][i] ?? "").trim() : "");
  return { header, date, phone, name, labels: { date: lab(date), phone: lab(phone), name: lab(name) } };
}

/** תאריך מהמסד → YYYY-MM-DD (מחרוזת, או Date של עמודת date) */
const dayOf = (v: unknown): string | null => {
  if (!v) return null;
  if (v instanceof Date) return isNaN(+v) ? null : `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};
/** שם מלא מנורמל: אותן מילים בכל סדר ("דנה ויובל" = "יובל ודנה") */
export const nameKey = (s: unknown) => [...nameTokens(String(s ?? ""))].sort().join(" ");

export interface ClosedLead { id: string; name?: string | null; phone?: string | null; status?: string | null; event_date?: string | Date | null; archived_at?: string | null; deleted_at?: string | null }
export interface Proposal { lead_id: string; name: string; current: string | null; proposed: string; row: number }
export interface ClosedPlan {
  columns: Columns | null;
  rows: number;
  proposals: Proposal[];
  /** תואם ליד, ואותו תאריך: אין מה לעשות */
  same: number;
  unmatched_count: number;
  ambiguous_count: number;
  bad_date: number;
  /** לבדיקה ידנית: מספר שורה וסיבה בלבד (בלי ערכים מהגיליון) */
  review: { row: number; reason: "unmatched" | "ambiguous" | "conflict" | "bad_date" }[];
}

/** תוכנית: שורות הגיליון מול הלידים שנסגרו. רק הצעות שבהן התאריך שונה מהנוכחי או שהנוכחי ריק */
export function planClosedDates(rows: string[][], leads: ClosedLead[]): ClosedPlan {
  const columns = detectColumns(rows);
  const out: ClosedPlan = { columns, rows: 0, proposals: [], same: 0, unmatched_count: 0, ambiguous_count: 0, bad_date: 0, review: [] };
  if (!columns) return out;
  const won = leads.filter((l) => l.status === "won" && !l.archived_at && !l.deleted_at);
  const byPhone = new Map<string, ClosedLead[]>(), byName = new Map<string, ClosedLead[]>();
  for (const l of won) {
    const p = phoneKey(l.phone ?? "");
    if (p.length === 9) byPhone.set(p, [...(byPhone.get(p) ?? []), l]);
    const n = nameKey(l.name);
    if (n) byName.set(n, [...(byName.get(n) ?? []), l]);
  }
  const hits = new Map<string, { l: ClosedLead; day: string; row: number }[]>();
  rows.forEach((r, i) => {
    if (i <= columns.header) return;
    const cell = (c: number | null) => (c === null || c < 0 ? "" : String(r?.[c] ?? "").trim());
    const rawDate = cell(columns.date), phone = phoneKey(cell(columns.phone)), name = nameKey(cell(columns.name));
    if (!rawDate && !phone && !name) return; // שורה ריקה
    out.rows++;
    const row = i + 1;
    const day = parseDay(rawDate);
    if (!day) {
      out.bad_date++;
      out.review.push({ row, reason: "bad_date" });
      return;
    }
    let m = phone.length === 9 ? (byPhone.get(phone) ?? []) : [];
    if (!m.length && name) m = byName.get(name) ?? [];
    if (m.length !== 1) {
      if (m.length > 1) out.ambiguous_count++;
      else out.unmatched_count++;
      out.review.push({ row, reason: m.length > 1 ? "ambiguous" : "unmatched" });
      return;
    }
    hits.set(m[0].id, [...(hits.get(m[0].id) ?? []), { l: m[0], day, row }]);
  });
  for (const [, hs] of hits) {
    const days = new Set(hs.map((h) => h.day));
    if (days.size > 1) {
      // אותו זוג בכמה שורות עם תאריכים שונים: לא מציעים
      out.ambiguous_count++;
      for (const h of hs) out.review.push({ row: h.row, reason: "conflict" });
      continue;
    }
    const { l, day, row } = hs[0];
    const current = dayOf(l.event_date);
    if (current === day) out.same++;
    else out.proposals.push({ lead_id: l.id, name: String(l.name ?? ""), current, proposed: day, row });
  }
  out.proposals.sort((a, b) => a.proposed.localeCompare(b.proposed) || a.name.localeCompare(b.name));
  out.review.sort((a, b) => a.row - b.row);
  return out;
}
