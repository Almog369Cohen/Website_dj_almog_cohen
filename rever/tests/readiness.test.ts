/**
 * מוכנות — מספר אחד: פריטי "לפני" בצ'קליסט, כולל פריטים אוטומטיים מהנתונים (ספקים / מקדמה / תשלום אחרון / חוזה), ידני גובר.
 * אותו מספר ב-TS (רשימה, כרטיס, דף הלקוח) וב-Code.gs (דף הלקוח בשרת). נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { autoChecks, checkItems, eventProgress, isDone, planOf, planView, readiness } from "../src/lib/events";
import { eventSummaries } from "../src/lib/cardSummary";
import { clientView } from "../src/lib/portal";
import type { DB, EventPlan, Lead } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const lead = { id: "L1", name: "נועה ועידו", phone: "0500000001", event_type: "חתונה", event_date: "2027-03-14", status: "won", price: 30000, created_at: "x" } as Lead;
const sup = (confirmed: boolean, name = "ספק") => ({ id: "s" + Math.random(), name, role: "DJ", confirmed });
const base = (p: Partial<EventPlan> = {}): EventPlan => ({ id: "L1", ...p });

ok("ספקים: אוטומטי כשיש ≥1 וכולם אישרו; 3/5 = לא; בלי ספקים = אין מצב אוטומטי", () => {
  const all = planView(base({ suppliers: JSON.stringify([sup(true), sup(true), sup(true), sup(true), sup(true)]) }), lead);
  assert.deepEqual(all.auto.suppliers, { done: true, note: "אוטומטי · 5/5 אישרו" });
  assert.equal(isDone(all, "suppliers"), true);
  const some = planView(base({ suppliers: JSON.stringify([sup(true), sup(true), sup(true), sup(false), sup(false)]) }), lead);
  assert.equal(some.auto.suppliers.done, false);
  assert.equal(some.auto.suppliers.note, "אוטומטי · 3/5 אישרו");
  assert.equal(planView(base(), lead).auto.suppliers, undefined);
});
ok("מקדמה = התשלום הראשון בתוכנית שולם; תשלום אחרון = נשאר 0", () => {
  const plan = [{ id: "p1", name: "מקדמה", amount: 10000, paid: { at: "2026-01-01", amount: 10000 } }, { id: "p2", name: "יתרה", amount: 20000 }];
  const half = planView(base(), { ...lead, money_plan: JSON.stringify(plan) } as Lead);
  assert.equal(half.auto.deposit.done, true);
  assert.equal(half.auto.final_payment.done, false);
  const full = planView(base(), { ...lead, money_plan: JSON.stringify([plan[0], { ...plan[1], paid: { at: "2026-02-01", amount: 20000 } }]) } as Lead);
  assert.equal(full.auto.final_payment.done, true);
  assert.equal(full.auto.final_payment.note, "אוטומטי · שולם הכל");
});
ok("חוזה: נחתם = אוטומטי ✓; לו\"ז עם 5 שורות = רק רמז, לא מסומן", () => {
  const tl = ["16:00", "18:30", "19:30", "21:00", "22:00"].map((time, i) => ({ id: "t" + i, time, title: "שורה " + i }));
  const v = planView(base({ contract_status: "signed", timeline: JSON.stringify(tl) }), lead);
  assert.equal(isDone(v, "contract"), true);
  assert.deepEqual(v.auto.timeline, { done: false, note: "לו״ז קיים · 5 שורות" });
  assert.equal(isDone(v, "timeline"), false);
});
ok("ידני גובר: ספקים כולם אישרו אבל סומן ידנית ✕ = לא בוצע, ומסומן 'ידני'", () => {
  const v = planView(base({ suppliers: JSON.stringify([sup(true)]), checklist: JSON.stringify({ suppliers: false }) }), lead);
  assert.equal(isDone(v, "suppliers"), false);
  const it = checkItems(v).find((i) => i.id === "suppliers")!;
  assert.equal(it.manual, true);
  assert.equal(it.auto, undefined);
  // ידני שמסכים עם האוטומטי: בלי "ידני"
  const same = checkItems(planView(base({ suppliers: JSON.stringify([sup(true)]), checklist: JSON.stringify({ suppliers: true }) }), lead)).find((i) => i.id === "suppliers")!;
  assert.equal(same.manual, undefined);
});
ok("מוכנות = רק פריטי 'לפני': פריט שהועבר ל'אחרי' לא נספר", () => {
  const meta = { items: { invoice: { section: "after" } } };
  const v = planView(base({ checklist: JSON.stringify({ contract: true, meeting: true }), check_meta: JSON.stringify(meta) }), lead);
  const r = readiness(v);
  assert.equal(r.total, 7);
  assert.equal(r.done, 2);
  assert.equal(r.pct, 29);
});
ok("תצוגה: בלי תיק = '—' (לא 0%); אחרי האירוע = 'אחרי האירוע x/y'; לפני = 'מוכנות 25% · 2/8'", () => {
  const db = { event_plans: [] } as unknown as DB;
  assert.equal(eventProgress(planOf(db, lead), 30).short, "—");
  assert.equal(eventProgress(planOf(db, lead), 30).phase, "empty");
  const after = planView(base({ checklist: JSON.stringify({ "x:a": true }), extra_checks: JSON.stringify(["a", "b"]), check_meta: JSON.stringify({ items: { "x:a": { section: "after" }, "x:b": { section: "after" } } }) }), lead);
  assert.equal(eventProgress(after, -3).label, "אחרי האירוע 1/2");
  const before = planView(base({ checklist: JSON.stringify({ contract: true, meeting: true }) }), lead);
  assert.equal(eventProgress(before, 10).label, "מוכנות 25% · 2/8");
});
ok("סיכום 'הכנה' בכרטיס = הצ'קליסט המלא; לזוג רק מהשלבים שנבחרו; TS = Code.gs", () => {
  const plan = base({
    suppliers: JSON.stringify([sup(true), sup(true)]),
    contract_status: "signed",
    checklist: JSON.stringify({ meeting: true, venue: false }),
    portal_sections: JSON.stringify({ status: true }),
    client_steps: JSON.stringify(["contract", "suppliers", "deposit", "timeline"]),
  });
  const l = { ...lead, money_plan: JSON.stringify([{ id: "p1", name: "מקדמה", amount: 5000, paid: { at: "2026-01-01", amount: 5000 } }]) } as Lead;
  const db = { event_plans: [plan], payments: [], docs: [], settings: [{ id: "main", vat_rate: 18 }], members: [], tasks: [], guests: [], files: [] } as unknown as DB;
  const v = planOf(db, l);
  const r = readiness(v);
  assert.deepEqual([r.done, r.total], [4, 8]); // חוזה, ספקים, מקדמה (אוטומטי) + פגישה (ידני)
  assert.match(eventSummaries(db, l, v, { prices: true, today: "2026-12-01" }).prep, /^מוכנות 50% · 4\/8/);
  const ts = clientView({ lead: l, plan, db });
  assert.equal(ts.readiness, 75); // פרטיות קודם: לזוג רק מהשלבים שנבחרו (3 מ-4), לא 4/8 הפנימי
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  const gs = JSON.parse(JSON.stringify((ctx.clientView_ as (...a: unknown[]) => unknown)(l, plan, [], [], db.settings, [], []))) as typeof ts;
  assert.equal(gs.readiness, 75);
  assert.deepEqual(gs.steps, ts.steps);
  assert.deepEqual(ts.steps!.map((s) => s.done), [true, true, true, false]);
});
ok("autoChecks בלי ליד: רק חוזה / ספקים / לו\"ז (בלי כסף)", () => {
  const a = autoChecks(undefined, planView(base({ contract_status: "signed" })));
  assert.deepEqual(Object.keys(a), ["contract"]);
});
console.log(`\nכל ${n} בדיקות המוכנות עברו`);
