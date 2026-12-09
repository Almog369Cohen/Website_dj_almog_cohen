/**
 * שמירה בלי דריסה: המסך שולח את השורה החדשה + השורה כפי שהייתה כשנטענה ("בסיס").
 * נכתבים רק השדות שהשתנו מול הבסיס. שני עובדים שמשנים שדות שונים באותו זמן: שני השינויים נשמרים.
 * אותו שדה: האחרון קובע. אותה לוגיקה ב-apps-script/Code.gs (changedKeys_).
 */
const norm = (v: unknown) => (v === undefined || v === null || v === "" ? null : typeof v === "object" ? JSON.stringify(v) : String(v));
export const sameValue = (a: unknown, b: unknown) => norm(a) === norm(b);
export function changedKeys(row: Record<string, unknown>, base: Record<string, unknown>) {
  return Object.keys(row).filter((k) => k !== "id" && !sameValue(row[k], base[k]));
}

/**
 * מיזוג שלושה-כיווני של שדה אחד, כשגם אני וגם מישהו אחר שינינו אותו מאז שנטען (base). אף פעם לא נכשל:
 * - רשימות JSON עם id (לו״ז, ספקים, שורות כסף, תשלומים, אנשי קשר): לפי פריט. הוספות ומחיקות של שנינו נשמרות;
 *   אותו פריט ששנינו ערכנו: לפי שדה בתוך הפריט.
 * - רשימת ערכים: כקבוצה. אובייקט (צ'קליסט, check_meta): לפי מפתח, ובתוך מפתח-אובייקט שוב לפי מפתח.
 * - התנגשות אמיתית (אותו פריט ואותו שדה, או טקסט חופשי ששנינו שינינו): השינוי שלי (האחרון) נשמר, ו-clash=true
 *   כדי שהמסך יציג "X עדכן את זה עכשיו".
 * זהה ל-merge3_ ב-apps-script/Code.gs (הבדיקות משוות).
 */
export function merge3(base: unknown, mine: unknown, theirs: unknown): { value: unknown; clash: boolean } {
  const n = (v: unknown) => norm(v);
  if (n(mine) === n(theirs) || n(theirs) === n(base)) return { value: mine, clash: false };
  if (n(mine) === n(base)) return { value: theirs, clash: false };
  const parse = (v: unknown) => {
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string") return v;
    try {
      return JSON.parse(v);
    } catch {
      return null; // טקסט רגיל
    }
  };
  const B = parse(base), M = parse(mine), T = parse(theirs);
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
  const idList = (x: unknown) => Array.isArray(x) && x.every((i) => isObj(i) && typeof i.id === "string");
  const primList = (x: unknown) => Array.isArray(x) && x.every((i) => !i || typeof i !== "object");
  const ok = (x: unknown, f: (y: unknown) => boolean) => x === undefined || f(x);
  let clash = false;
  // אובייקט לפי מפתח (מפתח שערכו אובייקט ממוזג שוב לפי מפתח, לכל עומק)
  const objMerge = (b: Record<string, unknown>, m: Record<string, unknown>, t: Record<string, unknown>, deep: boolean): Record<string, unknown> => {
    const res: Record<string, unknown> = { ...t };
    for (const k of new Set([...Object.keys(b), ...Object.keys(m)])) {
      if (n(m[k]) === n(b[k])) continue;
      if (n(t[k]) !== n(b[k]) && n(t[k]) !== n(m[k])) {
        if (deep && isObj(m[k]) && isObj(t[k]) && (b[k] === undefined || isObj(b[k]))) {
          res[k] = objMerge((b[k] ?? {}) as Record<string, unknown>, m[k] as Record<string, unknown>, t[k] as Record<string, unknown>, true);
          continue;
        }
        clash = true;
      }
      if (m[k] === undefined) delete res[k];
      else res[k] = m[k];
    }
    return res;
  };
  const out = (v: unknown) => ({ value: JSON.stringify(v), clash });
  if (ok(M, idList) && ok(T, idList) && ok(B, idList) && (idList(M) || idList(T))) {
    type It = Record<string, unknown> & { id: string };
    const b = new Map(((B ?? []) as It[]).map((i) => [i.id, i])), m = new Map(((M ?? []) as It[]).map((i) => [i.id, i]));
    let res = [...((T ?? []) as It[])];
    for (const [id, bi] of b) {
      const mi = m.get(id), ti = res.find((x) => x.id === id);
      if (!mi) {
        if (ti && n(ti) !== n(bi)) clash = true; // מחקתי פריט שמישהו ערך: המחיקה (האחרונה) נשמרת
        res = res.filter((x) => x.id !== id);
      } else if (n(mi) !== n(bi)) {
        if (!ti) {
          clash = true; // מישהו מחק פריט שאני ערכתי: העריכה (האחרונה) מחזירה אותו
          res.push(mi);
        } else res = res.map((x) => (x.id === id ? (n(ti) === n(bi) ? mi : (objMerge(bi, mi, ti, false) as It)) : x));
      }
    }
    for (const [id, mi] of m) {
      if (b.has(id)) continue;
      const ti = res.find((x) => x.id === id);
      if (!ti) res.push(mi); // הוספתי
      else if (n(ti) !== n(mi)) res = res.map((x) => (x.id === id ? (objMerge({}, mi, ti, true) as It) : x)); // שנינו "הוספנו" אותו פריט (בלי בסיס): לפי שדה
    }
    return out(res);
  }
  if (ok(B, primList) && ok(M, primList) && ok(T, primList) && (primList(M) || primList(T))) {
    const b = ((B ?? []) as unknown[]).map(String), m = ((M ?? []) as unknown[]).map(String);
    const res = ((T ?? []) as unknown[]).map(String).filter((x) => !(b.includes(x) && !m.includes(x)));
    for (const x of m) if (!b.includes(x) && !res.includes(x)) res.push(x);
    return out(res);
  }
  if (ok(B, isObj) && ok(M, isObj) && ok(T, isObj) && (isObj(M) || isObj(T))) return out(objMerge((B ?? {}) as Record<string, unknown>, (M ?? {}) as Record<string, unknown>, (T ?? {}) as Record<string, unknown>, true));
  return { value: mine, clash: true }; // טקסט ששנינו שינינו: האחרון נשמר
}
