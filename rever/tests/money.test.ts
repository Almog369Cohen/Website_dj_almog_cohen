// כספים מכרטיס הלקוח: סה"כ / שולם / נותר, תשלומים שמגיעים, סיכום חודשי, ושמירת "שולם"
import assert from "node:assert/strict";
import { closedFee, closingChoice, expectedChoice, expectedFee, feeOf, balanceOf, monthlyBalance, openBalances, byMonth, duePays, keepPaid, moneyOf, planRevealsHidden } from "../src/lib/money";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { clientView } from "../src/lib/portal";
import type { DB, EventPlan, Lead } from "../src/lib/types";

const L = (p: Partial<Lead> & { id: string }) => ({ name: p.id, phone: "0", event_type: "חתונה", source: "x", status: "won", created_at: "x", ...p }) as Lead;
const items = (...prices: number[]) => JSON.stringify(prices.map((price, i) => ({ id: "i" + i, service: "s" + i, price })));
const plan = (...rows: [number, string, number?][]) => JSON.stringify(rows.map(([amount, due, paid], i) => ({ id: "p" + i, name: "n" + i, amount, due, ...(paid ? { paid: { date: due, amount: paid, method: "transfer" } } : {}) })));
let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));

ok("סה״כ מהשורות; בלי שורות = מחיר הליד; שולם = רק מה שסומן; נותר לא שלילי", () => {
  const m = moneyOf(L({ id: "a", money_items: items(20000, 10000), money_plan: plan([10000, "2026-11-01", 10000], [20000, "2026-12-01"]) }), "2026-11-23");
  assert.deepEqual([m.total, m.paid, m.remaining, m.late], [30000, 10000, 20000, 0]);
  assert.equal(moneyOf(L({ id: "b", price: 15000 })).total, 15000);
  assert.equal(moneyOf(L({ id: "c", money_items: items(1000), money_plan: plan([2000, "2026-01-01", 2000]) })).remaining, 0);
  assert.equal(moneyOf(L({ id: "d", money_plan: plan([5000, "2026-11-20"]) }), "2026-11-23").late, 1);
  assert.equal(moneyOf(L({ id: "e", money_items: "garbage" })).total, 0);
});
ok("תשלומים שמגיעים: לא שולמו, מועד עבר או בתוך X ימים, ממוינים; לא מליד שלא רלוונטי", () => {
  const ls = [L({ id: "a", money_plan: plan([1, "2026-11-20"], [2, "2026-11-30"], [3, "2027-02-01"], [4, "2026-11-21", 4]) }), L({ id: "x", status: "lost", money_plan: plan([9, "2026-11-22"]) })];
  const d = duePays(ls, 14, "2026-11-23");
  assert.deepEqual(d.map((x) => [x.pay.amount, x.days, x.late]), [[1, -3, true], [2, 7, false]]);
});
ok("סיכום לפי חודש האירוע: רק סגורים עם תאריך", () => {
  const m = byMonth([L({ id: "a", event_date: "2026-12-02", money_items: items(30000), money_plan: plan([10000, "x", 10000]) }), L({ id: "b", event_date: "2026-12-20", price: 10000 }), L({ id: "c", event_date: "2027-01-05", status: "quote", price: 5 })]);
  assert.deepEqual(m, [{ month: "2026-12", events: 2, total: 40000, paid: 10000 }]);
});
ok("בלי הרשאת כספים: אי אפשר לסמן, לבטל או לשנות 'שולם' — שאר העריכה נשמרת", () => {
  const prev = plan([10000, "2026-11-01", 10000], [5000, "2026-12-01"]);
  const next = JSON.stringify([{ id: "p0", name: "שונה", amount: 10000, due: "2026-11-01" }, { id: "p1", name: "n1", amount: 6000, due: "2026-12-01", paid: { date: "x", amount: 6000, method: "cash" } }, { id: "p2", name: "חדש", amount: 1 }]);
  const r = JSON.parse(keepPaid(next, prev)!);
  assert.equal(r[0].name, "שונה"); assert.equal(r[0].paid.amount, 10000); // מחיקת "שולם" נדחתה
  assert.equal(r[1].amount, 6000); assert.equal(r[1].paid, undefined); // סימון "שולם" נדחה
  assert.equal(r.length, 3);
});
ok("התראה לצוות: תוכנית שחושפת שורה מוסתרת", () => {
  const mi = (...rows: [number, boolean?, string?][]) => JSON.stringify(rows.map(([price, show, service], i) => ({ id: "i" + i, service: service ?? "s" + i, price, show_client: show !== false })));
  const P = (...a: number[]) => JSON.stringify(a.map((amount, i) => ({ id: "p" + i, name: "n" + i, amount })));
  assert.equal(planRevealsHidden({ money_items: mi([20000], [9500], [2000, false]), money_plan: P(10000, 21500) }), true); // תוכנית על הסה"כ המלא
  assert.equal(planRevealsHidden({ money_items: mi([20000], [9500], [2000, false]), money_plan: P(10000, 19500) }), false); // תואמת לגלוי
  assert.equal(planRevealsHidden({ money_items: mi([20000], [9500]), money_plan: P(10000, 1) }), false); // אין שורה מוסתרת
  assert.equal(planRevealsHidden({ money_items: mi([20000], [2000, false]), money_plan: undefined }), false); // אין תוכנית
  // שורה עם מחיר ובלי שם שירות = גלויה (הזוג רואה אותה כ"שירות" ונספרת בסה"כ)
  assert.equal(planRevealsHidden({ money_items: mi([20000], [500, true, ""], [2000, false]), money_plan: P(20500) }), false);
  assert.equal(planRevealsHidden({ money_items: mi([20000], [500, true, ""], [2000, false]), money_plan: P(20000) }), true);
  // מוסתרת עם מחיר 0 (עלות בלבד) לא מסתירה את התוכנית
  assert.equal(planRevealsHidden({ money_items: mi([20000], [0, false]), money_plan: P(15000) }), false);
});
ok("עלות פנימית: לא משנה את מה שהלקוח משלם, ולא מגיעה לדף הלקוח בשני השרתים", () => {
  const lead = L({ id: "c", name: "דנה ויובל", money_items: JSON.stringify([{ id: "i1", service: "צילום", supplier: "סטודיו", price: 9000, show_client: true, cost: 7777, cost_paid: { date: "2026-11-02", amount: 7777, method: "bit", note: "סוד-ספק" } }]), money_plan: plan([9000, "2026-12-01"]) });
  const m = moneyOf(lead);
  assert.deepEqual([m.total, m.remaining], [9000, 9000]);
  const plan0 = { id: "c", portal_enabled: true, portal_sections: JSON.stringify({ payments: true }) } as EventPlan;
  const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: [] } as unknown as Pick<DB, "payments" | "docs" | "settings" | "members">;
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  for (const v of [clientView({ lead, plan: plan0, db }), (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan0, [], [], db.settings, [])]) {
    const flat = JSON.stringify(v);
    for (const secret of ["7777", "סוד-ספק", "cost", "bit"]) assert.ok(!flat.includes(secret), "דלף ללקוח: " + secret);
    assert.ok(flat.includes("9000"));
  }
});
ok("מאזן אירוע: הכנסה לרבר = רווח מספקים (+ שכר הפקה), לא מה שהזוג משלם; מה שהזוג עוד חייב ומה שאנחנו חייבים", () => {
  const items = JSON.stringify([
    { id: "a", service: "אולם", price: 20000, cost: 15000, cost_paid: { date: "2026-11-01", amount: 15000, method: "transfer" } },
    { id: "b", service: "צילום", price: 8000, cost: 6000, show_client: true },
    { id: "c", service: "הפקה", price: 4000, show_client: true },
  ]);
  const b = balanceOf(L({ id: "e", money_items: items, money_plan: plan([10000, "2026-11-01", 10000], [22000, "2026-12-01"]) }));
  // אולם 20000−15000 + צילום 8000−6000 = 7000. "הפקה" בלי עלות: כסף של הזוג, לא רווח. בלי שכר הפקה שהוזן = חסר
  assert.deepEqual([b.turnover, b.cost, b.supplierProfit, b.income, b.feeSource, b.paid, b.owedToUs, b.costPaid, b.weOwe], [32000, 21000, 7000, 7000, "missing", 10000, 22000, 15000, 6000]);
  assert.deepEqual(b.unpaidCosts.map((i) => i.id), ["b"]);
  const none = balanceOf(L({ id: "f", price: 12000 })); // בלי שורות: מחיר הליד הוא מחזור, לא הכנסה
  assert.deepEqual([none.turnover, none.cost, none.income, none.feeSource], [12000, 0, 0, "missing"]);
});
ok("סיכום חודשי: הכנסות רבר לפי חודש האירוע, הוצאות לפי התאריך שלהן; רווח נקי; התקציב של הזוג רק כמחזור", () => {
  const leads = [
    L({ id: "1", event_date: "2026-11-10", money_items: JSON.stringify([{ id: "a", service: "s", price: 30000, cost: 20000, show_client: true }]) }),
    L({ id: "2", event_date: "2026-11-20", price: 10000, fee_type: "fixed", fee_value: 3000 }),
    L({ id: "3", event_date: "2026-12-05", money_items: JSON.stringify([{ id: "a", service: "s", price: 5000, cost: 1000, show_client: true }]) }),
    L({ id: "4", event_date: "2026-11-15", status: "talk", price: 99999 }), // לא סגור
    L({ id: "5", event_date: "2027-01-03", price: 7000 }),
  ];
  const exp = [{ date: "2026-11-03", amount: 1500 }, { date: "2026-12-30", amount: 500 }, { date: "bad", amount: 9 }];
  const all = monthlyBalance(leads, exp);
  const nov = all.find((r) => r.month === "2026-11")!;
  // רווח מספק 10000 + שכר הפקה קבוע 3000; המחזור (30000 + 10000) לא נכנס להכנסה
  assert.deepEqual([nov.events, nov.income, nov.supplierProfit, nov.turnover, nov.missingFee, nov.expenses, nov.net], [2, 13000, 10000, 40000, 1, 1500, 11500]);
  const dec = all.find((r) => r.month === "2026-12")!;
  assert.deepEqual([dec.income, dec.supplierProfit, dec.expenses, dec.net], [4000, 4000, 500, 3500]);
  const y = monthlyBalance(leads, exp, 2026);
  assert.equal(y.length, 12); assert.ok(!y.some((r) => r.month.startsWith("2027")));
  assert.equal(y[0].net, 0);
});
ok("פתוחים: מי חייב לנו ולמי אנחנו חייבים, לפי תאריך האירוע; ליד שלא נסגר לא נכלל", () => {
  const leads = [
    L({ id: "late", event_date: "2027-02-01", money_items: JSON.stringify([{ id: "a", service: "s", price: 1000, cost: 600, show_client: true }]) }),
    L({ id: "early", event_date: "2026-12-01", money_items: JSON.stringify([{ id: "a", service: "s", price: 2000, cost: 900, cost_paid: { date: "x", amount: 900, method: "cash" } }]), money_plan: plan([2000, "2026-11-01", 2000]) }),
    L({ id: "open", status: "quote", price: 5000 }),
  ];
  const o = openBalances(leads);
  assert.deepEqual(o.owedToUs.map((x) => [x.lead.id, x.amount]), [["late", 1000]]);
  assert.deepEqual(o.weOwe.map((x) => [x.lead.id, x.amount]), [["late", 600]]);
});
ok("שכר הפקה צפוי: שלוש אפשרויות כמו שנסגר; ברירת מחדל % מהעסקה לפי אחוז רבר; חלון הסגירה מתחיל מהבחירה הצפויה", () => {
  const base = { id: "x", name: "x", phone: "", event_type: "", source: "", status: "talk", created_at: "", price: 100000 } as unknown as Lead;
  assert.deepEqual(expectedChoice(base), { fee_type: "pct", fee_value: 10, fee_vat: "incl" });
  assert.deepEqual(expectedFee(base), { amount: 10000, beforeVat: 8475, onTop: false });
  assert.equal(expectedFee({ ...base, rever_pct: 7 })!.amount, 7000);
  assert.deepEqual(expectedFee({ ...base, exp_fee_type: "fixed", exp_fee_value: 12000, exp_fee_vat: "excl" }), { amount: 12000, beforeVat: 12000, onTop: false });
  assert.deepEqual(expectedFee({ ...base, exp_fee_type: "pct_plus", exp_fee_value: 8, exp_fee_vat: "incl" }, 17), { amount: 8000, beforeVat: Math.round(8000 / 1.17), onTop: true });
  assert.equal(expectedFee({ ...base, price: undefined })!.amount, 0);
  assert.equal(feeOf({ fee_type: "pct" }, 1000), null);
  // חלון "אירוע נסגר": אם כבר נסגר — מה שנסגר; אחרת הבחירה הצפויה
  assert.deepEqual(closingChoice({ ...base, exp_fee_type: "fixed", exp_fee_value: 12000, exp_fee_vat: "excl" }), { fee_type: "fixed", fee_value: 12000, fee_vat: "excl" });
  assert.deepEqual(closingChoice(base), { fee_type: "pct", fee_value: 10, fee_vat: "incl" });
  assert.deepEqual(closingChoice({ ...base, exp_fee_type: "fixed", exp_fee_value: 1, fee_type: "pct", fee_value: 9 }), { fee_type: "pct", fee_value: 9, fee_vat: "incl" });
  assert.deepEqual(closedFee({ price: 50000, fee_type: "pct", fee_value: 10, fee_vat: "excl" }), { amount: 5000, beforeVat: 5000, onTop: false });
});
console.log(`\nכל ${n} בדיקות הכספים עברו`);
