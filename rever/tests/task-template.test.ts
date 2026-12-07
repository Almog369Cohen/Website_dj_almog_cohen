/**
 * משימות אוטומטיות לכל אירוע (מיגרציה 023 + Code.gs ב-Edge מול Postgres אמיתי, pglite) ו---derive-template.
 * נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { DEFAULT_TASK_TEMPLATE, parseTaskTemplate, sanitizeTaskTemplate } from "../src/lib/taskTemplate";
import { writeXlsxBook } from "../src/lib/xlsx";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";
// @ts-expect-error סקריפט JS
import { deriveTemplate, readDir } from "../scripts/import-event-files.mjs";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, k: number) => iso(new Date(Date.parse(s + "T00:00:00Z") + k * 864e5));
const TODAY = iso(new Date());

(async () => {
  const pg = await freshPg();
  const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
  const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  const leads: Record<string, R> = {};
  const lead = async (id: string, extra: R = {}) => {
    const base = leads[id];
    const row = (leads[id] = { ...(base ?? { id, name: "זוג " + id, phone: "0500000000", status: "new", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z" }), ...extra });
    const r = await post({ action: "upsert", token: gal, table: "leads", row, ...(base ? { base } : {}) });
    assert.ok(r.ok, JSON.stringify(r));
    if (r.row?.row_rev) row.row_rev = r.row.row_rev;
  };
  const tasksOf = (id: string) => q("select id, title, due::text as due, status, notes, template_id, due_manual from tasks where lead_id = $1 order by id", [id]);
  const saveTask = async (t: R) => {
    const prev = (await q("select * from tasks where id = $1", [t.id]))[0];
    const r = await post({ action: "upsert", token: gal, table: "tasks", row: { ...prev, due: prev.due ? iso(prev.due) : "", ...t } });
    assert.ok(r.ok, JSON.stringify(r));
  };
  const D = addDays(TODAY, 400);

  await ok("ברירת המחדל: 8 פריטי הצ'קליסט, זהה ב-SQL וב-TS; התבנית נשמרה בהגדרות", async () => {
    const [{ t }] = await q("select rever_default_task_template() as t");
    assert.deepEqual(t, DEFAULT_TASK_TEMPLATE);
    assert.deepEqual(JSON.parse((await q("select task_template from settings where id = 'main'"))[0].task_template), DEFAULT_TASK_TEMPLATE);
    assert.equal(DEFAULT_TASK_TEMPLATE.length, 8);
    assert.ok(DEFAULT_TASK_TEMPLATE.every((x) => x.id.startsWith("chk:")));
  });

  await ok("סגירה (won) עם תאריך: 8 משימות עם due = תאריך − days_before, משויכות לליד", async () => {
    await lead("L1", { event_date: D });
    assert.equal((await tasksOf("L1")).length, 0, "ליד חדש: בלי משימות");
    await lead("L1", { status: "won" });
    const ts = await tasksOf("L1");
    assert.equal(ts.length, 8);
    for (const it of DEFAULT_TASK_TEMPLATE) {
      const t = ts.find((x) => x.template_id === it.id)!;
      assert.equal(t.id, `tpl:L1:${it.id}`);
      assert.equal(t.due, addDays(D, -it.days_before), it.id);
      assert.equal(t.title, it.label);
      assert.equal(t.status, "open");
    }
  });

  await ok("סגירה כפולה / פתיחה וסגירה: אפס כפילויות", async () => {
    await lead("L1", { status: "won", notes: "שוב" });
    await lead("L1", { status: "quote" });
    await lead("L1", { status: "won" });
    assert.equal((await tasksOf("L1")).length, 8);
    assert.equal((await q("select count(*)::int c from tasks"))[0].c, 8);
  });

  await ok("תאריך החתונה זז: פתוחות זזות; שנערכה ביד ושבוצעה לא זזות", async () => {
    await saveTask({ id: "tpl:L1:chk:meeting", due: addDays(D, -45) }); // ביד
    await saveTask({ id: "tpl:L1:chk:venue", status: "done" });
    let ts = await tasksOf("L1");
    assert.equal(ts.find((t) => t.template_id === "chk:meeting")!.due_manual, true);
    assert.equal(ts.find((t) => t.template_id === "chk:venue")!.due_manual, false, "סימון בוצע ≠ עריכה ידנית");
    const D2 = addDays(D, 10);
    await lead("L1", { event_date: D2 });
    ts = await tasksOf("L1");
    assert.equal(ts.find((t) => t.template_id === "chk:contract")!.due, addDays(D2, -180));
    assert.equal(ts.find((t) => t.template_id === "chk:invoice")!.due, addDays(D2, 3));
    assert.equal(ts.find((t) => t.template_id === "chk:meeting")!.due, addDays(D, -45), "נערכה ביד: נשארת");
    assert.equal(ts.find((t) => t.template_id === "chk:venue")!.due, addDays(D, -14), "בוצעה: נשארת");
    // עריכה רגילה אחרת (כותרת) לא מבטלת את due_manual ולא מוחקת את template_id
    await saveTask({ id: "tpl:L1:chk:meeting", title: "פגישת תיאום (בזום)", template_id: "", due_manual: false });
    const m = (await tasksOf("L1")).find((t) => t.id === "tpl:L1:chk:meeting")!;
    assert.deepEqual([m.template_id, m.due_manual, m.title], ["chk:meeting", true, "פגישת תיאום (בזום)"]);
  });

  await ok("בלי תאריך ואז תאריך: בלי due + 'אין תאריך חתונה', ואז due נקבע וההערה יורדת", async () => {
    await lead("L2", { status: "won", event_date: "" });
    let ts = await tasksOf("L2");
    assert.equal(ts.length, 8);
    assert.ok(ts.every((t) => t.due === null && t.notes === "אין תאריך חתונה"));
    await lead("L2", { event_date: D });
    ts = await tasksOf("L2");
    assert.ok(ts.every((t) => t.notes === null));
    assert.equal(ts.find((t) => t.template_id === "chk:deposit")!.due, addDays(D, -175));
  });

  await ok("צ'קליסט ↔ משימה: בוצע במשימה מסמן בצ'קליסט, ולהפך; קיים בצ'קליסט לפני הסגירה = נוצרת כבוצעה", async () => {
    await saveTask({ id: "tpl:L2:chk:contract", status: "done" });
    let plan = (await q("select checklist from event_plans where id = 'L2'"))[0];
    if (plan) assert.equal(JSON.parse(plan.checklist).contract, true);
    // בלי event_plans: יוצרים אותו (כמו המסך) ומסמנים מקדמה
    const prev = plan ? (await q("select * from event_plans where id = 'L2'"))[0] : { id: "L2" };
    const r = await post({ action: "upsert", token: gal, table: "event_plans", row: { ...prev, checklist: JSON.stringify({ contract: true, deposit: true }) } });
    assert.ok(r.ok, JSON.stringify(r));
    let ts = await tasksOf("L2");
    assert.equal(ts.find((t) => t.template_id === "chk:deposit")!.status, "done");
    assert.equal(ts.find((t) => t.template_id === "chk:contract")!.status, "done");
    await saveTask({ id: "tpl:L2:chk:deposit", status: "open" });
    plan = (await q("select checklist from event_plans where id = 'L2'"))[0];
    assert.equal(JSON.parse(plan.checklist).deposit, false);
    // צ'קליסט מסומן לפני שהאירוע נסגר
    await lead("L3", { event_date: D });
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "L3", checklist: JSON.stringify({ contract: true }) } })).ok);
    await lead("L3", { status: "won" });
    ts = await tasksOf("L3");
    assert.equal(ts.find((t) => t.template_id === "chk:contract")!.status, "done");
    assert.equal(JSON.parse((await q("select checklist from event_plans where id = 'L3'"))[0].checklist).contract, true);
  });

  await ok("משימה שנמחקה לא חוזרת בסגירה הבאה; אירוע שעבר לא מקבל משימות", async () => {
    assert.ok((await post({ action: "remove", token: gal, table: "tasks", id: "tpl:L3:chk:invoice" })).ok);
    await lead("L3", { status: "quote" });
    await lead("L3", { status: "won" });
    assert.equal((await tasksOf("L3")).length, 7);
    await lead("L4", { status: "won", event_date: addDays(TODAY, -30) });
    assert.equal((await tasksOf("L4")).length, 0);
  });

  await ok("תבנית מההגדרות: עריכה / מחיקה / סדר / ימים; פריטים פגומים נזרקים; משימה רגילה לא יכולה להתחזות לתבנית", async () => {
    const tpl = [
      { id: "t_dj", label: "  פגישת DJ  ", days_before: 60, owner: "gal", note: "לשלוח פלייליסט" },
      { id: "bad id!", label: "x", days_before: 1 },
      { id: "t_empty", label: "", days_before: 1 },
      { id: "t_dj", label: "כפול", days_before: 1 },
      { id: "t_after", label: "תודה לזוג", days_before: -7 },
    ];
    const s = (await q("select * from settings where id = 'main'"))[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "settings", row: { ...s, task_template: JSON.stringify(tpl) } })).ok);
    const saved = JSON.parse((await q("select task_template from settings where id = 'main'"))[0].task_template);
    assert.deepEqual(saved, [{ id: "t_dj", label: "פגישת DJ", days_before: 60, owner: "gal", note: "לשלוח פלייליסט" }, { id: "t_after", label: "תודה לזוג", days_before: -7 }]);
    assert.equal(sanitizeTaskTemplate(JSON.stringify(tpl)), JSON.stringify(saved), "TS = Code.gs");
    assert.deepEqual(parseTaskTemplate(""), DEFAULT_TASK_TEMPLATE);
    await lead("L5", { status: "won", event_date: D });
    const ts = await tasksOf("L5");
    assert.deepEqual(ts.map((t) => [t.template_id, t.due, t.notes]), [["t_after", addDays(D, 7), null], ["t_dj", addDays(D, -60), "לשלוח פלייליסט"]]);
    assert.equal((await q("select assignee from tasks where id = 'tpl:L5:t_dj'"))[0].assignee, "gal");
    // התחזות: משימה רגילה עם template_id
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "fake", title: "רגילה", status: "open", lead_id: "L5", template_id: "t_dj", due_manual: true } })).ok);
    assert.deepEqual((await q("select template_id, due_manual from tasks where id = 'fake'"))[0], { template_id: null, due_manual: false });
    await pg.exec("insert into tasks (id, title, lead_id, template_id) values ('fake2', 'x', 'L5', 't_after')");
    assert.equal((await q("select template_id from tasks where id = 'fake2'"))[0].template_id, null, "גם ישירות ב-SQL");
  });

  await ok("--derive-template: 3 קבצים סינתטיים → חציון נכון, ספירות, ובלי שמות זוגות / טלפונים / משימה של קובץ אחד", () => {
    const dir = mkdtempSync(join(tmpdir(), "rever-tpl-"));
    const H = ["משימה", "סטטוס", "תאריך יעד", "אחראי"];
    const book = (wedding: string, rows: [string, number][]) =>
      writeXlsxBook([{ name: "גאנט", rows: [H, ...rows.map(([t, d]) => [t, "לא התחילה", addDays(wedding, -d), "גל"])] }]);
    const files: Record<string, [string, string, [string, number][]]> = {
      "1Aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1": ["תיק אירוע דנה ויוסי 12.05.2027", "2027-05-12", [["חתימה על חוזה אולם", 200], ["בחירת צלם", 120], ["טעימות", 30], ["להתקשר לדנה 0521234567", 10]]],
      "1Bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2": ["תיק אירוע מיכל ורון 03.09.2027", "2027-09-03", [["חתימה על חוזה אולם", 180], ["בחירת צלם", 100], ["טעימות", 20], ["פגישה עם מיכל", 15]]],
      "1Cccccccccccccccccccccccccccccccccccccccccc3": ["תיק אירוע שירה ואבי 20.12.2027", "2027-12-20", [["חתימה  על חוזה אולם", 150], ["טעימות", 40], ["משהו של קובץ אחד", 5]]],
    };
    const names: Record<string, string> = {};
    for (const [id, [title, wd, rows]] of Object.entries(files)) {
      writeFileSync(join(dir, id + ".xlsx"), book(wd, rows));
      names[id] = title;
    }
    const d = deriveTemplate(readDir(dir), undefined, { names });
    const by = Object.fromEntries(d.counts.map((c: R) => [c.label, c]));
    assert.deepEqual(by["חתימה על חוזה אולם"], { label: "חתימה על חוזה אולם", files: 3, days_before: 180 });
    assert.deepEqual(by["בחירת צלם"], { label: "בחירת צלם", files: 2, days_before: 110 });
    assert.deepEqual(by["טעימות"], { label: "טעימות", files: 3, days_before: 30 });
    assert.equal(d.template.length, 3);
    assert.deepEqual(d.template.map((t: R) => t.days_before), [180, 110, 30]);
    assert.equal(sanitizeTaskTemplate(d.template), JSON.stringify(d.template), "הפלט עובר כמו שהוא להגדרות");
    // CLI: JSON ב-stdout, דוח ב-stderr; בשום מקום אין שם זוג, טלפון, מזהה קובץ או תאריך חתונה
    const namesFile = join(dir, "names.json");
    writeFileSync(namesFile, JSON.stringify(names));
    const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/import-event-files.mjs", dir, "--derive-template", "--names", namesFile], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    assert.deepEqual(JSON.parse(out), d.template);
    const all = out + d.report + JSON.stringify(d.counts);
    for (const bad of ["דנה", "יוסי", "מיכל", "רון", "שירה", "אבי", "0521234567", "1Aaaa", "2027", "משהו של קובץ אחד", "גל"]) assert.ok(!all.includes(bad), bad);
  });

  console.log(`\n${n} בדיקות עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
