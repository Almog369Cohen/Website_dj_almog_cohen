/**
 * ספקים בדף הזוג, 4 תצוגות (src/lib/supplierView.ts): תחומים, סדר ציר הזמן, ספק מוסתר לא מופיע באף תצוגה,
 * TS ו-Code.gs זהים, ורק מנהל משנה את התצוגה (Code.gs ב-Edge מול Postgres אמיתי, pglite). נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { clientView, type ClientView } from "../src/lib/portal";
import { AREAS, DEFAULT_SUPPLIER_LAYOUT, SUPPLIER_LAYOUTS, flatSuppliers, groupByArea, hhmm, resolveLayout, shortDesc, supplierArea, timelineOrder, type FlatSupplier } from "../src/lib/supplierView";
import type { DB, EventPlan, Lead } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const J = <X>(x: X): X => JSON.parse(JSON.stringify(x));

const gs: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
vm.createContext(gs);
vm.runInContext(CODE, gs);

const it = (p: Partial<FlatSupplier>): FlatSupplier => ({ name: "x", cat: "other", closed: false, icon: "🤝", catLabel: "אחר", ...p });

const lead = { id: "L1", name: "דנה ויואב", phone: "0500000001", event_type: "חתונה", event_date: "2027-06-10", status: "won", source: "x", created_at: "x" } as Lead;
const SUPPLIERS = [
  { id: "a", role: "DJ", name: "די ג'יי גלעד", category: "dj", phone: "050-1111111", cost: 7000, confirmed: true, show_client: true, arrival_time: "18:00", arrival_note: "כניסה מהחניה" },
  { id: "b", role: "צלם", name: "סטודיו אור", category: "photo", phone: "050-2222222", cost: 5000, show_client: true, arrival_time: "16:30", client_price: "₪8,000", includes: "6 שעות צילום. אלבום 40 עמודים" },
  { id: "c", role: "איפור", name: "נועה איפור ושיער", category: "other", phone: "050-3333333", show_client: true, arrival_time: "9:5" },
  { id: "d", role: "קייטרינג", name: "קייטרינג שף", category: "catering", show_client: true, confirmed: true },
  { id: "e", role: "הסעות", name: "שאטל צפון", category: "other", show_client: true, arrival_time: "01:00" },
  // מוסתרים: כבוי, בלי מתג, ו"true" כטקסט (רק show_client === true מוצג)
  { id: "h1", role: "תאורה", name: "תאורה סודית", category: "light", phone: "050-9999999", cost: 4000, show_client: false, arrival_time: "15:00", arrival_note: "מוסתר-מיקום" },
  { id: "h2", role: "אולם", name: "אולם נסתר", category: "venue", confirmed: true },
  { id: "h3", role: "עוגה", name: "עוגות טקסט", category: "other", show_client: "true", arrival_time: "17:00" },
];
const plan: EventPlan = { id: "L1", portal_enabled: true, portal_sections: JSON.stringify({ suppliers: true }), suppliers: JSON.stringify(SUPPLIERS), internal_notes: "סודי-פנימי" };
const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר", owner_name: "גל", whatsapp_mode: "link", vat_rate: 18 }], members: [] } as unknown as Pick<DB, "payments" | "docs" | "settings" | "members">;
const HIDDEN = ["תאורה סודית", "אולם נסתר", "עוגות טקסט", "מוסתר-מיקום", "050-", "7000", "5000", "4000", "סודי-פנימי", "phone", "cost"];

(async () => {
  /* ───── לוגיקה טהורה ───── */

  await ok("תחומים: לפי סוג הספק; 'אחר' לפי מילים בשם (איפור → מראה, הסעות → לוגיסטיקה); סדר קבוע; X מתוך Y סגורים", () => {
    assert.equal(supplierArea({ cat: "dj", name: "x" }), "music");
    assert.equal(supplierArea({ cat: "attraction", name: "x" }), "music");
    assert.equal(supplierArea({ cat: "light", name: "x" }), "music");
    assert.equal(supplierArea({ cat: "photo", name: "x" }), "photo");
    assert.equal(supplierArea({ cat: "design", name: "x" }), "design");
    assert.equal(supplierArea({ cat: "catering", name: "x" }), "food");
    assert.equal(supplierArea({ cat: "venue", name: "x" }), "logistics");
    assert.equal(supplierArea({ cat: "other", name: "נועה איפור ושיער" }), "look");
    assert.equal(supplierArea({ cat: "other", name: "שאטל צפון", includes: "הסעות לאורחים" }), "logistics");
    assert.equal(supplierArea({ cat: "other", name: "בר קוקטיילים" }), "food");
    assert.equal(supplierArea({ cat: "other", name: "משהו" }), "other");
    assert.equal(supplierArea({ cat: "לא-קיים", name: "משהו" }), "other");
    const g = groupByArea([it({ name: "1", cat: "photo", closed: true }), it({ name: "2", cat: "dj" }), it({ name: "3", cat: "photo" }), it({ name: "4", cat: "other" }), it({ name: "5", cat: "dj", closed: true })]);
    assert.deepEqual(g.map((x) => [x.id, x.closed, x.total, x.items.map((i) => i.name).join()]), [["music", 1, 2, "2,5"], ["photo", 1, 2, "1,3"], ["other", 0, 1, "4"]]);
    assert.deepEqual(AREAS.map((a) => a.label), ["מוזיקה ובידור", "צילום", "עיצוב", "אוכל ושתייה", "מראה", "לוגיסטיקה", "אחר"]);
    assert.deepEqual(groupByArea([]), []);
  });

  await ok("ציר זמן: לפי שעה (9:5 = 09:05, אחרי חצות בסוף), באותה שעה לפי הסדר; בלי שעה / שעה לא תקינה = 'בלי שעה'", () => {
    const { timed, untimed } = timelineOrder([
      it({ name: "ערב", time: "19:00" }), it({ name: "בלי" }), it({ name: "בוקר", time: "9:5" }), it({ name: "חצות", time: "01:00" }),
      it({ name: "ערב2", time: "19:00" }), it({ name: "שבור", time: "25:00" }), it({ name: "צהריים", time: "12.30" }),
    ]);
    assert.deepEqual(timed.map((x) => [x.name, x.time]), [["בוקר", "09:05"], ["צהריים", "12:30"], ["ערב", "19:00"], ["ערב2", "19:00"], ["חצות", "01:00"]]);
    assert.deepEqual(untimed.map((x) => x.name), ["בלי", "שבור"]);
    assert.deepEqual([hhmm("7:30"), hhmm("23:59"), hhmm("24:00"), hhmm("ab"), hhmm(undefined), hhmm(" 16:30 ")], ["07:30", "23:59", undefined, undefined, undefined, "16:30"]);
    assert.deepEqual([shortDesc("6 שעות צילום. אלבום"), shortDesc("שורה ראשונה\nשנייה"), shortDesc(undefined), shortDesc("א".repeat(80)).length], ["6 שעות צילום", "שורה ראשונה", "", 60]);
  });

  await ok("איזו תצוגה: האירוע קובע, אחרת ברירת המחדל בהגדרות, אחרת כרטיסים; ערך לא מוכר לא נחשב (זהה ב-Code.gs)", () => {
    const cases: [unknown, unknown, string][] = [["list", "domains", "list"], ["", "domains", "domains"], [undefined, undefined, "cards"], ["bogus", "timeline", "timeline"], ["toString", "constructor", "cards"], [null, "nope", "cards"]];
    for (const [p, s, want] of cases) {
      assert.equal(resolveLayout(p, s), want, `${p}/${s}`);
      assert.equal(gs.supplierLayout_(p, s), want, `Code.gs ${p}/${s}`);
    }
    assert.equal(DEFAULT_SUPPLIER_LAYOUT, gs.SUP_LAYOUT_DEFAULT);
    assert.deepEqual(SUPPLIER_LAYOUTS.map((l) => l.id), Object.keys(gs.SUP_LAYOUTS));
  });

  /* ───── מה הזוג מקבל ───── */

  const views: Record<string, ClientView> = {};
  for (const l of SUPPLIER_LAYOUTS) views[l.id] = clientView({ lead, plan: { ...plan, supplier_layout: l.id }, db });

  await ok("ספק מוסתר (כבוי / בלי מתג / \"true\" כטקסט) לא מופיע באף אחת מ-4 התצוגות; בלי טלפון, עלות והערות פנימיות; זהה ב-Code.gs", () => {
    for (const l of SUPPLIER_LAYOUTS) {
      const v = views[l.id];
      assert.equal(v.supplier_layout, l.id);
      const g = J(gs.clientView_(lead, { ...plan, supplier_layout: l.id }, [], [], db.settings, [], []));
      assert.deepEqual(g, J(v), `Code.gs ≠ TS (${l.id})`);
      const flat = flatSuppliers(v.suppliers);
      // מה שכל תצוגה מציירת בפועל
      const shown: Record<string, FlatSupplier[]> = {
        cards: flat,
        list: flat,
        timeline: [...timelineOrder(flat).timed, ...timelineOrder(flat).untimed],
        domains: groupByArea(flat).flatMap((x) => x.items),
      };
      assert.deepEqual(shown[l.id].map((x) => x.name).sort(), ["די ג'יי גלעד", "נועה איפור ושיער", "סטודיו אור", "קייטרינג שף", "שאטל צפון"].sort(), l.id);
      const text = JSON.stringify(v.suppliers) + JSON.stringify(shown[l.id]);
      for (const s of HIDDEN) assert.ok(!text.includes(s), `${l.id}: דלף ${s}`);
    }
  });

  await ok("שעת הגעה עוברת לזוג (מנורמלת); מיקום / הערה נשאר פנימי (מועצה 11.12); תג מחיר רק אם הוזן; ציר הזמן של האירוע", () => {
    const flat = flatSuppliers(views.timeline.suppliers);
    const by = (name: string) => flat.find((x) => x.name === name)!;
    assert.deepEqual([by("די ג'יי גלעד").time, by("די ג'יי גלעד").place], ["18:00", undefined]);
    assert.equal(by("נועה איפור ושיער").time, "09:05");
    assert.equal(by("סטודיו אור").price, "₪8,000");
    assert.equal(by("די ג'יי גלעד").price, undefined);
    assert.equal(by("סטודיו אור").icon, "📸");
    assert.equal(by("נועה איפור ושיער").icon, "💄"); // "אחר" עם תחום מזוהה: האייקון של התחום
    const { timed, untimed } = timelineOrder(flat);
    assert.deepEqual(timed.map((x) => x.name), ["נועה איפור ושיער", "סטודיו אור", "די ג'יי גלעד", "שאטל צפון"]);
    assert.deepEqual(untimed.map((x) => x.name), ["קייטרינג שף"]);
    assert.deepEqual(groupByArea(flat).map((g) => [g.label, `${g.closed}/${g.total}`]), [["מוזיקה ובידור", "1/1"], ["צילום", "0/1"], ["אוכל ושתייה", "1/1"], ["מראה", "0/1"], ["לוגיסטיקה", "0/1"]]);
  });

  await ok("חלק הספקים כבוי: בלי ספקים ובלי תצוגה; ברירת המחדל מההגדרות כשלא נבחר לאירוע", () => {
    const off = clientView({ lead, plan: { ...plan, supplier_layout: "list", portal_sections: JSON.stringify({ suppliers: false }) }, db });
    assert.equal(off.suppliers, undefined);
    assert.equal(off.supplier_layout, undefined);
    const st = [{ ...db.settings[0], supplier_layout: "domains" }] as never;
    assert.equal(clientView({ lead, plan, db: { ...db, settings: st } }).supplier_layout, "domains");
    assert.equal(J(gs.clientView_(lead, plan, [], [], st, [], [])).supplier_layout, "domains");
  });

  /* ───── שרת: Code.gs ב-Edge מול Postgres (pglite), כולל מיגרציה 024 ───── */

  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const layoutOf = async () => (await q("select supplier_layout from event_plans where id = 'L1'"))[0]?.supplier_layout ?? null;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  // ארד: עובד עם כל ההרשאות שיש לעובד (כולל קישור ללקוח), אבל לא מנהל
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_portal: true, can_prices: true, can_delete: true, can_templates: true } })).ok);
  await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  assert.ok(arad, "ארד לא נכנס");
  assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { ...lead, created_at: "2026-01-01T00:00:00Z" } })).ok);
  assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "L1", suppliers: plan.suppliers, portal_sections: plan.portal_sections, portal_token: "tok_suppliersview_aaaaaaaaaaaaa", portal_enabled: true, portal_code: "482913", portal_code_ver: 1 } })).ok);
  const planRow = async () => (await q("select * from event_plans where id = 'L1'"))[0];

  await ok("שרת: מנהל בוחר תצוגה לאירוע (נשמר); ערך לא מוכר נשמר כריק (= ברירת המחדל)", async () => {
    const r = await post({ action: "upsert", token: gal, table: "event_plans", row: { ...(await planRow()), supplier_layout: "timeline" } });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(await layoutOf(), "timeline");
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { ...(await planRow()), supplier_layout: "<script>" } })).ok);
    assert.ok(!(await layoutOf()), "ערך לא מוכר נשמר");
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { ...(await planRow()), supplier_layout: "list" } })).ok);
    assert.equal(await layoutOf(), "list");
  });

  await ok("שרת: עובד (לא מנהל) לא משנה את התצוגה, לא בשמירה רגילה ולא בפעולה לפי פריט; שאר השמירות שלו עובדות", async () => {
    const before = await planRow();
    const r = await post({ action: "upsert", token: arad, table: "event_plans", row: { ...before, supplier_layout: "cards" }, base: before });
    assert.match(String(r.error), /רק מנהל/, JSON.stringify(r));
    assert.equal(await layoutOf(), "list");
    const p = await post({ action: "patch", token: arad, table: "event_plans", id: "L1", ops: [{ op: "field", col: "supplier_layout", value: "domains", was: "list" }] });
    assert.ok(JSON.stringify(p).includes("denied") || p.error, JSON.stringify(p));
    assert.equal(await layoutOf(), "list");
    // ריקון (חזרה לברירת המחדל) גם הוא שינוי
    const r2 = await post({ action: "upsert", token: arad, table: "event_plans", row: { ...before, supplier_layout: "" }, base: before });
    assert.match(String(r2.error), /רק מנהל/);
    assert.equal(await layoutOf(), "list");
    // ארד שומר הערות / ספקים: עובר, והתצוגה לא זזה
    const cur = await planRow();
    const r3 = await post({ action: "upsert", token: arad, table: "event_plans", row: { ...cur, requests: "בלי עשן" }, base: cur });
    assert.ok(r3.ok, JSON.stringify(r3));
    assert.equal((await planRow()).requests, "בלי עשן");
    assert.equal(await layoutOf(), "list");
  });

  await ok("שרת: ברירת המחדל בהגדרות — מנהל כן, עובד לא; המסד דוחה ערך לא מוכר (constraint)", async () => {
    const st = (await q("select * from settings where id = 'main'"))[0];
    assert.match(String((await post({ action: "upsert", token: arad, table: "settings", row: { ...st, supplier_layout: "domains" } })).error), /רק מנהלים/);
    const r = await post({ action: "upsert", token: gal, table: "settings", row: { ...st, supplier_layout: "domains" }, base: st });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal((await q("select supplier_layout from settings where id = 'main'"))[0].supplier_layout, "domains");
    await assert.rejects(q("update event_plans set supplier_layout = 'bogus' where id = 'L1'"));
  });

  await ok("שרת: הזוג מקבל את התצוגה שנבחרה ורק את הספקים הגלויים", async () => {
    const s = await post({ action: "portal_login", portal_token: "tok_suppliersview_aaaaaaaaaaaaa", code: "482913" });
    assert.ok(s.session, JSON.stringify(s));
    const v = await post({ action: "portal_view", session: s.session });
    const view = (v.view ?? v) as ClientView;
    assert.equal(view.supplier_layout, "list");
    assert.deepEqual(flatSuppliers(view.suppliers).map((x) => x.name).sort(), ["די ג'יי גלעד", "נועה איפור ושיער", "סטודיו אור", "קייטרינג שף", "שאטל צפון"].sort());
    for (const h of HIDDEN) assert.ok(!JSON.stringify(view).includes(h), "דלף " + h);
    // בלי בחירה לאירוע: ברירת המחדל מההגדרות
    const cur = await planRow();
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { ...cur, supplier_layout: "" }, base: cur })).ok);
    const v2 = await post({ action: "portal_view", session: s.session });
    assert.equal(((v2.view ?? v2) as ClientView).supplier_layout, "domains");
  });

  console.log(`\nכל ${n} בדיקות תצוגת הספקים לזוג עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
