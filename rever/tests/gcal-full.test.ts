/**
 * "55 מחיקות מדומות" (ייצור, קריאה בלבד): סנכרון ראשון ואחריו ריצה מלאה עם אותם נתונים = 0 מחיקות.
 * עמודים (יותר מ-250), אירוע חוזר (מופעים), טוקן שפג (410), עמודים קטנים, שמירה מחדש של אותו מיפוי,
 * ושמירת מיפוי חלקית (יומן שנשמט) = מחיקות נעצרות עם אבחון לפי יומן. נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NEWC = "newc@group.calendar.google.com", SUPP = "supp@group.calendar.google.com", TOUR = "tour@group.calendar.google.com", PROD = "prod@group.calendar.google.com";
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const pg = await freshPg(); // קריאה בלבד (ברירת המחדל), כמו בייצור
  await pg.exec("update settings set task_template = '[]'");
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const sb = pgSupabase(pg, { maxRows: 1000 });
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const gcal = makeGcal(sb, CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-x", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => errors.push(e) });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const sync = async (o: { full?: boolean; allowDeletes?: boolean } = {}) => {
    for (let i = 0; i < 100; i++) {
      const r = (await gcal.sync("test", o)) as R;
      if (!r.busy) return r;
      await sleep(30);
    }
    throw new Error("busy");
  };
  const items = async () => Number((await q("select count(*)::int c from calendar_items where source = 'google'"))[0].c);
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;

  // בגוגל לפני החיבור: 300 פגישות ב"לקוח חדש" (יותר מעמוד), אירוע חוזר שבועי (מופעים), ועוד
  for (let i = 0; i < 300; i++) G.human.create(NEWC, { summary: "פגישה " + i, start: { dateTime: day(-80 + (i % 150)) + "T1" + (i % 10) + ":00:00Z" }, end: { dateTime: day(-80 + (i % 150)) + "T1" + (i % 10) + ":30:00Z" } });
  for (let w = -10; w < 20; w++) G.human.create(SUPP, { summary: "ישיבה שבועית", recurringEventId: "rec1", start: { dateTime: day(w * 7) + "T08:00:00Z" }, end: { dateTime: day(w * 7) + "T09:00:00Z" } });
  for (let i = 0; i < 40; i++) G.human.create(TOUR, { summary: "סבב " + i, start: { date: day(i - 20) }, end: { date: day(i - 19) } });

  let first = 0;
  await ok("סנכרון ראשון (קריאה בלבד): הכל נכנס", async () => {
    const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
    await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);
    const r = await sync();
    first = await items();
    assert.equal(r.pulled.created, first);
    assert.equal(first, 300 + 30 + 40);
    assert.equal(r.held.local, 0);
  });

  const zero = (r: R, what: string) => {
    assert.equal(r.held.local, 0, `${what}: ${JSON.stringify(r.held)}`);
    assert.equal(r.pulled.deleted, 0, what);
  };
  await ok("ריצה מלאה עם אותם נתונים (עם syncToken): 0 מחיקות", async () => {
    zero(await sync({ full: true }), "מלאה");
    assert.equal(await items(), first);
  });
  await ok("טוקן שפג (410) = רשימה מלאה מגוגל לכל יומן, בעמודים: 0 מחיקות", async () => {
    G.invalidateSyncTokens();
    const r = await sync();
    zero(r, "410");
    assert.equal(r.pulled.created, 0);
    assert.equal(await items(), first);
  });
  await ok("עמודים קטנים (50) + טוקן שפג: 0 מחיקות", async () => {
    G.setPageSize(50);
    G.invalidateSyncTokens();
    zero(await sync({ full: true }), "עמודים");
    G.setPageSize(250);
    assert.equal(await items(), first);
  });
  await ok("שמירה מחדש של אותו מיפוי (שינוי הגדרות = ריצה מלאה): 0 מחיקות", async () => {
    const cats = JSON.parse((await q("select calendar_cats from settings"))[0].calendar_cats) as R[];
    const mapping = Object.fromEntries(cats.filter((c) => c.gcal_calendar_id).map((c) => [c.gcal_calendar_id, c.id]));
    assert.ok((await gpost({ action: "gcal_map_save", token: gal, mapping })).ok);
    const r = await sync();
    assert.equal(r.mode, "full");
    zero(r, "מיפוי זהה");
  });
  await ok("מיפוי חלקי (יומן 'לקוח חדש' נשמט): המחיקות נעצרות, והאבחון אומר מאיזה יומן ולמה (עם דוגמת מזהים, בלי כותרות)", async () => {
    const cats = JSON.parse((await q("select calendar_cats from settings"))[0].calendar_cats) as R[];
    const mapping = Object.fromEntries(cats.filter((c) => c.gcal_calendar_id && c.gcal_calendar_id !== NEWC).map((c) => [c.gcal_calendar_id, c.id]));
    assert.ok((await gpost({ action: "gcal_map_save", token: gal, mapping })).ok);
    const r = await sync();
    assert.equal(r.held.local, 300);
    assert.deepEqual(r.held.by_cal.map((b: R) => [b.cal, b.n, b.reason, b.sample.length]), [[NEWC, 300, "unmapped", 5]]);
    assert.ok(!JSON.stringify(r.held).includes("פגישה"), "בלי כותרות");
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual(st.held_detail.map((h: R) => [h.cal, h.n, h.reason]), [[NEWC, 300, "unmapped"]]);
    assert.equal(await items(), first, "שום דבר לא נמחק");
    // מחזירים את המיפוי: הכל חוזר לשגרה, 0 מחיקות
    assert.ok((await gpost({ action: "gcal_map_save", token: gal, mapping: { ...mapping, [NEWC]: "new_client" } })).ok);
    zero(await sync(), "אחרי תיקון המיפוי");
    assert.equal((await gpost({ action: "gcal_status", token: gal })).held_detail.length, 0);
  });

  void PROD;
  assert.deepEqual(errors, [], String(errors[0]));
  console.log(`\n${n} בדיקות ריצה מלאה עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
