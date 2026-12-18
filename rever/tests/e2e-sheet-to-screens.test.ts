/**
 * תוכנית המועצה 17.12, שלב 0: מבחן מקצה לקצה אחד, ליד סינתטי אחד דרך כל השכבות.
 * גיליון (Google מדומה) → קליטה בשרת (rever-gcal cron) → מה שהצוות טוען (rever-api load: רשימת הלידים וכרטיס האירוע)
 * → שינוי שדה במקור → בלי כפילות → אותו טלפון בשם אחר → שורה בלי טלפון → גוגל נופל → דף הזוג (portal_view) רק מה שמותר.
 * Postgres אמיתי (pglite, כל המיגרציות) + Code.gs ב-runtime של Edge. נתונים סינתטיים בלבד. בלי רשת ובלי גישה לייצור.
 * הגיליון נקרא בלבד: בסוף בודקים שלא יצאה לגוגל אף בקשה שאינה GET.
 * קובץ מקושר מורשה / לא מורשה: tests/drive-files.test.ts (קישור שאינו https מסונן, קובץ שנמחק = הודעה, drive_files לא בדף הזוג).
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
const SHEET = "1SyntheticE2ESheet_abcdefghijklmnop";
const Q = "טופס שאלון";
const HEAD = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים"];
type Row = Partial<Record<"when" | "name" | "status" | "owner" | "notes" | "phone" | "email", string>>;
const row = (o: Row) => [o.when ?? "2026-12-15 10:00", o.name ?? "דנה ויוסי", o.status ?? "", o.owner ?? "", o.notes ?? "", "", o.phone ?? "050-0000001", o.email ?? "dana@example.com", "", ""];
const CANARY = "CANARY_E2E_7f3a"; // ערך ייחודי בשדות פנימיים: אסור שיופיע בדף הזוג

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => process.env.DBG && console.error("LOG", e) });
  const post = async (body: object, headers: Record<string, string> = { "cf-connecting-ip": "1.1.1.1" }): Promise<R> => (await api(new Request("https://x/f", { method: "POST", headers, body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async (): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const lastResult = async () => JSON.parse((await q(`select value from app_config where key = 'intake_last_result'`))[0].value);
  const byPhone = async () => q(`select * from leads where regexp_replace(phone, '\\D', '', 'g') = '0500000001' and deleted_at is null order by created_at`);
  const load = async () => (await post({ action: "load", token: gal })).db as R;

  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  const sheet = [HEAD, row({})];
  G.setSheet(SHEET, { [Q]: sheet });
  assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: SHEET, tabs: [Q], dry_run: false })).ok);
  await pg.query(`insert into app_config (key, value) values ('intake_sync', '1') on conflict (key) do update set value = '1'`);

  let id = "";
  await ok("א. שורה בגיליון → ליד אחד בדיוק, ואותו ליד במה שהצוות טוען (שם, טלפון, מייל)", async () => {
    await cron();
    const rows = await byPhone();
    assert.equal(rows.length, 1, "צריך ליד אחד בדיוק");
    id = rows[0].id;
    const db = await load();
    const l = db.leads.find((x: R) => x.id === id);
    assert.ok(l, "הליד לא נטען למסך הצוות");
    assert.deepEqual([l.name, l.email], ["דנה ויוסי", "dana@example.com"]);
    assert.equal(String(l.phone).replace(/\D/g, ""), "0500000001");
  });

  await ok("א2. אותו ליד ככרטיס אירוע (נסגר): אותה שורה, אותו מזהה, בלי כרטיס כפול", async () => {
    const l = (await byPhone())[0];
    const r = await post({ action: "upsert", token: gal, table: "leads", row: { ...l, status: "won", event_date: "2027-06-01", event_type: "חתונה", guests_commit: 320 }, base: l });
    assert.ok(r.ok, JSON.stringify(r));
    await cron();
    const db = await load();
    const same = db.leads.filter((x: R) => String(x.phone ?? "").replace(/\D/g, "") === "0500000001");
    assert.equal(same.length, 1, "כרטיס האירוע והליד הם אותה שורה");
    assert.deepEqual([same[0].id, same[0].status, same[0].name], [id, "won", "דנה ויוסי"]);
    assert.equal(Number(same[0].guests_commit), 320, "התחייבות לכמות אנשים נשמרת ונטענת (מיגרציה 052)");
  });

  await ok("ב. שינוי שדה במקור (הערות שיחה + מצב טיפול): נכנס לליד, בלי ליד נוסף, שורה אחת בהיסטוריה", async () => {
    const before = (await byPhone())[0];
    assert.equal(before.call_notes, null, "לפני: עוד אין הערות (כדי שהבדיקה לא תעבור סתם)");
    sheet[1] = row({ status: "פולו אפ", notes: "דיברנו, מחכים לאישור אולם" });
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    const rows = await byPhone();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].call_notes, "דיברנו, מחכים לאישור אולם");
    const acts = await q(`select text from activities where lead_id = $1 and text like '🔄%'`, [id]);
    assert.equal(acts.length, 1);
    await cron(); // ריצה חוזרת על גיליון שלא השתנה
    assert.equal((await byPhone()).length, 1);
    assert.equal((await q(`select text from activities where lead_id = $1 and text like '🔄%'`, [id])).length, 1, "בלי שורה כפולה בהיסטוריה");
  });

  await ok("ב2. הצוות ערך שדה, ואז הגיליון השתנה באותו שדה: המערכת לא נדרסת", async () => {
    const l = (await byPhone())[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { ...l, handling_status: "פגישה נקבעה" }, base: l })).ok);
    sheet[1] = row({ status: "לא רלוונטי", notes: "דיברנו, מחכים לאישור אולם" });
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    assert.equal((await byPhone())[0].handling_status, "פגישה נקבעה");
  });

  await ok("ג. אותו טלפון ושם אחר: ליד חדש (לא איחוד שקט), ולא עוד ליד בריצה הבאה", async () => {
    sheet.push(row({ when: "2026-12-16 09:00", name: "רונית ואבי" }));
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    const rows = await byPhone();
    assert.equal(rows.length, 2, "שם אחר = ליד נפרד");
    assert.equal(rows.find((x) => x.id === id)?.name, "דנה ויוסי", "הליד המקורי לא שונה");
    assert.ok((await lastResult()).flagged >= 1, "סומן לבדיקה (אולי כפול), לא אוחד בשקט");
    await cron();
    assert.equal((await byPhone()).length, 2);
  });

  await ok("ד. שורה בלי טלפון: נשמרת (לא הולכת לאיבוד), נרשמת כחריגה, הריצה לא נופלת, ובריצה הבאה לא נוצר עוד ליד", async () => {
    sheet.push(row({ when: "2026-12-16 12:00", name: "בלי טלפון", phone: "" }));
    G.setSheet(SHEET, { [Q]: sheet });
    await cron();
    assert.equal((await q(`select count(*)::int n from leads where name = 'בלי טלפון'`))[0].n, 1);
    const r = await lastResult();
    assert.ok((r.exceptions as string[]).some((x) => x.includes("בלי טלפון")), JSON.stringify(r));
    await cron();
    assert.equal((await q(`select count(*)::int n from leads where name = 'בלי טלפון'`))[0].n, 1, "בלי כפילות בריצה חוזרת");
  });

  await ok("ה. גוגל נופל באמצע (אין הרשאה): לא נכתב כלום, ובריצה הבאה ממשיכים בלי כפילויות", async () => {
    const snap = async () => (await q(`select id, row_rev from leads order by id`)).map((x) => x.id + ":" + x.row_rev).join(",");
    const before = await snap();
    sheet.push(row({ when: "2026-12-17 08:00", name: "מיכל ועידו", phone: "050-0000002" }));
    G.setSheet(SHEET, { [Q]: sheet });
    G.denySheets(true);
    await cron();
    assert.equal(await snap(), before, "בזמן התקלה לא השתנה שום ליד");
    G.denySheets(false);
    await cron();
    const m = await q(`select id from leads where name = 'מיכל ועידו'`);
    assert.equal(m.length, 1, "אחרי התקלה: השורה החדשה נקלטה פעם אחת");
    await cron();
    assert.equal((await q(`select id from leads where name = 'מיכל ועידו'`)).length, 1);
  });

  await ok("ו. דף הזוג: רק מה שמותר. סימן ייחודי בשדות פנימיים לא מופיע", async () => {
    const TOK = "tok_e2e_aaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    await pg.query(`update leads set call_notes = $2, notes = $2 where id = $1`, [id, CANARY + " הערה פנימית"]);
    await pg.query(
      "insert into event_plans (id, portal_token, portal_enabled, portal_code, portal_code_ver, portal_sections, internal_notes) values ($1, $2, true, '135790', 0, $3, $4) on conflict (id) do update set portal_token = excluded.portal_token, portal_enabled = true, portal_code = excluded.portal_code, portal_code_ver = 0, portal_sections = excluded.portal_sections, internal_notes = excluded.internal_notes",
      [id, TOK, JSON.stringify({ status: true, guests: true, tasks: true }), CANARY + " פנימי"],
    );
    const items = [{ id: "m1", service: "צילום", price: 18000, cost: 9111, note: CANARY + " עלות", show_client: true }];
    await pg.query(`update leads set money_items = $2 where id = $1`, [id, JSON.stringify(items)]);
    const s = (await post({ action: "portal_login", portal_token: TOK, code: "135790" }, { "cf-connecting-ip": "2.2.2.2" })).session as string;
    assert.ok(s, "הזוג נכנס");
    const v = await post({ action: "portal_view", session: s }, { "cf-connecting-ip": "2.2.2.2" });
    const txt = JSON.stringify(v);
    assert.ok(!v.error, txt.slice(0, 300));
    assert.ok(!txt.includes(CANARY), "שדה פנימי הגיע לדף הזוג");
    assert.ok(!txt.includes("9111"), "עלות לרבר הגיעה לדף הזוג");
    assert.ok(!txt.includes("0500000002") && !txt.includes("רונית"), "פרטים של ליד אחר הגיעו לדף הזוג");
    assert.ok(txt.includes("דנה") || txt.includes("יוסי"), "הזוג רואה את האירוע שלו");
  });

  await ok("ח. מסמך מסוג 'אחר' שומר טקסט חופשי (מיגרציה 053); בסוג אחר הטקסט לא נשמר", async () => {
    const w = await post({ action: "upsert", token: gal, table: "files", row: { id: "f_e2e1", lead_id: id, kind: "other", kind_text: "  אישור   ביטוח ", name: "ביטוח", url: "https://example.com/a.pdf" } });
    assert.ok(w.ok, JSON.stringify(w));
    const w2 = await post({ action: "upsert", token: gal, table: "files", row: { id: "f_e2e2", lead_id: id, kind: "service", kind_text: "לא אמור להישמר", name: "שירות", url: "https://example.com/b.pdf" } });
    assert.ok(w2.ok, JSON.stringify(w2));
    const rows = await q(`select id, kind_text from files where id in ('f_e2e1','f_e2e2') order by id`);
    assert.deepEqual(rows.map((r) => r.kind_text ?? ""), ["אישור ביטוח", ""]);
    const f = (await load()).files.find((x: R) => x.id === "f_e2e1");
    assert.equal(f?.kind_text, "אישור ביטוח", "נטען לצוות");
  });

  await ok("ז. הגיליון נקרא בלבד: אפס בקשות לגוגל שאינן GET", () => {
    assert.ok(G.sheetLog.length > 0);
    assert.deepEqual([...new Set(G.sheetLog.map((x: R) => x.method))], ["GET"]);
  });

  console.log(`\n✓ ${n} בדיקות מקצה לקצה (גיליון → קליטה → מסכי הצוות → דף הזוג)`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
