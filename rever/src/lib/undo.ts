/**
 * מחיקה עם "ביטול": השורה נמחקת מיד, ובטוסט "נמחקה שורה · ביטול" (8 שניות) אפשר להחזיר אותה בדיוק למקום שבו הייתה.
 * הביטול נבנה מהגרסה העדכנית של הרשימה (לא ממה שהיה ברגע המחיקה), כדי לא לדרוס עריכות שנעשו בינתיים.
 */
export const UNDO_MS = 8000;
export const UNDO_MSG = "נמחקה שורה";

/** מחזיר את הפריט לרשימה במקום המקורי (או לסוף אם הרשימה התקצרה). כבר קיים = בלי שינוי */
export function restoreAt<T>(list: T[], item: T, index: number, same: (a: T, b: T) => boolean): T[] {
  if (list.some((x) => same(x, item))) return list;
  const out = [...list];
  out.splice(Math.max(0, Math.min(index, out.length)), 0, item);
  return out;
}

/** הסרת פריט + מה שצריך כדי להחזיר אותו */
export function removeWithUndo<T>(list: T[], same: (x: T) => boolean): { next: T[]; item: T | undefined; index: number } {
  const index = list.findIndex(same);
  if (index < 0) return { next: list, item: undefined, index };
  return { next: list.filter((_, i) => i !== index), item: list[index], index };
}

