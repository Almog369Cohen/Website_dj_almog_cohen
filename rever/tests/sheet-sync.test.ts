/**
 * עדכון לידים קיימים מהגיליון (_shared/sheetSync.ts + rever-gcal/intake.ts): "כל התוכן על כל לקוח צריך להופיע במערכת".
 * Postgres אמיתי (pglite) + Google מדומה. נתונים סינתטיים. הגיליון נקרא בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { appendMissing, norm, planSheetSync } from "../supabase/functions/_shared/sheetSync.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SyntheticSheetIdForTests_abcdefghij";
const Q = "טופס שאלון";
const HEAD = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים"];
// [פניה, שם, סטאטוס, מטפל, הערות שיחה, תיק, טלפון, מייל, מועדף, מוזמנים]
const row = (o: Partial<Record<"when" | "name" | "status" | "owner" | "notes" | "phone" | "email" | "pref", string>>) => [o.when ?? "2026-12-12 11:49", o.name ?? "חושנה וחושן", o.status ?? "", o.owner ?? "", o.notes ?? "", "", o.phone ?? "050-1111667", o.email ?? "", o.pref ?? "", ""];

(async () => {
  await ok("עזרים: השוואה בלי רווחים / סדר רשימות; הוספת שורות חסרות בלבד", () => {
    assert.equal(norm(" א  ב "), "א ב");
    assert.equal(norm('["ב","א"]'), norm('["א","ב"]'));
    assert.equal(appendMissing("דיברנו", "דיברנו"), null);
    assert.equal(appendMissing("דיברנו", "דיברנו\nלחזור ביום א׳"), "דיברנו\nלחזור ביום א׳");
    // עם "פעם קודמת": רק שורות שחדשות בגיליון מאז. שורה שהצוות מחק לא חוזרת
    assert.equal(appendMissing("שורה א", "שורה א\nטלפון שגוי 050", "שורה א\nטלפון שגוי 050"), null);
    assert.equal(appendMissing("שורה א", "שורה א\nטלפון שגוי 050\nחדש", "שורה א\nטלפון שגוי 050"), "שורה א\nחדש");
    assert.equal(appendMissing("", "א\nב", "א"), "ב");
  });

  await ok("הצוות מחק במערכת (ריק, והגיליון עוד עם הערך שלקחנו): לא מחזירים. הערות: שורה שנמחקה לא חוזרת", () => {
    const row = (d: Record<string, string>) => ({ tab: "q" as const, tabName: "q", row: 2, data: { name: "דנה ויוסי", phone: "0501234567", ...d } });
    const seen = { email: "a@b.co", venue: "אולם X", call_notes: "שורה א\nשורה ב\nטלפון שגוי 050" };
    const lead = { id: "L1", updated_by: "גל", email: "", venue: "", call_notes: "שורה א\nשורה ב", sheet_seen: seen };
    const sheet = new Map([["L1", [row({ email: "a@b.co", venue: "אולם X", call_notes: seen.call_notes })]]]);
    const r = planSheetSync(sheet as never, new Map([["L1", lead]]), []);
    assert.deepEqual(r.updates[0]?.set ?? {}, {}, JSON.stringify(r.updates));
    // אותו דבר גם כש-updated_by חזר להיות של הקליטה (כתיבה ישנה): "פעם קודמת" קובעת, לא מי שמר אחרון
    const r2 = planSheetSync(sheet as never, new Map([["L1", { ...lead, updated_by: "📥 גיליון" }]]), []);
    assert.deepEqual(r2.updates[0]?.set ?? {}, {});
    // שורה חדשה בגיליון: רק היא נוספת
    const r3 = planSheetSync(new Map([["L1", [row({ email: "a@b.co", call_notes: seen.call_notes + "\nלחזור ביום ב׳" })]]]) as never, new Map([["L1", lead]]), []);
    assert.equal(r3.updates[0].set.call_notes, "שורה א\nשורה ב\nלחזור ביום ב׳");
    assert.equal(r3.updates[0].set.email, undefined);
  });

  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => process.env.DBG && console.error("LOG", e) });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async (): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const lastResult = async () => JSON.parse((await q(`select value from app_config where key = 'intake_last_result'`))[0].value);
  const lead = async () => (await q(`select * from leads where name like 'חושנה%'`))[0];
  const acts = async (id: string) => (await q(`select text from activities where lead_id = $1 and text like '🔄%' order by at`, [id])).map((x) => x.text);

  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  const sheet = [HEAD, row({ email: "hoshen@example.com" })];
  G.setSheet(SHEET, { [Q]: sheet });
  assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: SHEET, tabs: [Q], dry_run: false })).ok);

  await ok("ליד חדש נקלט מהגיליון (כמו חושן): עוד בלי הערות / מצב טיפול / מטפל", async () => {
    await cron();
    const l = await lead();
    assert.ok(l, "הליד לא נקלט");
    assert.deepEqual([l.call_notes, l.handling_status, l.assigned_to], [null, null, null]);
  });

  // ארד עובד בגיליון: הערות שיחה, מצב טיפול, מטפל
  sheet[1] = row({ email: "hoshen@example.com", status: "פולו אפ", owner: "ארד", notes: "דיברנו, מחכים לאישור אולם" });
  G.setSheet(SHEET, { [Q]: sheet });

  await ok("כבוי (ברירת מחדל): רק ספירה לאישור. שום דבר לא נכתב", async () => {
    await cron();
    const r = await lastResult();
    assert.equal(r.sync.on, false);
    assert.equal(r.sync.leads, 1);
    assert.deepEqual(Object.keys(r.sync.fields).sort(), ["בטיפול של", "הערות שיחה", "מצב טיפול"].sort());
    const l = await lead();
    assert.equal(l.call_notes, null);
    assert.equal(l.sheet_seen, null);
  });

  await pg.query(`insert into app_config (key, value) values ('intake_sync', '1') on conflict (key) do update set value = '1'`);

  await ok("מופעל: מה שכתוב בגיליון נכנס לליד (הערות שיחה, מצב טיפול, מטפל) + שורה בהיסטוריה", async () => {
    await cron();
    const l = await lead();
    assert.equal(l.call_notes, "דיברנו, מחכים לאישור אולם");
    assert.equal(l.handling_status, "פולו אפ");
    assert.equal(l.assigned_to, "arad");
    const a = await acts(l.id);
    assert.equal(a.length, 1);
    assert.match(a[0], /🔄 עודכן מהגיליון: .*הערות שיחה/);
  });

  await ok("ריצה חוזרת בלי שינוי: אין עדכון ואין שורה כפולה בהיסטוריה", async () => {
    const before = (await lead()).row_rev;
    await cron();
    assert.equal((await lead()).row_rev, before);
    assert.equal((await acts((await lead()).id)).length, 1);
  });

  await ok("שינוי בגיליון כשאף אחד לא נגע במערכת: הערך החדש מהגיליון נכנס", async () => {
    sheet[1] = row({ email: "hoshen@example.com", status: "נשלח תיק אירוע ללקוח", owner: "ארד", notes: "דיברנו, מחכים לאישור אולם" });
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    assert.equal((await lead()).handling_status, "נשלח תיק אירוע ללקוח");
  });

  await ok("הצוות שינה במערכת: המערכת קובעת (הגיליון לא דורס). הערות: מתווסף רק מה שחדש בגיליון", async () => {
    const l = await lead();
    const base = { ...l };
    const r = await post({ action: "upsert", token: gal, table: "leads", row: { ...l, handling_status: "פגישה נקבעה", call_notes: "סיכום מהמערכת" }, base });
    assert.ok(r.ok, JSON.stringify(r));
    sheet[1] = row({ email: "hoshen@example.com", status: "לא רלוונטי", owner: "ארד", notes: "דיברנו, מחכים לאישור אולם\nהתקשרו שוב ב-14.12" });
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    const after = await lead();
    assert.equal(after.handling_status, "פגישה נקבעה", "הגיליון דרס שינוי מהמערכת");
    // רק השורה שחדשה בגיליון מאז הפעם הקודמת (מה שהצוות החליף במערכת לא חוזר)
    assert.equal(after.call_notes, "סיכום מהמערכת\nהתקשרו שוב ב-14.12");
    await cron(); // שוב: לא מוסיף פעמיים
    assert.equal((await lead()).call_notes, after.call_notes);
  });

  await ok("דוח פערים (שלב 2 בתוכנית המועצה): השדה שהצוות שינה מופיע עם מה שבגיליון ומה שבמערכת; הליד לא משתנה; רק מנהל רואה", async () => {
    const before = await lead();
    await cron();
    const raw = JSON.parse((await q(`select value from app_config where key = 'intake_drift'`))[0].value);
    const it = raw.items.find((x: R) => x.id === before.id && x.field === "מצב טיפול");
    assert.ok(it, JSON.stringify(raw));
    assert.deepEqual([it.sheet, it.system], ["לא רלוונטי", "פגישה נקבעה"]);
    assert.equal((await lastResult()).sync.drift, raw.total);
    const after = await lead();
    assert.deepEqual([after.row_rev, after.handling_status], [before.row_rev, "פגישה נקבעה"], "הדוח לא שינה את הליד");
    const r = await gpost({ action: "gcal_intake_drift", token: gal });
    assert.ok(r.ok && r.items.some((x: R) => x.id === before.id && x.name.startsWith("חושנה")), JSON.stringify(r).slice(0, 300));
    const ar = (await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok && (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;
    assert.match((await gpost({ action: "gcal_intake_drift", token: ar })).error ?? "", /מנהל/);
  });

  await ok("ליד שהצוות לא ערך במערכת, עם ערך ישן מהקליטה: הערך החדש מהגיליון נכנס (גם בלי 'פעם קודמת')", async () => {
    const other = [HEAD, ...sheet.slice(1), row({ when: "2026-12-10 09:00", name: "שושנה ושמעון", phone: "052-2223334", status: "חדש" })];
    G.setSheet(SHEET, { [Q]: other });
    await cron(); // נקלט עם "חדש"
    await pg.query(`update leads set sheet_seen = null where name like 'שושנה%'`); // כמו ליד ישן מלפני העדכון מהגיליון
    other[2] = row({ when: "2026-12-10 09:00", name: "שושנה ושמעון", phone: "052-2223334", status: "פולו אפ", notes: "לחזור אחרי החגים" });
    G.setSheet(SHEET, { [Q]: other });
    await cron();
    const l = (await q(`select handling_status, call_notes from leads where name like 'שושנה%'`))[0];
    assert.deepEqual([l.handling_status, l.call_notes], ["פולו אפ", "לחזור אחרי החגים"]);
    G.setSheet(SHEET, { [Q]: sheet });
  });

  await ok("ערך שנמחק בגיליון: לא נמחק במערכת", async () => {
    sheet[1] = row({ email: "", status: "", owner: "", notes: "" });
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    const l = await lead();
    assert.equal(l.email, "hoshen@example.com");
    assert.equal(l.assigned_to, "arad");
  });

  await ok("sheet_seen פנימי: לא נשלח למסכים", async () => {
    const db = (await post({ action: "load", token: gal })).db;
    const l = db.leads.find((x: R) => x.name.startsWith("חושנה"));
    assert.ok(l);
    assert.ok(!("sheet_seen" in l));
  });

  await ok("הגיליון נקרא בלבד (אפס בקשות שאינן GET)", () => {
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"));
  });
  console.log(`\n✓ ${n} בדיקות עדכון מהגיליון`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
