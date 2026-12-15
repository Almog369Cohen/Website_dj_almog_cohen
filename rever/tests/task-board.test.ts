/**
 * "✅ משימות שוטפות": הלוגיקה של חמש התצוגות (src/lib/taskBoard.ts), ומול Postgres אמיתי (pglite, כל המיגרציות)
 * + Code.gs ב-Edge: תצוגה לכל עובד, ברירת מחדל לצוות, גרירה (סטטוס / אחראי) בשרת, done_at, ונעילת משימות הזוג.
 * נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import {
  addDays, assignTo, bucketOf, canEditContent, columnOf, dayFilter, dayStats, eventGroups, moveToColumn, personColumns, quickTask, resolveView,
  timeGroups, weekStart, weekStrip, withCouple,
} from "../src/lib/taskBoard";
import type { Lead, Member, TeamTask } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const T = (id: string, p: Partial<TeamTask> = {}): TeamTask => ({ id, title: id, status: "open", ...p });
const L = (id: string, event_date?: string, p: Partial<Lead> = {}) => ({ id, name: "זוג " + id, phone: "050", status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01", event_date, ...p }) as Lead;
const M = (id: string, p: Partial<Member> = {}) => ({ id, name: id, role: "team", active: true, can_prices: false, can_finance: false, can_delete: false, can_templates: false, ...p }) as Member;
const TODAY = "2026-12-08"; // יום שלישי

(async () => {
  // ───────── לוגיקה ─────────
  await ok("לפי זמן: באיחור / היום / השבוע (6 ימים קדימה) / בהמשך + בלי תאריך; רק פתוחות, לפי תאריך", () => {
    const list = [
      T("late", { due: "2026-12-01" }), T("today", { due: TODAY }), T("wk2", { due: addDays(TODAY, 6) }), T("wk1", { due: addDays(TODAY, 1) }),
      T("later", { due: addDays(TODAY, 7) }), T("nodate"), T("done-late", { due: "2026-11-01", status: "done" }),
    ];
    assert.deepEqual(list.map((t) => bucketOf(t, TODAY)), ["overdue", "today", "week", "week", "later", "later", "overdue"]);
    const g = timeGroups(list, TODAY);
    assert.deepEqual(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.map((t) => t.id)])), {
      overdue: ["late"], today: ["today"], week: ["wk1", "wk2"], later: ["later", "nodate"], far: [], // far = מעל 30 יום (events-tasks-p0.test)
    });
  });

  await ok("לפי אירוע: אחוז שהושלם, הקרוב ראשון (אחריו בלי תאריך ובסוף שעברו), משימות בלי אירוע = כלליות", () => {
    const leads = [L("far", "2027-06-01"), L("near", "2026-12-20"), L("past", "2026-10-01"), L("nodate")];
    const tasks = [
      T("a", { lead_id: "far", status: "done" }), T("b", { lead_id: "far" }), T("c", { lead_id: "far" }),
      T("d", { lead_id: "near", status: "done" }), T("e", { lead_id: "near", status: "done" }),
      T("f", { lead_id: "past" }), T("g", { lead_id: "nodate" }), T("gen1"), T("gen2", { lead_id: "gone-lead" }),
    ];
    const { events, general } = eventGroups(tasks, leads, TODAY);
    assert.deepEqual(events.map((e) => e.lead.id), ["near", "far", "nodate", "past"]);
    assert.deepEqual(events.map((e) => [e.done, e.total, e.pct]), [[2, 2, 100], [1, 3, 33], [0, 1, 0], [0, 1, 0]]);
    assert.deepEqual(general.map((t) => t.id).sort(), ["gen1", "gen2"]);
  });

  await ok("קנבן: עמודה לפי שלב, \"הושלם\" = בוצע; גרירה משנה סטטוס ושלב בלי לגעת בשאר", () => {
    assert.deepEqual([T("a"), T("b", { stage: "doing" }), T("c", { stage: "waiting" }), T("d", { status: "done", stage: "doing" })].map(columnOf), ["todo", "doing", "waiting", "done"]);
    const t = T("x", { stage: "doing", assignee: "gal", due: TODAY });
    assert.deepEqual(moveToColumn(t, "done"), { ...t, status: "done" });
    assert.deepEqual(moveToColumn({ ...t, status: "done" }, "waiting"), { ...t, status: "open", stage: "waiting" });
    assert.deepEqual(assignTo(t, "arad").assignee, "arad");
    assert.equal(assignTo(t, undefined).assignee, undefined);
  });

  await ok("לפי אדם: עמודה לכל עובד פעיל (+ לא פעיל עם משימות פתוחות), \"ללא אחראי\" בסוף (גם אחראי שלא קיים)", () => {
    const members = [M("gal"), M("arad"), M("old", { active: false }), M("gone", { active: false })];
    const cols = personColumns([T("1", { assignee: "gal" }), T("2", { assignee: "old" }), T("3"), T("4", { assignee: "ghost" }), T("5", { assignee: "arad", status: "done" })], members);
    assert.deepEqual(cols.map((c) => [c.id, c.tasks.map((t) => t.id)]), [["gal", ["1"]], ["arad", []], ["old", ["2"]], [null, ["3", "4"]]]);
  });

  await ok("היום שלי: מספרים (באיחור / היום / השבוע / הושלמו מיום ראשון), פס 7 ימים, מסננים", () => {
    assert.equal(weekStart(TODAY), "2026-12-06"); // ראשון
    const list = [
      T("l", { due: "2026-12-01", assignee: "me" }), T("t", { due: TODAY, assignee: "me" }), T("t2", { due: TODAY }), T("w", { due: addDays(TODAY, 3), assignee: "me" }),
      T("d1", { status: "done", done_at: "2026-12-07T09:00:00Z", assignee: "me" }), T("d0", { status: "done", done_at: "2026-12-01T09:00:00Z", assignee: "me" }), T("dx", { status: "done", assignee: "me" }),
    ];
    assert.deepEqual(dayStats(list, TODAY), { overdue: 1, today: 2, week: 3, doneWeek: 1 });
    const strip = weekStrip(list, TODAY);
    assert.equal(strip.length, 7);
    assert.deepEqual(strip.map((d) => d.count), [2, 0, 0, 1, 0, 0, 0]);
    assert.equal(strip[0].late, true);
    assert.deepEqual(dayFilter(list, "mine", "me", TODAY).map((t) => t.id), ["l", "t", "w", "d1", "d0", "dx"]);
    assert.deepEqual(dayFilter(list, "late", "me", TODAY).map((t) => t.id), ["l"]);
    assert.deepEqual(dayFilter([T("a", { lead_id: "x" }), T("b")], "event", "me", TODAY, "general").map((t) => t.id), ["b"]);
  });

  await ok("משימות הזוג מוסתרות בלי המסנן \"זוג\"; תוכן של משימת זוג מהתבנית: רק מנהל; משימת זוג מהגאנט: כל הצוות", () => {
    const list = [T("p", { who: "production" }), T("c", { who: "couple", template_id: "tp1" }), T("g")];
    assert.equal(canEditContent(T("gc", { who: "couple" }), { role: "team" }), true);
    assert.deepEqual(withCouple(list, false).map((t) => t.id), ["p", "g"]);
    assert.equal(withCouple(list, true).length, 3);
    assert.equal(canEditContent(list[1], { role: "team" }), false);
    assert.equal(canEditContent(list[1], { role: "admin" }), true);
    assert.equal(canEditContent(list[0], { role: "team" }), true);
  });

  await ok("תצוגה: מה שהעובד בחר → ברירת המחדל של הצוות → היום שלי בטלפון / לפי זמן במחשב", () => {
    assert.equal(resolveView(undefined, undefined, true), "day");
    assert.equal(resolveView(undefined, undefined, false), "list");
    assert.equal(resolveView({}, { task_view: "kanban" }, true), "kanban");
    assert.equal(resolveView({ task_view: "person" }, { task_view: "kanban" }, false), "person");
    assert.equal(resolveView({ task_view: "bogus" as never }, {}, false), "list");
  });

  await ok("הוספה מהירה: בלי אירוע = כללית; מתי → תאריך; כותרת ריקה לא נוצרת", () => {
    const ctx = { id: "tk1", meId: "gal", today: TODAY, now: "2026-12-08T10:00:00Z" };
    const t = quickTask({ title: "  להזמין   שולחנות ", when: "tomorrow" }, ctx)!;
    assert.deepEqual(t, { id: "tk1", title: "להזמין שולחנות", status: "open", stage: "todo", lead_id: undefined, assignee: undefined, due: "2026-12-09", created_by: "gal", created_at: ctx.now });
    assert.equal(quickTask({ title: "x", when: "week", leadId: "L1", assignee: "arad" }, ctx)!.due, "2026-12-15");
    assert.equal(quickTask({ title: "x", when: "2027-01-02" }, ctx)!.due, "2027-01-02");
    assert.equal(quickTask({ title: "x", when: "none" }, ctx)!.due, undefined);
    assert.equal(quickTask({ title: "   ", when: "today" }, ctx), null);
  });

  // ───────── שרת: Postgres + Code.gs ─────────
  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  const galId = (await q("select id from members"))[0].id as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  assert.ok(arad, "ארד נכנס");
  const load = async (tk: string) => (await post({ action: "load", token: tk })).db as R;
  const save = async (tk: string, row: R) => {
    const base = (await load(tk)).tasks.find((t: R) => t.id === row.id);
    return post({ action: "upsert", token: tk, table: "tasks", row: { ...(base ?? {}), ...row }, ...(base ? { base } : {}) });
  };
  const task = async (id: string) => (await q("select id, title, status, stage, assignee, done_at, notes, due::text as due, who from tasks where id = $1", [id]))[0];

  await ok("שרת: כל עובד שומר את התצוגה שלו (my_prefs), היא חוזרת בטעינה בכל מכשיר; לא נוגעת באחרים; ערך לא מוכר נדחה", async () => {
    assert.deepEqual(await post({ action: "my_prefs", token: arad, task_view: "kanban" }), { ok: true, task_view: "kanban" });
    assert.equal((await q("select task_view from members where id = 'arad'"))[0].task_view, "kanban");
    assert.equal((await q("select task_view from members where id = $1", [galId]))[0].task_view, null);
    const fromOtherDevice = await post({ action: "login", staff_id: "arad", pin: "333333" });
    assert.equal((await load(fromOtherDevice.token)).members.find((m: R) => m.id === "arad").task_view, "kanban");
    assert.match((await post({ action: "my_prefs", token: arad, task_view: "drop table" })).error, /תצוגה לא מוכרת/);
    assert.equal((await q("select task_view from members where id = 'arad'"))[0].task_view, "kanban");
    assert.deepEqual(await post({ action: "my_prefs", token: arad, task_view: "" }), { ok: true, task_view: "" }); // חזרה לברירת המחדל
    assert.equal((await q("select task_view from members where id = 'arad'"))[0].task_view, null);
    await post({ action: "my_prefs", token: arad, task_view: "day" });
    // מנהל ששומר את כרטיס העובד (הרשאות) לא דורס את מה שהעובד בחר
    const m = (await load(gal)).members.find((x: R) => x.id === "arad");
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { ...m, task_view: undefined, can_delete: true }, base: { ...m, task_view: undefined } })).ok);
    assert.equal((await q("select task_view, can_delete from members where id = 'arad'"))[0].task_view, "day");
  });

  await ok("שרת: ברירת מחדל לצוות בהגדרות: רק מנהל; ערך לא מוכר נשמר ריק", async () => {
    const s = (await load(gal)).settings[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "settings", row: { ...s, task_view: "event" }, base: s })).ok);
    assert.equal((await q("select task_view from settings where id = 'main'"))[0].task_view, "event");
    assert.match((await post({ action: "upsert", token: arad, table: "settings", row: { ...s, task_view: "list" }, base: s })).error, /רק מנהלים/);
    const s2 = (await load(gal)).settings[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "settings", row: { ...s2, task_view: "nope" }, base: s2 })).ok);
    assert.equal((await q("select task_view from settings where id = 'main'"))[0].task_view, null);
  });

  await ok("שרת: גרירה בקנבן משנה שלב / סטטוס; \"הושלם\" רושם done_at, חזרה מוחקת אותו; שלב לא מוכר = לעשות", async () => {
    assert.ok((await post({ action: "upsert", token: arad, table: "tasks", row: { id: "k1", title: "להזמין במה", status: "open", stage: "todo" } })).ok);
    let r = await save(arad, moveToColumn((await load(arad)).tasks.find((t: R) => t.id === "k1"), "doing"));
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(await task("k1"), { id: "k1", title: "להזמין במה", status: "open", stage: "doing", assignee: null, done_at: null, notes: null, due: null, who: null });
    r = await save(arad, moveToColumn((await load(arad)).tasks.find((t: R) => t.id === "k1"), "done"));
    const done = await task("k1");
    assert.equal(done.status, "done");
    assert.ok(done.done_at instanceof Date && Date.now() - +done.done_at < 60_000, "done_at נרשם");
    // עריכה אחרת במשימה שבוצעה לא מזיזה את done_at
    await save(gal, { id: "k1", notes: "נשלח" });
    assert.equal(+(await task("k1")).done_at, +done.done_at);
    await save(arad, moveToColumn((await load(arad)).tasks.find((t: R) => t.id === "k1"), "waiting"));
    assert.deepEqual([(await task("k1")).status, (await task("k1")).stage, (await task("k1")).done_at], ["open", "waiting", null]);
    await save(arad, { id: "k1", stage: "launch" });
    assert.equal((await task("k1")).stage, null);
    // done_at בא מהשרת: לקוח לא קובע אותו
    await save(arad, { id: "k1", status: "done", done_at: "2020-01-01T00:00:00Z" });
    assert.ok(+(await task("k1")).done_at > Date.parse("2026-01-01"));
  });

  await ok("שרת: גרירה בין אנשים משנה אחראי (וגם ל\"ללא אחראי\"); שתי גרירות במקביל של שדות שונים לא דורסות", async () => {
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "p1", title: "לסגור הסעות", status: "open" } })).ok);
    const base = (await load(gal)).tasks.find((t: R) => t.id === "p1");
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: assignTo(base, "arad"), base })).ok);
    assert.ok((await post({ action: "upsert", token: arad, table: "tasks", row: moveToColumn(base, "doing"), base })).ok); // ארד ראה את הגרסה הישנה
    const t = await task("p1");
    assert.deepEqual([t.assignee, t.stage, t.status], ["arad", "doing", "open"]);
    await save(gal, assignTo(await task("p1") as never, undefined));
    assert.equal((await task("p1")).assignee, null);
  });

  await ok("שרת: משימות הזוג (מהגאנט): עובד לא משנה תוכן, אבל מסמן / מעביר שלב / משייך; מנהל עורך הכל", async () => {
    const lead = { id: "w1", name: "זוג בדיקה", phone: "0500000000", status: "won", event_type: "חתונה", source: "אתר", event_date: addDays(new Date().toISOString().slice(0, 10), 200), created_at: "2026-01-01T00:00:00Z" };
    assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: lead })).ok);
    const c = (await q("select id from tasks where lead_id = 'w1' and who = 'couple' order by id limit 1"))[0].id as string;
    const before = await task(c);
    assert.match((await save(arad, { id: c, title: "שונה" })).error, /רק מנהל/);
    assert.match((await save(arad, { id: c, due: "2030-01-01" })).error, /רק מנהל/);
    assert.equal((await task(c)).title, before.title);
    assert.ok((await save(arad, { id: c, stage: "waiting", assignee: "arad" })).ok);
    assert.ok((await save(arad, { id: c, status: "done" })).ok);
    assert.deepEqual([(await task(c)).status, (await task(c)).assignee], ["done", "arad"]);
    assert.ok((await save(gal, { id: c, title: "הכנת אקסל מוזמנים (עודכן)" })).ok);
    assert.equal((await task(c)).title, "הכנת אקסל מוזמנים (עודכן)");
    // משימת הפקה מהגאנט: כל הצוות עורך
    const p = (await q("select id from tasks where lead_id = 'w1' and who = 'production' limit 1"))[0].id as string;
    assert.ok((await save(arad, { id: p, notes: "קבענו" })).ok);
  });

  await ok("שרת: צ'קליסט ↔ משימה (טריגר) גם רושם done_at; בלי שום סכום בטבלת המשימות", async () => {
    const g01 = "tpl:w1:g01"; // חתימת חוזה ↔ "חוזה נחתם"
    await q("insert into event_plans (id, checklist) values ('w1', '{\"contract\": true}') on conflict (id) do update set checklist = excluded.checklist");
    const t = await task(g01);
    assert.equal(t.status, "done");
    assert.ok(t.done_at, "done_at מהטריגר");
    const cols = (await q("select column_name from information_schema.columns where table_name = 'tasks'")).map((r) => r.column_name as string);
    assert.deepEqual(cols.filter((c) => /price|amount|cost|fee|sum/.test(c)), []);
  });

  await ok("מיגרציה 025: אפשר להריץ שוב, בלי drop, ושלב / תצוגה לא חוקיים נחסמים גם במסד", async () => {
    const sql = readFileSync(new URL("../supabase/migrations/025_task_board.sql", import.meta.url), "utf8");
    assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\bdrop\b/i);
    await pg.exec(sql);
    await assert.rejects(q("update tasks set stage = 'bogus' where id = 'k1'"));
    await assert.rejects(q("update members set task_view = 'bogus' where id = 'arad'"));
  });

  console.log(`כל ${n} בדיקות "משימות שוטפות" עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
