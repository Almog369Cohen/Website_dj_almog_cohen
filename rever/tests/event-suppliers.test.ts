/**
 * ספקי האירוע (שלב 6): נתונים סינתטיים בלבד.
 * - "רשימת ספקים…" בתיק האירוע → ספקי האירוע (סוג שירות, שם, פירוט, לינק), בלי כפילות מול מה שנבנה מההוצאות
 * - בחירה מהקטלוג ממלאת קטגוריה / פירוט / לינק / מחיר ללקוח (רק מה שריק) ומקשרת
 * - מקור אחד למחיר: ספק עם מחיר בלי שורת כסף = "הוסף לכספים"
 * - דף הזוג: חוזה (contract_url / contract_note) לא נשלח לעולם, גם לספק שאישר (TS וגם השרת)
 * - מיגרציה 039: social_url בקטלוג נשמר ונטען
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSheets, planImport, supplierLink } from "../supabase/functions/_shared/eventFiles.ts";
import { catalogByName, fillFromCatalog } from "../src/lib/catalog";
import { moneyItemFromSupplier, priceNum, suppliersMissingMoney } from "../src/lib/supplierMoney";
import { CLIENT_SUPPLIER_FIELDS, clientSuppliers } from "../src/lib/portal";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import type { CatalogSupplier, Supplier } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const FILE = "1SynthSynthSynthSynthSynthSynthSynthSynth01";

(async () => {
  await ok("לינק לספק: https / www / handle של אינסטגרם; javascript: ושאר = כלום", () => {
    assert.equal(supplierLink("https://example.com/dj"), "https://example.com/dj");
    assert.equal(supplierLink("www.example.com"), "https://www.example.com");
    assert.equal(supplierLink("@studio.demo"), "https://instagram.com/studio.demo");
    assert.equal(supplierLink("javascript:alert(1)"), undefined);
    assert.equal(supplierLink("ספק טוב"), undefined);
    assert.equal(supplierLink(""), undefined);
  });

  const sheets = [
    {
      name: "הוצאות ותשלומים",
      rows: [
        ["שירות", "ספק", "מחיר"],
        ["צילום", "סטודיו דמו", "12000"],
        ["DJ", "די ג'יי דמו", "8000"],
      ],
    },
    { name: "גאנט", rows: [["משימה", "סטטוס"]] },
    { name: "מוזמנים", rows: [["שם מלא", "טלפון"]] },
    {
      name: "רשימת ספקים Dream Plan Rever",
      rows: [
        ["רשימת הספקים שלכם"],
        ["סוג שירות", "שם ספק", "פירוט", "לינק"],
        ["צילום", "סטודיו דמו", "סטילס + וידאו, 8 שעות", "https://example.com/studio"],
        ["עיצוב", "פרחי דמו", "זרי כלה ושולחנות", "@flowers.demo"],
        ["אטרקציות", "עמדת דמו", "", "javascript:alert(1)"],
        ["", "", "", ""],
        ["סה\"כ", "", "", ""],
      ],
    },
  ];
  await ok("קריאת 'רשימת ספקים…' (כותרת בשורה 2): סוג שירות, שם, פירוט, לינק; לינק לא תקין = לא נשמר + הערה; סה\"כ / ריק מדולגים", () => {
    const p = parseSheets(sheets, FILE);
    assert.deepEqual(p.supplierList, [
      { name: "סטודיו דמו", service: "צילום", details: "סטילס + וידאו, 8 שעות", link: "https://example.com/studio" },
      { name: "פרחי דמו", service: "עיצוב", details: "זרי כלה ושולחנות", link: "https://instagram.com/flowers.demo" },
      { name: "עמדת דמו", service: "אטרקציות", details: undefined, link: undefined },
    ]);
    assert.ok(p.ex.some((e: R) => /לינק לא תקין/.test(e.what)));
    // לשונית "ספקים" (אפשרויות) לא נתפסת כרשימת ספקים
    assert.deepEqual(parseSheets([{ name: "ספקים", rows: [["שם", "קטגוריה"], ["x", "y"]] }], FILE).supplierList, []);
  });

  await ok("תוכנית ייבוא: ספק מההוצאות (אותו שם) מקבל פירוט + לינק, בלי כפילות; ספק רק מהרשימה = חדש, לא מאושר, מקושר לקטלוג לפי שם", () => {
    const existing = { leads: [{ id: "L1", name: "זוג דמו", event_file_url: `https://docs.google.com/spreadsheets/d/${FILE}`, money_items: "", contacts: "" }], plans: [], guests: {}, catalog: [{ id: "sp9", name: "פרחי דמו", category: "flowers" }], members: [] };
    const { ops, stats } = planImport([{ fileId: FILE, parsed: parseSheets(sheets, FILE) }], existing, { today: "2026-01-01" });
    const sup = ops.suppliers[0].suppliers as R[];
    assert.deepEqual(sup.map((s) => s.name), ["סטודיו דמו", "די ג'יי דמו", "פרחי דמו", "עמדת דמו"], "4 ספקים, סטודיו דמו פעם אחת");
    assert.equal(stats.suppliers, 4);
    const studio = sup[0];
    assert.deepEqual([studio.confirmed, studio.details, studio.link, studio.role], [true, "סטילס + וידאו, 8 שעות", "https://example.com/studio", "צילום"]);
    const flowers = sup[2];
    assert.deepEqual([flowers.confirmed, flowers.supplier_id, flowers.category, flowers.link, flowers.role], [false, "sp9", "flowers", "https://instagram.com/flowers.demo", "עיצוב"]);
    assert.ok(/^sl_/.test(flowers.id) && /^sf_/.test(studio.id));
    assert.equal(sup[3].link, undefined);
    // הרצה חוזרת על אירוע שכבר יש לו ספקים: לא נוגעים
    const again = planImport([{ fileId: FILE, parsed: parseSheets(sheets, FILE) }], { ...existing, plans: [{ id: "L1", suppliers: JSON.stringify(sup) }] }, { today: "2026-01-01" });
    assert.deepEqual([again.ops.suppliers.length, again.stats.skipped.suppliers], [0, 1]);
  });

  const cat: CatalogSupplier[] = [
    { id: "c1", category: "photo", name: "סטודיו דמו", active: true, includes: "8 שעות צילום", social_url: "https://example.com/studio", instagram: "studio.demo", price_min: 9000 },
    { id: "c2", category: "dj", name: "די ג'יי דמו", active: true, instagram: "dj.demo" },
    { id: "c3", category: "dj", name: "ישן", active: false },
  ];
  await ok("בחירה מהקטלוג: קישור + קטגוריה / פירוט / לינק (עמוד לרשתות, אחרת אינסטגרם) / מחיר ללקוח (רק עם מחירים); לא דורס מה שהוזן", () => {
    assert.equal(catalogByName("  סטודיו דמו ", cat)?.id, "c1");
    assert.equal(catalogByName("ישן", cat), undefined, "לא פעיל");
    const s: Supplier = { id: "e1", role: "", name: "סטודיו דמו", confirmed: false };
    assert.deepEqual(fillFromCatalog(s, cat[0], true), { name: "סטודיו דמו", supplier_id: "c1", category: "photo", role: "צילום", details: "8 שעות צילום", link: "https://example.com/studio", client_price: "₪9,000" });
    assert.equal(fillFromCatalog(s, cat[0], false).client_price, undefined, "בלי הרשאת מחירים");
    assert.equal(fillFromCatalog(s, cat[1], true).link, "https://instagram.com/dj.demo");
    const typed: Supplier = { ...s, category: "video", role: "וידאו", details: "רק וידאו", link: "https://mine.example", client_price: "₪5,000" };
    assert.deepEqual(fillFromCatalog(typed, cat[0], true), { name: "סטודיו דמו", supplier_id: "c1" });
  });

  await ok("מקור אחד למחיר: ספק עם מחיר בלי שורת כסף (לפי מזהה / שם) = להוסיף; טווח / טקסט = לא; השורה החדשה מוסתרת מהזוג", () => {
    assert.deepEqual([priceNum("₪8,000"), priceNum("8000"), priceNum("8,000 ש״ח"), priceNum("8,000–10,000"), priceNum("לפי הצעה"), priceNum("")], [8000, 8000, 8000, undefined, undefined, undefined]);
    const sup: Supplier[] = [
      { id: "a", role: "צילום", name: "סטודיו דמו", supplier_id: "c1", client_price: "₪9,000" },
      { id: "b", role: "DJ", name: "די ג'יי דמו", client_price: "8000" },
      { id: "c", role: "פרחים", name: "פרחי דמו", client_price: "₪3,500" },
      { id: "d", role: "אטרקציות", name: "עמדת דמו", client_price: "לפי הצעה" },
    ];
    const items = [{ id: "m1", service: "צילום", supplier: "שם אחר", supplier_id: "c1", price: 9000 }, { id: "m2", service: "DJ", supplier: " די ג'יי דמו ", price: 8000 }];
    assert.deepEqual(suppliersMissingMoney(sup, items).map((x) => [x.s.name, x.price]), [["פרחי דמו", 3500]]);
    assert.deepEqual(moneyItemFromSupplier(sup[2], 3500, "new1"), { id: "new1", service: "פרחים", supplier: "פרחי דמו", price: 3500, show_client: false });
  });

  await ok("דף הזוג (TS): ספק שאישר עם חוזה = בלי contract_url / contract_note, בלי טלפון / פירוט / לינק; רק השדות ברשימה הסגורה", () => {
    const plan = { suppliers: JSON.stringify([{ id: "s1", role: "צילום", name: "סטודיו דמו", category: "photo", confirmed: true, show_client: true, phone: "050-0000000", contract_url: "https://drive.example/secret-contract", contract_note: "הנחה סודית", details: "פנימי", link: "https://example.com/x", client_price: "₪9,000", cost: 7000 }]), suggested_suppliers: "[]" };
    const groups = clientSuppliers(plan, cat);
    const out = JSON.stringify(groups);
    for (const bad of ["contract", "secret-contract", "הנחה סודית", "050-0000000", "7000", "פנימי", "example.com/x"]) assert.ok(!out.includes(bad), `דלף: ${bad}`);
    assert.equal(groups[0].items[0].closed, true);
    for (const g of groups) for (const it of g.items) assert.ok(Object.keys(it).every((k) => (CLIENT_SUPPLIER_FIELDS as readonly string[]).includes(k)), Object.keys(it).join(","));
  });

  await ok("דף הזוג (השרת, Code.gs): אותה הגנה; מיגרציה 039: social_url בקטלוג נשמר ונטען לצוות", async () => {
    const pg = await freshPg();
    const api = makeHandler(pgSupabase(pg), CODE, () => {});
    const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    assert.ok((await post({ action: "upsert", token: gal, table: "suppliers", row: { id: "c1", category: "photo", name: "סטודיו דמו", active: true, social_url: "https://example.com/studio", contract_url: "https://drive.example/general-contract", contract_note: "תנאים" } })).ok);
    assert.equal((await post({ action: "load", token: gal })).db.suppliers[0].social_url, "https://example.com/studio");
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "זוג דמו", phone: "0500000001", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01" } })).ok);
    const sup = [{ id: "s1", role: "צילום", name: "סטודיו דמו", category: "photo", supplier_id: "c1", confirmed: true, show_client: true, phone: "050-0000000", contract_url: "https://drive.example/secret-contract", contract_note: "הנחה סודית", details: "פנימי", link: "https://example.com/x", client_price: "₪9,000" }];
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "L1", suppliers: JSON.stringify(sup), portal_token: "tok_suppliersupplier0000000000001", portal_enabled: true, portal_code: "482913", portal_code_ver: 1, portal_sections: JSON.stringify({ suppliers: true }) } })).ok);
    const couple = (await post({ action: "portal_login", portal_token: "tok_suppliersupplier0000000000001", code: "482913" })).session;
    assert.ok(couple);
    const view = (await post({ action: "portal_view", session: couple })).view;
    const out = JSON.stringify(view);
    assert.ok(view.suppliers?.length, JSON.stringify(view).slice(0, 300));
    for (const bad of ["contract", "secret-contract", "general-contract", "הנחה סודית", "תנאים", "050-0000000", "פנימי", "example.com/x"]) assert.ok(!out.includes(bad), `דלף לזוג: ${bad}`);
    for (const g of view.suppliers) for (const it of g.items) assert.ok(Object.keys(it).every((k: string) => (CLIENT_SUPPLIER_FIELDS as readonly string[]).includes(k)), Object.keys(it).join(","));
    const gs = CODE.match(/var CLIENT_SUPPLIER_FIELDS = (\[[^\]]+\])/)?.[1];
    assert.deepEqual(JSON.parse(String(gs)), [...CLIENT_SUPPLIER_FIELDS], "אותה רשימה בשני המקומות");
  });

  await ok("16.12: הלשונית \"ספקים\" של התבנית (כותרת עליונה, סוג שירות / שם ספק / פירוט / לינק / וואטסאפ) נקלטת כספקי האירוע", () => {
    const rows = [["רשימת ספקים Dream. Plan. Rever"], ["סוג שירות", "שם ספק", "פירוט", "לינק לתמונות\\אתר", "לינק לוואטסאפ\\מספר ליצירת קשר"], ["די ג'יי", "דוגמה תקלוט", "סט 5 שעות", "https://example.org/dj", "https://wa.me/972501234567"], ["צילום", "סטודיו דוגמה", "", "@studio_demo", "052-1234567"], ["", "", "", "", ""]];
    const p = parseSheets([{ name: "ספקים", rows }], FILE);
    assert.deepEqual(p.options, []);
    assert.deepEqual(p.supplierList.map((x: { name: string; service: string; phone?: string; link?: string }) => [x.name, x.service, x.phone, x.link]), [["דוגמה תקלוט", "די ג'יי", "0501234567", "https://example.org/dj"], ["סטודיו דוגמה", "צילום", "052-1234567", "https://instagram.com/studio_demo"]]);
    // הסדר ההפוך של 12 התיקים (לינק לפני פירוט): לפי שם הכותרת, לא לפי מיקום
    const rows2 = [["סוג שירות", "שם ספק", "לינק לתמונות\\אתר", "פירוט"], ["עיצוב", "דוגמה עיצובים", "https://example.org/d", "פרחים"]];
    const p2 = parseSheets([{ name: "ספקים", rows: rows2 }], FILE);
    assert.equal(p2.supplierList[0].details, "פרחים");
    assert.equal(p2.supplierList[0].link, "https://example.org/d");
  });

  console.log(`\n${n} בדיקות ספקי אירוע עברו ✓`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
