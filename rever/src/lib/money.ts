import type { Expense, Lead, MoneyItem, MoneyPay } from "./types";

/**
 * כספים מכרטיס הלקוח: הסכומים שרבר מציגים + תוכנית תשלומים עם רישום מה שולם.
 * בלי הנהלת חשבונות, בלי תנועות, בלי הוצאות של העסק. מסך "כספים" מחושב מכאן.
 */
const parse = <X>(s: string | undefined, d: X): X => {
  try {
    const v = s ? JSON.parse(s) : d;
    return Array.isArray(d) && !Array.isArray(v) ? d : v;
  } catch {
    return d;
  }
};
export const moneyItems = (l: Pick<Lead, "money_items">) => parse<MoneyItem[]>(l.money_items, []);
export const moneyPlan = (l: Pick<Lead, "money_plan">) => parse<MoneyPay[]>(l.money_plan, []);

/** "היום" לפי שעון ישראל (לא UTC: אחרי חצות בישראל זה עדיין "אתמול" ב-UTC) */
export const todayIL = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const today = () => todayIL();
const dayDiff = (ymd: string, now = today()) => Math.round((+new Date(ymd + "T12:00:00") - +new Date(now + "T12:00:00")) / 86400000);

export const FEE_ITEM_ID = "fee";
export const FEE_ITEM_LABEL = "שכר הפקה";
/** המחירים בשורות כוללים מע"מ (החלטה: P2). מוצג ליד כל סה"כ */
export const VAT_NOTE = "כולל מע״מ";
/**
 * שורת "שכר הפקה" בסכומים (חייב להתאים ל-feeItem_ ב-Code.gs): רק שכר שנסגר מסוג "% בנוסף לעסקה" (על מחיר העסקה).
 * שכר "לפני מע"מ" מומר לכולל, כמו כל שורה. ללקוח רק כש-fee_show_client. "% מהעסקה" / סכום קבוע: בתוך העסקה, לא שורה
 */
export function feeItem(l: Pick<Lead, "fee_type" | "fee_value" | "fee_vat" | "price" | "fee_show_client">, vatRate = 18): MoneyItem | null {
  if (l.fee_type !== "pct_plus") return null;
  const v = Number(l.fee_value) || 0;
  if (!v) return null;
  const amount = Math.round(((Number(l.price) || 0) * v) / 100);
  if (!amount) return null;
  const gross = l.fee_vat === "excl" ? Math.round(amount * (1 + (Number(vatRate) || 18) / 100)) : amount;
  return { id: FEE_ITEM_ID, service: FEE_ITEM_LABEL, price: gross, show_client: l.fee_show_client === true };
}
/** השורות כמו שהן נספרות: שורות הליד + שורת שכר ההפקה (אם יש) */
export const itemsWithFee = (l: Lead, vatRate = 18) => {
  const f = feeItem(l, vatRate);
  return f ? [...moneyItems(l), f] : moneyItems(l);
};

/** סה"כ (מהשורות, ואם אין שורות: מחיר הליד) + שכר הפקה "% בנוסף", שולם ונותר */
export function moneyOf(l: Lead, now = today(), vatRate = 18) {
  const own = moneyItems(l);
  const fee = feeItem(l, vatRate);
  const items = fee ? [...own, fee] : own;
  const plan = moneyPlan(l);
  const total = (own.length ? own.reduce((s, i) => s + (Number(i.price) || 0), 0) : Number(l.price) || 0) + (fee ? fee.price : 0);
  const paid = plan.reduce((s, p) => s + (p.paid ? Number(p.paid.amount) || 0 : 0), 0);
  const open = plan.filter((p) => !p.paid);
  const late = open.filter((p) => p.due && dayDiff(p.due, now) < 0);
  return { items, plan, total, paid, remaining: Math.max(0, total - paid), late: late.length, planned: plan.reduce((s, p) => s + (Number(p.amount) || 0), 0) };
}

/**
 * התראה לצוות: הזוג רואה את תוכנית התשלומים, אבל הסה"כ שלו נספר רק מהשורות הגלויות.
 * אם יש שורה מוסתרת והתוכנית לא תואמת לסכום הגלוי, אפשר לחשב ממנה את השורה המוסתרת.
 * "גלוי" כמו ב-clientView (src/lib/portal.ts): show_client לא כבוי ויש שם שירות.
 */
/**
 * כלל אחד, בכל מקום (clientView, Code.gs, ההתראה לצוות):
 * מוסתרת = show_client כבוי ויש לה מחיר. גלויה = כל שורה אחרת שיש לה שם שירות או מחיר (גם בלי שם: מוצגת כ"שירות").
 */
export const isHiddenItem = (i: MoneyItem) => i.show_client !== true && (Number(i.price) || 0) !== 0; // פרטיות קודם: רק true מפורש גלוי
export const isVisibleItem = (i: MoneyItem) => i.show_client === true && (!!String(i.service ?? "").trim() || (Number(i.price) || 0) !== 0);
export function planRevealsHidden(l: Pick<Lead, "money_items" | "money_plan" | "price" | "fee_type" | "fee_value" | "fee_vat" | "fee_show_client">, vatRate = 18) {
  const own = moneyItems(l), plan = moneyPlan(l);
  const fee = feeItem(l, vatRate);
  const items = fee ? [...own, fee] : own;
  if (!plan.length || !items.some(isHiddenItem)) return false;
  // מה שהזוג רואה (חייב להתאים ל-clientView): בלי שורות = מחיר הליד, ועוד השורות הגלויות
  const visible = (own.length ? 0 : Number(l.price) || 0) + items.filter(isVisibleItem).reduce((s, i) => s + (Number(i.price) || 0), 0);
  const planned = plan.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  return Math.abs(planned - visible) > 0.5;
}

/** תשלומים שלא שולמו ומועדם עבר או בתוך X ימים */
export function duePays(leads: Lead[], withinDays = 14, now = today()) {
  const out: { lead: Lead; pay: MoneyPay; days: number; late: boolean }[] = [];
  for (const l of leads) {
    if (l.status === "lost") continue;
    for (const p of moneyPlan(l)) {
      if (p.paid || !p.due) continue;
      const days = dayDiff(p.due, now);
      if (days <= withinDays) out.push({ lead: l, pay: p, days, late: days < 0 });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}

/** סיכום לפי חודש האירוע: כמה כסף באירועים של החודש, כמה שולם */
export function byMonth(leads: Lead[]) {
  const m = new Map<string, { month: string; events: number; total: number; paid: number }>();
  for (const l of leads) {
    if (l.status !== "won" || !l.event_date) continue;
    const key = l.event_date.slice(0, 7);
    const r = m.get(key) ?? { month: key, events: 0, total: 0, paid: 0 };
    const x = moneyOf(l);
    r.events++;
    r.total += x.total;
    r.paid += x.paid;
    m.set(key, r);
  }
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** מי שרואה מחירים בלי כספים: עלות ו"שולם לספק" בכל שורה נשארים כמו שהיו (לפי מזהה השורה) */
export function keepItemCosts(next: unknown, prev: unknown): string | null {
  if (typeof next !== "string") return typeof prev === "string" ? prev : null;
  try {
    const old = new Map(parse<MoneyItem[]>(typeof prev === "string" ? prev : undefined, []).map((i) => [i.id, i]));
    return JSON.stringify(
      parse<MoneyItem[]>(next, []).map(({ cost: _c, cost_paid: _p, ...i }) => {
        const o = old.get(i.id);
        return { ...i, ...(o?.cost !== undefined ? { cost: o.cost } : {}), ...(o?.cost_paid ? { cost_paid: o.cost_paid } : {}) };
      }),
    );
  } catch {
    return typeof prev === "string" ? prev : null;
  }
}
export const stripItemCosts = (json: unknown) => {
  if (typeof json !== "string") return json;
  try {
    return JSON.stringify(parse<MoneyItem[]>(json, []).map(({ cost: _c, cost_paid: _p, ...i }) => i));
  } catch {
    return json;
  }
};

/** שומר רישומי "שולם" קיימים כשמי שאין לו הרשאת כספים עורך את התוכנית */
export function keepPaid(next: unknown, prev: unknown): string | null {
  if (typeof next !== "string") return typeof prev === "string" ? prev : null;
  try {
    const old = new Map((parse<MoneyPay[]>(typeof prev === "string" ? prev : undefined, [])).map((p) => [p.id, p.paid]));
    return JSON.stringify(parse<MoneyPay[]>(next, []).map((p) => {
      const was = old.get(p.id);
      const { paid: _p, ...rest } = p;
      return was ? { ...rest, paid: was } : rest;
    }));
  } catch {
    return typeof prev === "string" ? prev : null;
  }
}


/* ───────── מאזן (מנהלים בלבד) ───────── */

/**
 * מאזן של אירוע אחד: מה הלקוח משלם, כמה עולים הספקים (cost בכל שורה), ומה נשאר לנו.
 * owedToUs = מה שהלקוח עוד חייב. weOwe = עלויות ספקים שעוד לא סומנו כשולמו.
 */
export function balanceOf(l: Lead, now = today()) {
  const m = moneyOf(l, now);
  const cost = m.items.reduce((s, i) => s + (Number(i.cost) || 0), 0);
  const costPaid = m.items.reduce((s, i) => s + (i.cost_paid ? Number(i.cost_paid.amount) || 0 : 0), 0);
  const unpaid = m.items.filter((i) => (Number(i.cost) || 0) > 0 && !i.cost_paid);
  return {
    total: m.total,
    cost,
    profit: m.total - cost,
    paid: m.paid,
    owedToUs: m.remaining,
    costPaid,
    weOwe: unpaid.reduce((s, i) => s + (Number(i.cost) || 0), 0),
    unpaidCosts: unpaid,
  };
}

export interface MonthBalance { month: string; events: number; income: number; supplierCost: number; expenses: number; net: number }

/**
 * סיכום חודשי. הכנסות ועלויות ספקים לפי חודש האירוע; הוצאות העסק לפי התאריך שלהן.
 * net = הכנסות − עלויות ספקים − הוצאות העסק. year: רק חודשי השנה הזו (כולם, גם בלי תנועה).
 */
export function monthlyBalance(leads: Lead[], expenses: Pick<Expense, "date" | "amount">[], year?: number): MonthBalance[] {
  const m = new Map<string, MonthBalance>();
  const row = (month: string) => m.get(month) ?? (m.set(month, { month, events: 0, income: 0, supplierCost: 0, expenses: 0, net: 0 }), m.get(month)!);
  if (year) for (let i = 1; i <= 12; i++) row(`${year}-${String(i).padStart(2, "0")}`);
  for (const l of leads) {
    if (l.status !== "won" || !l.event_date) continue;
    const key = l.event_date.slice(0, 7);
    if (year && !key.startsWith(String(year))) continue;
    const b = balanceOf(l);
    const r = row(key);
    r.events++;
    r.income += b.total;
    r.supplierCost += b.cost;
  }
  for (const e of expenses) {
    const key = String(e.date ?? "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(key) || (year && !key.startsWith(String(year)))) continue;
    row(key).expenses += Number(e.amount) || 0;
  }
  for (const r of m.values()) r.net = r.income - r.supplierCost - r.expenses;
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** כסף שמגיע לנו (לקוחות עם יתרה) וכסף שאנחנו חייבים (עלויות ספקים שלא שולמו) */
export function openBalances(leads: Lead[]) {
  const owedToUs: { lead: Lead; amount: number }[] = [];
  const weOwe: { lead: Lead; item: MoneyItem; amount: number }[] = [];
  for (const l of leads) {
    if (l.status !== "won") continue;
    const b = balanceOf(l);
    if (b.owedToUs > 0) owedToUs.push({ lead: l, amount: b.owedToUs });
    for (const i of b.unpaidCosts) weOwe.push({ lead: l, item: i, amount: Number(i.cost) || 0 });
  }
  const byDate = (a: { lead: Lead }, b: { lead: Lead }) => (a.lead.event_date ?? "9").localeCompare(b.lead.event_date ?? "9");
  return { owedToUs: owedToUs.sort(byDate), weOwe: weOwe.sort(byDate) };
}

/* ───── מקור עלות אחד: שורות הכסף (money_items.cost / cost_paid) ───── */

const normName = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/**
 * העברה חד-פעמית: עלות שהוזנה בטבלת הספקים הישנה של האירוע (event_plans.suppliers[].cost) עוברת לשורת הכסף של אותו ספק.
 * - יש שורת כסף לספק (לפי supplier_id, ואם אין, לפי שם): העלות נכנסת רק אם לשורה עוד אין עלות (לא כופלים, לא דורסים).
 * - אין שורה: נוצרת שורה חדשה (מחיר 0, לא מוצגת לזוג) עם מזהה קבוע, כך שהרצה חוזרת לא יוצרת שורה שנייה.
 * - העלות יוצאת מטבלת הספקים. מחזיר null אם אין מה להעביר.
 */
export function migrateSupplierCosts(lead: Pick<Lead, "money_items">, suppliersJson: string | undefined, label: (s: { role?: string; category?: string; name: string }) => string = (s) => s.role || s.name) {
  let list: { id: string; name: string; role?: string; category?: string; supplier_id?: string; cost?: number }[];
  try {
    list = JSON.parse(suppliersJson || "[]");
    if (!Array.isArray(list)) return null;
  } catch {
    return null;
  }
  const withCost = list.filter((s) => Number(s.cost) > 0);
  if (!withCost.length) return null;
  const items = moneyItems(lead).map((i) => ({ ...i }));
  let moved = 0, kept = 0;
  for (const s of withCost) {
    const id = "mi_" + s.id;
    const hit = items.find((i) => i.id === id) ?? items.find((i) => (s.supplier_id && i.supplier_id ? i.supplier_id === s.supplier_id : !!s.name && normName(i.supplier) === normName(s.name)));
    if (hit) {
      if (Number(hit.cost) > 0) kept++;
      else (hit.cost = Number(s.cost)), moved++;
    } else {
      items.push({ id, service: label(s), supplier: s.name || undefined, ...(s.supplier_id ? { supplier_id: s.supplier_id } : {}), price: 0, show_client: false, cost: Number(s.cost) });
      moved++;
    }
  }
  const suppliers = list.map(({ cost: _c, ...s }) => s);
  return { money_items: JSON.stringify(items), suppliers: JSON.stringify(suppliers), moved, kept };
}

/* ───────── שכר הפקה (מצב מנהל בלבד) ───────── */
export const DEFAULT_REVER_PCT = 10;
export const FEE_TYPES: Record<NonNullable<Lead["fee_type"]>, string> = { fixed: "סכום קבוע", pct: "% מהעסקה", pct_plus: "% בנוסף לעסקה" };
export type FeeChoice = Pick<Lead, "fee_type" | "fee_value" | "fee_vat">;
/** שכר הפקה לפי הבחירה (סוג, ערך, מע"מ) על סכום העסקה: סכום (כמו שהוזן: כולל / לפני מע"מ) ולפני מע"מ. null = אין ערך */
export function feeOf(c: FeeChoice, price: number | undefined, vatRate = 18) {
  if (!c.fee_type || !Number(c.fee_value)) return null;
  const v = Number(c.fee_value) || 0;
  const amount = c.fee_type === "fixed" ? v : Math.round(((Number(price) || 0) * v) / 100);
  const beforeVat = c.fee_vat === "incl" ? Math.round(amount / (1 + vatRate / 100)) : amount;
  return { amount, beforeVat, onTop: c.fee_type === "pct_plus" };
}
/** הבחירה הצפויה בליד: מה שנבחר, אחרת % מהעסקה לפי אחוז רבר (ברירת מחדל 10), כולל מע"מ */
export const expectedChoice = (l: Pick<Lead, "rever_pct" | "exp_fee_type" | "exp_fee_value" | "exp_fee_vat">): FeeChoice =>
  l.exp_fee_type ? { fee_type: l.exp_fee_type, fee_value: l.exp_fee_value, fee_vat: l.exp_fee_vat ?? "incl" } : { fee_type: "pct", fee_value: l.rever_pct ?? DEFAULT_REVER_PCT, fee_vat: "incl" };
/** בחירה צפויה → שדות הליד */
export const toExpected = (c: FeeChoice): Pick<Lead, "exp_fee_type" | "exp_fee_value" | "exp_fee_vat"> => ({ exp_fee_type: c.fee_type, exp_fee_value: c.fee_value, exp_fee_vat: c.fee_vat });
/** שכר הפקה צפוי: לפי הבחירה הצפויה על הסכום המוערך */
export const expectedFee = (l: Pick<Lead, "price" | "rever_pct" | "exp_fee_type" | "exp_fee_value" | "exp_fee_vat">, vatRate = 18) => feeOf(expectedChoice(l), l.price, vatRate);
/** שכר ההפקה שנסגר. null = עוד לא נסגר */
export const closedFee = (l: Pick<Lead, "price" | "fee_type" | "fee_value" | "fee_vat">, vatRate = 18) => feeOf(l, l.price, vatRate);
/** חלון "אירוע נסגר": מה שנסגר כבר, אחרת הבחירה הצפויה מהליד */
export const closingChoice = (l: Lead): FeeChoice => (l.fee_type ? { fee_type: l.fee_type, fee_value: l.fee_value, fee_vat: l.fee_vat ?? "incl" } : expectedChoice(l));
