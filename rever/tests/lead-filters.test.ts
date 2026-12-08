/**
 * סינון רשימות (src/lib/filters.ts) + סינוני הלידים ותצוגות שמורות (src/lib/leadFilters.ts),
 * TS מול Code.gs (sanitizeLeadViews_), ובשרת (Code.gs ב-Edge מול Postgres, pglite): רק מנהל שומר תצוגה משותפת. נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { activeCount, applyFilters, countBy, sanitizeFilters, toggleValue, type FilterDef } from "../src/lib/filters";
import { NONE, followBucket, leadFilterDefs, sanitizeLeadFilters, sanitizeLeadViews } from "../src/lib/leadFilters";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import type { Lead } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const gs: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
vm.createContext(gs);
vm.runInContext(CODE, gs);
let n = 0;
const ok = async (name: string, fn: () => unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const NOW = new Date(2026, 11, 8, 15, 0); // 8.12.26 15:00 מקומי
const at = (d: number, h = 10) => new Date(2026, 11, d, h, 0).toISOString();
const L = (id: string, p: Partial<Lead> = {}) => ({ id, name: "זוג " + id, phone: "05000000" + id.slice(-2).padStart(2, "0"), status: "new", event_type: "חתונה", source: "שאלון", created_at: "2026-01-01T00:00:00Z", ...p }) as Lead;

(async () => {
  await ok("פולואפ: באיחור (לפני היום) / היום / 7 ימים / מאוחר יותר / בלי; ליד סגור = בלי", () => {
    assert.equal(followBucket(L("1", { next_followup: at(7) }), NOW), "late");
    assert.equal(followBucket(L("1", { next_followup: at(8, 9) }), NOW), "today"); // מוקדם יותר היום = היום (לא באיחור)
    assert.equal(followBucket(L("1", { next_followup: at(8, 23) }), NOW), "today");
    assert.equal(followBucket(L("1", { next_followup: at(15) }), NOW), "week");
    assert.equal(followBucket(L("1", { next_followup: at(20) }), NOW), "later");
    assert.equal(followBucket(L("1"), NOW), "none");
    assert.equal(followBucket(L("1", { next_followup: at(7), status: "won" }), NOW), "none");
  });

  const leads = [
    L("01", { handling_status: "פולו אפ", assigned_to: "m1", source: "שאלון", regions: JSON.stringify(["צפון", "ירושלים"]), next_followup: at(7), preferred_date: "1/5/2027", inquiry_at: "3/12/2026" }),
    L("02", { handling_status: "לא זמין", assigned_to: "m2", source: "פייסבוק", regions: JSON.stringify(["צפון"]), next_followup: at(8), event_file_url: "https://x" }),
    L("03", { assigned_to: "m1", source: "פייסבוק", regions: JSON.stringify(["דרום (אשדוד ודרומה)"]), preferred_date: "מאי 2027" }),
    L("04", { handling_status: "פולו אפ", source: "", guests_text: "בין 200-300", next_followup: at(12), dup_suspect: JSON.stringify([{ id: "01" }]) }),
  ];
  const defs = leadFilterDefs({ members: [{ id: "m1", name: "גל", active: true }, { id: "m2", name: "ארד", active: true }], statuses: ["פולו אפ", "לא זמין"], isDup: (l) => !!l.dup_suspect, now: NOW });
  const ids = (s: Parameters<typeof applyFilters>[2]) => applyFilters(leads, defs as FilterDef<Lead>[], s).map((l) => l.id).join();

  await ok("כמה ערכים באותו שדה = או; שדות שונים = וגם", () => {
    assert.equal(ids({}), "01,02,03,04");
    assert.equal(ids({ status: ["פולו אפ"] }), "01,04");
    assert.equal(ids({ status: ["פולו אפ", "לא זמין"] }), "01,02,04");
    assert.equal(ids({ status: [NONE] }), "03"); // חדש = בלי סטאטוס
    assert.equal(ids({ status: ["פולו אפ", "לא זמין"], owner: ["m1"] }), "01");
    assert.equal(ids({ owner: [NONE] }), "04");
    assert.equal(ids({ source: ["פייסבוק"] }), "02,03");
    assert.equal(ids({ source: [NONE] }), "04");
  });
  await ok("אזור (רשימה בליד = אחד מהם), מוזמנים, פולואפ, תיק אירוע, אולי כפול", () => {
    assert.equal(ids({ region: ["צפון"] }), "01,02");
    assert.equal(ids({ region: ["ירושלים", "דרום (אשדוד ודרומה)"] }), "01,03");
    assert.equal(ids({ guests: ["בין 200-300"] }), "04");
    assert.equal(ids({ followup: ["late"] }), "01");
    assert.equal(ids({ followup: ["today", "week"] }), "02,04");
    assert.equal(ids({ followup: ["none"] }), "03");
    assert.equal(ids({ file: true }), "02");
    assert.equal(ids({ dup: true }), "04");
  });
  await ok("תאריכים: תאריך מועדף בטקסט חופשי, תאריך פניה (ובלי: תאריך היצירה); הקצוות כלולים", () => {
    assert.equal(ids({ preferred: { from: "2027-05-01", to: "2027-05-31" } }), "01,03");
    assert.equal(ids({ preferred: { to: "2027-04-30" } }), "");
    assert.equal(ids({ inquiry: { from: "2026-12-03", to: "2026-12-03" } }), "01");
    assert.equal(ids({ inquiry: { to: "2026-01-01" } }), "02,03,04"); // בלי תאריך פניה = נוצר ב-1.1.26
  });
  await ok("מספרים לצ'יפים: לפי שאר הסינונים, בלי הסינון של השדה עצמו; מונה סינונים; הפעלה / כיבוי", () => {
    const c = countBy(leads, defs as FilterDef<Lead>[], { status: ["פולו אפ"], owner: ["m1"] }, "status");
    assert.deepEqual([c.get("פולו אפ"), c.get(NONE), c.get("לא זמין")], [1, 1, undefined]);
    assert.equal(activeCount({ status: ["x"], owner: [], file: true, preferred: {} }), 2);
    assert.deepEqual(toggleValue({ status: ["a"] }, "status", "b"), { status: ["a", "b"] });
    assert.deepEqual(toggleValue({ status: ["a"], owner: ["m"] }, "status", "a"), { owner: ["m"] });
  });
  await ok("מצב שמור: רק שדות מוכרים וערכים תקינים", () => {
    assert.deepEqual(sanitizeLeadFilters({ status: ["פולו אפ", 7, "פולו אפ"], nope: ["x"], file: "yes", dup: true, preferred: { from: "2027-5-1", to: "2027-05-31" }, inquiry: { from: "bad" } }), { status: ["פולו אפ"], dup: true, preferred: { to: "2027-05-31" } });
    assert.deepEqual(sanitizeFilters("garbage", [{ key: "a", kind: "multi" }]), {});
  });

  const RAW = [
    { id: "v1", name: " פולואפ   השבוע <b>", filters: { followup: ["today", "week"], junk: 1 }, sort: { key: "next_followup", dir: 1 }, columns: { order: ["name", "phone", "Bad Key", "name"], hidden: ["email"] }, by: "גל" },
    { id: "v1", name: "כפול" },
    { id: "bad id!", name: "x" },
    { id: "v2", name: "" },
    { id: "v3", name: "בלי מיון", sort: { key: "name", dir: 3 } },
    "junk",
  ];
  await ok("תצוגות שמורות: ניקוי (שם, מזהה, כפולים, סינון, מיון, עמודות); TS ו-Code.gs זהים", () => {
    const v = sanitizeLeadViews(RAW);
    assert.deepEqual(v, [
      { id: "v1", name: "פולואפ השבוע b", filters: { followup: ["today", "week"] }, sort: { key: "next_followup", dir: 1 }, columns: { order: ["name", "phone"], hidden: ["email"] }, by: "גל" },
      { id: "v3", name: "בלי מיון", filters: {} },
    ]);
    assert.deepEqual(JSON.parse(gs.sanitizeLeadViews_(RAW)), v);
    assert.deepEqual(JSON.parse(gs.sanitizeLeadViews_(JSON.stringify(RAW))), v);
    assert.equal(gs.sanitizeLeadViews_("not json"), "[]");
    assert.equal(sanitizeLeadViews(Array.from({ length: 60 }, (_, i) => ({ id: "v" + i, name: "n" + i }))).length, 40);
    assert.equal(JSON.parse(gs.sanitizeLeadViews_(Array.from({ length: 60 }, (_, i) => ({ id: "v" + i, name: "n" + i })))).length, 40);
  });

  /* ───── שרת: Code.gs ב-Edge מול Postgres (pglite), כולל מיגרציה 028 ───── */
  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string) => (await pg.query<R>(sql)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_portal: true, can_prices: true, can_delete: true, can_templates: true } });
  await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;

  await ok("שרת: מנהל משתף תצוגה (נשמרת מנוקה); עובד לא; שמירת הגדרות אחרת לא מוחקת את התצוגות", async () => {
    const st = (await q("select * from settings where id = 'main'"))[0];
    const r = await post({ action: "upsert", token: gal, table: "settings", row: { ...st, lead_views: JSON.stringify(RAW) }, base: st });
    assert.ok(r.ok, JSON.stringify(r));
    const saved = (await q("select lead_views from settings where id = 'main'"))[0].lead_views;
    assert.deepEqual(JSON.parse(saved), sanitizeLeadViews(RAW));
    const st2 = (await q("select * from settings where id = 'main'"))[0];
    assert.match(String((await post({ action: "upsert", token: arad, table: "settings", row: { ...st2, lead_views: "[]" }, base: st2 })).error), /רק מנהלים/);
    const { lead_views: _lv, ...noViews } = st2;
    assert.ok((await post({ action: "upsert", token: gal, table: "settings", row: { ...noViews, business_name: "רבר" } })).ok);
    assert.deepEqual(JSON.parse((await q("select lead_views from settings where id = 'main'"))[0].lead_views), sanitizeLeadViews(RAW));
    // עובד רואה את התצוגות המשותפות (בטעינה)
    const all = await post({ action: "load", token: arad });
    assert.deepEqual(JSON.parse(all.db?.settings?.[0]?.lead_views ?? "[]"), sanitizeLeadViews(RAW));
  });

  console.log(`\nכל ${n} בדיקות הסינון והתצוגות השמורות עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
