/**
 * P2 (החלטת אלמוג): המחירים כוללים מע"מ; שכר הפקה "% בנוסף לעסקה" נכלל בסה"כ כשורה "שכר הפקה"
 * (לזוג רק אם סומן להציג). "% מהעסקה" / סכום קבוע: בתוך העסקה, לא משנים את הסה"כ.
 * אותו חישוב בצוות (moneyOf), בדף הזוג וב-PDF (clientView), וב-Code.gs (clientView_). נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { balanceOf, feeItem, moneyOf, planRevealsHidden, VAT_NOTE } from "../src/lib/money";
import { compareTotals, lineAmounts, MONEY_V2 } from "../src/lib/moneyV2";
import { clientView } from "../src/lib/portal";
import type { DB, EventPlan, Lead } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
let seq = 0;
const L = (x: Partial<Lead>): Lead => ({ id: "L" + ++seq, name: "זוג סינתטי " + seq, phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", ...x }) as Lead;
const items = (xs: object[]) => JSON.stringify(xs.map((x, i) => ({ id: "i" + i, service: "שירות " + i, show_client: true, ...x })));
const pays = (xs: [number, boolean][]) => JSON.stringify(xs.map(([amount, paid], i) => ({ id: "p" + i, name: "תשלום " + i, amount, ...(paid ? { paid: { date: "2026-02-01", amount, method: "transfer" } } : {}) })));
const plan = { id: "x", portal_enabled: true, portal_sections: JSON.stringify({ payments: true, payment_plan: true }) } as EventPlan; // פרטיות קודם: תוכנית התשלומים במתג נפרד
const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר", vat_rate: 18 }], members: [] } as unknown as Pick<DB, "payments" | "docs" | "settings" | "members">;
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
const gsView = (l: Lead) => JSON.parse(JSON.stringify((ctx.clientView_ as (...a: unknown[]) => unknown)(l, { ...plan, id: l.id }, [], [], db.settings, [])));
const tsView = (l: Lead) => JSON.parse(JSON.stringify(clientView({ lead: l, plan: { ...plan, id: l.id }, db })));

ok("ההחלטה: שכר '% בנוסף' בסה\"כ, המחירים כוללים מע\"מ", () => {
  assert.deepEqual(MONEY_V2, { feeInTotal: true, lineVat: false });
  assert.equal(VAT_NOTE, "כולל מע״מ");
});

ok("שורת שכר הפקה: רק '% בנוסף לעסקה' שנסגר; לפני מע\"מ מומר לכולל; ברירת מחדל מוסתרת מהזוג", () => {
  assert.deepEqual(feeItem(L({ price: 100000, fee_type: "pct_plus", fee_value: 10, fee_vat: "incl" })), { id: "fee", service: "שכר הפקה", price: 10000, show_client: false });
  assert.equal(feeItem(L({ price: 100000, fee_type: "pct_plus", fee_value: 10, fee_vat: "excl" }))!.price, 11800);
  assert.equal(feeItem(L({ price: 100000, fee_type: "pct_plus", fee_value: 10, fee_vat: "excl" }), 17)!.price, 11700);
  assert.equal(feeItem(L({ price: 100000, fee_type: "pct_plus", fee_value: 10, fee_show_client: true }))!.show_client, true);
  for (const fee_type of ["pct", "fixed"] as const) assert.equal(feeItem(L({ price: 100000, fee_type, fee_value: 10 })), null, fee_type);
  assert.equal(feeItem(L({ price: 100000, exp_fee_type: "pct_plus", exp_fee_value: 10 })), null); // צפוי בלבד: עוד לא בסכומים
  assert.equal(feeItem(L({ price: 0, fee_type: "pct_plus", fee_value: 10 })), null);
});

ok("צוות (moneyOf): הסה\"כ, הנותר והרווח כוללים את השכר; '% מהעסקה' וסכום קבוע לא משנים", () => {
  const l = L({ price: 50000, money_items: items([{ price: 30000, cost: 25000 }, { price: 20000 }]), fee_type: "pct_plus", fee_value: 10, fee_vat: "excl", money_plan: pays([[10000, true]]) });
  const m = moneyOf(l);
  assert.deepEqual([m.total, m.paid, m.remaining], [55900, 10000, 45900]);
  assert.equal(m.items.at(-1)!.id, "fee");
  // הכנסה לרבר: שכר "% בנוסף" (5000 לפני מע"מ = 5900) + רווח מהספק (30000−25000). לא הסה"כ של הזוג פחות עלויות
  assert.deepEqual([balanceOf(l).fee, balanceOf(l).supplierProfit, balanceOf(l).income, balanceOf(l).turnover], [5900, 5000, 10900, 55900]);
  for (const fee_type of ["pct", "fixed"] as const) assert.equal(moneyOf(L({ price: 50000, fee_type, fee_value: 10 })).total, 50000);
  // בלי שורות: מחיר הליד + השכר
  assert.equal(moneyOf(L({ price: 40000, fee_type: "pct_plus", fee_value: 10 })).total, 44000);
});

ok("דף הזוג / PDF: שורת 'שכר הפקה' רק כשסומן להציג; אחרת לא בשורות ולא בסה\"כ; תמיד 'כולל מע\"מ'", () => {
  const hidden = L({ price: 50000, money_items: items([{ price: 50000 }]), fee_type: "pct_plus", fee_value: 10 });
  const shown = { ...hidden, id: "L-shown", fee_show_client: true };
  const h = tsView(hidden).payments, s = tsView(shown).payments;
  assert.deepEqual([h.total, h.items.length, h.vat_included], [50000, 1, true]);
  assert.deepEqual([s.total, s.items.map((i: { service: string }) => i.service), s.balance], [55000, ["שירות 0", "שכר הפקה"], 55000]);
  // בלי שורות: מחיר הליד + שורת השכר הגלויה
  const bare = L({ price: 40000, fee_type: "pct_plus", fee_value: 10, fee_vat: "excl", fee_show_client: true });
  assert.equal(tsView(bare).payments.total, 40000 + 4720);
});

ok("שכר מוסתר ותוכנית תשלומים שכוללת אותו = 'פרטי התשלום יעודכנו' (לא חושפים את השכר דרך ההפרש)", () => {
  const l = L({ price: 50000, money_items: items([{ price: 50000 }]), fee_type: "pct_plus", fee_value: 10, money_plan: pays([[55000, false]]) });
  assert.equal(planRevealsHidden(l), true);
  assert.equal(tsView(l).payments.pending, true);
  assert.equal(planRevealsHidden({ ...l, fee_show_client: true }), false);
  assert.equal(planRevealsHidden({ ...l, money_plan: pays([[50000, false]]) }), false);
});

ok("Code.gs זהה ל-TypeScript (דף הזוג) בכל המקרים", () => {
  const cases = [
    L({ price: 50000, money_items: items([{ price: 50000 }]), fee_type: "pct_plus", fee_value: 10 }),
    L({ price: 50000, money_items: items([{ price: 50000 }, { price: 3000, show_client: false }]), fee_type: "pct_plus", fee_value: 12, fee_vat: "excl", fee_show_client: true, money_plan: pays([[20000, true], [39720, false]]) }),
    L({ price: 40000, fee_type: "pct_plus", fee_value: 10, fee_vat: "excl", fee_show_client: true }),
    L({ price: 50000, money_items: items([{ price: 50000 }]), fee_type: "pct_plus", fee_value: 10, money_plan: pays([[55000, false]]) }),
    L({ price: 50000, money_items: items([{ price: 50000 }]), fee_type: "pct", fee_value: 10, fee_show_client: true }),
    L({ price: 30000 }),
  ];
  for (const l of cases) assert.deepEqual(gsView(l).payments, tsView(l).payments, l.id);
});

ok("compareTotals: רק אירועים עם '% בנוסף' משתנים, עם לפני / אחרי / הפרש", () => {
  const a = L({ name: "א", price: 100000, fee_type: "pct_plus", fee_value: 10 });
  const b = L({ name: "ב", price: 100000, fee_type: "pct", fee_value: 10 });
  const c = L({ name: "ג", price: 100000 });
  assert.deepEqual(compareTotals([a, b, c]), [{ id: a.id, name: "א", now: 100000, next: 110000, diff: 10000 }]);
});

ok("פירוק מע\"מ לשורה (כולל, ברירת המחדל)", () => {
  assert.deepEqual(lineAmounts({ price: 11800 }), { net: 10000, vat: 1800, gross: 11800, mode: "incl" });
});

console.log(`כל ${n} בדיקות שכר ההפקה בסה"כ (P2) עברו`);
