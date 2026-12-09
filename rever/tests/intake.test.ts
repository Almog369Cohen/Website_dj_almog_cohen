/**
 * קליטת לידים חדשים מהגיליון (rever-gcal/intake.ts) מול Postgres אמיתי (pglite) ו-Google מדומה. בלי פנייה לגוגל.
 * נתונים סינתטיים בלבד. הגיליון נקרא בלבד: אפס בקשות כתיבה אליו.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal, SCOPE } from "../supabase/functions/rever-gcal/gcal.ts";
import { INTAKE_BY, MAX_INTAKE } from "../supabase/functions/rever-gcal/intake.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SyntheticSheetIdForTests_abcdefghij";
const Q = "טופס שאלון", FB = "טופס מיידי פייסבוק";
const Q_HEAD = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים"];
const FB_HEAD = ["שם", "טלפון", "מייל", "תאריך", "סטאטוס", "שאלון", "הערות כליף"];
const q = (when: string, name: string, phone: string) => [when, name, "", "", "", "", phone, "", "", ""];
const fb = (when: string, name: string, phone: string) => [name, phone, "", when, "", "", ""];

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const pings: R[] = [];
  const realtime = { url: "https://rt.test", anonKey: "a", broadcast: async (topic: string, _e: string, payload: R) => void pings.push({ topic, payload }) };
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const errors: unknown[] = [];
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, realtime, log: (e) => (errors.push(e), process.env.DBG && console.error("LOG", e)) });
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const db = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const count = async (sql: string) => Number((await db(sql))[0].c);
  const run = (o: R = {}) => gpost({ action: "gcal_intake_run", token: gal, ...o });
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  // הגיליון: 3 לידים ישנים (כבר "נקראו") + לשונית פייסבוק
  const qRows = [Q_HEAD, q("2026-11-01 10:00", "ישנה וישן", "050-1110001"), q("2026-11-02 10:00", "קדומה וקדום", "050-1110002")];
  const fbRows = [FB_HEAD, fb("2026-11-03 09:00", "פייסבוקית", "050-1110003")];
  G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });

  await ok("הגדרה: חיבור אחד והסכמה אחת עם הרשאת גיליונות לקריאה בלבד; מזהה גיליון (גם מכתובת) ולשוניות; מצב ניסיון דלוק כברירת מחדל", async () => {
    assert.match(SCOPE, /spreadsheets\.readonly/);
    assert.ok(!/auth\/spreadsheets(\s|$)/.test(SCOPE), "הרשאת כתיבה לגיליונות");
    assert.match((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: "abc" })).error, /לא תקין/);
    assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`, tabs: [Q, FB] })).ok);
    const s = (await gpost({ action: "gcal_status", token: gal })).intake;
    assert.deepEqual([s.sheet_id, s.tabs, s.dry_run], [SHEET, [Q, FB], true]);
  });

  await ok("'סמן הכל כנקרא': כל השורות הקיימות מסומנות, בלי לידים; ממשיכים רק משורות חדשות", async () => {
    const r = await gpost({ action: "gcal_intake_mark_all", token: gal });
    assert.deepEqual([r.marked, r.total], [3, 3]);
    assert.equal(await count(`select count(*) c from leads`), 0);
    assert.equal(await count(`select count(*) c from intake_seen where lead_id is null`), 3);
  });

  await ok("מצב ניסיון: מדווח ספירות ולא כותב כלום", async () => {
    qRows.push(q("2026-12-05 11:00", "חדשה וחדש", "052-2220001"));
    G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });
    const r = await run();
    assert.deepEqual([r.dry, r.new, r.created], [true, 1, 1], JSON.stringify(r));
    assert.equal(await count(`select count(*) c from leads`), 0);
    assert.equal(await count(`select count(*) c from intake_seen`), 3);
  });

  await ok("שורה חדשה = ליד אחד, עם '📥 נכנס מהגיליון (לשונית X)', 'חדש' (updated_by), ונקישה לערוץ המשרד", async () => {
    assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: SHEET, tabs: [Q, FB], dry_run: false })).ok);
    pings.length = 0;
    const r = await run();
    assert.deepEqual([r.dry, r.new, r.created], [false, 1, 1], JSON.stringify(r));
    const [l] = await db(`select * from leads`);
    assert.deepEqual([l.name, l.phone, l.updated_by, l.status], ["חדשה וחדש", "052-2220001", INTAKE_BY, "new"]);
    const [a] = await db(`select * from activities where lead_id = $1`, [l.id]);
    assert.equal(a.text, `📥 נכנס מהגיליון (לשונית ${Q})`);
    assert.ok(pings.some((p) => p.topic.startsWith("office:") && p.payload.tables.includes("leads")));
    // המסך: הליד בטעינה, עם updated_by = "📥 גיליון" (תג "חדש" במסך היום)
    const load = await post({ action: "load", token: gal });
    assert.equal(load.db.leads.find((x: R) => x.id === l.id).updated_by, INTAKE_BY);
  });

  await ok("אותה שורה שוב (ריצה נוספת) ושורות שמוינו מחדש / זזו: אפס כפילויות", async () => {
    assert.equal((await run()).new, 0);
    const shuffled = [Q_HEAD, ...qRows.slice(1).reverse()];
    G.setSheet(SHEET, { [Q]: shuffled, [FB]: [FB_HEAD, ["", "", "", "", "", "", ""], ...fbRows.slice(1)] }); // גם שורה ריקה באמצע
    const r = await run();
    assert.deepEqual([r.new, r.created], [0, 0]);
    assert.equal(await count(`select count(*) c from leads`), 1);
  });

  await ok("טלפון קיים: שם מתאים = מאוחד לליד הקיים (פנייה חוזרת); שם שונה = ליד חדש עם 'אולי כפול' בשני הצדדים", async () => {
    qRows.push(q("2026-12-06 09:00", "חדשה", "052-2220001")); // אותו טלפון, שם מתאים
    qRows.push(q("2026-12-06 10:00", "משפחה אחרת", "052-2220001")); // אותו טלפון, שם אחר
    G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });
    const r = await run();
    assert.deepEqual([r.new, r.created, r.merged], [2, 1, 1], JSON.stringify(r));
    const leads = await db(`select id, name, dup_suspect from leads order by created_at`);
    assert.equal(leads.length, 2);
    const other = leads.find((x) => x.name === "משפחה אחרת")!;
    const first = leads.find((x) => x.name === "חדשה וחדש")!;
    assert.ok(JSON.parse(other.dup_suspect).some((d: R) => d.id === first.id));
    assert.ok(JSON.parse(first.dup_suspect).some((d: R) => d.id === other.id));
    const acts = await db(`select text from activities where lead_id = $1 order by at`, [first.id]);
    assert.ok(acts.some((a) => /פנייה חוזרת/.test(a.text)));
  });

  await ok(`תקרה: יותר מ-${MAX_INTAKE} שורות חדשות = עוצר, לא כותב, ומדווח; אישור = נקלטות`, async () => {
    for (let i = 0; i < MAX_INTAKE + 5; i++) fbRows.push(fb(`2026-12-07 ${String(8 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`, `זוג המון ${i}`, `054-${String(3000000 + i)}`));
    G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });
    const before = await count(`select count(*) c from leads`);
    const r = await run();
    assert.deepEqual([r.held, r.created], [MAX_INTAKE + 5, 0]);
    assert.equal(await count(`select count(*) c from leads`), before);
    const s = (await gpost({ action: "gcal_status", token: gal })).intake;
    assert.match(s.error, /נעצר/);
    const ok2 = await run({ allow: true });
    assert.equal(ok2.created, MAX_INTAKE + 5);
    assert.equal((await gpost({ action: "gcal_status", token: gal })).intake.error, null);
  });

  await ok("הגיליון נקרא בלבד (אפס בקשות שאינן GET); בלי הרשאת גיליונות = הודעה ברורה לחבר מחדש; cron מריץ גם את הקליטה", async () => {
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x) => x.method === "GET"));
    G.denySheets(true);
    const r = await run();
    assert.match(String(r.error), /לחבר מחדש/);
    G.denySheets(false);
    fbRows.push(fb("2026-12-07 23:00", "דרך הקרון", "055-9990001"));
    G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });
    const res = await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }));
    assert.equal((await res.json()).intake, "ok");
    assert.equal(await count(`select count(*) c from leads where name = 'דרך הקרון'`), 1);
  });

  await ok("שיוך אוטומטי (כבוי כברירת מחדל): ליד חדש בלי מטפל מקבל מטפל בתורות מבין הנבחרים + פולואפ ליום העבודה הבא ב-10:00; ליד קיים לא נוגעים", async () => {
    assert.equal((await gpost({ action: "gcal_status", token: gal })).intake.auto_assign, false);
    for (const [id, name, role, active] of [["arad", "ארד", "team", true], ["sapir", "ספיר", "team", true], ["noa", "נועה", "team", false]] as const)
      assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id, name, role, active } })).ok);
    // כבוי: ליד חדש בלי מטפל ובלי פולואפ
    qRows.push(q("2026-12-08 08:00", "בלי שיוך", "054-4440000"));
    G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });
    await run();
    const [off] = await db(`select assigned_to, next_followup from leads where name = 'בלי שיוך'`);
    assert.deepEqual([off.assigned_to, off.next_followup], [null, null]);
    // רק עובד מנהל לא חוקי / לא קיים מסונן; לא פעיל לא מקבל
    assert.match((await gpost({ action: "gcal_intake_assign_save", token: (await post({ action: "login", staff_id: "arad", pin: "000000" })).token ?? "x", auto_assign: true })).error ?? "", /./);
    const saved = await gpost({ action: "gcal_intake_assign_save", token: gal, auto_assign: true, assignees: ["arad", "sapir", "noa", "ghost"] });
    assert.deepEqual([saved.ok, saved.assignees], [true, ["arad", "sapir", "noa"]]);
    const before = (await db(`select id, assigned_to, next_followup from leads where name = 'בלי שיוך'`))[0];
    for (let i = 0; i < 4; i++) qRows.push(q(`2026-12-08 09:0${i}`, `שיוך ${i}`, `054-444000${i + 1}`));
    G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });
    const r = await run();
    assert.deepEqual([r.created, r.assigned], [4, 4], JSON.stringify(r));
    const got = (await db(`select name, assigned_to, next_followup from leads where name like 'שיוך %' order by name`)).map((x) => x.assigned_to);
    assert.deepEqual(got, ["arad", "sapir", "arad", "sapir"], "בתורות, בלי נועה (לא פעילה)");
    const fu = new Date((await db(`select next_followup from leads where name = 'שיוך 0'`))[0].next_followup);
    const il = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(fu);
    assert.match(il, /^(Sun|Mon|Tue|Wed|Thu),? 10:00$/, il);
    assert.ok(+fu > Date.now(), "פולואפ בעתיד");
    // הליד הקיים לא השתנה
    const after = (await db(`select id, assigned_to, next_followup from leads where name = 'בלי שיוך'`))[0];
    assert.deepEqual(after, before);
    // התור ממשיך בין ריצות
    qRows.push(q("2026-12-08 10:00", "שיוך 4", "054-4440009"));
    G.setSheet(SHEET, { [Q]: qRows, [FB]: fbRows });
    await run();
    assert.equal((await db(`select assigned_to from leads where name = 'שיוך 4'`))[0].assigned_to, "arad");
  });

  await ok("יום העבודה הבא ב-10:00 (שעון ישראל): חמישי → ראשון, שישי → ראשון, ראשון → שני; גם בשעון קיץ", async () => {
    const { nextWorkday10, assignPool } = await import("../supabase/functions/rever-gcal/intake.ts");
    const il = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", weekday: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
    assert.equal(il(nextWorkday10(new Date("2026-12-10T15:00:00+02:00"))), "Sun 13, 10:00"); // חמישי
    assert.equal(il(nextWorkday10(new Date("2026-12-11T09:00:00+02:00"))), "Sun 13, 10:00"); // שישי
    assert.equal(il(nextWorkday10(new Date("2026-12-13T23:30:00+02:00"))), "Mon 14, 10:00"); // ראשון בלילה
    assert.equal(il(nextWorkday10(new Date("2027-06-06T12:00:00+03:00"))), "Mon 07, 10:00"); // שעון קיץ
    // בלי בחירה: הצוות חוץ ממנהלים; אין צוות: כל הפעילים
    assert.deepEqual(assignPool([{ id: "g", role: "admin", active: true }, { id: "a", role: "team", active: true }], "[]").map((m) => m.id), ["a"]);
    assert.deepEqual(assignPool([{ id: "g", role: "admin", active: true }], null).map((m) => m.id), ["g"]);
  });

  console.log(`כל ${n} בדיקות קליטת הלידים מהגיליון עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
