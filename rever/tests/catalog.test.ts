// קטלוג ספקים: ייבוא, הצעה לזוג, "נסגר", ושפרטים פנימיים לא מגיעים ללקוח
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { buildSuppliers, byCategory, categoryId, closeSupplier, guessSupplierColumns, instagramHandle, suggestedIds, toggleSuggested } from "../src/lib/catalog";
import { clientView } from "../src/lib/portal";
import type { CatalogSupplier, DB, EventPlan, Lead } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const S = (p: Partial<CatalogSupplier> & { id: string }): CatalogSupplier => ({ category: "photo", name: p.id, active: true, ...p });

ok("קטגוריה מטקסט חופשי ואינסטגרם מכל צורה", () => {
  assert.deepEqual(["צילום", "📸 צילום", "photo", "צלם וידאו", "אולם", "תאורה והגברה", "DJ", "משהו אחר", ""].map(categoryId), ["photo", "photo", "photo", "photo", "venue", "light", "dj", "other", "other"]);
  assert.deepEqual(["@studio.x", "https://www.instagram.com/studio_x/?igsh=abc", "instagram.com/name", "not a handle!", ""].map(instagramHandle), ["studio.x", "studio_x", "name", undefined, undefined]);
});

ok("ייבוא: כותרות בעברית או באנגלית, דילוג על כפולים ושורות בלי שם", () => {
  assert.deepEqual(guessSupplierColumns(["Name", "קטגוריה", "Instagram", "טלפון", "הערות"]), { name: 0, category: 1, instagram: 2, phone: 3, notes: 4 });
  const rows = [
    ["שם הספק", "תחום", "אינסטגרם", "נייד", "פירוט"],
    ["סטודיו א", "צילום", "@studio_a", "050-1", "מומלץ"],
    ["סטודיו א", "צילום", "", "", ""], // כפול בתוך הקובץ
    ["", "צילום", "", "", ""], // בלי שם
    ["קיים", "DJ", "", "", ""], // כבר בקטלוג
    ["פרחי חן", "פרחים", "instagram.com/flowers", "", ""],
  ];
  const r = buildSuppliers(rows, [S({ id: "x", name: "קיים", category: "dj" })]);
  assert.deepEqual(r.add.map((s) => [s.name, s.category, s.instagram ?? null, s.phone ?? null, s.active]), [["סטודיו א", "photo", "studio_a", "050-1", true], ["פרחי חן", "design", "flowers", null, true]]);
  assert.equal(r.skipped, 3);
  assert.deepEqual(buildSuppliers([["טלפון"], ["050"]], []).missing, ["name"]);
});

ok("הצעה לזוג: הדלקה, כיבוי, ונתון פגום לא מפיל", () => {
  let plan: EventPlan = { id: "e" };
  plan = { ...plan, ...toggleSuggested(plan, "a", true) };
  plan = { ...plan, ...toggleSuggested(plan, "b", true) };
  plan = { ...plan, ...toggleSuggested(plan, "a", true) }; // לא מכפיל
  assert.deepEqual(suggestedIds(plan), ["b", "a"]);
  plan = { ...plan, ...toggleSuggested(plan, "b", false) };
  assert.deepEqual(suggestedIds(plan), ["a"]);
  assert.deepEqual(suggestedIds({ suggested_suppliers: "{bad" }), []);
});

ok("לפי קטגוריה: רק פעילים, בסדר הקטגוריות; ספק לא פעיל שכבר מוצע נשאר", () => {
  const list = [S({ id: "1", category: "dj", name: "ב" }), S({ id: "2", category: "venue" }), S({ id: "3", category: "dj", name: "א" }), S({ id: "4", category: "dj", active: false }), S({ id: "5", category: "photo", active: false })];
  const g = byCategory(list, ["5"]);
  assert.deepEqual(g.map((x) => [x.id, x.items.map((i) => i.id)]), [["venue", ["2"]], ["photo", ["5"]], ["dj", ["3", "1"]]]);
});

ok("נסגר: נכנס לספקי האירוע (מאושר); מנהל מקבל שורת כסף עם מחיר ועלות, עובד תפעול לא", () => {
  const s = S({ id: "s1", name: "סטודיו", category: "photo", phone: "050" });
  const admin = closeSupplier(s, { service: "צילום וידאו", price: 9000, cost: 7000, showClient: true }, { suppliers: [], items: [] }, true);
  assert.equal(admin.suppliers.length, 1);
  assert.deepEqual([admin.suppliers[0].name, admin.suppliers[0].confirmed, admin.suppliers[0].category, admin.suppliers[0].phone], ["סטודיו", true, "photo", "050"]);
  assert.deepEqual(admin.items.map((i) => [i.service, i.supplier, i.price, i.cost]), [["צילום וידאו", "סטודיו", 9000, 7000]]);
  const ops = closeSupplier(s, { service: "", price: 9000, cost: 7000, showClient: false }, { suppliers: [{ id: "x", role: "צילום", name: "סטודיו", category: "photo", confirmed: false }], items: [] }, false);
  assert.equal(ops.suppliers.length, 1); assert.equal(ops.suppliers[0].confirmed, true); // קיים: מסומן מאושר, לא נוסף שוב
  assert.deepEqual([ops.items.length, ops.moneyAdded], [0, false]);
});

ok("דף הלקוח: טלפון והערות של ספק מוצע לא מגיעים לזוג, בשני השרתים", () => {
  const lead = { id: "e", name: "דנה ויובל", status: "won", event_type: "חתונה", phone: "0", source: "x", created_at: "x" } as Lead;
  const plan = { id: "e", portal_enabled: true, suggested_suppliers: JSON.stringify(["s1"]) } as EventPlan;
  const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: [], suppliers: [S({ id: "s1", name: "סטודיו", phone: "050-9998887", notes: "הערה-פנימית-סודית", instagram: "studio" })] } as unknown as DB;
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  for (const v of [clientView({ lead, plan, db }), (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], db.settings, [], db.suppliers)]) {
    const flat = JSON.stringify(v);
    for (const secret of ["050-9998887", "הערה-פנימית-סודית"]) assert.ok(!flat.includes(secret), "דלף ללקוח: " + secret);
  }
});

console.log(`כל ${n} בדיקות קטלוג הספקים עברו`);
