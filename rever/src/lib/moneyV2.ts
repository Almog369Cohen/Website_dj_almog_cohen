/**
 * P2 (החלטת אלמוג): המחירים בשורות כוללים מע"מ; שכר הפקה "% בנוסף לעסקה" נכלל בסה"כ.
 * הכלל עצמו חי ב-src/lib/money.ts (feeItem / moneyOf) ומשוכפל ב-Code.gs (feeItem_ / clientView_).
 * כאן: פירוק מע"מ לשורה (לפני מע"מ / מע"מ / כולל), ו-compareTotals: מה השתנה לכל אירוע מול לפני P2.
 *
 * מודל מע"מ לשורה (MoneyItem.vat), למקרה שיידרש: חסר / "incl" = כולל (ברירת המחדל, ההחלטה),
 * "excl" = לפני מע"מ, "none" = פטור. הסה"כ משתמש רק ב"כולל" (lineVat כבוי).
 */
import { moneyItems, moneyOf } from "./money";

import type { Lead, MoneyItem } from "./types";

export type LineVat = NonNullable<MoneyItem["vat"]>;
export const LINE_VAT: Record<LineVat, string> = { incl: "כולל מע\"מ", excl: "לפני מע\"מ", none: "בלי מע\"מ (פטור)" };
/** ההחלטה: שכר "% בנוסף" בסה"כ (פעיל ב-moneyOf); מע"מ לפי שורה: לא (הכל כולל) */
export const MONEY_V2 = { feeInTotal: true, lineVat: false } as const;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** שורה אחת: לפני מע"מ, מע"מ, ובסה"כ ללקוח */
export function lineAmounts(i: Pick<MoneyItem, "price"> & { vat?: LineVat }, vatRate = 18) {
  const p = Number(i.price) || 0;
  const k = 1 + vatRate / 100;
  const mode: LineVat = i.vat ?? "incl";
  if (mode === "none") return { net: p, vat: 0, gross: p, mode };
  if (mode === "excl") return { net: p, vat: r2(p * k - p), gross: r2(p * k), mode };
  return { net: r2(p / k), vat: r2(p - p / k), gross: p, mode };
}

/** מה השתנה בכל אירוע מול החישוב שלפני P2 (בלי שכר ההפקה): לפני / אחרי / הפרש */
export function compareTotals(leads: Lead[], vatRate = 18) {
  return leads
    .map((l) => {
      const own = moneyItems(l);
      const before = own.length ? own.reduce((s, i) => s + (Number(i.price) || 0), 0) : Number(l.price) || 0;
      const after = moneyOf(l, undefined, vatRate).total;
      return { id: l.id, name: l.name, now: before, next: after, diff: r2(after - before) };
    })
    .filter((x) => x.diff !== 0);
}
