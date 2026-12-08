/**
 * תיקוני סנכרון היומן לפני ההדלקה (Postgres אמיתי + Google מדומה, בלי פנייה לגוגל). נתונים סינתטיים בלבד.
 * א. קריאה בעמודים (1,000 לבקשה כמו PostgREST): 2,500 פריטים בלי כפילויות ובלי מחיקות.
 * ב. הרשאות מצומצמות + רשימה סגורה: רק יומנים ממופים בבעלות החשבון.
 * ג. חיבור בלי סנכרון ברקע; מצב ניסיון דלוק עד שמכבים; יומן ניסיון לפני הסנכרון הראשון.
 * ד. מעבר יומן (שינוי קטגוריה) נספר בתקרת המחיקות.
 * ה. מפתח הצפנה נפרד לטוקן (GCAL_TOKEN_KEY), הצפנה מחדש במפתח החדש.
 * ו. משימות עם תאריך יעד ביומן (במערכת ובגוגל); משימה שבוצעה יורדת.
 * ז. אירוע חוזר בלי סוף: רק המופעים בטווח.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { FULL_DAYS_AHEAD, makeGcal, MAX_DELETES, SCOPE } from "../supabase/functions/rever-gcal/gcal.ts";
import { agendaItems } from "../src/lib/agenda";
import type { DB } from "../src/lib/types";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PRIMARY = "owner@example.com", PROD = "prod@group.calendar.google.com", NEWC = "newc@group.calendar.google.com", SUPP = "supp@group.calendar.google.com", BDAY = "bday@group.v.calendar.google.com";
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

(async () => {
  const pg = await freshPg();
  await pg.exec("insert into app_config (key, value) values ('gcal_read_only', '0')"); // סנכרון בשני הכיוונים (ברירת המחדל: קריאה בלבד, ב-gcal-readonly.test.ts)
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const sb = pgSupabase(pg, { maxRows: 1000 }); // כמו PostgREST: לכל היותר 1,000 שורות לבקשה
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const mk = (o: { tokenKey?: string; tokenKeyOld?: string } = {}) => makeGcal(sb, CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "cron-x", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => errors.push(e), ...o });
  let gcal = mk();
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const count = async (sql: string) => Number((await q(sql))[0].c);
  const sync = async (o: { allowDeletes?: boolean } = {}) => (await gcal.sync("test", o)) as R;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  const box = async () => String((await q(`select value from app_secrets where key = 'gcal_refresh'`))[0].value);

  await ok("ג. חיבור: אין סנכרון ברקע (אפס קריאות לאירועים), מצב ניסיון דלוק; אפשר לבחור יומן ניסיון לפני הסנכרון הראשון. ההרשאות מצומצמות", async () => {
    const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
    assert.equal(url.searchParams.get("scope"), "https://www.googleapis.com/auth/calendar.events.owned https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/spreadsheets.readonly");
    assert.equal(SCOPE, url.searchParams.get("scope"));
    const mark = G.log.length;
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
    assert.match(res.headers.get("location") ?? "", /gcal=connected/);
    await new Promise((r) => setTimeout(r, 300)); // אם היה סנכרון ברקע, הוא היה רץ עכשיו
    assert.ok(!G.log.slice(mark).some((l) => l.path.includes("/events")), "נקרא / נכתב יומן בזמן החיבור");
    const st = await gpost({ action: "gcal_status", token: gal });
    assert.deepEqual([st.dry_run, st.last_sync], [true, null]);
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: true, test_cal: PRIMARY })).ok, "יומן ניסיון לפני הסנכרון הראשון");
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: true, test_cal: "" })).ok);
    // יומן ניסיון חייב להיות בבעלות (לא ימי הולדת לקריאה בלבד)
    assert.match((await gpost({ action: "gcal_options_save", token: gal, dry_run: true, test_cal: BDAY })).error, /לא בבעלות|לא נמצא/);
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok); // מנהל מכבה במפורש
  });

  await ok("א. עמודים: 2,500 פריטים (PostgREST מחזיר 1,000 לבקשה) = נכתבים פעם אחת; סנכרון שני = אפס כתיבות, אפס כפילויות, אף פריט לא נמחק", async () => {
    // פריט קבוע (כדי שניקוי ה-2,500 בסוף לא ייראה כמו "המערכת ריקה")
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "anchor", kind: "meeting", title: "עוגן", start: new Date(Date.now() + 86400000).toISOString(), cat: "new_client" } })).ok);
    await pg.query(`insert into calendar_items (id, kind, title, start, cat, source, row_rev)
      select 'bulk' || lpad(g::text, 5, '0'), 'meeting', 'פגישה ' || g, now() + (g || ' hours')::interval, 'new_client', 'system', 1 from generate_series(1, 2500) g`);
    assert.equal((await (sb.from("calendar_items").select("id") as unknown as Promise<{ data: unknown[] }>)).data.length, 1000, "המגבלה של המדמה לא פעילה");
    // רשת ביטחון: יותר מ-50 יצירות בבת אחת = נעצר ("חשד לכפילות") עד אישור
    const r0 = await sync();
    assert.deepEqual([r0.held.creates, r0.pushed.created, G.events(NEWC).length], [2501, 0, 0]);
    assert.match((await gpost({ action: "gcal_status", token: gal })).error, /חשד לכפילות/);
    const r1 = await sync({ allowDeletes: true });
    assert.equal(r1.pushed.created, 2501, JSON.stringify({ ...r1, plan: undefined }));
    assert.equal(await count(`select count(*) c from gcal_map where key like 'item:bulk%'`), 2500);
    const w = G.writes();
    const r2 = await sync();
    assert.deepEqual([r2.pushed.created, r2.pushed.updated, r2.pushed.deleted, r2.pulled.created, r2.pulled.deleted, G.writes() - w], [0, 0, 0, 0, 0, 0], JSON.stringify(r2.held));
    assert.equal(G.events(NEWC).filter((e) => String(e.summary).startsWith("פגישה ")).length, 2500);
    assert.equal(await count(`select count(*) c from calendar_items where id like 'bulk%'`), 2500);
  });

  await ok("ד. מעבר יומן בגלל שינוי קטגוריה נספר בתקרה: יותר מ-25 מעברים = כלום לא זז עד אישור", async () => {
    await pg.query(`update calendar_items set cat = 'supplier_client', row_rev = row_rev + 1 where id in (select id from calendar_items where id like 'bulk%' order by id limit ${MAX_DELETES + 5})`);
    const before = G.events(NEWC).length;
    const r = await sync();
    assert.equal(r.held.google, MAX_DELETES + 5, JSON.stringify(r.held));
    assert.equal(G.events(NEWC).length, before);
    assert.equal(G.events(SUPP).filter((e) => String(e.summary).startsWith("פגישה ")).length, 0);
    const ok2 = await sync({ allowDeletes: true });
    assert.equal(G.events(SUPP).filter((e) => String(e.summary).startsWith("פגישה ")).length, MAX_DELETES + 5, JSON.stringify(ok2.held));
    assert.equal(G.events(NEWC).length, before - MAX_DELETES - 5);
    await pg.query(`delete from calendar_items where id like 'bulk%'`);
    const clean = await sync({ allowDeletes: true });
    assert.equal(clean.pushed.deleted, 2500, JSON.stringify(clean.guard));
  });

  await ok("ב. רשימה סגורה: יומן ממופה שלא בבעלות (ימי הולדת) / שלא בחשבון = אפס קריאות ואפס כתיבות אליו, והסיבה מדווחת", async () => {
    const cats = JSON.parse((await q(`select calendar_cats from settings`))[0].calendar_cats) as R[];
    const patched = cats.map((c) => (c.id === "meeting" ? { ...c, gcal_calendar_id: BDAY } : c.id === "followup" ? { ...c, gcal_calendar_id: "evil@group.calendar.google.com" } : c));
    await pg.query(`update settings set calendar_cats = $1`, [JSON.stringify(patched)]);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "blk1", kind: "meeting", title: "לא ליומן זר", start: new Date(Date.now() + 86400000).toISOString(), cat: "meeting" } })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "blk2", kind: "followup", title: "גם לא", start: new Date(Date.now() + 86400000).toISOString(), cat: "followup" } })).ok);
    const mark = G.log.length;
    const r = await sync();
    const touched = G.log.slice(mark).map((l) => decodeURIComponent(l.path));
    assert.ok(!touched.some((x) => x.startsWith(`/calendars/${BDAY}/`) || x.includes("evil@")), touched.filter((x) => /bday|evil/.test(x)).join(" "));
    assert.ok(r.guard.some((x: string) => x.includes(BDAY)), JSON.stringify(r.guard));
    assert.ok(r.skipped.includes("evil@group.calendar.google.com"));
    assert.ok(!G.events(BDAY).some((e) => e.summary === "לא ליומן זר"));
    await pg.query(`update settings set calendar_cats = $1`, [JSON.stringify(cats)]);
    await pg.query(`delete from calendar_items where id in ('blk1','blk2')`);
  });

  await ok("ו. משימה עם תאריך יעד: ביומן במערכת (קטגוריה 'משימות') ובגוגל ביומן הראשי (אין יומן משימות); שבוצעה = יורדת משניהם", async () => {
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "tk1", title: "להזמין במה", due: day(5), status: "open", created_by: "x" } })).ok);
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "tk2", title: "בלי תאריך", status: "open" } })).ok);
    const tdb = { calendar_items: [], leads: [], members: [], tasks: [{ id: "tk1", title: "להזמין במה", due: day(5), status: "open" }, { id: "tk3", title: "בוצעה", due: day(5), status: "done" }, { id: "tk2", title: "בלי", status: "open" }] } as unknown as DB;
    // במערכת: מה שבוצע מוצג מחוק (או מוסתר כש"להציג מה שהושלם" כבוי); בלי תאריך יעד = לא ביומן. בגוגל: רק הפתוחה (למטה)
    assert.deepEqual(agendaItems(tdb).map((a) => [a.key, a.cat, a.allDay, a.title, a.status ?? ""]), [["ttk1", "tasks", true, "משימה: להזמין במה", ""], ["ttk3", "tasks", true, "משימה: בוצעה", "done"]]);
    assert.deepEqual(agendaItems(tdb, { showDone: false }).map((a) => a.key), ["ttk1"]);
    await sync();
    const ev = G.events(PROD).find((e) => e.summary === "משימה: להזמין במה");
    assert.ok(ev && (ev.start as R).date === day(5), JSON.stringify(ev));
    assert.ok(!G.events(PROD).some((e) => String(e.summary).includes("בלי תאריך")));
    // עריכה בגוגל של משימה = המערכת קובעת (נכתבת מחדש)
    G.human.edit(PROD, String(ev!.id), { summary: "שונה בגוגל" });
    await sync();
    await sync();
    assert.ok(G.events(PROD).some((e) => e.summary === "משימה: להזמין במה"));
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "tk1", title: "להזמין במה", due: day(5), status: "done", created_by: "x" } })).ok);
    const r = await sync();
    assert.equal(r.pushed.deleted, 1, JSON.stringify(r));
    assert.ok(!G.events(PROD).some((e) => String(e.summary).startsWith("משימה: להזמין")));
  });

  await ok("ז. אירוע חוזר בלי סוף (מופע כל שבוע ל-10 שנים): רק המופעים בטווח (90 יום אחורה עד 12 חודשים קדימה), גם בסנכרון מלא וגם במצטבר", async () => {
    const weeks = 520;
    for (let i = -30; i < weeks; i++) G.human.create(SUPP, { summary: "ישיבה שבועית", recurringEventId: "rec1", start: { dateTime: day(i * 7) + "T08:00:00Z" }, end: { dateTime: day(i * 7) + "T09:00:00Z" } });
    await sync();
    const got = await count(`select count(*) c from calendar_items where title = 'ישיבה שבועית'`);
    const expected = Array.from({ length: weeks + 30 }, (_, k) => (k - 30) * 7).filter((d) => d >= -90 && d <= FULL_DAYS_AHEAD).length;
    assert.ok(got > 0 && got <= expected + 1 && got >= expected - 1, `${got} מופעים, צפוי בערך ${expected}`);
    G.invalidateSyncTokens(); // סנכרון מלא
    await sync();
    assert.equal(await count(`select count(*) c from calendar_items where title = 'ישיבה שבועית'`), got);
  });

  await ok("ה. מפתח נפרד לטוקן: טוקן ישן (מ-SECRET) מוצפן מחדש במפתח בגישה הבאה; החלפת מפתח (חדש + ישן) = מוצפן במפתח החדש; בלי המפתח = הודעה ברורה", async () => {
    assert.match(await box(), /^v1\./);
    gcal = mk({ tokenKey: "key-one-synthetic-0123456789" });
    await gpost({ action: "gcal_calendars", token: gal }); // גישה לגוגל = פתיחת הטוקן
    const b1 = await box();
    assert.match(b1, /^v2\.[0-9a-f]{8}\./);
    assert.ok(!(await sync()).error);
    gcal = mk({ tokenKey: "key-two-synthetic-9876543210", tokenKeyOld: "key-one-synthetic-0123456789" });
    await gpost({ action: "gcal_calendars", token: gal });
    const b2 = await box();
    assert.match(b2, /^v2\./);
    assert.notEqual(b2.split(".")[1], b1.split(".")[1]);
    gcal = mk({ tokenKey: "key-two-synthetic-9876543210" }); // הישן כבר לא נחוץ
    assert.ok(!(await sync()).error);
    gcal = mk({ tokenKey: "key-three-synthetic-0000000000" }); // מפתח שלא פותח: לא קורס, מבקש לחבר מחדש
    const bad = await gpost({ action: "gcal_sync", token: gal });
    assert.match(String(bad.error), /לחבר מחדש/);
    gcal = mk({ tokenKey: "key-two-synthetic-9876543210" });
  });

  console.log(`כל ${n} בדיקות תיקוני סנכרון היומן עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
