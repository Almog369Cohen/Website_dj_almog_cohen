/**
 * כפילות בלתי אפשרית בכל גודל (Postgres אמיתי + Google מדומה, בלי פנייה לגוגל). נתונים סינתטיים בלבד.
 * 1. המסד מסרב לאירוע גוגל פעמיים (מיגרציה 021), והמיגרציה עוצרת אם כבר יש כפילויות.
 * 2. ריצה רגילה נוגעת רק במה שהשתנה (לא "לטעון הכל").
 * 3. רשת ביטחון: יותר מ-50 יצירות בבת אחת = עוצר. מיפוי שאבד = מקשרים מחדש, לא יוצרים עוד עותק. ריצה כפולה במקביל = אפס כפילויות.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal, MAX_CREATES } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NEWC = "newc@group.calendar.google.com", PROD = "prod@group.calendar.google.com";

(async () => {
  const pg = await freshPg();
  await pg.exec("update settings set task_template = '[]'"); // בלי משימות אוטומטיות לאירועים (023): הבדיקות כאן סופרות אירועים ביומן
  await pg.exec("insert into app_config (key, value) values ('gcal_read_only', '0')"); // סנכרון בשני הכיוונים (ברירת המחדל: קריאה בלבד, ב-gcal-readonly.test.ts)
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const count = async (sql: string) => Number((await q(sql))[0].c);

  await ok("1. המסד: אותו אירוע גוגל פעמיים = נדחה (calendar_items.gcal_id, gcal_map יומן+אירוע); null מותר; ומיגרציה 021 עוצרת על כפילויות קיימות", async () => {
    await pg.query(`insert into calendar_items (id, kind, title, start, gcal_id) values ('d1', 'meeting', 'א', now(), 'G-1')`);
    await assert.rejects(pg.query(`insert into calendar_items (id, kind, title, start, gcal_id) values ('d2', 'meeting', 'ב', now(), 'G-1')`), /duplicate key|unique/);
    await pg.query(`insert into calendar_items (id, kind, title, start) values ('d3', 'meeting', 'ג', now()), ('d4', 'meeting', 'ד', now())`);
    await pg.query(`insert into gcal_map (key, cal, gcal_id) values ('item:d1', 'c1', 'G-1'), ('item:d3', 'c2', 'G-1')`); // אותו מזהה ביומן אחר: מותר
    await assert.rejects(pg.query(`insert into gcal_map (key, cal, gcal_id) values ('item:d4', 'c1', 'G-1')`), /duplicate key|unique/);
    // on conflict (gcal_id) do nothing: הכתיבה מגוגל לא נכשלת ולא מכפילה
    await pg.query(`insert into calendar_items (id, kind, title, start, gcal_id) values ('d5', 'meeting', 'ה', now(), 'G-1') on conflict (gcal_id) do nothing`);
    assert.equal(await count(`select count(*) c from calendar_items where gcal_id = 'G-1'`), 1);
    // מיגרציה על מסד שכבר יש בו כפילויות: עוצרת עם פירוט
    await pg.exec(`drop index calendar_items_gcal_id_key`);
    await pg.query(`insert into calendar_items (id, kind, title, start, gcal_id) values ('d6', 'meeting', 'ו', now(), 'G-1')`);
    await assert.rejects(pg.exec(readFileSync(new URL("../supabase/migrations/021_gcal_unique.sql", import.meta.url), "utf8")), /כפילויות/);
    await pg.exec(`delete from calendar_items where id like 'd%'; delete from gcal_map`);
    await pg.exec(readFileSync(new URL("../supabase/migrations/021_gcal_unique.sql", import.meta.url), "utf8"));
    assert.equal(await count(`select count(*) c from pg_indexes where indexname in ('calendar_items_gcal_id_key', 'gcal_map_cal_gcal_id_key')`), 2); // gcal_map: ייחודי מאז 010
  });

  // ---- סנכרון אמיתי מול המדמה; כל שורה שנקראת מהמסד נספרת ----
  let rowsRead = 0;
  const counting = { query: async (sql: string, p?: unknown[]) => { const r = await pg.query(sql, p); rowsRead += r.rows.length; return r; }, exec: (s: string) => pg.exec(s) };
  const G = makeGoogleMock();
  const sb = pgSupabase(counting as never, { maxRows: 1000 });
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(sb, CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, unsafeTwoWayForTests: true, log: () => {} });
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const sync = async (o: { allowDeletes?: boolean; full?: boolean } = {}) => (await gcal.sync("test", o)) as R;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);
  const meetings = () => G.events(NEWC).filter((e) => String(e.summary).startsWith("פגישה "));

  await ok(`3. רשת ביטחון: ${MAX_CREATES + 10} יצירות בבת אחת = "חשד לכפילות", אפס כתיבות; אישור = נכתבות פעם אחת`, async () => {
    await pg.query(`insert into calendar_items (id, kind, title, start, cat, source, row_rev)
      select 's' || lpad(g::text, 4, '0'), 'meeting', 'פגישה ' || g, now() + (g || ' hours')::interval, 'new_client', 'system', 1 from generate_series(1, 600) g`);
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "W1", name: "זוג סינתטי", phone: "050", status: "won", event_type: "חתונה", source: "אתר", event_date: "2027-07-01", created_at: "2026-01-01T00:00:00Z" } })).ok);
    const w = G.writes();
    const r = await sync();
    assert.equal(r.held.creates, 601);
    assert.equal(G.writes(), w);
    const r2 = await sync({ allowDeletes: true });
    assert.equal(r2.pushed.created, 601, JSON.stringify(r2.held));
    assert.equal(meetings().length, 600);
  });

  await ok("2. ריצה רגילה (שינויים): שתי עריכות ומחיקה אחת מתוך 600 = קוראים עשרות שורות, לא אלפים; ריצה מלאה לשם השוואה קוראת הכל", async () => {
    // הריצה שאחרי כתיבה גדולה מקבלת מגוגל את ההד של מה שכתבנו (לפי מזהי האירועים בלבד): פעם אחת, ואז שקט
    await sync();
    // כמו במצב רגיל: מה שנכתב בסנכרון הקודם "ישן" (לפני שעה), מחוץ לחלון החפיפה של דקה
    for (const t of ["calendar_items", "leads", "tasks"]) await pg.exec(`alter table ${t} disable trigger rever_sync; update ${t} set sync_at = now() - interval '1 hour'; alter table ${t} enable trigger rever_sync;`);
    await pg.query(`update row_deletes set at = now() - interval '1 hour'`);
    rowsRead = 0;
    assert.equal((await sync()).mode, "changes");
    const idle = rowsRead;
    assert.ok(idle < 60, `ריצה בלי שינויים קראה ${idle} שורות`);
    await pg.query(`update calendar_items set title = title || ' (עודכן)', row_rev = row_rev + 1 where id in ('s0001', 's0002')`);
    await pg.query(`delete from calendar_items where id = 's0003'`);
    rowsRead = 0;
    const r = await sync();
    assert.equal(r.mode, "changes");
    assert.deepEqual([r.pushed.updated, r.pushed.deleted, r.pushed.created], [2, 1, 0], JSON.stringify(r));
    assert.ok(rowsRead < 120, `ריצת שינויים קראה ${rowsRead} שורות (ריצה בלי שינויים: ${idle})`);
    const changesRead = rowsRead;
    assert.ok(G.events(NEWC).some((e) => String(e.summary).endsWith("(עודכן)")) && meetings().length === 599);
    rowsRead = 0;
    assert.equal((await sync({ full: true })).mode, "full");
    assert.ok(rowsRead > 1200, `ריצה מלאה קראה ${rowsRead}`);
    console.log(`   שורות שנקראו מהמסד (600 פגישות): בלי שינויים ${idle} · 3 שינויים ${changesRead} · ריצה מלאה ${rowsRead}`);
  });

  await ok("3. מיפוי שאבד (פגישות + חתונה): ריצה מלאה מקשרת מחדש לפי rever=<מפתח> בגוגל, אפס יצירות, אפס פריטים מיובאים", async () => {
    await pg.query(`delete from gcal_map where key in (select key from gcal_map where key like 'item:s%' order by key limit 30) or key = 'lead:W1'`);
    const before = [meetings().length, G.events(PROD).length, await count(`select count(*) c from calendar_items`)];
    const r = await sync({ full: true });
    assert.equal(r.pushed.created, 0, JSON.stringify({ ...r, plan: undefined }));
    assert.ok(r.relinked >= 31, `relinked ${r.relinked}`);
    assert.deepEqual([meetings().length, G.events(PROD).length, await count(`select count(*) c from calendar_items`)], before);
    assert.equal(await count(`select count(*) c from gcal_map where key like 'item:s%' or key = 'lead:W1'`), 600);
    // והפוך: הגיע מגוגל אירוע שהמערכת כתבה, בלי מיפוי (למשל אחרי שחזור מגיבוי) = מקושר, לא נכנס כפריט חדש
    await pg.query(`delete from gcal_map where key = 'item:s0010'`);
    G.invalidateSyncTokens();
    const r2 = await sync();
    assert.equal(await count(`select count(*) c from calendar_items where source = 'google'`), 0, JSON.stringify(r2.pulled));
    assert.equal(await count(`select count(*) c from gcal_map where key = 'item:s0010'`), 1);
  });

  await ok("3. ריצה כפולה במקביל (כפתור + cron): אחת רצה, השנייה busy; אפס כפילויות בגוגל ובמסד", async () => {
    await pg.query(`insert into calendar_items (id, kind, title, start, cat, source, row_rev) values ('par1', 'meeting', 'מקבילה', now() + interval '3 days', 'new_client', 'system', 1)`);
    const rs = await Promise.all([sync(), sync(), sync()]);
    assert.equal(rs.filter((x) => x.busy).length, 2, JSON.stringify(rs.map((x) => x.busy ?? x.pushed)));
    await sync();
    assert.equal(G.events(NEWC).filter((e) => e.summary === "מקבילה").length, 1);
    const dupG = await count(`select count(*) c from (select gcal_id from calendar_items where gcal_id is not null group by gcal_id having count(*) > 1) d`);
    assert.equal(dupG, 0);
    const titles = G.events(NEWC).map((e) => String(e.summary));
    assert.equal(new Set(titles).size, titles.length, "כפילות בגוגל");
  });

  console.log(`כל ${n} בדיקות הכפילויות והגודל של סנכרון היומן עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
