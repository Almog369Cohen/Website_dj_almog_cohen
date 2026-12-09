/**
 * פולואפ מעמודה בגיליון הקליטה (קריאה בלבד): כינויי כותרת, פענוח (יום מדויק, 10:00 ישראל), לא דורסים, ערך שהשתנה.
 * חלק 1: הכללים (טהור). חלק 2: הריצה המלאה (rever-gcal/intake) מול Postgres (pglite) ו-Google מדומה. סינתטי
 */
process.env.TZ = "UTC";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FOLLOW_HEADERS, followupFromSheet, headerKey, parseTabs, sheetFollowupAt } from "../supabase/functions/_shared/leadIntake.ts";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  await ok("כינויים: פולואפ / פולו אפ / תאריך פולואפ / תאריך פולו אפ / פולואפ הבא / follow up (גם Follow-Up), בשתי הלשוניות", () => {
    for (const h of [...FOLLOW_HEADERS, "פולו אפ", "תאריך פולו אפ", "Follow-Up", " פולו  אפ ", "תאריך פולו-אפ"]) {
      assert.equal(headerKey(h, "q"), "sheet_followup", h);
      assert.equal(headerKey(h, "fb"), "sheet_followup", h);
    }
    assert.equal(headerKey("מצב טיפול"), "handling_status"); // לא נשבר
    const p = parseTabs([{ name: "טופס שאלון", rows: [["תאריך פניה", "שם הזוג", "טלפון", "תאריך פולואפ"], ["2026-12-01 10:00", "בדיקה", "0501234567", "12/12/2026"]] }]);
    assert.equal(p.rows[0].data.sheet_followup, "12/12/2026");
    assert.ok(!p.exceptions.some((x) => /לא מוכרת/.test(x.what)), JSON.stringify(p.exceptions));
  });

  await ok("פענוח: יום מדויק בלבד; בלי שעה → 10:00 ישראל (חורף +2 / קיץ +3); עם שעה; ISO; חודש / עונה / טקסט = שגיאה", () => {
    assert.equal(sheetFollowupAt("12/12/2026").at, "2026-12-12T08:00:00.000Z");
    assert.equal(sheetFollowupAt("12.12.26").at, "2026-12-12T08:00:00.000Z");
    assert.equal(sheetFollowupAt("12/12/2026 16:30").at, "2026-12-12T14:30:00.000Z");
    assert.equal(sheetFollowupAt("2027-07-01").at, "2027-07-01T07:00:00.000Z"); // קיץ
    assert.equal(sheetFollowupAt("2026-12-12 12:00").at, "2026-12-12T10:00:00.000Z");
    assert.equal(sheetFollowupAt("16:00 12/12/2026").at, "2026-12-12T14:00:00.000Z");
    for (const bad of ["דצמבר", "12/2026", "קיץ 2027", "לחזור אליהם", "31/02/2026"]) assert.ok(sheetFollowupAt(bad).error && !sheetFollowupAt(bad).at, bad);
    assert.deepEqual(sheetFollowupAt(""), {});
  });

  await ok("כלל: אין פולואפ ברבר → נכתב; אותו ערך שוב → כלום; ערך חדש ורבר לא נגע → נכתב; נקבע ברבר אחרי → לא נדרס (גם כשהגיליון משתנה)", () => {
    const A = "2026-12-12T08:00:00.000Z", B = "2026-12-20T08:00:00.000Z", REVER = "2026-12-15T14:00:00.000Z";
    // ראשון: אין ברבר
    const r1 = followupFromSheet({}, "12/12/2026")!;
    assert.deepEqual([r1.write, JSON.parse(r1.store)], [A, { v: "12/12/2026", r: A }]);
    let lead: R = { next_followup: A, sheet_followup: r1.store };
    assert.equal(followupFromSheet(lead, "12/12/2026"), null, "אותו ערך");
    assert.equal(followupFromSheet(lead, " 12/12/2026 "), null, "רווחים");
    // הגיליון השתנה, רבר לא נגע → נכתב
    const r2 = followupFromSheet(lead, "20/12/2026")!;
    assert.equal(r2.write, B);
    lead = { next_followup: B, sheet_followup: r2.store };
    // נקבע ברבר אחר כך → הגיליון משתנה שוב → לא נדרס
    lead.next_followup = REVER;
    const r3 = followupFromSheet(lead, "25/12/2026")!;
    assert.deepEqual([r3.write, r3.kept, JSON.parse(r3.store)], [undefined, true, { v: "25/12/2026", r: REVER }]);
    lead.sheet_followup = r3.store;
    // ועכשיו רבר לא נגע מאז, והגיליון משתנה → נכתב
    const r4 = followupFromSheet(lead, "28/12/2026")!;
    assert.equal(r4.write, "2026-12-28T08:00:00.000Z");
  });

  await ok("כלל: פעם ראשונה בגיליון וכבר יש פולואפ ברבר → לא נדרס; ערך לא מזוהה → שגיאה, לא נכתב, ותיקון אחר כך נכתב; נמחק בגיליון → רבר לא משתנה", () => {
    const R0 = "2026-12-15T14:00:00.000Z";
    const r1 = followupFromSheet({ next_followup: R0 }, "12/12/2026")!;
    assert.deepEqual([r1.write, r1.kept], [undefined, true]);
    const bad = followupFromSheet({}, "בשבוע הבא")!;
    assert.ok(bad.error && !bad.write);
    const fixed = followupFromSheet({ sheet_followup: bad.store }, "13/12/2026")!;
    assert.equal(fixed.write, "2026-12-13T08:00:00.000Z");
    const cleared = followupFromSheet({ next_followup: fixed.write, sheet_followup: fixed.store }, "")!;
    assert.deepEqual([cleared.write, JSON.parse(cleared.store).v], [undefined, ""]);
  });

  // ── הריצה המלאה ──
  const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
  const SHEET = "1SyntheticSheetIdForTests_followupabc";
  const Q = "טופס שאלון";
  const HEAD = ["תאריך פניה", "שם הזוג", "טלפון", "פולואפ הבא"];
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, realtime: { url: "https://rt.test", anonKey: "a", broadcast: async () => {} }, log: (e) => process.env.DBG && console.error("LOG", e) });
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const db = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  const rows = [HEAD, ["2026-12-01 10:00", "זוג גיליון", "050-3330001", "12/12/2026"], ["2026-12-01 11:00", "זוג בלי פולואפ", "050-3330002", ""]];
  G.setSheet(SHEET, { [Q]: rows });
  assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: SHEET, tabs: [Q], dry_run: false })).ok);
  const run = () => gpost({ action: "gcal_intake_run", token: gal });
  const fu = async (name: string) => {
    const [l] = await db(`select next_followup, sheet_followup, row_rev from leads where name = $1`, [name]);
    return { at: l.next_followup ? new Date(l.next_followup).toISOString() : null, rev: Number(l.row_rev), store: l.sheet_followup };
  };

  await ok("ריצה: ליד חדש עם פולואפ בגיליון → next_followup ב-10:00 ישראל + '📥 פולואפ מהגיליון'; בלי ערך → בלי", async () => {
    const r = await run();
    assert.equal(r.created, 2, JSON.stringify(r));
    assert.equal((await fu("זוג גיליון")).at, "2026-12-12T08:00:00.000Z");
    assert.equal((await fu("זוג בלי פולואפ")).at, null);
    assert.equal((await db(`select count(*) c from activities where text like '📥 פולואפ מהגיליון%'`))[0].c, 1);
  });

  await ok("ריצה: אותו ערך שוב → כלום (לא נכתב, row_rev לא זז)", async () => {
    const before = await fu("זוג גיליון");
    const r = await run();
    assert.equal(r.followups ?? 0, 0, JSON.stringify(r));
    assert.deepEqual(await fu("זוג גיליון"), before);
  });

  await ok("ריצה: הערך בגיליון השתנה (שורה שכבר נקלטה) → נכתב; 'זוג בלי פולואפ' קיבל ערך → נכתב", async () => {
    rows[1][3] = "20/12/2026 16:30";
    rows[2][3] = "14.12.26";
    G.setSheet(SHEET, { [Q]: rows });
    const r = await run();
    assert.equal(r.followups, 2, JSON.stringify(r));
    assert.equal((await fu("זוג גיליון")).at, "2026-12-20T14:30:00.000Z");
    assert.equal((await fu("זוג בלי פולואפ")).at, "2026-12-14T08:00:00.000Z");
  });

  await ok("ריצה: נקבע ברבר (עדכון של עובד) → הגיליון משתנה → לא נדרס, נספר כ'נשמר ברבר'", async () => {
    // כמו שמירה של עובד (עדכון ליד ברבר)
    await db(`update leads set next_followup = '2026-12-22T10:00:00.000Z', row_rev = row_rev + 1 where name = 'זוג גיליון'`);
    rows[1][3] = "25/12/2026";
    G.setSheet(SHEET, { [Q]: rows });
    const r = await run();
    assert.deepEqual([r.followups, r.followups_kept], [0, 1], JSON.stringify(r));
    assert.equal((await fu("זוג גיליון")).at, "2026-12-22T10:00:00.000Z");
  });

  await ok("ריצה: ערך לא מזוהה → חריג בדוח, לא נכתב; קריאה בלבד מהגיליון (אפס בקשות שאינן GET)", async () => {
    rows[2][3] = "בשבוע הבא";
    G.setSheet(SHEET, { [Q]: rows });
    const r = await run();
    assert.ok(r.exceptions.some((x: string) => /לא מזוהה/.test(x)), JSON.stringify(r));
    assert.equal((await fu("זוג בלי פולואפ")).at, "2026-12-14T08:00:00.000Z");
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"));
  });
  console.log(`כל ${n} בדיקות הפולואפ מהגיליון עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
