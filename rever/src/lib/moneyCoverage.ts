/**
 * כספים: כמה מהאירועים הסגורים באמת מתועדים (סכום / תוכנית תשלומים). כשרוב האירועים בלי סכום, ₪0 הוא לא עובדה:
 * המסך מציג "—" + "חסר ב-N אירועים" ורשימה למילוי. טהור, נבדק ב-tests/money-coverage.test.ts
 */
import type { Lead } from "./types";
import { moneyOf } from "./money";

export interface Coverage {
  won: number;
  withTotal: number;
  withPlan: number;
  /** אירועים בלי סכום (לרשימה "אירועים בלי סכום") */
  missing: Lead[];
  /** יותר ממחצית האירועים בלי סכום: מציגים את כרטיס הכיסוי */
  low: boolean;
}

export function moneyCoverage(won: Lead[]): Coverage {
  const rows = won.map((l) => ({ l, m: moneyOf(l) }));
  const missing = rows.filter((r) => !(r.m.total > 0)).map((r) => r.l);
  const withPlan = rows.filter((r) => r.m.plan.length > 0).length;
  return { won: won.length, withTotal: won.length - missing.length, withPlan, missing, low: won.length > 0 && missing.length / won.length > 0.5 };
}

/** ערך KPI: "—" כשאין שום סכום מתועד (₪0 הוא לא עובדה); אחרת הערך, ועם חוסר: "חסר ב-N אירועים" */
export function kpiValue(c: Coverage, value: string): { v: string; note?: string } {
  if (!c.withTotal) return { v: "—", note: c.won ? `חסר ב-${c.missing.length} אירועים` : undefined };
  if (c.low) return { v: "—", note: `חסר ב-${c.missing.length} אירועים` };
  return c.missing.length ? { v: value, note: `חלקי: חסר ב-${c.missing.length} אירועים` } : { v: value };
}

/**
 * KPI "הכנסות רבר" (שכר הפקה + רווח מספקים): אותו עיקרון. events = אירועים סגורים, missing = בלי שכר הפקה,
 * counted = עם הכנסה מתועדת כלשהי. רוב האירועים בלי שכר = "—" (סכום חלקי קטן הוא לא עובדה); אחרת הערך, ועם חוסר: "חלקי"
 */
export function incomeKpi(s: { events: number; missing: number; counted: number }, value: string): { v: string; note?: string } {
  if (!s.counted) return { v: "—", note: s.events ? `חסר שכר הפקה ב-${s.missing} אירועים` : undefined };
  if (s.events && s.missing / s.events > 0.5) return { v: "—", note: `חסר שכר הפקה ב-${s.missing} מ-${s.events} אירועים` };
  return s.missing ? { v: value, note: `חלקי: חסר שכר הפקה ב-${s.missing} אירועים` } : { v: value };
}
