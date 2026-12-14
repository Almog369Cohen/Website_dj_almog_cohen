/**
 * "דחיפה" מ-Make (POST …/rever-gcal/intake-now): ליד חדש בגיליון נקלט מיד, בלי לחכות ל-5 הדקות.
 * מבחוץ לא נכנס שום נתון: רק "תקרא עכשיו" (אותה קליטה, אותן הגנות). Postgres אמיתי (pglite) + Google מדומה, נתונים סינתטיים.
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
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SHEET = "1SyntheticSheetIdForTests_abcdefghij";
const Q = "טופס שאלון";
const Q_HEAD = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים"];
const q = (when: string, name: string, phone: string) => [when, name, "", "", "", "", phone, "", "", ""];
const SECRET = "push-secret-for-tests-0123456789";

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  const pings: R[] = [];
  const realtime = { url: "https://rt.test", anonKey: "a", broadcast: async (topic: string, _e: string, payload: R) => void pings.push({ topic, payload }) };
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const mk = (intakeSecret?: string) => makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", intakeSecret, intakeRetryMs: 0, siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, realtime, log: () => {} });
  const gcal = mk(SECRET);
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const push = async (secret: string | null, g = gcal) => {
    const res = await g.handle(new Request("https://p.test/functions/v1/rever-gcal/intake-now", { method: "POST", headers: secret === null ? {} : { "x-intake-secret": secret }, body: JSON.stringify({ name: "מזויף", phone: "050-6666666" }) }));
    return { status: res.status, ...(await res.json()) } as R;
  };
  const count = async (sql: string) => Number((await pg.query<R>(sql)).rows[0].c);
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  const rows = [Q_HEAD, q("2026-11-01 10:00", "ישנה וישן", "050-1110001")];
  G.setSheet(SHEET, { [Q]: rows });
  assert.ok((await gpost({ action: "gcal_intake_save", token: gal, sheet_id: SHEET, tabs: [Q], dry_run: false })).ok);
  await gpost({ action: "gcal_intake_mark_all", token: gal });

  await ok("בלי קוד / קוד שגוי / דחיפה כבויה (אין סוד מוגדר) = 401, ושום דבר לא נקלט", async () => {
    rows.push(q("2026-12-14 09:00", "דחופה ודחוף", "052-7770001"));
    G.setSheet(SHEET, { [Q]: rows });
    assert.equal((await push(null)).status, 401);
    assert.equal((await push("wrong")).status, 401);
    assert.equal((await push(SECRET, mk(undefined))).status, 401);
    assert.equal(await count(`select count(*) c from leads`), 0);
  });

  await ok("קוד נכון: הליד החדש נקלט מיד + המסכים מקבלים נקישה", async () => {
    pings.length = 0;
    const r = await push(SECRET);
    assert.deepEqual([r.status, r.ok, r.intake, r.created], [200, true, "ok", 1]);
    assert.equal(await count(`select count(*) c from leads where name = 'דחופה ודחוף'`), 1);
    assert.ok(pings.some((p) => (p.payload.tables ?? []).includes("leads")));
  });

  await ok("גוף הבקשה מבחוץ מתעלמים ממנו: לא נוצר ליד 'מזויף'", async () => {
    assert.equal(await count(`select count(*) c from leads where name = 'מזויף' or phone like '%6666666%'`), 0);
  });

  await ok("דחיפה כפולה (Make שולח פעמיים) = אין כפילות", async () => {
    const r = await push(SECRET);
    assert.deepEqual([r.intake, r.created], ["ok", 0]);
    assert.equal(await count(`select count(*) c from leads where name = 'דחופה ודחוף'`), 1);
  });

  await ok("סנכרון תפוס (מנעול): מנסים שוב; עדיין תפוס = 'busy', והריצה הבאה קולטת", async () => {
    rows.push(q("2026-12-14 09:05", "תפוסה ותפוס", "052-7770002"));
    G.setSheet(SHEET, { [Q]: rows });
    await pg.query(`select rever_try_lock('gcal-sync', 120)`);
    const r = await push(SECRET);
    assert.equal(r.intake, "busy");
    assert.equal(await count(`select count(*) c from leads where name = 'תפוסה ותפוס'`), 0);
    await pg.query(`select rever_unlock('gcal-sync')`);
    const r2 = await push(SECRET);
    assert.deepEqual([r2.intake, r2.created], ["ok", 1]);
  });

  await ok("הגיליון נקרא בלבד (אפס בקשות שאינן GET)", async () => {
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"));
  });
  console.log(`\n✓ ${n} בדיקות "דחיפה" מ-Make`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
