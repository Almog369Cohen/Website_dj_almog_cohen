/**
 * קטלוג הספקים "pro max" (/suppliers). נתונים סינתטיים בלבד.
 * - לוגיקה (src/lib/suppliersCatalog.ts): סינון, מיון, ספירת אירועים בעונה, "פנוי בתאריך", כפולים, העדפות, הוספה לאירוע
 * - שרת (Code.gs על ה-Edge מול Postgres אמיתי, pglite, כל המיגרציות כולל 028): מחיר רק למי שרואה מחירים,
 *   created_at / merged_into / merge_moved נקבעים רק בשרת, איחוד ספקים (מנהלים) + ביטול, וזהות מלאה מול mergeSuppliers ב-TS
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { profitText,
  addToEventSuppliers,
  applyMergeChanges,
  availableOn,
  cleanSupplier,
  countByType,
  duplicatePairs,
  eventStats,
  filterSuppliers,
  findDuplicates,
  groupByType,
  matchesQuery,
  mergeSuppliers,
  phoneKey,
  priceText,
  regionsOf,
  sanitizeCatalogPrefs,
  sortByColumn,
  sortSuppliers,
  statsOf,
  unmergeSuppliers,
  AVAIL_KEY,
  availableIn,
  availLabel,
  availOf,
  availPreset,
  catalogBase,
  priceBands,
  supplierFilterDefs,
  supplierMeetings,
  orphanEventSuppliers,
  backfillSupplierId,
  parsePastedSuppliers,
  catOf,
} from "../src/lib/suppliersCatalog";
import { activeCount, applyFilters, countBy, type FilterState } from "../src/lib/filters";
import type { CatalogSupplier, DB, EventPlan, FileDoc, Lead } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TODAY = "2026-12-08";

const SUP: CatalogSupplier[] = [
  { id: "A", category: "dj", name: "די ג׳יי אלף", phone: "050-1234567", notes: "מגיע עם הגברה", price_min: 5000, price_max: 8000, region: "מרכז", active: true, created_at: "2026-01-01T00:00:00Z" },
  { id: "B", category: "dj", name: "די ג׳יי בית", phone: "+972 50 123 4567", instagram: "dj_beit", contact_name: "רון", notes: "מחיר טוב", region: "צפון", active: true, created_at: "2026-05-01T00:00:00Z" },
  { id: "C", category: "photo", name: "סטודיו גימל", instagram: "studio_g", price_min: 9000, region: "מרכז", active: true },
  { id: "D", category: "photo", name: "סטודיו דלת", instagram: "STUDIO_G", phone: "052-7654321", active: true, created_at: "2026-11-30T00:00:00Z" },
  { id: "E", category: "video", name: "וידאו הא", phone: "053-1111111", active: false, price_max: 4000 },
];
const LEADS: Lead[] = [
  { id: "L1", name: "נועה ואורי", phone: "0500000001", status: "won", event_date: "2026-06-10", event_type: "חתונה", source: "אתר", created_at: "2026-01-01" } as Lead,
  { id: "L2", name: "דנה ויובל", phone: "0500000002", status: "won", event_date: "2027-01-15", event_type: "חתונה", source: "אתר", created_at: "2026-01-01", money_items: JSON.stringify([{ id: "m1", service: "DJ", supplier: "די ג׳יי בית", supplier_id: "B", price: 1000, show_client: false }, { id: "m2", service: "צילום", price: 500 }]) } as Lead,
  { id: "L3", name: "שירה ועומר", phone: "0500000003", status: "lost", event_date: "2026-06-10", event_type: "חתונה", source: "אתר", created_at: "2026-01-01" } as Lead,
];
const PLANS: EventPlan[] = [
  { id: "L1", suppliers: JSON.stringify([{ id: "e1", supplier_id: "A", category: "dj", role: "DJ", name: "די ג׳יי אלף", confirmed: true }, { id: "e2", category: "dj", role: "DJ", name: "די ג׳יי בית" }]), suggested_suppliers: JSON.stringify(["B", "C"]) },
  { id: "L2", suppliers: JSON.stringify([{ id: "e3", supplier_id: "B", category: "dj", role: "DJ", name: "די ג׳יי בית", show_client: true }]), suggested_suppliers: JSON.stringify(["A", "B"]) },
  { id: "L3", suppliers: JSON.stringify([{ id: "e4", supplier_id: "A", category: "dj", role: "DJ", name: "די ג׳יי אלף" }]) },
];
const FILES: FileDoc[] = [{ id: "f1", supplier_id: "B", kind: "other", name: "מחירון", url: "https://example.com/price.pdf" }];
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const mkDb = () => ({ suppliers: clone(SUP), leads: clone(LEADS), event_plans: clone(PLANS), files: clone(FILES) }) as unknown as DB;
/** חיפוש + מצב FilterBar → מזהים (ממוינים) */
const run = (q: string, s: FilterState, prices = true) => filterSuppliers(SUP, q, s, eventStats(mkDb(), SUP, TODAY), { prices }).map((x) => x.id).sort();

(async () => {
  const stats = eventStats(mkDb(), SUP, TODAY);

  await ok("אירועים לכל ספק: לפי supplier_id ובשורות ישנות לפי שם + סוג; ליד שבוטל לא נספר; עונה = השנה", () => {
    assert.deepEqual([statsOf(stats, "A").season, statsOf(stats, "A").total], [1, 1]); // L3 בוטל
    assert.deepEqual([statsOf(stats, "B").season, statsOf(stats, "B").total], [1, 2]); // L1 (שם) + L2 (2027)
    assert.deepEqual([statsOf(stats, "C").season, statsOf(stats, "C").total], [0, 0]); // רק מוצע, לא בספקי האירוע
    assert.equal(statsOf(stats, "B").last, "2027-01-15");
  });

  await ok("פנוי בתאריך: לא משובץ לאירוע (שלא בוטל) באותו יום", () => {
    assert.equal(availableOn(stats, "A", "2026-06-10"), false);
    assert.equal(availableOn(stats, "B", "2026-06-10"), false);
    assert.equal(availableOn(stats, "C", "2026-06-10"), true);
    assert.equal(availableOn(stats, "A", "2027-01-15"), true);
    assert.deepEqual(run("", { [AVAIL_KEY]: { from: "2026-06-10" } }), ["C", "D"]); // E לא פעיל
    assert.deepEqual(run("", { [AVAIL_KEY]: { from: "2026-06-10" }, off: true }), ["C", "D", "E"]);
  });

  await ok("פנוי בטווח (השבוע / החודש / תאריך): בלי אירוע באף יום בטווח; תוויות", () => {
    assert.deepEqual(availPreset("week", "2026-06-08"), { from: "2026-06-08", to: "2026-06-14", preset: "week" });
    assert.deepEqual(availPreset("month", "2026-12-08"), { from: "2026-12-08", to: "2026-12-31", preset: "month" });
    assert.deepEqual(availPreset("month", "2027-02-10").to, "2027-02-28");
    assert.deepEqual(run("", { [AVAIL_KEY]: { from: "2026-06-08", to: "2026-06-14" } }), ["C", "D"]); // A ו-B משובצים ב-10.6
    assert.deepEqual(run("", { [AVAIL_KEY]: { from: "2026-06-11", to: "2026-06-30" } }), ["A", "B", "C", "D"]);
    assert.deepEqual(run("", { [AVAIL_KEY]: { from: "2026-06-10", to: "2026-01-01" } }), ["C", "D"]); // סוף לפני התחלה = יום אחד
    assert.equal(availableIn(stats, "B", { from: "2027-01-01", to: "2027-01-31" }), false);
    assert.equal(availOf({ [AVAIL_KEY]: { from: "2026-12-08", to: "2026-12-14" } }, "2026-12-08")?.preset, "week");
    assert.equal(availOf({ [AVAIL_KEY]: { from: "2026-12-08", to: "2026-12-31" } }, "2026-12-08")?.preset, "month");
    assert.equal(availOf({ [AVAIL_KEY]: { from: "2026-12-08" } }, "2026-12-08")?.preset, undefined);
    assert.deepEqual([availLabel({ from: "2026-12-08", to: "2026-12-14", preset: "week" }), availLabel({ from: "2026-12-29", to: "2026-12-29" }), availLabel({ from: "2026-12-01", to: "2026-12-05" })], ["השבוע", "ב-29.12", "1.12–5.12"]);
  });

  await ok("סינון: סוג, אזור, טווח מחיר (רק עם הרשאת מחירים), עבדנו השנה, לא פעילים; חיפוש בשם / טלפון בכל צורה / אינסטגרם / הערות", () => {
    assert.deepEqual(run("", {}), ["A", "B", "C", "D"]);
    assert.deepEqual(run("", { off: true }), ["A", "B", "C", "D", "E"]);
    assert.deepEqual(run("", { type: ["photo"] }), ["C", "D"]);
    assert.deepEqual(run("", { type: ["photo", "video"], off: true }), ["C", "D", "E"]); // באותו שדה: או
    assert.deepEqual(run("", { region: ["מרכז"] }), ["A", "C"]);
    assert.deepEqual(run("", { type: ["dj"], region: ["מרכז"] }), ["A"]); // בין שדות: וגם
    assert.deepEqual(run("", { price: ["p6"] }), ["A", "C"]); // A 5,000–8,000 נוגע ב-6,000–10,000; C מ-9,000
    assert.deepEqual(run("", { price: ["p6"] }, false), ["A", "B", "C", "D"]); // בלי הרשאת מחירים: אין שדה מחיר
    assert.deepEqual(run("", { year: true }), ["A", "B"]);
    assert.deepEqual(run("הגברה", {}), ["A"]);
    assert.deepEqual(run("0501234567", {}), ["A", "B"]);
    assert.deepEqual(run("050-123-4567", {}), ["A", "B"]);
    assert.deepEqual(run("@studio_g", {}), ["C", "D"]);
    assert.deepEqual(run("רון", {}), ["B"]);
    assert.deepEqual(run("סטודיו דלת", {}), ["D"]);
    assert.equal(matchesQuery(SUP[0], "ג׳יי אלף"), true);
  });

  await ok("טווח מחיר (רצועות): ספק עובר בכל רצועה שהטווח שלו נוגע בה; בלי מחיר לא עובר", () => {
    assert.deepEqual([priceBands({ price_min: 5000, price_max: 8000 }), priceBands({ price_min: 9000 }), priceBands({ price_max: 3000 }), priceBands({})], [["p3", "p6"], ["p6"], ["p3"], []]);
    assert.deepEqual(run("", { price: ["p3"] }), ["A"]);
    assert.deepEqual(run("", { price: ["p3"], off: true }), ["A", "E"]);
    assert.deepEqual(run("", { price: ["p0", "p10"] }), []);
  });

  await ok("מיון: שם (א–ת), הכי הרבה אירועים, מחיר (בלי מחיר בסוף), נוספו לאחרונה (בלי תאריך בסוף); מחיר בלי הרשאה = לפי שם", () => {
    const by = (s: Parameters<typeof sortSuppliers>[1], prices = true) => sortSuppliers(SUP, s, stats, { prices }).map((x) => x.id);
    assert.deepEqual(by("name"), ["A", "B", "E", "C", "D"]); // ד < ו < ס
    assert.deepEqual(by("events").slice(0, 2), ["B", "A"]); // שניהם 1 בעונה; B 2 בסך הכל
    assert.deepEqual(by("price"), ["E", "A", "C", "B", "D"]);
    assert.deepEqual(by("price", false), by("name"));
    assert.deepEqual(by("recent"), ["D", "B", "A", "E", "C"]);
    assert.deepEqual(sortByColumn(SUP, "events", -1, stats).map((x) => x.id).slice(0, 2), ["A", "B"]);
    assert.deepEqual(sortByColumn(SUP, "region", 1, stats).map((x) => x.id), ["A", "C", "B", "E", "D"]); // בלי אזור בסוף, לפי שם
  });

  await ok("ספירה לפי סוג, אזורים, קיבוץ בסדר הצ'יפים, מונה סינונים פעילים", () => {
    assert.deepEqual(countByType(SUP), { dj: 2, photo: 2, video: 1 });
    assert.deepEqual(regionsOf(SUP), ["מרכז", "צפון"]);
    assert.deepEqual(groupByType(SUP).map((g) => [g.id, g.items.length]), [["dj", 2], ["photo", 2], ["video", 1]]);
    assert.deepEqual(groupByType([{ ...SUP[0], category: "ישן" }]).map((g) => g.id), ["other"]);
    // FilterBar: מונה כולל "פנוי בתאריך"; ספירה לצ'יפ סוג לפי שאר הסינונים
    assert.equal(activeCount({}), 0);
    assert.equal(activeCount({ type: ["dj"], [AVAIL_KEY]: { from: "2026-01-01" }, price: ["p0"], year: true }), 4);
    const defs = supplierFilterDefs(stats, { prices: true, regions: regionsOf(SUP) });
    const s: FilterState = { region: ["מרכז"], type: ["dj"] };
    assert.deepEqual(Object.fromEntries(countBy(catalogBase(SUP, "", s, stats), defs, s, "type")), { dj: 1, photo: 1 });
    assert.deepEqual(applyFilters(catalogBase(SUP, "", {}, stats), defs, {}).length, 4);
    assert.deepEqual(defs.map((d) => d.key), ["type", "region", "price", "year", "off"]);
    assert.ok(!supplierFilterDefs(stats, { prices: false, regions: [] }).some((d) => d.key === "price"));
  });

  await ok("כפולים: אותו טלפון (בכל צורה) או אותו אינסטגרם (בלי רישיות); לא הספק עצמו ולא מאוחדים", () => {
    assert.equal(phoneKey("+972 50-123-4567"), phoneKey("0501234567"));
    assert.deepEqual(findDuplicates({ id: "new", phone: "050 123 4567" }, SUP).map((d) => [d.s.id, d.by]), [["A", "phone"], ["B", "phone"]]);
    assert.deepEqual(findDuplicates({ id: "new", instagram: "https://instagram.com/Studio_G" }, SUP).map((d) => [d.s.id, d.by]), [["C", "instagram"], ["D", "instagram"]]);
    assert.deepEqual(findDuplicates({ id: "A", phone: "0501234567" }, SUP).map((d) => d.s.id), ["B"]);
    assert.deepEqual(findDuplicates({ id: "new", phone: "12" }, SUP), []);
    assert.deepEqual(findDuplicates({ id: "new", phone: "0501234567" }, SUP.map((s) => (s.id === "B" ? { ...s, merged_into: "A" } : s))).map((d) => d.s.id), ["A"]);
    assert.deepEqual(duplicatePairs(SUP).map(([a, b, by]) => [a.id, b.id, by]), [["A", "B", "phone"], ["C", "D", "instagram"]]);
  });

  await ok("העדפות תצוגה: רק ערכים תקינים; הוספה לאירוע: 'הזוג רואה' כבוי, בלי כפילות; טופס קצר מנקה", () => {
    assert.deepEqual(sanitizeCatalogPrefs({ view: "table", viewSet: true, group: false, sort: "price", col: { key: "events", dir: -1 }, widths: { name: 9999, bad: 5 } }), { view: "table", viewSet: true, group: false, sort: "price", col: { key: "events", dir: -1 }, widths: { name: 600 } });
    assert.deepEqual(sanitizeCatalogPrefs("x"), { view: "cards", viewSet: false, group: true, sort: "name", col: null, widths: {} });
    const r = addToEventSuppliers([], SUP[2], "n1");
    assert.deepEqual(r.list, [{ id: "n1", supplier_id: "C", category: "photo", role: "צילום", name: "סטודיו גימל", show_client: false }]);
    assert.equal(addToEventSuppliers(r.list, SUP[2], "n2").added, false);
    assert.equal(addToEventSuppliers([{ id: "x", role: "DJ", name: "די ג׳יי בית", category: "dj" }], SUP[1], "n3").added, false); // שורה ישנה לפי שם
    const c = cleanSupplier({ id: "z", category: "", name: "  שם  ", instagram: "instagram.com/abc/", price_min: "1,500" as unknown as number, price_max: "-3" as unknown as number, phone: " ", active: true });
    assert.deepEqual([c.category, c.name, c.instagram, c.price_min, c.price_max, c.phone], ["other", "שם", "abc", 1500, undefined, undefined]);
    assert.equal(priceText({ price_min: 5000, price_max: 8000 }), "₪5,000–8,000");
    assert.equal(priceText({ price_min: 5000 }), "מ-₪5,000");
    assert.equal(priceText({ price_max: 8000 }), "עד ₪8,000");
    assert.equal(priceText({}), "");
  });

  await ok("כרטיס ספק: פגישות ביומן לפי השם כמילה שלמה (4 תווים ומעלה), 3 הבאות ו-3 האחרונות", () => {
    const now = "2026-12-08T12:00:00.000Z";
    const it = (id: string, title: string, start: string) => ({ id, title, start });
    const items = [
      it("1", "פגישה עם די ג׳יי אלף", "2026-12-10T10:00:00.000Z"), it("2", "סיור: די ג׳יי אלף + אולם", "2026-12-09T10:00:00.000Z"),
      it("3", "די ג׳יי אלפים בע״מ", "2026-12-11T10:00:00.000Z"), // חלק ממילה: לא
      it("4", "תיאום די ג׳יי אלף", "2026-11-01T10:00:00.000Z"), it("5", "די  ג׳יי   אלף", "2026-10-01T10:00:00.000Z"),
      it("6", "די ג׳יי אלף", "2026-09-01T10:00:00.000Z"), it("7", "די ג׳יי אלף", "2026-08-01T10:00:00.000Z"),
      it("8", "די ג׳יי אלף", "2026-12-20T10:00:00.000Z"), it("9", "די ג׳יי אלף", "2026-12-30T10:00:00.000Z"),
    ];
    const m = supplierMeetings(items, "די ג׳יי אלף", now);
    assert.deepEqual(m.next.map((x) => x.id), ["2", "1", "8"]);
    assert.deepEqual(m.last.map((x) => x.id), ["4", "5", "6"]);
    assert.deepEqual(supplierMeetings([it("a", "פגישה עם רון", now)], "רון", "2026-01-01"), { next: [], last: [] }); // שם קצר מ-4: לא מחפשים
    assert.deepEqual(supplierMeetings([it("a", "Studio(1) day", now)], "studio(1)", "2026-01-01").next.length, 1); // תווים מיוחדים בשם
  });

  await ok("ספקים מתיקי האירוע שעוד לא בקטלוג: בלי supplier_id ובלי ספק תואם; לפי שם (גם גרש שונה); סוג מהתפקיד; בכמה אירועים", () => {
    const db = mkDb();
    db.event_plans[0].suppliers = JSON.stringify([
      ...JSON.parse(db.event_plans[0].suppliers!),
      { id: "o1", category: "other", role: "איפור ושיער", name: "מירב איפור", phone: "050-9" },
      { id: "o2", category: "dj", role: "DJ", name: "די ג'יי אלף" }, // גרש רגיל מול ׳ בקטלוג: אותו ספק, לא חסר
      { id: "o3", category: "photo", role: "צילום", name: "סטודיו דלת" }, // בקטלוג כצילום: אותו ספק
      { id: "o4", category: "video", role: "וידאו", name: "סטודיו גימל" }, // השם בקטלוג (צילום): חיבור בלבד
    ]);
    db.event_plans[1].suppliers = JSON.stringify([...JSON.parse(db.event_plans[1].suppliers!), { id: "o5", category: "makeup", name: " מירב  איפור " }]);
    db.event_plans[2].suppliers = JSON.stringify([{ id: "o6", category: "makeup", name: "מירב איפור" }]); // L3 בוטל: לא נספר
    const g = orphanEventSuppliers(db);
    assert.deepEqual(g.map((x) => [x.name, x.category, x.events, x.phone ?? null, x.match?.id ?? null]), [["מירב איפור", "makeup", 2, "050-9", null], ["סטודיו גימל", "video", 1, null, "C"]]);
    assert.deepEqual(g[0].refs, [{ planId: "L1", itemId: "o1" }, { planId: "L2", itemId: "o5" }]);
    const ch = backfillSupplierId(db.event_plans, g[0].refs, { id: "NEW", category: "makeup" });
    assert.deepEqual(ch.map((c) => c.id), ["L1", "L2"]);
    const o1 = JSON.parse(ch[0].suppliers).find((x: R) => x.id === "o1");
    assert.deepEqual([o1.supplier_id, o1.category, o1.name], ["NEW", "makeup", "מירב איפור"]); // "אחר" → הסוג של הספק
    assert.equal(JSON.parse(ch[0].suppliers).length, JSON.parse(db.event_plans[0].suppliers!).length); // שאר השורות נשארות
    assert.deepEqual(catOf({ category: "other", role: "הסעות לאורחים" }), "transport");
  });

  await ok("הדבקת רשימה: שם · טלפון · קטגוריה בכל סדר ומפריד; כפול בקטלוג / בהדבקה מדולג; אותו טלפון = 'קיים כבר'", () => {
    let i = 0;
    const r = parsePastedSuppliers(["סטודיו אור · 050-2223333 · צילום", "פרחי השדה, 052-4445555, פרחים", "054 111 2222\tהסעות הצפון\tהסעות", "די ג׳יי בית - 050-555-0000", "", "סטודיו אור · צילום", "די ג׳יי אלף · DJ", "חדש 1 · +972 50 123 4567"].join("\n"), SUP, () => "p" + ++i);
    assert.deepEqual(r.add.map((s) => [s.name, s.category, s.phone ?? null, s.dupOf ?? null]), [
      ["סטודיו אור", "photo", "050-2223333", null],
      ["פרחי השדה", "flowers", "052-4445555", null],
      ["הסעות הצפון", "transport", "054 111 2222", null],
      ["חדש 1", "other", "+972 50 123 4567", "די ג׳יי אלף"],
    ]);
    assert.deepEqual(r.skipped, ["די ג׳יי בית - 050-555-0000", "סטודיו אור · צילום", "די ג׳יי אלף · DJ"]); // בקטלוג (dj) / כפול בהדבקה
  });

  await ok("איחוד (TS): שדות ריקים מתמלאים, הערות של שניהם, כל ההפניות עוברות; ביטול מחזיר הכל בדיוק", () => {
    const db = mkDb();
    const r = mergeSuppliers(db, "A", "B");
    assert.ok("changes" in r);
    applyMergeChanges(db, r.changes);
    const A = db.suppliers.find((s) => s.id === "A")!, B = db.suppliers.find((s) => s.id === "B")!;
    assert.deepEqual([A.instagram, A.contact_name, A.region, A.notes], ["dj_beit", "רון", "מרכז", "מגיע עם הגברה\n---\nמחיר טוב"]);
    assert.deepEqual([B.active, B.merged_into], [false, "A"]);
    const p1 = JSON.parse(db.event_plans[0].suppliers!), p2 = JSON.parse(db.event_plans[1].suppliers!);
    assert.equal(p1[1].supplier_id, "A"); // שורה ישנה (לפי שם) מחוברת עכשיו לספק שנשאר
    assert.equal(p2[0].supplier_id, "A");
    assert.deepEqual(JSON.parse(db.event_plans[0].suggested_suppliers!), ["A", "C"]);
    assert.deepEqual(JSON.parse(db.event_plans[1].suggested_suppliers!), ["A"]); // A כבר הוצע: B הוסר
    assert.equal(JSON.parse(db.leads[1].money_items!)[0].supplier_id, "A");
    assert.equal(db.files[0].supplier_id, "A");
    assert.match((mergeSuppliers(db, "A", "B") as { error: string }).error, /כבר אוחד/);
    // ביטול
    const u = unmergeSuppliers(db, "B");
    assert.ok("changes" in u);
    applyMergeChanges(db, u.changes);
    const back = mkDb();
    assert.deepEqual(db.suppliers, back.suppliers);
    assert.deepEqual(db.event_plans.map((p) => [JSON.parse(p.suppliers || "[]"), JSON.parse(p.suggested_suppliers || "[]")]), back.event_plans.map((p) => [JSON.parse(p.suppliers || "[]"), JSON.parse(p.suggested_suppliers || "[]")]));
    assert.deepEqual(db.leads, back.leads);
    assert.deepEqual(db.files, back.files);
  });

  await ok("ביטול איחוד לא דורס מה שנערך אחרי האיחוד", () => {
    const db = mkDb();
    applyMergeChanges(db, (mergeSuppliers(db, "A", "B") as { changes: never }).changes);
    db.suppliers.find((s) => s.id === "A")!.instagram = "edited_after";
    applyMergeChanges(db, (unmergeSuppliers(db, "B") as { changes: never }).changes);
    const A = db.suppliers.find((s) => s.id === "A")!;
    assert.equal(A.instagram, "edited_after");
    assert.equal(A.contact_name, undefined); // לא נערך: חזר לריק
  });

  /* ───── שרת: Code.gs על ה-Edge מול Postgres (pglite) ───── */
  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_delete: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const up = (token: string, table: string, row: object) => post({ action: "upsert", token, table, row });

  await ok("שרת: ספק חדש מקבל created_at מהשרת; merged_into / merge_moved / created_at לא נכתבים מהמסך", async () => {
    for (const s of SUP) {
      const { created_at: _c, ...row } = s;
      void _c;
      const r = await up(gal, "suppliers", { ...row, merged_into: "X", merge_moved: "{}", created_at: "1999-01-01T00:00:00Z" });
      assert.ok(r.ok, JSON.stringify(r));
    }
    const rows = await q(`select id, created_at, merged_into, merge_moved, price_min, region from suppliers order by id`);
    assert.equal(rows.length, 5);
    assert.ok(rows.every((r) => r.created_at && new Date(r.created_at).getFullYear() >= 2026 && r.merged_into === null && r.merge_moved === null));
    assert.equal(Number(rows[0].price_min), 5000);
    assert.equal(rows[0].region, "מרכז");
  });

  await ok("שרת: מחיר רק למי שרואה מחירים: עובד לא מקבל אותו, ולא יכול לשנות או למחוק אותו; מחיר שלילי נדחה", async () => {
    const team = (await post({ action: "load", token: arad })).db.suppliers as R[];
    const a = team.find((s) => s.id === "A")!;
    assert.ok(!("price_min" in a) && !("price_max" in a), JSON.stringify(a));
    assert.equal(a.region, "מרכז");
    assert.ok((await up(arad, "suppliers", { ...a, region: "שרון", price_min: 1, price_max: "" })).ok);
    const [row] = await q(`select price_min, price_max, region from suppliers where id = 'A'`);
    assert.deepEqual([Number(row.price_min), Number(row.price_max), row.region], [5000, 8000, "שרון"]);
    const mine = (await post({ action: "load", token: gal })).db.suppliers as R[];
    assert.equal(mine.find((s) => s.id === "A")!.price_max, 8000);
    assert.match(String((await up(gal, "suppliers", { ...mine.find((s) => s.id === "A")!, price_min: -5 })).error), /מחיר לא תקין/);
    assert.ok((await up(gal, "suppliers", { ...mine.find((s) => s.id === "A")!, region: "מרכז" })).ok);
  });

  await ok("שרת: מחירון REVER (מיגרציה 054) פרטי כמו המחיר: מנהל שומר ורואה; עובד בלי מחירים לא מקבל ולא דורס; רווח = מחיר ללקוח פחות REVER", async () => {
    const mine = (await post({ action: "load", token: gal })).db.suppliers as R[];
    assert.ok((await up(gal, "suppliers", { ...mine.find((s) => s.id === "A")!, rever_price: 3500 })).ok);
    const team = (await post({ action: "load", token: arad })).db.suppliers as R[];
    const a = team.find((s) => s.id === "A")!;
    assert.ok(!("rever_price" in a), "עובד בלי הרשאת מחירים קיבל מחירון REVER");
    assert.ok((await up(arad, "suppliers", { ...a, rever_price: 1 })).ok);
    const [row] = await q(`select rever_price from suppliers where id = 'A'`);
    assert.equal(Number(row.rever_price), 3500, "עובד בלי מחירים דרס את מחירון REVER");
    const mine2 = (await post({ action: "load", token: gal })).db.suppliers as R[];
    const m = mine2.find((s) => s.id === "A")!;
    assert.equal(Number(m.rever_price), 3500);
    assert.equal(profitText(m as never), "₪1,500");
    assert.match(String((await up(gal, "suppliers", { ...m, rever_price: -1 })).error), /מחיר לא תקין/);
  });

  // לידים, כרטיסי אירוע ומסמך, כמו בנתונים של בדיקות ה-TS
  for (const l of LEADS) assert.ok((await up(gal, "leads", l)).ok);
  for (const p of PLANS) assert.ok((await up(gal, "event_plans", p)).ok);
  for (const f of FILES) assert.ok((await up(gal, "files", f)).ok);

  const snapshot = async () => {
    const db = (await post({ action: "load", token: gal })).db as DB;
    const moved = Object.fromEntries((await q(`select id, merge_moved from suppliers`)).map((r) => [r.id, r.merge_moved]));
    db.suppliers = db.suppliers.map((s) => (moved[s.id] ? { ...s, merge_moved: moved[s.id] } : s));
    return db;
  };
  const shape = (db: DB) => ({
    suppliers: db.suppliers.map((s) => ({ ...s, row_rev: undefined, created_at: undefined, merge_moved: s.merge_moved ? JSON.parse(s.merge_moved) : undefined })).sort((a, b) => a.id.localeCompare(b.id)),
    plans: db.event_plans.map((p) => [p.id, JSON.parse(p.suppliers || "[]"), JSON.parse(p.suggested_suppliers || "[]")]).sort(),
    money: db.leads.map((l) => [l.id, JSON.parse(l.money_items || "[]")]).sort(),
    files: (db.files ?? []).map((f) => [f.id, f.supplier_id]).sort(),
  });
  const strip = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v) => (v === undefined ? undefined : v)));

  let before: DB;
  await ok("שרת: איחוד רק למנהלים (עובד נדחה); שגיאות: אותו ספק / לא קיים", async () => {
    before = await snapshot();
    assert.match(String((await post({ action: "supplier_merge", token: arad, keep: "A", other: "B" })).error), /רק מנהלים/);
    assert.match(String((await post({ action: "supplier_merge", token: gal, keep: "A", other: "A" })).error), /לא נמצא/);
    assert.match(String((await post({ action: "supplier_merge", token: gal, keep: "A", other: "NOPE" })).error), /לא נמצא/);
    assert.deepEqual(strip(shape(await snapshot())), strip(shape(before)));
  });

  await ok("שרת: איחוד = בדיוק אותה תוצאה כמו mergeSuppliers ב-TS (ספקי אירוע, מוצעים, שורות כסף, מסמכים, שדות, פרטי ביטול)", async () => {
    const r = await post({ action: "supplier_merge", token: gal, keep: "A", other: "B" });
    assert.ok(r.ok, JSON.stringify(r));
    const server = await snapshot();
    const local = clone(before);
    const m = mergeSuppliers(local, "A", "B");
    assert.ok("changes" in m);
    applyMergeChanges(local, m.changes);
    assert.deepEqual(strip(shape(server)), strip(shape(local)));
    // merge_moved לא נשלח לאף אחד בטעינה
    const loaded = (await post({ action: "load", token: gal })).db.suppliers as R[];
    assert.ok(loaded.every((s) => !("merge_moved" in s)));
    assert.equal(loaded.find((s) => s.id === "B")!.merged_into, "A");
    assert.match(String((await post({ action: "supplier_merge", token: gal, keep: "A", other: "B" })).error), /כבר אוחד/);
  });

  await ok("שרת: ביטול איחוד (מנהלים) מחזיר את הכל כמו לפני האיחוד, וזהה לביטול ב-TS", async () => {
    assert.match(String((await post({ action: "supplier_unmerge", token: arad, id: "B" })).error), /רק מנהלים/);
    const mid = await snapshot();
    const r = await post({ action: "supplier_unmerge", token: gal, id: "B" });
    assert.ok(r.ok, JSON.stringify(r));
    const server = await snapshot();
    const local = clone(mid);
    const u = unmergeSuppliers(local, "B");
    assert.ok("changes" in u);
    applyMergeChanges(local, u.changes);
    assert.deepEqual(strip(shape(server)), strip(shape(local)));
    assert.deepEqual(strip(shape(server)), strip(shape(before)));
    assert.match(String((await post({ action: "supplier_unmerge", token: gal, id: "B" })).error), /לא אוחד/);
  });

  await ok("שרת: סוג חדש (פרחים) נשמר כמו שהוא", async () => {
    assert.ok((await up(gal, "suppliers", { id: "FL", category: "flowers", name: "פרחי השדה", active: true })).ok);
    assert.equal((await q(`select category from suppliers where id = 'FL'`))[0].category, "flowers");
  });

  console.log(`\nכל ${n} בדיקות קטלוג הספקים (pro max) עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
