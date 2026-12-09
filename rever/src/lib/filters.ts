/**
 * סינון לכל רשימה (FilterBar): כמה ערכים באותו שדה = או (OR), שדות שונים = וגם (AND).
 * כללי: לא יודע כלום על לידים. כל רשימה מגדירה את השדות שלה (ראו src/lib/leadFilters.ts).
 */
export type FilterKind = "multi" | "date" | "bool";
export interface FilterOption { value: string; label: string; /** כותרת קבוצה במסנן המתקדם (למשל השלב) */ group?: string }
export interface FilterDef<T> {
  key: string;
  label: string;
  kind: FilterKind;
  /** multi: הערכים של השורה (אחד או כמה). date: מילישניות או NaN, או טווח [מ, עד] (חפיפה). bool: כן / לא */
  get: (row: T) => string | string[] | number | [number, number] | boolean;
  /** multi: הערכים האפשריים (אם אין: מחושב מהשורות) */
  options?: FilterOption[];
  /** לא מוצג בסינון המתקדם (עדיין עובד מקישור / צ'יפ מהיר) */
  hidden?: boolean;
}
export interface DateRange { from?: string; to?: string }
export type FilterValue = string[] | DateRange | boolean;
export type FilterState = Record<string, FilterValue>;

const isRange = (v: FilterValue): v is DateRange => !!v && typeof v === "object" && !Array.isArray(v);
const dayMs = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

/** שדה פעיל: רשימה לא ריקה / טווח עם קצה / כן */
export function isActive(v: FilterValue | undefined): boolean {
  if (v === undefined) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "boolean") return v;
  return !!(v.from || v.to);
}
export const activeCount = (s: FilterState) => Object.values(s).filter(isActive).length;

export function matchOne<T>(row: T, def: FilterDef<T>, v: FilterValue): boolean {
  if (!isActive(v)) return true;
  const got = def.get(row);
  if (def.kind === "multi" && Array.isArray(v)) {
    const vals = (Array.isArray(got) ? got : [got ?? ""]).map(String);
    return v.some((x) => vals.includes(x));
  }
  if (def.kind === "bool") return !!got === v;
  if (def.kind === "date" && isRange(v)) {
    // טווח (תאריך מועדף משוער: "אוגוסט 27"): נכנס אם יש חפיפה עם הטווח שנבחר
    if (Array.isArray(got) && got.length === 2 && typeof got[0] === "number") {
      const [a, b] = got as [number, number];
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      if (v.from && b < dayMs(v.from)) return false;
      if (v.to && a > dayMs(v.to) + 86399999) return false;
      return true;
    }
    const t = Number(got);
    if (!Number.isFinite(t)) return false;
    if (v.from && t < dayMs(v.from)) return false;
    if (v.to && t > dayMs(v.to) + 86399999) return false;
    return true;
  }
  return true;
}

export function applyFilters<T>(rows: T[], defs: FilterDef<T>[], s: FilterState, skip?: string): T[] {
  const act = defs.filter((d) => d.key !== skip && isActive(s[d.key]));
  return act.length ? rows.filter((r) => act.every((d) => matchOne(r, d, s[d.key]))) : rows;
}

/** כמה שורות לכל ערך (לצ'יפים): לפי כל שאר הסינונים, בלי הסינון של השדה עצמו */
export function countBy<T>(rows: T[], defs: FilterDef<T>[], s: FilterState, key: string): Map<string, number> {
  const def = defs.find((d) => d.key === key);
  const out = new Map<string, number>();
  if (!def) return out;
  for (const r of applyFilters(rows, defs, s, key)) {
    const g = def.get(r);
    for (const x of (Array.isArray(g) ? g : [g ?? ""]).map(String)) out.set(x, (out.get(x) ?? 0) + 1);
  }
  return out;
}

/** מצב שמור (תצוגה / localStorage / כתובת) → רק שדות מוכרים וערכים תקינים */
export function sanitizeFilters(raw: unknown, defs: { key: string; kind: FilterKind }[]): FilterState {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: FilterState = {};
  const iso = (x: unknown) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : undefined);
  for (const d of defs) {
    const v = o[d.key];
    if (d.kind === "multi" && Array.isArray(v)) {
      const vals = [...new Set(v.filter((x): x is string => typeof x === "string" && x.length <= 120))].slice(0, 50);
      if (vals.length) out[d.key] = vals;
    } else if (d.kind === "bool" && v === true) out[d.key] = true;
    else if (d.kind === "date" && v && typeof v === "object" && !Array.isArray(v)) {
      const r = v as Record<string, unknown>;
      const from = iso(r.from), to = iso(r.to);
      if (from || to) out[d.key] = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
    }
  }
  return out;
}

/** הפעלה / כיבוי של ערך בשדה רב-ערכי */
export function toggleValue(s: FilterState, key: string, value: string): FilterState {
  const cur = Array.isArray(s[key]) ? (s[key] as string[]) : [];
  const next = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
  const { [key]: _drop, ...rest } = s;
  return next.length ? { ...rest, [key]: next } : rest;
}
