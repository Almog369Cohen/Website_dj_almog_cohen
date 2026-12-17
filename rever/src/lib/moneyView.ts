/**
 * תצוגת טבלת הכספים לכל עובד (סקיצה שאלמוג אישר 16.12, סעיף 42):
 * "טבלה" = כל העמודות (ברירת מחדל במסך רחב). "טבלה צרה" = שורה אחת לשירות, מחיר | שולם | נותר.
 * "כרטיסים" = טלפון בלבד (לבד, לפי רוחב המסך). במסך צר (עד 980px בחלק) תמיד "טבלה צרה": אין גלילה הצידה.
 * ⚙️ עמודות: להסתיר עמודה בתצוגת "טבלה". שירות ומחיר תמיד מוצגים. בטבלה הצרה ובטלפון כל השדות נשארים לעריכה.
 * נשמר במכשיר לפי העובד (כמו העמודות בטבלת הלידים).
 */
export type MoneyViewMode = "table" | "narrow";
export type MoneyCol = "supplier" | "detail" | "head" | "paid" | "left" | "method" | "due" | "show";
/** עמודה שאפשר להזיז: כל מה שבין "שירות" (תמיד ראשונה) ל"פעולות" (תמיד אחרונה). מחיר זז אבל לא מוסתר */
export type MoneyOrd = MoneyCol | "price";
export type MoneyView = { mode: MoneyViewMode; hide: MoneyCol[]; order: MoneyOrd[] };
export const MONEY_ORDER_DEFAULT: MoneyOrd[] = ["supplier", "detail", "price", "head", "paid", "left", "method", "due", "show"];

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

export const MONEY_VIEW_DEFAULT: MoneyView = { mode: "table", hide: [], order: MONEY_ORDER_DEFAULT };
export const moneyViewKey = (userId: string) => `rever-money-view:${userId}`;

export function sanitizeMoneyView(v: unknown): MoneyView {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const ids = new Set(MONEY_COLS.map((c) => c.id));
  const hide = Array.isArray(o.hide) ? [...new Set(o.hide.filter((x): x is MoneyCol => typeof x === "string" && ids.has(x as MoneyCol)))] : [];
  const ord = Array.isArray(o.order) ? [...new Set(o.order.filter((x): x is MoneyOrd => typeof x === "string" && MONEY_ORDER_DEFAULT.includes(x as MoneyOrd)))] : [];
  return { mode: o.mode === "narrow" ? "narrow" : "table", hide, order: [...ord, ...MONEY_ORDER_DEFAULT.filter((c) => !ord.includes(c))] };
}

/** הזזת עמודה צעד אחד (dir -1 = ימינה / מוקדם יותר, 1 = שמאלה / מאוחר יותר) בין העמודות שקיימות בטבלה הזו */
export function moveMoneyCol(order: MoneyOrd[], id: MoneyOrd, dir: -1 | 1, exists: (c: MoneyOrd) => boolean): MoneyOrd[] {
  const live = order.filter(exists);
  const at = live.indexOf(id);
  const to = at + dir;
  if (at < 0 || to < 0 || to >= live.length) return order;
  const other = live[to];
  return order.map((c) => (c === id ? other : c === other ? id : c));
}

/** העמודות שקיימות בטבלה הזו (לראש רק כשיש מוזמנים, תשלומים רק עם הרשאת מחירים) */
export const moneyColsFor = (o: { perHead: boolean; canMark: boolean }) => MONEY_COLS.filter((c) => (!c.perHead || o.perHead) && (!c.prices || o.canMark));
