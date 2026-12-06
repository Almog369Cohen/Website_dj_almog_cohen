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
 * מיזוג שלושה-כיווני של שדה אחד, כשגם אני וגם מישהו אחר שינינו אותו מאז שנטען (base).
 * רשימות JSON עם id (לו"ז, ספקים, שורות כסף, תשלומים, אנשי קשר): מיזוג לפי פריט. הוספות ומחיקות של שנינו נשמרות.
 * רשימת ערכים (פריטים נוספים בצ'קליסט): מיזוג כקבוצה. אובייקט (צ'קליסט): מיזוג לפי מפתח.
 * אותו פריט / מפתח שנינו שינינו אחרת, או שדה רגיל (טקסט): התנגשות (null) → "מישהו אחר עדכן, טוענים מחדש".
 * זהה ל-merge3_ ב-apps-script/Code.gs (הבדיקות משוות).
 */
export function merge3(base: unknown, mine: unknown, theirs: unknown): { value: unknown } | null {
  const n = (v: unknown) => norm(v);
  if (n(mine) === n(theirs) || n(theirs) === n(base)) return { value: mine };
  if (n(mine) === n(base)) return { value: theirs };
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
  const out = (v: unknown) => ({ value: JSON.stringify(v) });
  const isObj = (x: unknown) => !!x && typeof x === "object" && !Array.isArray(x);
  const idList = (x: unknown) => Array.isArray(x) && x.every((i) => isObj(i) && typeof (i as { id?: unknown }).id === "string");
  const primList = (x: unknown) => Array.isArray(x) && x.every((i) => !i || typeof i !== "object");
  if ([M, T].every((x) => x === undefined || idList(x)) && (B === undefined || idList(B)) && (idList(M) || idList(T))) {
    type It = { id: string };
    const b = new Map(((B ?? []) as It[]).map((i) => [i.id, i])), m = new Map(((M ?? []) as It[]).map((i) => [i.id, i]));
    let res = [...((T ?? []) as It[])];
    for (const [id, bi] of b) {
      const mi = m.get(id);
      if (!mi) res = res.filter((x) => x.id !== id); // מחקתי
      else if (n(mi) !== n(bi)) {
        const ti = res.find((x) => x.id === id);
        if (!ti) continue; // הם מחקו, אני ערכתי: המחיקה שלהם נשארת
        if (n(ti) !== n(bi) && n(ti) !== n(mi)) return null; // שנינו ערכנו את אותו פריט
        res = res.map((x) => (x.id === id ? mi : x));
      }
    }
    for (const [id, mi] of m) if (!b.has(id) && !res.some((x) => x.id === id)) res.push(mi); // הוספתי
    return out(res);
  }
  if ([B, M, T].every((x) => x === undefined || primList(x)) && (primList(M) || primList(T))) {
    const b = ((B ?? []) as unknown[]).map(String), m = ((M ?? []) as unknown[]).map(String);
    let res = ((T ?? []) as unknown[]).map(String);
    res = res.filter((x) => !(b.includes(x) && !m.includes(x)));
    for (const x of m) if (!b.includes(x) && !res.includes(x)) res.push(x);
    return out(res);
  }
  if ([B, M, T].every((x) => x === undefined || isObj(x)) && (isObj(M) || isObj(T))) {
    const b = (B ?? {}) as Record<string, unknown>, m = (M ?? {}) as Record<string, unknown>, t = (T ?? {}) as Record<string, unknown>;
    const res: Record<string, unknown> = { ...t };
    for (const k of new Set([...Object.keys(b), ...Object.keys(m)])) {
      if (n(m[k]) === n(b[k])) continue;
      if (n(t[k]) !== n(b[k]) && n(t[k]) !== n(m[k])) return null;
      if (m[k] === undefined) delete res[k];
      else res[k] = m[k];
    }
    return out(res);
  }
  return null;
}
