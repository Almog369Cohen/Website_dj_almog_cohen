// קטלוג ספקים: ייבוא, הצעה לזוג, "נסגר", ושפרטים פנימיים לא מגיעים ללקוח
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { buildSuppliers, byCategory, catalogFromEvent, categoryId, closeSupplier, contractState, findInCatalog, guessSupplierColumns, instagramHandle, isSame, suggestedIds, supplierHistory, toggleSuggested } from "../src/lib/catalog";
import { clientView } from "../src/lib/portal";
import type { CatalogSupplier, DB, EventPlan, Lead } from "../src/lib/types";
const OLD_ON = { status: true, tasks: true, guests: true, timeline: true, suppliers: true, details: true, payments: false }; // ברירת המחדל הישנה, במפורש (היום הכל כבוי)

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const S = (p: Partial<CatalogSupplier> & { id: string }): CatalogSupplier => ({ category: "photo", name: p.id, active: true, ...p });

ok("קטגוריה מטקסט חופשי ואינסטגרם מכל צורה", () => {
  assert.deepEqual(["צילום", "📸 צילום", "photo", "צלם וידאו", "אולם", "תאורה והגברה", "DJ", "משהו אחר", ""].map(categoryId), ["photo", "photo", "photo", "video", "venue", "light", "dj", "other", "other"]);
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
  assert.deepEqual(r.add.map((s) => [s.name, s.category, s.instagram ?? null, s.phone ?? null, s.active]), [["סטודיו א", "photo", "studio_a", "050-1", true], ["פרחי חן", "flowers", "flowers", null, true]]);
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
  const plan = { id: "e", portal_enabled: true, portal_sections: JSON.stringify(OLD_ON), suggested_suppliers: JSON.stringify(["s1"]) } as EventPlan;
  const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: [], suppliers: [S({ id: "s1", name: "סטודיו", phone: "050-9998887", notes: "הערה-פנימית-סודית", instagram: "studio" })] } as unknown as DB;
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  for (const v of [clientView({ lead, plan, db }), (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], db.settings, [], db.suppliers)]) {
    const flat = JSON.stringify(v);
    for (const secret of ["050-9998887", "הערה-פנימית-סודית"]) assert.ok(!flat.includes(secret), "דלף ללקוח: " + secret);
  }
});

ok("חיבור לקטלוג: לפי supplier_id; שורה ישנה בלי מזהה לפי שם וקטגוריה; 'נסגר' שומר את המזהה גם בכסף", () => {
  const s = S({ id: "s1", name: "סטודיו א", category: "photo" });
  assert.ok(isSame({ supplier_id: "s1", name: "שם אחר", category: "dj" }, s));
  assert.ok(!isSame({ supplier_id: "s2", name: "סטודיו א", category: "photo" }, s)); // מזהה אחר גובר על שם זהה
  assert.ok(isSame({ name: "  סטודיו  א ", category: "photo" }, s));
  assert.ok(!isSame({ name: "סטודיו א", category: "dj" }, s));
  const r = closeSupplier(s, { service: "צילום", price: 9000, cost: 7000, showClient: true }, { suppliers: [], items: [] }, true);
  assert.equal(r.suppliers[0].supplier_id, "s1"); assert.equal(r.items[0].supplier_id, "s1");
  assert.equal(findInCatalog(r.suppliers[0], [S({ id: "x" }), s])!.id, "s1");
  const n = catalogFromEvent({ id: "e1", role: "צלם וידאו", name: " וידאו בע״מ ", phone: "050", contract_url: "https://x" });
  assert.deepEqual([n.name, n.category, n.phone, n.active, "contract_url" in n], ["וידאו בע״מ", "video", "050", true, false]);
});

ok("היסטוריה: הוצע / נסגר / בוטל, מהחדש לישן, עם מחיר ועלות מהכסף של הלקוח; סה״כ רק ממה שנסגר", () => {
  const s = S({ id: "s1", name: "סטודיו א", category: "photo" });
  const L = (id: string, status: string, date: string, items: object[] = []) => ({ id, name: "זוג " + id, status, event_date: date, event_type: "חתונה", money_items: JSON.stringify(items) }) as unknown as Lead;
  const db = {
    leads: [
      L("a", "won", "2026-05-01", [{ id: "1", service: "צילום", supplier_id: "s1", price: 9000, cost: 7000 }, { id: "2", service: "אולם", price: 20000, cost: 15000 }]),
      L("b", "quote", "2026-09-01"),
      L("c", "lost", "2026-07-01"),
      L("d", "won", "2026-06-01", [{ id: "3", service: "צילום", supplier: "סטודיו א", price: 8000, cost: 6000 }]), // שורה ישנה: לפי שם
      L("e", "won", "2026-08-01"), // לא קשור
    ],
    event_plans: [
      { id: "a", suppliers: JSON.stringify([{ id: "x", role: "צילום", name: "סטודיו א", supplier_id: "s1", confirmed: true, contract_url: "https://c/a" }]) },
      { id: "b", suggested_suppliers: JSON.stringify(["s1"]) },
      { id: "c", suggested_suppliers: JSON.stringify(["s1"]) },
      { id: "d", suppliers: JSON.stringify([{ id: "y", role: "צילום", name: "סטודיו א", category: "photo", confirmed: true }]) },
      { id: "e", suppliers: JSON.stringify([{ id: "z", role: "צילום", name: "אחר", category: "photo", confirmed: true }]) },
    ],
  } as unknown as Pick<DB, "leads" | "event_plans">;
  const h = supplierHistory(db, s);
  assert.deepEqual(h.rows.map((r) => [r.lead.id, r.status, r.price, r.cost]), [["b", "הוצע", 0, 0], ["c", "בוטל", 0, 0], ["d", "נסגר", 8000, 6000], ["a", "נסגר", 9000, 7000]]);
  assert.deepEqual([h.closed, h.suggested, h.price, h.cost], [2, 1, 17000, 13000]);
  assert.equal(h.rows.find((r) => r.lead.id === "a")!.contract_url, "https://c/a");
});

ok("תוקף חוזה: פג / פג בקרוב (30 יום) / בתוקף / בלי תאריך", () => {
  assert.deepEqual(["2026-01-01", "2026-12-20", "2027-06-01", undefined].map((u) => contractState(u, "2026-12-04")), ["expired", "soon", "ok", null]);
});

ok("דף הלקוח: חוזים (של הספק ושל האירוע) לא מגיעים לזוג, בשני השרתים", () => {
  const lead = { id: "e", name: "דנה ויובל", status: "won", event_type: "חתונה", phone: "0", source: "x", created_at: "x" } as Lead;
  const plan = { id: "e", portal_enabled: true, portal_sections: JSON.stringify(OLD_ON), suggested_suppliers: JSON.stringify(["s1"]), suppliers: JSON.stringify([{ id: "x", role: "צילום", name: "סטודיו", category: "photo", supplier_id: "s1", confirmed: true, show_client: true, contract_url: "https://drive.example/contract-event-secret", contract_note: "הערת-חוזה-אירוע", cost: 7777 }]) } as EventPlan;
  const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: [], suppliers: [S({ id: "s1", name: "סטודיו", contract_url: "https://drive.example/contract-general-secret", contract_note: "הערת-חוזה-כללי", contract_until: "2031-01-01" })] } as unknown as DB;
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  for (const v of [clientView({ lead, plan, db }), (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, [], [], db.settings, [], db.suppliers)]) {
    const flat = JSON.stringify(v);
    for (const secret of ["contract", "הערת-חוזה", "2031-01-01", "7777", "drive.example"]) assert.ok(!flat.includes(secret), "דלף ללקוח: " + secret);
    assert.ok(flat.includes("סטודיו")); // הספק עצמו כן מוצג
  }
});

console.log(`כל ${n} בדיקות קטלוג הספקים עברו`);
