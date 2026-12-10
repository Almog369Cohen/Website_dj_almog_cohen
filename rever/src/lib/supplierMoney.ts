/**
 * מקור אחד למחיר ספק: client_price של ספק האירוע (event_plans.suppliers). כאן: ספקים עם מחיר שעוד אין להם שורת כסף
 * (לפי supplier_id, אחרת לפי שם), כדי להציע "הוסף לכספים" בלשונית הכספים. טהור; נבדק ב-tests/event-suppliers.test.ts
 */
import type { MoneyItem, Supplier } from "./types";
import { SUPPLIER_CATEGORIES } from "./types";

/** "₪8,000" / "8000" / "8,000 ש״ח" → 8000. טווח ("8,000–10,000") או טקסט = undefined */
export function priceNum(v: unknown): number | undefined {
  const s = String(v ?? "").replace(/[₪\s,]/g, "").replace(/ש["״']?ח/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return undefined;
  const n = Math.round(Number(s));
  return n > 0 ? n : undefined;
}
const key = (s: unknown) => String(s ?? "").trim().toLowerCase();
export function suppliersMissingMoney(suppliers: Supplier[], items: MoneyItem[]): { s: Supplier; price: number }[] {
  return suppliers
    .filter((s) => s.name?.trim())
    .map((s) => ({ s, price: priceNum(s.client_price) }))
    .filter((x): x is { s: Supplier; price: number } => !!x.price)
    .filter(({ s }) => !items.some((i) => (s.supplier_id && i.supplier_id === s.supplier_id) || (!!i.supplier && key(i.supplier) === key(s.name))));
}
/** שורת כסף חדשה מספק אירוע (הזוג לא רואה אותה עד שמסמנים) */
export function moneyItemFromSupplier(s: Supplier, price: number, id: string): MoneyItem {
  const service = s.role || SUPPLIER_CATEGORIES.find((c) => c.id === s.category)?.label || s.name;
  return { id, service: service.slice(0, 120), supplier: s.name.trim().slice(0, 120), ...(s.supplier_id ? { supplier_id: s.supplier_id } : {}), price, show_client: false };
}
