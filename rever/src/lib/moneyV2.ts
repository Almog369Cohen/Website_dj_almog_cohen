/**
 * הכנה בלבד (P2, ממתין להחלטה של אלמוג): שכר ההפקה בסה"כ, ומע"מ לפי שורה.
 * שום מסך / סכום לא משתמש בזה עדיין. הסכומים במערכת ממשיכים לבוא מ-moneyOf (src/lib/money.ts).
 *
 * מודל מע"מ לשורה (MoneyItem.vat):
 *   "incl"  המחיר שהוזן כולל מע"מ (ברירת המחדל: זה מה שכל השורות היום)
 *   "excl"  המחיר שהוזן לפני מע"מ: ללקוח = מחיר × (1 + מע"מ)
 *   "none"  פטור / בלי מע"מ (ספק עוסק פטור, החזר הוצאות): ללקוח = המחיר, מע"מ 0
 *
 * שכר ההפקה בסה"כ: רק כשהסוג "% בנוסף לעסקה" (pct_plus) הוא נוסף למה שהלקוח משלם.
 * "% מהעסקה" / "סכום קבוע" כבר בתוך המחיר (רבר לוקחת מתוכו), ולא משנים את הסה"כ.
 *
 * הבטחה (נבדק ב-tests/money-v2.test.ts): בלי vat בשורות ובלי feeInTotal, הסה"כ זהה בדיוק ל-moneyOf.
 */
import { closedFee, expectedFee, moneyItems, moneyOf } from "./money";
import type { Lead, MoneyItem } from "./types";

export type LineVat = NonNullable<MoneyItem["vat"]>;
export const LINE_VAT: Record<LineVat, string> = { incl: "כולל מע\"מ", excl: "לפני מע\"מ", none: "בלי מע\"מ (פטור)" };
/** ההחלטה עוד לא התקבלה: כבוי. הדלקה = שינוי במסכים, לא כאן */
export const MONEY_V2 = { feeInTotal: false, lineVat: false } as const;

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

export interface TotalsV2 {
  /** מה שהלקוח משלם בסה"כ */
  total: number;
  net: number;
  vat: number;
  /** שכר ההפקה שנוסף לסה"כ (רק pct_plus, ורק כש-feeInTotal) */
  feeAdded: number;
  lines: ReturnType<typeof lineAmounts>[];
}

/** הסה"כ המוצע. opts כבויים = בדיוק כמו היום */
export function totalsV2(l: Lead, opts: { feeInTotal?: boolean; lineVat?: boolean; vatRate?: number } = {}): TotalsV2 {
  const rate = opts.vatRate ?? 18;
  const items = moneyItems(l);
  const lines = items.length
    ? items.map((i) => lineAmounts(opts.lineVat ? i : { price: i.price }, rate))
    : [lineAmounts({ price: Number(l.price) || 0 }, rate)];
  // שכר ההפקה: מה שנסגר, ואם עוד לא נסגר: הצפוי
  const fee = l.fee_type ? closedFee(l, rate) : expectedFee(l, rate);
  const feeVat = (l.fee_type ? l.fee_vat : l.exp_fee_vat) ?? "incl";
  const on = !!(opts.feeInTotal && fee?.onTop);
  const feeNet = on ? fee!.beforeVat : 0;
  const feeGross = on ? (feeVat === "incl" ? fee!.amount : r2(fee!.amount * (1 + rate / 100))) : 0;
  const sum = (k: "net" | "vat" | "gross") => r2(lines.reduce((s, x) => s + x[k], 0));
  return { total: r2(sum("gross") + feeGross), net: r2(sum("net") + feeNet), vat: r2(sum("vat") + feeGross - feeNet), feeAdded: feeGross, lines };
}

/** להחלטה: מה היה משתנה בכל אירוע אם מדליקים (לפני / אחרי / הפרש). בלי לשנות כלום */
export function compareTotals(leads: Lead[], opts: { feeInTotal?: boolean; lineVat?: boolean; vatRate?: number }) {
  return leads
    .map((l) => {
      const now = moneyOf(l).total;
      const next = totalsV2(l, opts).total;
      return { id: l.id, name: l.name, now, next, diff: r2(next - now) };
    })
    .filter((x) => x.diff !== 0);
}
