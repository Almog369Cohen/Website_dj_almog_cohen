/**
 * תוכן של אירוע מיומן Google (מיגרציה 029): תיאור / הערות, מי יצר, מארגן, קישור לגוגל, אירוע חוזר.
 * רק מגוגל למערכת (קריאה בלבד): נכנס, מתעדכן בשינוי, HTML מנוקה, אפס כתיבה לגוגל, עובד לא יכול לדרוס.
 * מילוי חד-פעמי (DETAILS_V): הריצה הראשונה אחרי השדרוג מעדכנת גם אירועים שלא השתנו, בלי לעצור ובלי מחיקות. נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { DETAILS_V, makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { cleanDescription, linkParts, personEmail, safeHtmlLink } from "../supabase/functions/_shared/gcalText.ts";
import { createdBy, firstLine, recurringCount } from "../src/lib/gcalDetails";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NEWC = "newc@group.calendar.google.com";
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await ok("ניקוי התיאור: תגיות / סקריפט / סגנון יורדים, שורות נשמרות, קישור = הכתובת, javascript: לא נשאר; ישויות מפוענחות", () => {
    const html =
      'שלום<br>להביא <b>רמקול</b> &amp; כבלים<script>alert(1)</script><style>b{}</style><ul><li>אחד</li><li>שניים</li></ul>' +
      '<a href="https://example.com/x?a=1&amp;b=2">הטופס</a> <a href="javascript:alert(1)">רע</a> <a href="mailto:a@example.com">a@example.com</a><img src=x onerror=alert(1)>';
    const t = cleanDescription(html);
    assert.ok(!/[<>]|script|alert|onerror|javascript/i.test(t), t);
    assert.match(t, /^שלום\nלהביא רמקול & כבלים/);
    assert.match(t, /• אחד\n• שניים/);
    assert.match(t, /הטופס \(https:\/\/example\.com\/x\?a=1&b=2\)/);
    assert.match(t, /רע/);
    assert.match(t, /a@example\.com/);
    assert.equal(cleanDescription("טקסט רגיל\r\nעם שורה"), "טקסט רגיל\nעם שורה", "בלי HTML: נשאר כמו שהוא");
    assert.equal(cleanDescription(null), "");
    assert.ok(cleanDescription("א".repeat(9000)).length <= 5000);
    assert.deepEqual(linkParts("ראו https://example.com/a. וגם javascript:x"), [{ text: "ראו " }, { text: "https://example.com/a", href: "https://example.com/a" }, { text: ". וגם javascript:x" }]);
    assert.equal(personEmail({ email: "Dana@Example.com" }), "dana@example.com");
    assert.equal(personEmail({ email: NEWC }), "", "יומן קבוצתי = לא אדם");
    assert.equal(safeHtmlLink("https://www.google.com/calendar/event?eid=x"), "https://www.google.com/calendar/event?eid=x");
    assert.equal(safeHtmlLink("javascript:alert(1)"), "");
    assert.equal(firstLine("\n  שורה ראשונה \nשנייה"), "שורה ראשונה");
  });
  await ok("נוצר ע״י: שם העובד לפי 'מייל Google', אחרת המייל; אירוע חוזר נספר", () => {
    const members = [{ id: "a", name: "ארד", role: "team", google_email: "Arad@Example.com" }] as never[];
    assert.equal(createdBy({ creator_email: "arad@example.com" }, members), "ארד");
    assert.equal(createdBy({ creator_email: "x@example.com" }, members), "x@example.com");
    assert.equal(createdBy({ organizer_email: "arad@example.com" }, members), "ארד", "בלי יוצר: המארגן");
    assert.equal(createdBy({}, members), "");
    assert.equal(recurringCount({ recurring_event_id: "r1" }, [{ recurring_event_id: "r1" }, { recurring_event_id: "r1" }, {}] as never[]), 2);
  });

  // ── מול Postgres + Google מדומה ──
  const pg = await freshPg();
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
  const item = async (gid: string) => (await q("select * from calendar_items where gcal_id = $1", [gid]))[0];
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
  assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);

  let e1: R, e2: R;
  await ok("אירוע מגוגל נכנס עם תיאור נקי, יוצר, מארגן, קישור ואירוע חוזר; אפס כתיבה לגוגל; כל עובד רואה בטעינה", async () => {
    e1 = G.human.create(NEWC, {
      summary: "לשלוח חוזה",
      description: 'לבדוק <b>סעיף 4</b><br>טופס: <a href="https://example.com/f">https://example.com/f</a><script>x()</script>',
      creator: { email: "Arad@Example.com" },
      organizer: { email: NEWC },
      htmlLink: "https://www.google.com/calendar/event?eid=e1",
      start: { dateTime: day(3) + "T10:00:00Z" },
      end: { dateTime: day(3) + "T11:00:00Z" },
    });
    e2 = G.human.create(NEWC, { summary: "סטנדאפ", recurringEventId: "rec1", start: { dateTime: day(4) + "T08:00:00Z" }, end: { dateTime: day(4) + "T08:30:00Z" } });
    const before = nonGet().length;
    const r = await sync();
    assert.deepEqual(nonGet().slice(before), [], "נשלחה כתיבה לגוגל");
    assert.equal(r.pulled.created, 2);
    const a = await item(e1.id);
    assert.equal(a.description, "לבדוק סעיף 4\nטופס: https://example.com/f");
    assert.deepEqual([a.creator_email, a.organizer_email, a.html_link, a.recurring_event_id], ["arad@example.com", null, "https://www.google.com/calendar/event?eid=e1", null]);
    assert.equal((await item(e2.id)).recurring_event_id, "rec1");
    const loaded = (await post({ action: "load", token: gal })).db.calendar_items.find((x: R) => x.gcal_id === e1.id);
    assert.equal(loaded.description, a.description);
    assert.equal(loaded.creator_email, "arad@example.com");
  });

  await ok("שינוי תיאור בגוגל מתעדכן במערכת; עדכון מהמערכת (upsert) לא דורס את התוכן מגוגל", async () => {
    G.human.edit(NEWC, e1.id, { description: "תיאור חדש" });
    const before = nonGet().length;
    const r = await sync();
    assert.equal(r.pulled.updated, 1);
    assert.equal((await item(e1.id)).description, "תיאור חדש");
    // פגישה מהמערכת: לא אפשר לכתוב תיאור / יוצר / קישור דרך upsert
    assert.ok((await post({ action: "upsert", token: gal, table: "calendar_items", row: { id: "loc1", kind: "meeting", title: "מקומית", start: new Date(Date.now() + 86400000).toISOString(), description: "זדוני", creator_email: "x@example.com", html_link: "https://evil.example.com" } })).ok);
    const loc = (await q("select description, creator_email, html_link from calendar_items where id = 'loc1'"))[0];
    assert.deepEqual([loc.description || null, loc.creator_email || null, loc.html_link || null], [null, null, null]);
    assert.deepEqual(nonGet().slice(before), [], "קריאה בלבד: אפס כתיבה");
  });

  await ok("מילוי חד-פעמי אחרי שדרוג: אירועים קיימים בלי שינוי בגוגל מתמלאים, בלי עצירה ובלי מחיקות; אחר כך חוזר לרגיל", async () => {
    // מצב "לפני 029": התוכן ריק במסד, הגרסה לא נשמרה, והאירועים לא השתנו בגוגל (אותו etag)
    for (let i = 0; i < 30; i++) G.human.create(NEWC, { summary: `פגישה ${i}`, description: `הערה ${i}`, start: { dateTime: day(5 + (i % 20)) + "T12:00:00Z" }, end: { dateTime: day(5 + (i % 20)) + "T13:00:00Z" } });
    await sync();
    await q("update calendar_items set description = null, creator_email = null, html_link = null, recurring_event_id = null where source = 'google'");
    await q("delete from app_config where key = 'gcal_details_v'");
    const n0 = (await q("select count(*)::int c from calendar_items where source = 'google'"))[0].c;
    const before = nonGet().length;
    const r = await sync();
    assert.equal(r.backfill, true);
    assert.equal(r.pulled.updated, n0, JSON.stringify({ ...r, plan: undefined }));
    assert.deepEqual([r.pulled.deleted, r.held.local, r.held.google, r.held.creates], [0, 0, 0, 0]);
    assert.deepEqual(nonGet().slice(before), []);
    assert.equal((await item(e1.id)).description, "תיאור חדש");
    assert.equal((await item(e2.id)).recurring_event_id, "rec1");
    assert.equal((await q("select count(*)::int c from calendar_items where source = 'google' and description is null and title like 'פגישה %'"))[0].c, 0);
    assert.equal((await q("select value from app_config where key = 'gcal_details_v'"))[0]?.value, DETAILS_V);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).error ?? null, null);
    const again = await sync();
    assert.deepEqual([again.backfill, again.pulled.updated], [false, 0]);
  });

  assert.deepEqual(errors, []);
  console.log(`\n${n} בדיקות 'תוכן מגוגל' עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
