/**
 * P0-1: זוג ששולח שוב את הטופס לא דורס בשקט מה שהצוות ערך (rever-gcal/intake.ts + _shared/sheetSync.ts).
 * המקרה האמיתי: אחרי שמירה של הצוות, פנייה חוזרת "מילאה" שדה ריק עם updated_by של הקליטה, והסנכרון הבא
 * ראה ליד "שלא נגעו בו" ולקח הכל מהגיליון (מצב טיפול חזר ל"פולו אפ", הערות השיחה הוחלפו).
 * Postgres אמיתי (pglite) + Google מדומה. נתונים סינתטיים. הגיליון נקרא בלבד.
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
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SyntheticSheetIdForTests_abcdefghij";
const Q = "טופס שאלון";
const HEAD = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים"];
type F = "when" | "name" | "status" | "owner" | "notes" | "phone" | "email" | "pref";
const row = (o: Partial<Record<F, string>>) => [o.when ?? "2026-12-12 11:49", o.name ?? "חושנה וחושן", o.status ?? "", o.owner ?? "", o.notes ?? "", "", o.phone ?? "050-1111667", o.email ?? "", o.pref ?? "", ""];

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => process.env.DBG && console.error("LOG", e) });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async (): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const lead = async (name = "חושנה%") => (await q(`select * from leads where name like $1`, [name]))[0];
  const acts = async (id: string) => (await q(`select text, by from activities where lead_id = $1 order by at, id`, [id])).map((x) => String(x.text));

  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  const sheet = [HEAD, row({ email: "hoshen@example.com" })];
  G.setSheet(SHEET, { [Q]: sheet });
  assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: SHEET, tabs: [Q], dry_run: false })).ok);
  await cron();
  await pg.query(`insert into app_config (key, value) values ('intake_sync', '1') on conflict (key) do update set value = '1'`);

  await ok("ליד שלא נגעו בו: הגיליון קובע; ערך שלא היה ריק שהוחלף נכתב בהיסטוריה (אפשר לשחזר)", async () => {
    sheet[1] = row({ email: "hoshen@example.com", status: "פולו אפ", owner: "ארד", notes: "דיברנו" });
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    let l = await lead();
    assert.deepEqual([l.handling_status, l.call_notes, l.assigned_to, l.updated_by], ["פולו אפ", "דיברנו", "arad", "📥 גיליון"]);
    sheet[1] = row({ email: "hoshen@example.com", status: "לא זמין", owner: "ארד", notes: "דיברנו" });
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    l = await lead();
    assert.equal(l.handling_status, "לא זמין");
    assert.ok((await acts(l.id)).some((t) => /🔄 עודכן מהגיליון: מצב טיפול\. הערך הקודם במערכת: מצב טיפול: "פולו אפ"/.test(t)), (await acts(l.id)).join("\n"));
  });

  await ok("הצוות ערך (מצב טיפול, הערות) ומחק את המטפל: הסנכרון לא דורס ולא מחזיר", async () => {
    const l = await lead();
    const r = await post({ action: "upsert", token: gal, table: "leads", row: { ...l, handling_status: "פגישה נקבעה", call_notes: "סיכום מהמערכת - סגרנו פגישה", assigned_to: "" }, base: { ...l } });
    assert.ok(r.ok, JSON.stringify(r));
    await cron();
    const a = await lead();
    assert.deepEqual([a.handling_status, a.call_notes, a.assigned_to, a.updated_by], ["פגישה נקבעה", "סיכום מהמערכת - סגרנו פגישה", null, "גל"]);
  });

  await ok("הזוג שולח שוב את הטופס (אותו טלפון + שם, עם תאריך מועדף): רק השדה הריק מתמלא, updated_by לא משתנה, ושום דבר של הצוות לא נדרס", async () => {
    const rev = (await lead()).row_rev;
    sheet.push(row({ when: "2026-12-14 10:00", email: "hoshen@example.com", status: "לא זמין", owner: "ארד", notes: "דיברנו", pref: "אוגוסט 2027" }));
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    let l = await lead();
    assert.equal(l.preferred_date, "אוגוסט 2027", "השדה הריק התמלא");
    assert.ok(Number(l.row_rev) > Number(rev));
    assert.deepEqual([l.handling_status, l.call_notes, l.assigned_to, l.updated_by], ["פגישה נקבעה", "סיכום מהמערכת - סגרנו פגישה", null, "גל"]);
    assert.ok((await acts(l.id)).some((t) => /פנייה חוזרת, אוחד עם ליד קיים/.test(t)));
    await cron();
    await cron();
    l = await lead();
    assert.deepEqual([l.handling_status, l.call_notes, l.assigned_to, l.updated_by], ["פגישה נקבעה", "סיכום מהמערכת - סגרנו פגישה", null, "גל"], "ריצות נוספות");
  });

  await ok("ליד ישן שכתיבה קודמת של הקליטה 'החזירה' ל-updated_by של הגיליון, אבל יש לו היסטוריה מעובד: נחשב שהצוות נגע בו", async () => {
    const other = [...sheet, row({ when: "2026-12-10 09:00", name: "שושנה ושמעון", phone: "052-2223334", status: "חדש" })];
    G.setSheet(SHEET, { [Q]: other });
    await cron();
    const s = await lead("שושנה%");
    const galId = (await q(`select id from members where name = 'גל'`))[0].id;
    // הצוות כתב סיכום שיחה ושינה מצב טיפול, ואז כתיבה ישנה החזירה updated_by של הקליטה; אין "פעם קודמת"
    await pg.query(`update leads set handling_status = 'נשלחה הצעה', updated_by = '📥 גיליון', sheet_seen = null where id = $1`, [s.id]);
    await pg.query(`insert into activities (id, lead_id, kind, text, at, by) values ('stf1', $1, 'call', 'שיחה עם הזוג', now(), $2)`, [s.id, galId]);
    other[other.length - 1] = row({ when: "2026-12-10 09:00", name: "שושנה ושמעון", phone: "052-2223334", status: "פולו אפ" });
    G.setSheet(SHEET, { [Q]: other });
    await cron();
    assert.equal((await lead("שושנה%")).handling_status, "נשלחה הצעה");
  });

  await ok("הקוד: מילוי מפנייה חוזרת ופולואפ מהגיליון כותבים בהשווה והחלף, ובלי updated_by", () => {
    const src = readFileSync(new URL("../supabase/functions/rever-gcal/intake.ts", import.meta.url), "utf8");
    const fill = /for \(const f of diff\.fills\)[\s\S]*?changes\.push\(([^\n]*)\);/.exec(src)?.[1] ?? "";
    assert.match(fill, /expect: \{ row_rev:/);
    assert.doesNotMatch(fill, /updated_by/);
    assert.match(src, /else changes\.push\(\{ table: "leads", op: "update", id, expect: \{ row_rev: e\.row_rev \?\? null \}/);
  });
  console.log(`\n✓ ${n} בדיקות: פנייה חוזרת לא דורסת את הצוות`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
