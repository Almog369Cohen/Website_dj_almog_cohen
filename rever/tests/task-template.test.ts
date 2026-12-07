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
import { taskOnCalendar } from "../supabase/functions/_shared/calCats";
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
  const tasksOf = (id: string) => q("select id, title, due::text as due, status, notes, template_id, due_manual, who from tasks where lead_id = $1 order by id", [id]);
  const saveTask = async (t: R) => {
    const prev = (await q("select * from tasks where id = $1", [t.id]))[0];
    const r = await post({ action: "upsert", token: gal, table: "tasks", row: { ...prev, due: prev.due ? iso(prev.due) : "", ...t } });
    assert.ok(r.ok, JSON.stringify(r));
  };
  const D = addDays(TODAY, 400);
  const N = DEFAULT_TASK_TEMPLATE.length;
  const by = (ts: R[], tid: string) => ts.find((t) => t.template_id === tid)!;
  const dueOf = (it: (typeof DEFAULT_TASK_TEMPLATE)[number], wedding: string | null) => (it.anchor === "close" ? addDays(TODAY, it.days ?? 0) : wedding ? addDays(wedding, -(it.days_before ?? 0)) : null);

  await ok("ברירת המחדל = הגאנט הקבוע של רבר (29), זהה ב-SQL וב-TS; התבנית נשמרה בהגדרות; רק חוזה / מקדמה מסונכרנים לצ'קליסט", async () => {
    const [{ t }] = await q("select rever_default_task_template() as t");
    assert.deepEqual(t, DEFAULT_TASK_TEMPLATE);
    assert.deepEqual(JSON.parse((await q("select task_template from settings where id = 'main'"))[0].task_template), DEFAULT_TASK_TEMPLATE);
    assert.equal(N, 29);
    assert.equal(sanitizeTaskTemplate(DEFAULT_TASK_TEMPLATE), JSON.stringify(DEFAULT_TASK_TEMPLATE), "ברירת המחדל עוברת את הניקוי כמו שהיא");
    assert.deepEqual(DEFAULT_TASK_TEMPLATE.filter((x) => x.check).map((x) => [x.id, x.check]), [["g01", "contract"], ["g03", "deposit"]]);
    assert.deepEqual(DEFAULT_TASK_TEMPLATE.filter((x) => x.anchor === "close").map((x) => x.id), ["g01", "g02", "g03", "g04"]);
    assert.deepEqual(DEFAULT_TASK_TEMPLATE.filter((x) => x.who === "production").map((x) => x.id), ["g06", "g24", "g26", "g27"]);
  });

  await ok("סגירה (won) עם תאריך: 29 משימות; 'לפני החתונה' = תאריך − ימים, 'אחרי הסגירה' = היום + ימים; זוג / הפקה", async () => {
    await lead("L1", { event_date: D });
    assert.equal((await tasksOf("L1")).length, 0, "ליד חדש: בלי משימות");
    await lead("L1", { status: "won" });
    const ts = await tasksOf("L1");
    assert.equal(ts.length, N);
    for (const it of DEFAULT_TASK_TEMPLATE) {
      const t = by(ts, it.id);
      assert.equal(t.id, `tpl:L1:${it.id}`);
      assert.equal(t.due, dueOf(it, D), it.id);
      assert.deepEqual([t.title, t.status, t.who, t.due_manual], [it.label, "open", it.who, false], it.id);
    }
  });

  await ok("יומן: משימות זוג לא ביומן (גם לא בגוגל), משימות הפקה כן", async () => {
    const ts = await tasksOf("L1");
    assert.deepEqual(ts.filter((t) => taskOnCalendar(t)).map((t) => t.template_id).sort(), ["g06", "g24", "g26", "g27"]);
  });

  await ok("סגירה כפולה / פתיחה וסגירה: אפס כפילויות, ו'אחרי הסגירה' לא נקבעות מחדש", async () => {
    await pg.exec("update tasks set due = due - 1 where id = 'tpl:L1:g02'"); // כאילו נסגר אתמול (ב-SQL: בלי due_manual מהשרת? הטריגר מסמן ידני)
    const before = by(await tasksOf("L1"), "g02").due;
    await lead("L1", { status: "won", notes: "שוב" });
    await lead("L1", { status: "quote" });
    await lead("L1", { status: "won" });
    assert.equal((await tasksOf("L1")).length, N);
    assert.equal((await q("select count(*)::int c from tasks"))[0].c, N);
    assert.equal(by(await tasksOf("L1"), "g02").due, before);
  });

  await ok("תאריך החתונה זז: פתוחות 'לפני החתונה' זזות; שנערכה ביד, שבוצעה ו'אחרי הסגירה' לא זזות", async () => {
    await saveTask({ id: "tpl:L1:g05", due: addDays(D, -160) }); // ביד
    await saveTask({ id: "tpl:L1:g06", status: "done" });
    let ts = await tasksOf("L1");
    assert.equal(by(ts, "g05").due_manual, true);
    assert.equal(by(ts, "g06").due_manual, false, "סימון בוצע ≠ עריכה ידנית");
    const g04 = by(ts, "g04").due;
    const D2 = addDays(D, 10);
    await lead("L1", { event_date: D2 });
    ts = await tasksOf("L1");
    assert.equal(by(ts, "g24").due, addDays(D2, -7));
    assert.equal(by(ts, "g29").due, addDays(D2, -2));
    assert.equal(by(ts, "g05").due, addDays(D, -160), "נערכה ביד: נשארת");
    assert.equal(by(ts, "g06").due, addDays(D, -150), "בוצעה: נשארת");
    assert.equal(by(ts, "g04").due, g04, "אחרי הסגירה: לא תלויה בחתונה");
    // עריכה רגילה אחרת (כותרת) לא מבטלת את due_manual ולא מוחקת את template_id / who
    await saveTask({ id: "tpl:L1:g05", title: "אקסל מוזמנים (גוגל שיטס)", template_id: "", due_manual: false, who: "production" });
    const m = by(await tasksOf("L1"), "g05");
    assert.deepEqual([m.template_id, m.due_manual, m.title, m.who], ["g05", true, "אקסל מוזמנים (גוגל שיטס)", "couple"]);
  });

  await ok("בלי תאריך ואז תאריך: 'לפני החתונה' בלי due + 'אין תאריך חתונה'; 'אחרי הסגירה' עם due; ואז due נקבע וההערה יורדת", async () => {
    await lead("L2", { status: "won", event_date: "" });
    let ts = await tasksOf("L2");
    assert.equal(ts.length, N);
    for (const it of DEFAULT_TASK_TEMPLATE) {
      const t = by(ts, it.id);
      if (it.anchor === "close") assert.deepEqual([t.due, t.notes], [dueOf(it, null), it.note ?? null], it.id);
      else assert.deepEqual([t.due, t.notes], [null, ["אין תאריך חתונה", it.note].filter(Boolean).join(" · ")], it.id);
    }
    await lead("L2", { event_date: D });
    ts = await tasksOf("L2");
    for (const it of DEFAULT_TASK_TEMPLATE) assert.deepEqual([by(ts, it.id).due, by(ts, it.id).notes], [dueOf(it, D), it.note ?? null], it.id);
  });

  await ok("צ'קליסט ↔ משימה: g01 ↔ חוזה, g03 ↔ מקדמה (שני הכיוונים); משימה אחרת לא נוגעת בצ'קליסט; מסומן לפני הסגירה = נוצרת כבוצעה", async () => {
    await saveTask({ id: "tpl:L2:g01", status: "done" });
    let plan = (await q("select checklist from event_plans where id = 'L2'"))[0];
    if (plan) assert.equal(JSON.parse(plan.checklist).contract, true);
    const prev = plan ? (await q("select * from event_plans where id = 'L2'"))[0] : { id: "L2" };
    const r = await post({ action: "upsert", token: gal, table: "event_plans", row: { ...prev, checklist: JSON.stringify({ contract: true, deposit: true }) } });
    assert.ok(r.ok, JSON.stringify(r));
    let ts = await tasksOf("L2");
    assert.deepEqual([by(ts, "g01").status, by(ts, "g03").status], ["done", "done"]);
    await saveTask({ id: "tpl:L2:g03", status: "open" });
    plan = (await q("select checklist from event_plans where id = 'L2'"))[0];
    assert.equal(JSON.parse(plan.checklist).deposit, false);
    const cl = plan.checklist;
    await saveTask({ id: "tpl:L2:g18", status: "done" });
    assert.equal((await q("select checklist from event_plans where id = 'L2'"))[0].checklist, cl, "יום טעימות: אין התאמה בצ'קליסט");
    await lead("L3", { event_date: D });
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { id: "L3", checklist: JSON.stringify({ contract: true }) } })).ok);
    await lead("L3", { status: "won" });
    ts = await tasksOf("L3");
    assert.equal(by(ts, "g01").status, "done");
    assert.equal(by(ts, "g03").status, "open");
    assert.equal(JSON.parse((await q("select checklist from event_plans where id = 'L3'"))[0].checklist).contract, true);
  });

  await ok("משימה שנמחקה לא חוזרת בסגירה הבאה; אירוע שעבר לא מקבל משימות", async () => {
    assert.ok((await post({ action: "remove", token: gal, table: "tasks", id: "tpl:L3:g29" })).ok);
    await lead("L3", { status: "quote" });
    await lead("L3", { status: "won" });
    assert.equal((await tasksOf("L3")).length, N - 1);
    await lead("L4", { status: "won", event_date: addDays(TODAY, -30) });
    assert.equal((await tasksOf("L4")).length, 0);
  });

  await ok("תבנית מההגדרות: עריכה / מחיקה / סדר / ימים / ממתי / מי; פריטים פגומים נזרקים; משימה רגילה לא יכולה להתחזות לתבנית", async () => {
    const tpl = [
      { id: "t_dj", label: "  פגישת DJ  ", days_before: 60, owner: "gal", note: "לשלוח פלייליסט", who: "production" },
      { id: "bad id!", label: "x", days_before: 1 },
      { id: "t_empty", label: "", days_before: 1 },
      { id: "t_dj", label: "כפול", days_before: 1 },
      { id: "t_after", label: "תודה לזוג", days_before: -7, who: "mystery" },
      { id: "t_now", label: "שיחת פתיחה", anchor: "close", days: 2, who: "couple", check: "meeting" },
      { id: "t_neg", label: "x", anchor: "close", days: -5, check: "Bad Key" },
    ];
    const s = (await q("select * from settings where id = 'main'"))[0];
    assert.ok((await post({ action: "upsert", token: gal, table: "settings", row: { ...s, task_template: JSON.stringify(tpl) } })).ok);
    const saved = JSON.parse((await q("select task_template from settings where id = 'main'"))[0].task_template);
    assert.deepEqual(saved, [
      { id: "t_dj", label: "פגישת DJ", days_before: 60, who: "production", owner: "gal", note: "לשלוח פלייליסט" },
      { id: "t_after", label: "תודה לזוג", days_before: -7, who: "production" },
      { id: "t_now", label: "שיחת פתיחה", anchor: "close", days: 2, who: "couple", check: "meeting" },
      { id: "t_neg", label: "x", anchor: "close", days: 0, who: "production" },
    ]);
    assert.equal(sanitizeTaskTemplate(JSON.stringify(tpl)), JSON.stringify(saved), "TS = Code.gs");
    assert.deepEqual(parseTaskTemplate(""), DEFAULT_TASK_TEMPLATE);
    await lead("L5", { status: "won", event_date: D });
    const ts = await tasksOf("L5");
    assert.deepEqual(ts.map((t) => [t.template_id, t.due, t.notes, t.who]), [
      ["t_after", addDays(D, 7), null, "production"],
      ["t_dj", addDays(D, -60), "לשלוח פלייליסט", "production"],
      ["t_neg", TODAY, null, "production"],
      ["t_now", addDays(TODAY, 2), null, "couple"],
    ]);
    assert.equal((await q("select assignee from tasks where id = 'tpl:L5:t_dj'"))[0].assignee, "gal");
    // משימה ידנית לאירוע (לא בתבנית) + התחזות: template_id / who נזרקים
    assert.ok((await post({ action: "upsert", token: gal, table: "tasks", row: { id: "fake", title: "רגילה", status: "open", lead_id: "L5", template_id: "t_dj", due_manual: true, who: "couple" } })).ok);
    assert.deepEqual((await q("select template_id, due_manual, who from tasks where id = 'fake'"))[0], { template_id: null, due_manual: false, who: null });
    await pg.exec("insert into tasks (id, title, lead_id, template_id, who) values ('fake2', 'x', 'L5', 't_after', 'couple')");
    assert.deepEqual((await q("select template_id, who from tasks where id = 'fake2'"))[0], { template_id: null, who: null }, "גם ישירות ב-SQL");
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
