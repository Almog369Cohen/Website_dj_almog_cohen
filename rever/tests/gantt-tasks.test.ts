/**
 * גאנט + משימות צוות = רשימה אחת (15.12, אלמוג וארד). רבר היא המקום הראשי; השיטס מקור משני (קריאה בלבד).
 * 1. יחידה: מפתח שורה, קישור, חוקי התנגשות (נערך במערכת גובר), ארכיון / מחיקה לא חוזרים, שינוי שם בשיטס, הרשימה המאוחדת והמוכנות.
 * 2. Postgres אמיתי (pglite) + Google מדומה: הסנכרון יוצר משימות, לא דורס, לא מחזיר, לא כותב לגוגל; הזוג לא רואה ארכיון.
 * 3. Code.gs = code.ts: העמודות החדשות (מיגרציה 047), ונעילת משימת זוג רק מהתבנית. נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import EDGE from "../supabase/functions/rever-api/code.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { parseGantt, parseGanttData, type GanttData, type GanttItem } from "../supabase/functions/_shared/gantt.ts";
import { GANTT_BY, ganttKeys, ganttRows, ganttTaskId, groupRows, linkGantt, rowsProgress, type GanttTaskLike } from "../supabase/functions/_shared/ganttTasks.ts";
import { clientGantt } from "../src/lib/portal";
import { eventProgress, planView } from "../src/lib/events";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";
import type { TeamTask } from "../src/lib/types";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOW = "2026-12-15T08:00:00.000Z";
const it = (title: string, status: GanttItem["status"], due?: string, extra: Partial<GanttItem> = {}): GanttItem => ({ title, status, ...(due ? { due } : {}), ...extra });
/** מריץ קישור ומחיל את התוצאה על "המסד" (רשימת משימות בזיכרון) */
const run = (prev: GanttData | null, items: GanttItem[], tasks: GanttTaskLike[], create = true) => {
  const r = linkGantt({ leadId: "E", prev, items, tasks, create, now: NOW });
  const next = tasks.map((t) => {
    const u = r.updates.find((x) => x.id === t.id);
    return u ? { ...t, ...(u.values as Partial<GanttTaskLike>), row_rev: (t.row_rev ?? 0) + 1 } : t;
  });
  return { r, data: { at: NOW, items: r.items, archived: r.archived, gone: r.gone } as GanttData, tasks: [...next, ...r.inserts] };
};

(async () => {
  await ok("מפתח שורה: לפי השם המנורמל, ושורה שנייה באותו שם = מפתח אחר; מזהה משימה קבוע", () => {
    assert.deepEqual(ganttKeys([{ title: "יום טעימות" }, { title: "יום  טעימות!" }, { title: "הושבה" }]), ["יוםטעימות", "יוםטעימות#2", "הושבה"]);
    assert.equal(ganttTaskId("E", "הושבה"), ganttTaskId("E", "הושבה"));
    assert.notEqual(ganttTaskId("E", "הושבה"), ganttTaskId("E", "הושבה#2"));
  });

  await ok("סנכרון ראשון: כל שורה = משימה (גאנט), סטטוס → משימה, 'לא רלוונטי' בלי משימה, 'ע\"י הזוג' = who couple", () => {
    const { r, tasks } = run(null, [it("חוזה", "done"), it("ספקים", "doing", "2027-01-01"), it("לינה", "na"), it("הושבה", "todo", "2027-02-01", { note: 'ע"י הזוג', couple: true })], []);
    assert.equal(r.inserts.length, 3);
    const by = (t: string) => tasks.find((x) => x.title === t)!;
    assert.equal(by("חוזה").status, "done");
    assert.equal(by("ספקים").stage, "doing");
    assert.equal(by("ספקים").due, "2027-01-01");
    assert.equal(by("הושבה").who, "couple");
    assert.equal(by("הושבה").notes, 'ע"י הזוג');
    assert.ok(tasks.every((t) => t.created_by === GANTT_BY && t.lead_id === "E"));
    assert.equal(r.items.length, 4);
    assert.equal(r.items.find((i) => i.title === "לינה")!.task, undefined);
    assert.ok(r.items.filter((i) => i.title !== "לינה").every((i) => i.task && i.seen));
  });

  await ok("אירוע שעבר: לא נוצרות משימות (השורות מוצגות כמו בשיטס)", () => {
    const { r } = run(null, [it("חוזה", "todo")], [], false);
    assert.equal(r.inserts.length, 0);
    assert.equal(r.items[0].task, undefined);
  });

  await ok("התנגשות: שדה שנערך במערכת לא נדרס; שדה שלא נגעו בו מתעדכן מהשיטס", () => {
    let s = run(null, [it("טעימות", "todo", "2027-03-10", { note: "א" })], []);
    const id = s.tasks[0].id;
    // במערכת: שינו את התאריך וסימנו בוצע. ההערה לא נגעה
    s.tasks = s.tasks.map((t) => (t.id === id ? { ...t, due: "2027-03-20", status: "done" } : t));
    // בשיטס: שינו תאריך, סטטוס והערה
    const s2 = run(s.data, [it("טעימות", "doing", "2027-03-01", { note: "ב" })], s.tasks);
    const t = s2.tasks.find((x) => x.id === id)!;
    assert.equal(t.due, "2027-03-20", "התאריך מהמערכת נשאר");
    assert.equal(t.status, "done", "הסטטוס מהמערכת נשאר");
    assert.equal(t.notes, "ב", "ההערה (לא נערכה במערכת) התעדכנה מהשיטס");
    assert.equal(s2.r.inserts.length, 0);
    // ושוב: השיטס משנה הערה, המערכת עדיין גוברת על התאריך
    const s3 = run(s2.data, [it("טעימות", "doing", "2027-02-01", { note: "ג" })], s2.tasks);
    assert.equal(s3.tasks.find((x) => x.id === id)!.due, "2027-03-20");
    assert.equal(s3.tasks.find((x) => x.id === id)!.notes, "ג");
    // השורה בגאנט (מה שהזוג רואה) = המשימה
    assert.equal(s3.r.items[0].due, "2027-03-20");
    assert.equal(s3.r.items[0].status, "done");
    assert.equal(s3.r.items[0].seen!.due, "2027-02-01");
  });

  await ok("נמחקה במערכת: לא נוצרת מחדש לעולם (gone), גם בסנכרונים הבאים", () => {
    const s = run(null, [it("חוזה", "todo"), it("הושבה", "todo")], []);
    const left = s.tasks.filter((t) => t.title !== "חוזה");
    const s2 = run(s.data, [it("חוזה", "todo"), it("הושבה", "todo")], left);
    assert.equal(s2.r.inserts.length, 0);
    assert.deepEqual(s2.r.items.map((i) => i.title), ["הושבה"]);
    assert.ok(s2.r.gone.includes("חוזה"));
    const s3 = run(s2.data, [it("חוזה", "done"), it("הושבה", "todo")], s2.tasks);
    assert.equal(s3.r.inserts.length, 0);
    assert.deepEqual(s3.r.items.map((i) => i.title), ["הושבה"]);
  });

  await ok("בארכיון במערכת: לא חוזרת, לא מתעדכנת מהשיטס, לא אצל הזוג; שחזור = חוזרת לרשימה", () => {
    const s = run(null, [it("חוזה", "todo", undefined, { couple: true }), it("הושבה", "todo")], []);
    const id = s.tasks[0].id;
    const arch = s.tasks.map((t) => (t.id === id ? { ...t, archived_at: NOW } : t));
    const s2 = run(s.data, [it("חוזה", "done", "2027-01-01", { couple: true }), it("הושבה", "todo")], arch);
    assert.equal(s2.r.inserts.length, 0);
    assert.equal(s2.r.updates.length, 0, "לא נוגעים במשימה בארכיון");
    assert.deepEqual(s2.r.items.map((i) => i.title), ["הושבה"]);
    assert.equal(s2.r.archived.length, 1);
    assert.deepEqual(clientGantt(JSON.stringify(s2.data)).map((x) => x.title), [], "הזוג לא רואה שורה שבארכיון");
    const back = s2.tasks.map((t) => (t.id === id ? { ...t, archived_at: null } : t));
    const s3 = run(s2.data, [it("חוזה", "done", "2027-01-01", { couple: true }), it("הושבה", "todo")], back);
    assert.equal(s3.r.inserts.length, 0);
    assert.deepEqual(s3.r.items.map((i) => i.title), ["חוזה", "הושבה"]);
  });

  await ok("משימה קיימת באותו שם (מהתבנית / נוספה במסך): מקושרת, בלי כפילות. המערכת קובעת, השיטס ממלא ריק ומקדם ל'הושלם'", () => {
    const tpl: GanttTaskLike = { id: "tpl:E:1", title: "יום טעימות", status: "open", notes: "מהתבנית", row_rev: 3 };
    const s = run(null, [it("יום  טעימות", "done", "2027-03-10", { note: "מהשיטס" })], [tpl]);
    assert.equal(s.r.inserts.length, 0);
    const t = s.tasks[0];
    assert.equal(t.due, "2027-03-10", "תאריך ריק התמלא");
    assert.equal(t.notes, "מהתבנית", "הערה קיימת לא נדרסה");
    assert.equal(t.status, "done");
    assert.equal(s.r.updates[0].rev, 3, "עדכון בהשווה והחלף לפי הגרסה");
  });

  await ok("שם שונה בשיטס (אותו מקום ברשימה): אותה משימה, השם מתעדכן אם לא נערך במערכת", () => {
    const s = run(null, [it("פגישת ליינאפ", "todo"), it("הושבה", "todo")], []);
    const s2 = run(s.data, [it("פגישת ליין אפ לאירוע", "todo"), it("הושבה", "todo")], s.tasks);
    assert.equal(s2.r.inserts.length, 0);
    assert.equal(s2.tasks.length, 2);
    assert.equal(s2.tasks.find((t) => t.id === s.tasks[0].id)!.title, "פגישת ליין אפ לאירוע");
  });

  await ok("רשימה מאוחדת: כל שורה וכל משימה פעם אחת; שורה בלי קישור + משימה באותו שם = אחת; ארכיון מוסתר; מוכנות", () => {
    const data: GanttData = { at: NOW, items: [it("חוזה", "done", "2026-01-01", { key: "חוזה", task: "t1" }), it("הושבה", "todo", "2026-12-01"), it("לינה", "na")] };
    const tasks: GanttTaskLike[] = [
      { id: "t1", title: "חוזה", status: "open", due: "2026-12-01" }, // נערכה במערכת: פתוחה ובאיחור
      { id: "t2", title: "הושבה", status: "done" }, // נוספה במסך לפני הסנכרון
      { id: "t3", title: "משימת צוות", status: "open" },
      { id: "t4", title: "ישנה", status: "open", archived_at: NOW },
    ];
    const { rows, archived } = ganttRows(data, tasks);
    assert.deepEqual(rows.map((r) => r.task?.id ?? r.item!.title), ["t1", "t2", "לינה", "t3"]);
    assert.deepEqual(archived.map((t) => t.id), ["t4"]);
    assert.deepEqual(rowsProgress(rows, "2026-12-15"), { total: 3, done: 1, late: 1, pct: 33 });
    assert.deepEqual(groupRows(rows, "2026-12-15").map((g) => g.id), ["late", "nodate", "done"]);
    // המוכנות בכרטיס = הרשימה המאוחדת
    const v = planView({ id: "E", gantt: JSON.stringify(data) } as never);
    assert.equal(eventProgress(v, 10, tasks as TeamTask[]).short, "33%");
    assert.equal(eventProgress(v, 10).short, "50%", "בלי משימות: לפי הגאנט בלבד (כמו קודם)");
  });

  // ── Postgres אמיתי + Google מדומה ──
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e: unknown) => process.env.DBG && console.error("LOG", e) } as never);
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const FILE = "1SyntheticGanttTasksFile00000000000001";
  const SHEET = (rows: string[][]) => G.setSheet(FILE, { "גאנט": [["משימה", "סטטוס", "תאריך יעד", "הערות"], ...rows] });
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const L = (id: string, extra: R) => post({ action: "upsert", token: gal, table: "leads", row: { id, name: "זוג " + id, phone: "05300000" + id.slice(-2), event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", ...extra } });
  assert.ok((await L("E1", { status: "won", event_date: "2030-06-01", event_file_url: `https://docs.google.com/spreadsheets/d/${FILE}/edit` })).ok);
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  const gTasks = async () => (await q(`select *, due::text as due from tasks where lead_id = 'E1' and created_by = $1 order by title`, [GANTT_BY])) as R[];
  const refresh = async () => {
    const r = await gpost({ action: "gantt_refresh", token: arad, id: "E1" });
    assert.ok(r.ok && !r.gantt.error, JSON.stringify(r));
    return r.gantt as GanttData;
  };

  await ok("pg: 'קריאה מהשיטס' יוצרת משימות צוות (מקור גאנט) בפעולה אחת, עם הגרסה של הכרטיס", async () => {
    SHEET([["חוזה", "הושלמה", "01/01/2027", ""], ["טעימות", "לא התחילה", "10/03/2030", "להביא יין"], ["הושבה", "לא התחילה", "20/05/2030", 'ע"י הזוג'], ["לינה", "לא רלוונטי", "", ""]]);
    const g = await refresh();
    const t = await gTasks();
    assert.deepEqual(t.map((x) => x.title), ["הושבה", "חוזה", "טעימות"]);
    assert.equal(t.find((x) => x.title === "חוזה")!.status, "done");
    assert.equal(t.find((x) => x.title === "הושבה")!.who, "couple");
    assert.equal(g.items.filter((i) => i.task).length, 3);
    // שוב בלי שינוי: לא נוצרות כפילויות ואין גרסה חדשה
    const rev = (await q(`select row_rev from event_plans where id = 'E1'`))[0].row_rev;
    await refresh();
    assert.equal((await gTasks()).length, 3);
    assert.equal((await q(`select row_rev from event_plans where id = 'E1'`))[0].row_rev, rev);
  });

  await ok("pg: עריכה במערכת (דרך המסך) גוברת על השיטס; שדה שלא נגעו בו מתעדכן; שורה חדשה בשיטס נוספת", async () => {
    const t0 = (await gTasks()).find((x) => x.title === "טעימות")!;
    const r = await post({ action: "upsert", token: arad, table: "tasks", row: { ...t0, due: "2030-04-01", assignee: "arad" }, base: t0 });
    assert.ok(r.ok, JSON.stringify(r));
    SHEET([["חוזה", "הושלמה", "01/01/2027", ""], ["טעימות", "בעבודה", "15/03/2030", "להביא יין אדום"], ["הושבה", "לא התחילה", "20/05/2030", 'ע"י הזוג'], ["לינה", "לא רלוונטי", "", ""], ["צילומים", "לא התחילה", "", ""]]);
    await refresh();
    const t1 = (await gTasks()).find((x) => x.title === "טעימות")!;
    assert.equal(String(t1.due).slice(0, 10), "2030-04-01", "התאריך שנערך במערכת נשאר");
    assert.equal(t1.assignee, "arad");
    assert.equal(t1.notes, "להביא יין אדום", "ההערה התעדכנה");
    assert.equal(t1.stage, "doing", "הסטטוס (לא נערך במערכת) התעדכן");
    assert.ok((await gTasks()).some((x) => x.title === "צילומים"));
  });

  await ok("pg: לארכיון / מחיקה במערכת → לא חוזרות; הזוג לא רואה; השיטס נקרא בלבד (GET)", async () => {
    const all = await gTasks();
    const ch = all.find((x) => x.title === "הושבה")!;
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { ...ch, archived_at: NOW }, base: ch })).ok);
    const ph = all.find((x) => x.title === "צילומים")!;
    assert.ok((await post({ action: "remove", token: gal, table: "tasks", id: ph.id })).ok);
    const g = await refresh();
    const titles = (await gTasks()).map((x) => x.title);
    assert.ok(!titles.includes("צילומים"), "נמחקה ולא נוצרה מחדש");
    assert.equal((await gTasks()).find((x) => x.title === "הושבה")!.archived_at !== null, true, "נשארה בארכיון");
    assert.ok(!g.items.some((i) => i.title === "הושבה" || i.title === "צילומים"));
    assert.deepEqual(clientGantt(JSON.stringify(g)), [], "הזוג לא רואה את השורה שבארכיון");
    await refresh();
    assert.equal((await gTasks()).length, titles.length);
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"), "אף פעם לא כותבים לגוגל");
  });

  await ok("pg: משימה מהגאנט 'ע\"י הזוג' (לא מהתבנית): עובד צוות עורך את התוכן", async () => {
    const ch = (await gTasks()).find((x) => x.title === "חוזה")!;
    const r = await post({ action: "upsert", token: arad, table: "tasks", row: { ...ch, title: "חוזה חתום", sort_order: 10 }, base: ch });
    assert.ok(r.ok, JSON.stringify(r));
    const t = (await q(`select title, sort_order from tasks where id = $1`, [ch.id]))[0];
    assert.equal(t.title, "חוזה חתום");
    assert.equal(t.sort_order, 10);
  });

  await ok("pg (048): שעה ליעד ו'לא רלוונטי' נשמרים; שעה בלי תאריך נמחקת; לא רלוונטי לא נספר במוכנות", async () => {
    const ch = (await gTasks()).find((x) => x.title === "חוזה חתום")!;
    let r = await post({ action: "upsert", token: arad, table: "tasks", row: { ...ch, due: "2027-01-02", due_time: "9:5", na: true }, base: ch });
    assert.ok(r.ok, JSON.stringify(r));
    let t = (await q(`select due_time, na from tasks where id = $1`, [ch.id]))[0];
    assert.equal(t.due_time, "09:05");
    assert.equal(t.na, true);
    const ch2 = (await gTasks()).find((x) => x.id === ch.id)!;
    r = await post({ action: "upsert", token: arad, table: "tasks", row: { ...ch2, due: "", due_time: "10:00", na: false }, base: ch2 });
    assert.ok(r.ok, JSON.stringify(r));
    t = (await q(`select due_time, na from tasks where id = $1`, [ch.id]))[0];
    assert.ok(!t.due_time, "שעה בלי תאריך: לא נשמרת");
    assert.equal(t.na, false);
  });

  await ok("parity: עמודות 047 (archived_at, sort_order) ב-Code.gs וב-code.ts; נעילת משימת זוג רק עם template_id", () => {
    for (const src of [CODE, EDGE]) {
      assert.match(src, /\["archived_at", "בארכיון"\], \["sort_order", "סדר"\], \["due_time", "שעה"\], \["na", "לא רלוונטי"\]\]\]/);
      assert.match(src, /prev\.who === "couple" && prev\.template_id && me\.role !== "admin"/);
    }
    for (const f of ["047_task_archive_order.sql", "048_task_time_na.sql"]) {
    const sql = readFileSync(new URL("../supabase/migrations/" + f, import.meta.url), "utf8");
    assert.ok(!/\bdrop\b|\bdelete\b|\bupdate\s+\w+\s+set\b/i.test(sql.replace(/--.*$/gm, "")), "מיגרציה: תוספת בלבד (בלי drop / delete / update של נתונים)");
    }
  });

  console.log(`\n✓ ${n} בדיקות גאנט ומשימות`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
