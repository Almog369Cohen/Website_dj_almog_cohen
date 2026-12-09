/**
 * סנכרון Google "קריאה בלבד" (gcal_read_only, ברירת המחדל): רק גוגל → מערכת. נתונים סינתטיים בלבד, Google מדומה.
 * - אפס קריאות שאינן GET בכל התרחישים: פגישה מקומית חדשה, חתונה סגורה, משימת הפקה, מחיקה מקומית, שינוי קטגוריה
 * - pull ממשיך: יצירה / עדכון / מחיקה מגוגל
 * - פריט ⓖ נעול בשרת (upsert / remove נדחים); פריט מהמערכת נשאר מקומי
 * - כיבוי (רק מנהל, רק עם אישור מפורש) מחזיר את הסנכרון בשני הכיוונים
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal, readOnly } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PROD = "prod@group.calendar.google.com", NEWC = "newc@group.calendar.google.com", SUPP = "supp@group.calendar.google.com";
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const pg = await freshPg(); // בלי gcal_read_only ב-app_config: ברירת המחדל
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-x", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => errors.push(e) });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const sync = async () => {
    for (let i = 0; i < 100; i++) {
      const r = (await gcal.sync("test")) as R;
      if (!r.busy) return r;
      await sleep(30);
    }
    throw new Error("sync busy");
  };
  const nonGet = () => G.log.filter((l) => l.method !== "GET");
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_delete: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const flag = async (token: string) => (await post({ action: "load", token })).db.settings[0].gcal_read_only;

  await ok("ברירת מחדל: קריאה בלבד (גם כשההגדרה חסרה); הסטטוס והטעינה של כל עובד מראים את זה", async () => {
    assert.equal(readOnly({}), true);
    assert.equal(readOnly({ gcal_read_only: "1" }), true);
    assert.equal(readOnly({ gcal_read_only: "0" }), false);
    const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
    assert.match(res.headers.get("location") ?? "", /gcal=connected/);
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).read_only, true);
    assert.deepEqual([await flag(gal), await flag(arad)], [true, true]);
  });

  let wedding: R, meeting: R;
  await ok("קריאה בלבד: פגישה מקומית חדשה, חתונה סגורה, משימת הפקה = אפס קריאות שאינן GET; הדוח: לגוגל 0 + 'X לא נשלחו'; pull יוצר מגוגל", async () => {
    G.human.create(NEWC, { summary: "פגישה עם זוג חדש", start: { dateTime: day(3) + "T10:00:00Z" }, end: { dateTime: day(3) + "T11:00:00Z" } });
    G.human.create(SUPP, { summary: "צלם + זוג", start: { dateTime: day(4) + "T09:00:00Z" }, end: { dateTime: day(4) + "T10:00:00Z" } });
    meeting = { id: "m1", kind: "meeting", title: "פגישה מקומית", start: new Date(Date.now() + 2 * 86400000).toISOString(), cat: "new_client" };
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: meeting })).ok);
    wedding = { id: "W1", name: "זוג סינתטי", phone: "0500000000", status: "won", event_type: "חתונה", source: "אתר", event_date: day(200), created_at: "2026-01-01T00:00:00Z" };
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: wedding })).ok); // + משימות מהתבנית (4 של הפקה עם תאריך)
    assert.ok((await q("select count(*)::int c from tasks where lead_id = 'W1' and who = 'production' and due is not null"))[0].c > 0);
    const before = nonGet().length;
    const r = await sync();
    assert.deepEqual(nonGet().slice(before), [], "נשלחה כתיבה לגוגל");
    assert.deepEqual([r.read_only, r.pushed], [true, { created: 0, updated: 0, deleted: 0 }]);
    assert.equal(r.pulled.created, 2, JSON.stringify({ ...r, plan: undefined }));
    assert.ok(r.not_sent >= 1 + 1 + 4, `לא נשלחו: ${r.not_sent}`); // פגישה + חתונה + 4 משימות הפקה
    assert.match(String((await gpost({ action: "gcal_status", token: gal })).last_result?.not_sent), /^\d+$/);
    assert.equal(G.events(PROD).length, 0);
    assert.equal(G.events(NEWC).length, 1, "רק מה שהאדם יצר");
    assert.equal((await q("select gcal_id from calendar_items where id = 'm1'"))[0].gcal_id, null, "הפגישה המקומית נשארה רק במערכת");
  });

  await ok("pull ממשיך: עדכון ומחיקה בגוגל מגיעים למערכת; עדיין אפס כתיבות", async () => {
    const before = nonGet().length;
    const ev = G.events(NEWC)[0];
    G.human.edit(NEWC, String(ev.id), { summary: "פגישה עם זוג חדש (נדחתה)" });
    const sup = G.events(SUPP)[0];
    G.human.cancel(SUPP, String(sup.id));
    const r = await sync();
    assert.deepEqual([r.pulled.updated, r.pulled.deleted], [1, 1]);
    assert.deepEqual((await q("select title from calendar_items where source = 'google'")).map((x) => x.title), ["פגישה עם זוג חדש (נדחתה)"]);
    assert.deepEqual(nonGet().slice(before), []);
  });

  await ok("מחיקה מקומית ושינוי קטגוריה של פריט מהמערכת + חתונה שזזה + משימה שבוצעה: אפס כתיבות לגוגל", async () => {
    const before = nonGet().length;
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { ...meeting, cat: "supplier_client" } })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "m2", kind: "meeting", title: "עוד אחת", start: meeting.start, cat: "existing_client" } })).ok);
    assert.ok((await post({ action: "remove", token: gal, table: "calendar_items", id: "m2" })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { ...wedding, event_date: day(210) }, base: wedding })).ok);
    const t = (await q("select id from tasks where lead_id = 'W1' and who = 'production' limit 1"))[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: t.id, title: "x", status: "done", lead_id: "W1" } })).ok);
    const r = await sync();
    assert.deepEqual(nonGet().slice(before), []);
    assert.deepEqual(r.pushed, { created: 0, updated: 0, deleted: 0 });
    assert.equal((await q("select cat from calendar_items where id = 'm1'"))[0].cat, "supplier_client");
  });

  await ok("פריט ⓖ נעול בשרת: עריכה / מחיקה נדחות (גם למנהל), עם 'מגיע מיומן Google – עורכים שם'", async () => {
    const g = (await q("select * from calendar_items where source = 'google'"))[0];
    for (const token of [gal, arad]) {
      assert.match((await post({ action: "upsert", token, table: "calendar_items", row: { id: g.id, kind: g.kind, title: "שונה במערכת", start: new Date(g.start).toISOString(), cat: g.cat } })).error, /מגיע מיומן גוגל: עורכים אותו בגוגל/);
      assert.match((await post({ action: "remove", token, table: "calendar_items", id: g.id })).error, /מגיע מיומן גוגל: עורכים אותו בגוגל/);
    }
    assert.equal((await q("select title from calendar_items where id = $1", [g.id]))[0].title, g.title);
  });

  await ok("'✓ הושלם' לפריט ⓖ בקריאה בלבד (cal_done): נשמר רק במערכת, כל עובד, לא נכתב לגוגל, ושורד סנכרון עם שינוי בגוגל", async () => {
    G.human.create(PROD, { summary: "להזמין תאורה", start: { dateTime: day(5) + "T10:00:00Z" }, end: { dateTime: day(5) + "T11:00:00Z" } });
    await sync();
    const t = (await q("select * from calendar_items where title = 'להזמין תאורה'"))[0];
    assert.ok(t && t.source === "google");
    const before = nonGet().length;
    assert.ok((await post({ action: "cal_done", token: arad, id: t.id, done: true })).ok);
    assert.ok((await q("select done_at from calendar_items where id = $1", [t.id]))[0].done_at);
    // שינוי בגוגל (כותרת / שעה) + סנכרון: הכותרת מתעדכנת, ה"הושלם" נשאר
    G.human.edit(PROD, String(t.gcal_id), { summary: "להזמין תאורה והגברה" });
    const r = await sync();
    assert.equal(r.pulled.updated, 1);
    const after = (await q("select title, done_at from calendar_items where id = $1", [t.id]))[0];
    assert.deepEqual([after.title, !!after.done_at], ["להזמין תאורה והגברה", true]);
    assert.deepEqual(nonGet().slice(before), [], "לא נכתב לגוגל");
    // עדיין נעול לעריכה רגילה; ביטול ההושלם עובד
    assert.match((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: t.id, kind: "meeting", title: "x", start: new Date(t.start).toISOString(), cat: t.cat } })).error, /עורכים אותו בגוגל/);
    assert.ok((await post({ action: "cal_done", token: gal, id: t.id, done: false })).ok);
    assert.equal((await q("select done_at from calendar_items where id = $1", [t.id]))[0].done_at, null);
    assert.match((await post({ action: "cal_done", token: gal, id: "nope", done: true })).error, /לא נמצא/);
  });

  await ok("כיבוי: רק מנהל, רק עם אישור מפורש; אחרי כיבוי חוזר הסנכרון בשני הכיוונים, ⓖ ניתן לעריכה; הדלקה מחדש נועלת שוב", async () => {
    assert.match((await gpost({ action: "gcal_read_only_save", token: arad, read_only: false, confirm: true })).error, /רק מנהלים/);
    assert.match((await gpost({ action: "gcal_read_only_save", token: gal, read_only: false })).error, /אישור מפורש/);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).read_only, true);
    assert.ok((await gpost({ action: "gcal_read_only_save", token: gal, read_only: false, confirm: true })).ok);
    assert.deepEqual([(await gpost({ action: "gcal_status", token: gal })).read_only, await flag(arad)], [false, false]);
    const before = nonGet().length;
    const r = await sync();
    assert.ok(r.pushed.created >= 1 + 1 + 3, JSON.stringify(r.pushed)); // פגישה + חתונה + משימות הפקה פתוחות
    assert.ok(nonGet().slice(before).length > 0);
    assert.equal(r.read_only, false);
    assert.ok(G.events(PROD).some((e) => String(e.summary).includes("זוג סינתטי")));
    const g = (await q("select * from calendar_items where source = 'google'"))[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: g.id, kind: g.kind, title: "שונה במערכת", start: new Date(g.start).toISOString(), cat: g.cat } })).ok);
    assert.ok((await gpost({ action: "gcal_read_only_save", token: gal, read_only: true })).ok);
    assert.equal(await flag(gal), true);
    assert.match((await post({ action: "remove", token: gal, table: "calendar_items", id: g.id })).error, /עורכים אותו בגוגל/);
    const b2 = nonGet().length;
    await sync();
    assert.deepEqual(nonGet().slice(b2), [], "חזר לקריאה בלבד");
  });

  assert.deepEqual(errors, [], String(errors[0]));
  console.log(`\n${n} בדיקות 'קריאה בלבד' עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
