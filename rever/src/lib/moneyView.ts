/**
 * תצוגת טבלת הכספים לכל עובד (סקיצה שאלמוג אישר 16.12, סעיף 42):
 * "טבלה" = כל העמודות (ברירת מחדל במסך רחב). "טבלה צרה" = שורה אחת לשירות, מחיר | שולם | נותר.
 * "כרטיסים" = טלפון בלבד (לבד, לפי רוחב המסך). במסך צר (עד 980px בחלק) תמיד "טבלה צרה": אין גלילה הצידה.
 * ⚙️ עמודות: להסתיר עמודה בתצוגת "טבלה". שירות ומחיר תמיד מוצגים. בטבלה הצרה ובטלפון כל השדות נשארים לעריכה.
 * נשמר במכשיר לפי העובד (כמו העמודות בטבלת הלידים).
 */
export type MoneyViewMode = "table" | "narrow";
export type MoneyCol = "supplier" | "detail" | "head" | "paid" | "left" | "method" | "due" | "show";
export type MoneyView = { mode: MoneyViewMode; hide: MoneyCol[] };

export const MONEY_COLS: { id: MoneyCol; label: string; prices?: boolean; perHead?: boolean }[] = [
  { id: "supplier", label: "שם ספק" },
  { id: "detail", label: "פירוט" },
  { id: "head", label: "מחיר לראש", perHead: true },
  { id: "paid", label: "שולם", prices: true },
  { id: "left", label: "נותר לתשלום", prices: true },
  { id: "method", label: "שיטת תשלום", prices: true },
  { id: "due", label: "מועד תשלום", prices: true },
  { id: "show", label: "להראות ללקוח" },
];

export const MONEY_VIEW_DEFAULT: MoneyView = { mode: "table", hide: [] };
export const moneyViewKey = (userId: string) => `rever-money-view:${userId}`;

export function sanitizeMoneyView(v: unknown): MoneyView {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const ids = new Set(MONEY_COLS.map((c) => c.id));
  const hide = Array.isArray(o.hide) ? [...new Set(o.hide.filter((x): x is MoneyCol => typeof x === "string" && ids.has(x as MoneyCol)))] : [];
  return { mode: o.mode === "narrow" ? "narrow" : "table", hide };
}

/** העמודות שקיימות בטבלה הזו (לראש רק כשיש מוזמנים, תשלומים רק עם הרשאת מחירים) */
export const moneyColsFor = (o: { perHead: boolean; canMark: boolean }) => MONEY_COLS.filter((c) => (!c.perHead || o.perHead) && (!c.prices || o.canMark));
