/**
 * "📥 אירועים סגורים" מהשרת (cron, app_config.closed_events_auto): בדיקה ששומרת רק ספירות ושמות עמודות,
 * ורק אחרי "apply" (אישור של אלמוג) ייבוא של מה שהבדיקה מציעה. Postgres אמיתי + Google מדומה, נתונים סינתטיים.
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
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SynthEventsSynthEventsSynthEvents000002";
const LINK = `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=777`;
const ROWS = [
  ["שם הזוג", "נייד", "תאריך האירוע", "אולם", "מחיר", "הערות"],
  ["קיימת וקיים", "052-777-0001", "15/05/2027", "אולם חדש", "₪90,000", "VIP"], // קיים (won): ממלא ריקים
  ["חדשה וחדש", "054-111-0002", "10.10.27", "גן", "50000", "שתי חופות"], // חדש
  ["פתוחה ופתוח", "050-222-0003", "20/10/2027", "", "", ""], // ליד פתוח → אירוע
  ["תאריך שבור", "053-999-0004", "לא ידוע", "", "", ""], // לבדיקה
];

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e: unknown) => process.env.DBG && console.error("LOG", e), sleep: async () => {} } as never);
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async () => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const cfg = async (k: string) => (await q(`select value from app_config where key = $1`, [k]))[0]?.value;
  const setCfg = (k: string, v: string) => pg.query(`insert into app_config (key, value) values ($1, $2) on conflict (key) do update set value = $2`, [k, v]);
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  for (const l of [
    { id: "E1", name: "קיימת וקיים", phone: "052-777-0001", status: "won", event_date: "2027-05-15" },
    { id: "E3", name: "פתוחה ופתוח", phone: "050-222-0003", status: "talk" },
  ])
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", ...l } })).ok);
  const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
  G.setSheet(SHEET, { "סגורים": ROWS });
  G.setGid(SHEET, "סגורים", 777);
  await setCfg("closed_events_sheet", LINK);

  await ok("כבוי (ברירת מחדל): ה-cron לא נוגע בגיליון האירועים", async () => {
    const before = G.sheetLog.length;
    await cron();
    assert.equal(G.sheetLog.filter((x: R) => String(x.url ?? x.path ?? "").includes(SHEET)).length, 0, String(before));
    assert.equal(await cfg("closed_events_preview"), undefined);
  });

  await ok("check: רק ספירות ושמות עמודות נשמרים (בלי שמות / טלפונים / סכומים). שום ליד לא השתנה", async () => {
    await setCfg("closed_events_auto", "check");
    await cron();
    assert.equal(await cfg("closed_events_auto"), "checked");
    const raw = await cfg("closed_events_preview");
    const p = JSON.parse(raw);
    assert.deepEqual([p.counts.link, p.counts.new, p.counts.convert, p.counts.review], [1, 1, 1, 1]);
    for (const pii of ["קיימת", "חדשה", "052-777", "90,000", "VIP", "שתי חופות"]) assert.ok(!raw.includes(pii), "נשמר מידע אישי בתצוגה: " + pii);
    assert.ok(p.columns.some((c: R) => c.header === "שם הזוג"));
    assert.equal((await q(`select count(*)::int c from leads`))[0].c, 2);
    await cron(); // checked: לא רץ שוב
    assert.equal(await cfg("closed_events_auto"), "checked");
  });

  await ok("apply (אחרי אישור): קיים מתמלא, חדש נוצר, ליד פתוח הופך לאירוע, 'לבדיקה' לא נכנס; דף הזוג כבוי; מצב 'done'", async () => {
    await setCfg("closed_events_auto", "apply");
    await cron();
    assert.equal(await cfg("closed_events_auto"), "done");
    const all = await q(`select id, name, status, venue, price, deleted_at from leads order by name`);
    const by = Object.fromEntries(all.map((l) => [l.name, l]));
    assert.equal(by["קיימת וקיים"].venue, "אולם חדש");
    assert.equal(by["חדשה וחדש"]?.status, "won");
    assert.equal(by["פתוחה ופתוח"].status, "won");
    assert.equal(by["תאריך שבור"], undefined);
    assert.equal((await q(`select count(*)::int c from event_plans where portal_enabled is true`))[0].c, 0);
    const p = JSON.parse(await cfg("closed_events_preview"));
    assert.ok(p.applied?.ok);
  });

  await ok("inspect: מבנה בלבד (לשוניות, כותרות, ערכים חוזרים). בלי שמות / טלפונים / סכומים", async () => {
    G.setSheet(SHEET, { "סגורים": [...ROWS, ["אחת", "052-1", "", "", "", "בוצע"], ["שתיים", "052-2", "", "", "", "בוצע"], ["שלוש", "052-3", "", "", "", "בוצע"]] });
    G.setGid(SHEET, "סגורים", 777);
    await setCfg("closed_events_auto", "inspect");
    await cron();
    assert.equal(await cfg("closed_events_auto"), "inspected");
    const raw = await cfg("closed_events_structure");
    const s = JSON.parse(raw);
    assert.equal(s.error, undefined, raw);
    assert.ok(s.tabs.some((t: R) => t.title === "סגורים" && t.current));
    assert.deepEqual(s.head[0], ROWS[0]);
    const notes = s.columns.find((c: R) => c.header === "הערות");
    assert.deepEqual(notes.common, [["בוצע", 3]]);
    for (const pii of ["קיימת", "חדשה", "052-777", "052-1", "90,000", "שתי חופות"]) assert.ok(!raw.includes(pii), "נשמר מידע אישי במבנה: " + pii);
  });

  await ok("sync (14.12): ריצה ראשונה רק זוכרת; זוג חדש בגיליון נכנס פעם אחת; אירוע שנמחק במערכת לא חוזר; פעם בשעה", async () => {
    G.setSheet(SHEET, { "סגורים": ROWS });
    await setCfg("closed_events_auto", "sync");
    await cron();
    assert.equal(await cfg("closed_events_auto"), "sync");
    assert.ok(await cfg("closed_events_seen"));
    const n = async () => Number((await q(`select count(*) c from leads where deleted_at is null and status = 'won'`))[0].c);
    const before = await n();
    G.setSheet(SHEET, { "סגורים": [...ROWS, ["סנכרון ובדיקה", "052-888-0009", "01/06/2028", "", "", ""]] });
    await cron(); // בתוך השעה
    assert.equal(await n(), before);
    await setCfg("closed_events_sync_at", "2000-01-01T00:00:00Z");
    await cron();
    assert.equal(await n(), before + 1);
    const id = (await q(`select id from leads where name = 'סנכרון ובדיקה'`))[0].id;
    await q(`update leads set deleted_at = now() where id = $1`, [id]);
    await setCfg("closed_events_sync_at", "2000-01-01T00:00:00Z");
    await cron();
    assert.equal(await n(), before);
    assert.ok((await q(`select deleted_at from leads where id = $1`, [id]))[0].deleted_at);
  });

  await ok("הגיליון נקרא בלבד", () => {
    assert.ok(G.sheetLog.every((x: R) => x.method === "GET"));
  });
  console.log(`\n✓ ${n} בדיקות אירועים סגורים מהשרת`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
