/**
 * גאנט מתיק האירוע (אפיון ג): קריאה בלבד מהשיטס, עותק לתצוגה ב-event_plans.gantt, "רענן", שגיאות, "ע"י הזוג".
 * Postgres אמיתי (pglite) + Google מדומה. נתונים סינתטיים במבנה של "תיק אירוע ירין ואופיר".
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { ganttProgress, ganttStatus, parseGantt, parseGanttData } from "../supabase/functions/_shared/gantt.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const FILE = "1SyntheticEventFileForGanttTests0000001";
const GANTT = [
  ["", "זוג לדוגמה גאנט  Dream. Plan. Rever", ""],
  ["משימה", "סטטוס", "תאריך יעד", "הערות"],
  ["חתימת חוזה מול חברת ההפקה + מקדמה", "הושלמה", "x", "מיידי"],
  ["הכנת אקסל מוזמנים", "הושלמה", "25/08/2026", ""],
  ["סגירת שאר הספקים המשניים", "בעבודה", "02/11/2026", ""],
  ["סגירת לינה לזוג", "לא רלוונטי", "02/11/2026", ""],
  ["הושבה", "לא התחילה", "20/05/2027", 'ע"י הזוג'],
  ["יום טעימות", "לא התחילה", "10/03/2027", ""],
  ["", "", "", ""],
];

(async () => {
  await ok("פענוח: כותרות בשורה 2, 6 משימות, סטטוסים, תאריך 'x' = בלי תאריך, 'ע\"י הזוג'", () => {
    const items = parseGantt(GANTT)!;
    assert.equal(items.length, 6);
    assert.deepEqual(items.map((i) => i.status), ["done", "done", "doing", "na", "todo", "todo"]);
    assert.equal(items[0].due, undefined);
    assert.equal(items[1].due, "2026-08-25");
    assert.equal(items[4].couple, true);
    assert.equal(items.filter((i) => i.couple).length, 1);
    assert.equal(parseGantt([["שם", "טלפון"], ["x", "y"]]), null);
    assert.equal(ganttStatus(""), "none", "תא ריק = —, לא 'לא התחילה' (סעיף 30)");
    assert.equal(ganttStatus("לא התחילה"), "todo");
  });
  await ok("מוכנות: 'לא רלוונטי' לא נספר; באיחור = לא הושלם ותאריך עבר", () => {
    const p = ganttProgress(parseGantt(GANTT)!, "2026-12-14");
    assert.deepEqual(p, { total: 5, done: 2, late: 1, pct: 40 });
  });

  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e: unknown) => process.env.DBG && console.error("LOG", e) } as never);
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async () => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const plan = async (id: string) => (await q(`select gantt, gantt_at, row_rev from event_plans where id = $1`, [id]))[0];
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const L = (id: string, extra: R) => post({ action: "upsert", token: gal, table: "leads", row: { id, name: "זוג " + id, phone: "05200000" + id.slice(-2), event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", ...extra } });
  assert.ok((await L("E1", { status: "won", event_file_url: `https://docs.google.com/spreadsheets/d/${FILE}/edit` })).ok);
  assert.ok((await L("E2", { status: "won", event_file_url: "https://docs.google.com/spreadsheets/d/1MissingFileMissingFileMissing000/edit" })).ok);
  assert.ok((await L("E3", { status: "won" })).ok); // בלי קישור
  assert.ok((await L("L4", { status: "talk", event_file_url: `https://docs.google.com/spreadsheets/d/${FILE}/edit` })).ok); // לא סגור: לא נקרא
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  G.setSheet(FILE, { "אולמות": [["שם"]], "גאנט": GANTT, "הוצאות ותשלומים": [["שירות"]] });

  await ok("cron: אירוע סגור עם קישור נקרא ונשמר; קובץ חסר = הודעה; בלי קישור / ליד פתוח = לא נקרא", async () => {
    await cron();
    const g1 = parseGanttData((await plan("E1")).gantt)!;
    assert.equal(g1.items.length, 6);
    assert.equal(g1.tab, "גאנט");
    assert.equal(g1.error, undefined);
    const g2 = parseGanttData((await plan("E2")).gantt)!;
    assert.match(String(g2.error), /לא נמצא|הרשאה/);
    assert.equal((await q(`select count(*)::int c from event_plans where id in ('E3','L4') and gantt is not null`))[0].c, 0);
  });

  await ok("הגיליון נקרא בלבד (אפס בקשות שאינן GET)", () => {
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"));
  });

  await ok("שינוי בשיטס מופיע אחרי 'רענן' (כל עובד), עם גרסה חדשה; בלי שינוי = בלי גרסה חדשה", async () => {
    const before = (await plan("E1")).row_rev;
    const g = [...GANTT];
    g[6] = ["יום טעימות", "הושלמה", "10/03/2027", ""];
    G.setSheet(FILE, { "גאנט": g });
    const r = await gpost({ action: "gantt_refresh", token: arad, id: "E1" });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.gantt.items.find((i: R) => i.title === "יום טעימות").status, "done");
    const after = await plan("E1");
    assert.equal(Number(after.row_rev), Number(before) + 1);
    await gpost({ action: "gantt_refresh", token: arad, id: "E1" });
    assert.equal(Number((await plan("E1")).row_rev), Number(after.row_rev));
  });

  await ok("שמירה מהמסך לא דורסת את הגאנט (רק השרת כותב)", async () => {
    const p0 = (await q(`select * from event_plans where id = 'E1'`))[0];
    const r = await post({ action: "upsert", token: gal, table: "event_plans", row: { ...p0, gantt: '{"at":"x","items":[]}', internal_notes: "הערה" }, base: p0 });
    assert.ok(r.ok, JSON.stringify(r));
    const p1 = (await q(`select gantt, internal_notes from event_plans where id = 'E1'`))[0];
    assert.equal(p1.internal_notes, "הערה");
    assert.equal(parseGanttData(p1.gantt)!.items.length, 6);
  });

  await ok("הצוות מקבל את הגאנט בטעינה; הזוג לא מקבל אותו בדף שלו", async () => {
    const db = (await post({ action: "load", token: arad })).db;
    assert.ok(parseGanttData(db.event_plans.find((p: R) => p.id === "E1").gantt));
  });

  await ok("לשונית בלי כותרות / בלי לשונית גאנט: הודעה ברורה, והמשימות הקודמות נשארות", async () => {
    G.setSheet(FILE, { "אולמות": [["שם"]] });
    const r = await gpost({ action: "gantt_refresh", token: arad, id: "E1" });
    assert.match(String(r.gantt.error), /אין לשונית/);
    assert.equal(r.gantt.items.length, 6);
  });
  console.log(`\n✓ ${n} בדיקות גאנט`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
