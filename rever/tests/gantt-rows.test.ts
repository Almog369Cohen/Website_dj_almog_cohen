/**
 * "📊 גאנט האירוע" נערך ברבר (אלמוג, 15.12): event_plans.gantt_rows, נפרד ממשימות הצוות. השיטס מקור משני (קריאה בלבד).
 * 1. יחידה: ניקוי (Code.gs = TS), 4 הסטטוסים ועמודת ע״י מהשיטס, תבנית רבר (מרחק מהאירוע), העתקה, תאריך שזז עם האירוע,
 *    מוכנות בלי "לא רלוונטי", מיזוג השיטס (רבר גוברת, נמחקה לא חוזרת, בלי כפילויות), מה הזוג רואה (Next = Code.gs).
 * 2. קישור שהצוות הדביק לא נדרס (סנכרון הלידים מהגיליון / גיליון האירועים הסגורים).
 * 3. Postgres אמיתי (pglite) + Google מדומה: "קריאה מהשיטס" ממלאת את הגאנט ברבר, לא יוצרת משימות צוות, לא דורסת עריכה
 *    (שמירה רגילה ושמירה לפי שורה), לא מחזירה שורה שנמחקה, לא כותבת לגוגל; דף הזוג מתעדכן מיד. נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import EDGE from "../supabase/functions/rever-api/code.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { GANTT_ERRORS, ganttErrorKind, parseGantt } from "../supabase/functions/_shared/gantt.ts";
import { cleanRows, copyRows, coupleRows, eventRows, mergeSheet, rowDue, rowsFromTemplate, rowsJson, rowsProgress, type GanttRow } from "../supabase/functions/_shared/ganttRows.ts";
import { planSheetSync } from "../supabase/functions/_shared/sheetSync.ts";
import { detectMapping, planClosedEvents } from "../supabase/functions/_shared/closedEvents.ts";
import { DEFAULT_TASK_TEMPLATE } from "../supabase/functions/_shared/taskTemplate.ts";
import { clientGantt, clientView } from "../src/lib/portal";
import { eventProgress, planView } from "../src/lib/events";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";
import type { DB, EventPlan, Lead } from "../src/lib/types";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(CODE, ctx);
const gs = <T>(fn: string, ...a: unknown[]) => JSON.parse(JSON.stringify((ctx[fn] as (...x: unknown[]) => unknown)(...a))) as T;
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let seq = 0;
const newId = () => "gr_t" + ++seq;
const J = (x: unknown) => JSON.parse(JSON.stringify(x));

(async () => {
  /* ───────── יחידה ───────── */
  await ok("ניקוי: רק שדות מוכרים, מזהה תקין וייחודי, סטטוס מוכר; Code.gs = TS (גם לקלט זדוני)", () => {
    const raw = JSON.stringify([
      { id: "a1", title: "  יום   טעימות ", status: "doing", due: "2027-01-01", offset: 5, who: "הפקה", couple: true, note: "הערה", cost: 9999, hack: "<script>" },
      { id: "a1", title: "כפול", status: "todo" },
      { id: "bad id!", title: "x", status: "todo" },
      { id: "s1", kind: "section", title: "לפני האירוע", status: "none" },
      { id: "o1", title: "יחסי", status: "weird", offset: 30, couple: "true", dueText: "שבוע לפני" },
      { id: "d1", title: "נמחקה", status: "todo", deleted_at: "2026-12-15T10:00:00.000Z", seen: { title: "נמחקה", status: "na", extra: 1 } },
      null,
      "x",
    ]);
    const ts = cleanRows(raw)!;
    assert.deepEqual(ts.map((r) => r.id), ["a1", "s1", "o1", "d1"]);
    assert.deepEqual(ts[0], { id: "a1", title: "יום טעימות", status: "doing", due: "2027-01-01", who: "הפקה", couple: true, note: "הערה" });
    assert.deepEqual(ts[2], { id: "o1", title: "יחסי", status: "todo", offset: 30, dueText: "שבוע לפני" });
    assert.deepEqual(ts[3].seen, { title: "נמחקה", status: "na" });
    assert.equal(gs<string>("sanitizeGanttRows_", raw), rowsJson(raw), "Code.gs = TS");
    for (const junk of ["", "{bad", "{}", "[]", JSON.stringify([{ id: "x".repeat(70) }])]) assert.equal(gs<string>("sanitizeGanttRows_", junk), rowsJson(junk), junk);
    assert.equal(rowsJson(JSON.stringify(Array.from({ length: 500 }, (_, i) => ({ id: "r" + i, title: "t", status: "todo" })))).match(/"id"/g)!.length, 400);
  });

  await ok("מהשיטס: 4 הסטטוסים (לא התחילה / בעבודה / הושלמה / לא רלוונטי), עמודת ע״י, ו'ע״י הזוג' בע״י או בהערות = לזוג", () => {
    const items = parseGantt([
      ["משימה", "סטטוס", "תאריך יעד", "ע״י", "הערות"],
      ["חוזה", "הושלמה", "01/01/2027", "הפקה", ""],
      ["ספקים", "בעבודה", "", "", ""],
      ["לינה", "לא רלוונטי", "", "", ""],
      ["הושבה", "לא התחילה", "", "הזוג", ""],
      ["תיק אישי", "", "", "", 'ע"י הזוג'],
    ])!;
    assert.deepEqual(items.map((i) => i.status), ["done", "doing", "na", "todo", "none"]);
    assert.deepEqual(items.map((i) => !!i.couple), [false, false, false, true, true]);
    assert.equal(items[0].who, "הפקה");
  });

  await ok("הגאנט הקבוע של רבר: כל שורת תבנית, מרחק מהאירוע (offset) שזז עם תאריך האירוע; 'אחרי הסגירה' = תאריך קבוע; 'לזוג' רק כשביקשו", () => {
    const rows = rowsFromTemplate(DEFAULT_TASK_TEMPLATE, { today: "2026-12-15", couple: false, newId });
    assert.equal(rows.length, DEFAULT_TASK_TEMPLATE.length);
    const g05 = rows[DEFAULT_TASK_TEMPLATE.findIndex((t) => t.id === "g05")];
    assert.deepEqual([g05.offset, g05.due, g05.who], [150, undefined, "ע״י הזוג"]);
    assert.equal(rowDue(g05, "2027-06-01"), "2027-01-02");
    assert.equal(rowDue(g05, "2027-07-01"), "2027-02-01", "תאריך האירוע זז = השורה זזה");
    assert.equal(rowDue(g05, undefined), undefined, "בלי תאריך אירוע: בלי תאריך");
    const g02 = rows[DEFAULT_TASK_TEMPLATE.findIndex((t) => t.id === "g02")];
    assert.deepEqual([g02.due, g02.offset], ["2026-12-22", undefined]);
    assert.ok(rows.every((r) => !r.couple && r.status === "todo"), "פרטיות קודם: בלי 'לזוג'");
    const withCouple = rowsFromTemplate(DEFAULT_TASK_TEMPLATE, { today: "2026-12-15", couple: true, newId });
    assert.equal(withCouple.filter((r) => r.couple).length, DEFAULT_TASK_TEMPLATE.filter((t) => t.who === "couple").length);
  });

  await ok("העתקה מאירוע אחר: כל התוכן (שם, סטטוס, ע״י, 'לזוג', הערות, כותרות), מועד באותו מרחק מהאירוע; בלי קישור לשיטס ובלי שורות שנמחקו", () => {
    const src: GanttRow[] = [
      { id: "x1", title: "טעימות", status: "done", due: "2027-05-01", note: "להביא יין", key: "טעימות", seen: { title: "טעימות", status: "done" }, couple: true, who: "הזוג" },
      { id: "x2", kind: "section", title: "שבוע אחרון", status: "none" },
      { id: "x3", title: "הושבה", status: "doing", offset: 2 },
      { id: "x5", title: "תיק אישי", status: "na", dueText: "יום לפני" },
      { id: "x4", title: "נמחקה", status: "todo", deleted_at: "2026-01-01T00:00:00Z" },
    ];
    const c = copyRows(src, "2027-05-31", { newId });
    assert.deepEqual(c.map((r) => [r.title, r.status, r.offset, r.dueText ?? "", r.kind ?? "", r.couple ?? false, r.note ?? "", r.who ?? "", r.key ?? "", r.seen ? 1 : 0]), [
      ["טעימות", "done", 30, "", "", true, "להביא יין", "הזוג", "", 0],
      ["שבוע אחרון", "none", undefined, "", "section", false, "", "", "", 0],
      ["הושבה", "doing", 2, "", "", false, "", "", "", 0],
      ["תיק אישי", "na", undefined, "יום לפני", "", false, "", "", "", 0],
    ]);
    assert.equal(rowDue(c[0], "2027-08-30"), "2027-07-31", "באירוע החדש: אותו מרחק מתאריך האירוע");
  });

  await ok("כותרות קבוצה מהשיטס: שורה עם שם בלבד (קצר / נגמר ב-':') ואחריה משימות = כותרת; משימות אמיתיות לא נפגעות", () => {
    const items = parseGantt([
      ["משימה", "סטטוס", "תאריך יעד", "ע״י", "הערות"],
      ["לפני האירוע", "", "", "", ""],
      ["ספקים", "", "", "", ""],
      ["סגירת צלם", "הושלמה", "01/01/2027", "הפקה", ""],
      ["סגירת די ג'יי", "בעבודה", "", "", ""],
      ["אולמות:", "", "", "", ""],
      ["סיור באולם", "לא התחילה", "05/02/2027", "", ""],
      ["פגישה עם מעצבת לבחירת עיצוב השולחנות", "", "", "", ""],
      ["תיאום הסעות", "לא התחילה", "", "", ""],
      ["יום האירוע", "", "", "", ""],
      ["הגעת ספקים", "לא התחילה", "", "", "16:00"],
      ["הושבה", "", "", "", ""],
    ])!;
    assert.deepEqual(items.map((i) => [i.title, i.kind ?? "task", i.status]), [
      ["לפני האירוע", "header", "none"],
      ["ספקים", "header", "none"],
      ["סגירת צלם", "task", "done"],
      ["סגירת די ג'יי", "task", "doing"],
      ["אולמות", "header", "none"],
      ["סיור באולם", "task", "todo"],
      ["פגישה עם מעצבת לבחירת עיצוב השולחנות", "task", "none"],
      ["תיאום הסעות", "task", "todo"],
      ["יום האירוע", "header", "none"],
      ["הגעת ספקים", "task", "todo"],
      ["הושבה", "task", "none"],
    ]);
    // גאנט ישן (בלי סטטוס): שורה שיש בה תאריך היא משימה; שורת שם קצרה לפני משימות = כותרת
    const old = parseGantt([["פירוט", "מתי", "הערות"], ["חינה", "", ""], ["הזמנת להקה", "01/03/2027", ""], ["שמלה", "", "מדידה"]])!;
    assert.deepEqual(old.map((i) => i.kind ?? "task"), ["header", "task", "task"]);
    // לגאנט ברבר: כותרת = שורת כותרת (section), לא נספרת; מיזוג חוזר לא משכפל
    const m = mergeSheet([], items, "E");
    assert.deepEqual(m.rows.filter((r) => r.kind === "section").map((r) => r.title), ["לפני האירוע", "ספקים", "אולמות", "יום האירוע"]);
    assert.equal(rowsProgress(m.rows, "2027-06-01", "2026-12-15").total, 5, "2 תאים ריקים = — (לא נספרים)");
    assert.equal(mergeSheet(m.rows, items, "E").changed, false);
    // כותרת ומשימה באותו שם: שתי שורות שונות
    const both = parseGantt([["משימה", "סטטוס"], ["ספקים", ""], ["ספקים", "הושלמה"]])!;
    assert.equal(mergeSheet([], both, "E").rows.length, 2);
  });

  await ok("כותרת שנקראה בעבר כמשימה (לפני הזיהוי) ולא נערכה ברבר: הופכת לכותרת, בלי כפילות; שנערכה ברבר: נשארת", () => {
    const sheet = [["משימה", "סטטוס"], ["ספקים", ""], ["סגירת צלם", "הושלמה"]];
    const before = mergeSheet([], [{ title: "ספקים", status: "todo" }, { title: "סגירת צלם", status: "done" }], "E").rows;
    const a = mergeSheet(before, parseGantt(sheet)!, "E");
    assert.deepEqual(a.rows.map((r) => [r.title, r.kind ?? "", r.status]), [["ספקים", "section", "none"], ["סגירת צלם", "", "done"]]);
    const edited = before.map((r) => (r.title === "ספקים" ? { ...r, note: "נערך ברבר" } : r));
    const b = mergeSheet(edited, parseGantt(sheet)!, "E");
    assert.ok(b.rows.some((r) => r.title === "ספקים" && r.kind !== "section" && r.note === "נערך ברבר"), "מה שנערך ברבר נשאר");
  });

  await ok("מוכנות מהגאנט: הושלמה מתוך הרלוונטיות; 'לא רלוונטי', כותרות ושנמחקו לא נספרות; באיחור לפי התאריך בפועל", () => {
    const rows: GanttRow[] = [
      { id: "1", title: "א", status: "done" },
      { id: "2", title: "ב", status: "na" },
      { id: "3", title: "ג", status: "todo", offset: 10 },
      { id: "4", title: "ד", status: "doing" },
      { id: "5", kind: "section", title: "כותרת", status: "none" },
      { id: "6", title: "ה", status: "done", deleted_at: "x" },
    ];
    assert.deepEqual(rowsProgress(rows, "2026-12-20", "2026-12-15"), { total: 3, done: 1, late: 1, pct: 33 });
    const v = planView({ id: "E", gantt_rows: JSON.stringify(rows) } as EventPlan);
    assert.equal(eventProgress(v, 5).short, "33%");
    assert.equal(eventProgress(v, 30).label, "מוכנות 33% · 1/3", "תאריך אירוע רחוק: לא באיחור");
  });

  await ok("מיזוג השיטס: שורות חדשות נוספות במקום, מה שנערך ברבר לא נדרס, שדה שלא נערך מתעדכן, נמחקה לא חוזרת, גאנט ידני באותו שם = בלי כפילות", () => {
    const it = (title: string, status: R["status"], extra: R = {}) => ({ title, status, ...extra });
    const a = mergeSheet([], [it("חוזה", "done"), it("טעימות", "todo", { due: "2027-03-10", note: "יין" }), it("הושבה", "todo", { couple: true })], "E");
    assert.equal(a.added, 3);
    assert.deepEqual(a.rows.map((r) => r.title), ["חוזה", "טעימות", "הושבה"]);
    assert.ok(a.rows[2].couple, "'ע״י הזוג' בשיטס = לזוג");
    // ברבר: שינוי תאריך + סטטוס בטעימות, מחיקת הושבה, גאנט ידני עם "צילומים"
    const edited = a.rows.map((r) => (r.title === "טעימות" ? { ...r, due: "2027-04-01", status: "doing" as const } : r.title === "הושבה" ? { ...r, deleted_at: "2026-12-15T09:00:00Z" } : r));
    edited.push({ id: "gr_m1", title: "צילומים", status: "todo", who: "הפקה" });
    const b = mergeSheet(edited, [it("חוזה", "done"), it("טעימות", "done", { due: "2027-03-15", note: "יין אדום" }), it("הושבה", "doing", { couple: true }), it("צילומים", "doing", { due: "2027-02-02" }), it("לינה", "na")], "E");
    const t = (x: string) => b.rows.find((r) => r.title === x)!;
    assert.deepEqual([t("טעימות").due, t("טעימות").status, t("טעימות").note], ["2027-04-01", "doing", "יין אדום"], "רבר גוברת על תאריך וסטטוס; ההערה (לא נערכה) התעדכנה");
    assert.ok(t("הושבה").deleted_at, "נמחקה ברבר: נשארת מחוקה");
    assert.equal(b.rows.filter((r) => r.title === "צילומים").length, 1, "גאנט ידני באותו שם: בלי כפילות");
    assert.deepEqual([t("צילומים").id, t("צילומים").due, t("צילומים").status, t("צילומים").who], ["gr_m1", "2027-02-02", "doing", "הפקה"], "השיטס רק ממלא ריק ומקדם סטטוס");
    assert.equal(t("לינה").status, "na");
    const c = mergeSheet(b.rows, [it("חוזה", "done"), it("טעימות", "done", { due: "2027-03-15", note: "יין אדום" }), it("הושבה", "doing", { couple: true }), it("צילומים", "doing", { due: "2027-02-02" }), it("לינה", "na")], "E");
    assert.equal(c.changed, false, "שוב בלי שינוי בשיטס: כלום לא משתנה");
    // שם שונה בשיטס (אותו מקום): אותה שורה, לא חדשה
    const d = mergeSheet(c.rows, [it("חוזה חתום", "done"), it("טעימות", "done", { due: "2027-03-15", note: "יין אדום" }), it("הושבה", "doing", { couple: true }), it("צילומים", "doing", { due: "2027-02-02" }), it("לינה", "na")], "E");
    assert.equal(d.added, 0);
    assert.equal(d.rows[0].title, "חוזה חתום");
  });

  await ok("דף הזוג: רק 'לזוג', בלי נמחקו / כותרות / 'לא רלוונטי', תאריך יחסי מחושב; בלי הערות / ע״י / קישורים. Next = Code.gs", () => {
    const rows = JSON.stringify([
      { id: "1", title: "הושבה", status: "doing", offset: 2, couple: true, note: "CANARY-NOTE", who: "CANARY-WHO" },
      { id: "2", title: "CANARY-STAFF", status: "todo" },
      { id: "3", title: "CANARY-DEL", status: "todo", couple: true, deleted_at: "x" },
      { id: "4", title: "CANARY-NA", status: "na", couple: true },
      { id: "5", kind: "section", title: "CANARY-SEC", status: "none", couple: true },
      { id: "6", title: "תיק אישי", status: "done", couple: true, dueText: "יום לפני" },
      { id: "7", title: "CANARY-STR", status: "todo", couple: "true" },
    ]);
    const want = [{ title: "הושבה", status: "doing", due: "2027-02-27" }, { title: "תיק אישי", status: "done", dueText: "יום לפני" }];
    assert.deepEqual(coupleRows(undefined, rows, "2027-03-01"), want);
    assert.deepEqual(gs("clientGantt_", undefined, rows, "2027-03-01"), want);
    const lead = { id: "E", name: "זוג", status: "won", event_type: "חתונה", event_date: "2027-03-01" } as Lead;
    const settings = [{ id: "main", business_name: "עסק" }];
    const plan = { id: "E", portal_sections: JSON.stringify({ tasks: true }), gantt_rows: rows, gantt: JSON.stringify({ at: "x", url: "https://docs.google.com/spreadsheets/d/CANARY-URL", items: [{ title: "CANARY-OLD", status: "todo", couple: true }] }) } as EventPlan;
    const a = J(clientView({ lead, plan, db: { payments: [], docs: [], settings, members: [] } as unknown as DB }));
    const b = gs<R>("clientView_", lead, plan, [], [], settings, [], []);
    assert.deepEqual(b, a, "Code.gs = portal.ts");
    assert.deepEqual(a.tasks.gantt, want);
    assert.ok(!JSON.stringify(a).includes("CANARY"), "דלף: " + JSON.stringify(a));
    // בלי גאנט ברבר: כמו קודם, מהעותק של השיטס
    assert.deepEqual(clientGantt(plan.gantt), [{ title: "CANARY-OLD", status: "todo" }]);
    assert.deepEqual(gs("clientGantt_", plan.gantt), [{ title: "CANARY-OLD", status: "todo" }]);
  });

  await ok("לפני שיש גאנט ברבר: השורות מהעותק של השיטס (אותם מזהים כמו בסנכרון); סוג השגיאה מהטקסט השמור", () => {
    const gantt = JSON.stringify({ at: "x", items: [{ title: "חוזה", status: "done" }, { title: "הושבה", status: "todo", couple: true }] });
    const a = eventRows({ gantt }, "E");
    assert.equal(a.fromRever, false);
    assert.deepEqual(a.rows.map((r) => r.id), mergeSheet([], [{ title: "חוזה", status: "done" }, { title: "הושבה", status: "todo", couple: true }], "E").rows.map((r) => r.id));
    assert.equal(ganttErrorKind({ error: GANTT_ERRORS.not_found }), "not_found");
    assert.equal(ganttErrorKind({ error: GANTT_ERRORS.no_tab }), "no_tab");
    assert.equal(ganttErrorKind({ error: "קובץ הגנט מהדרייב לא נמצא (הקישור שגוי או שהקובץ נמחק)" }), "not_found");
    assert.equal(ganttErrorKind({ error: "x", code: "no_access" }), "no_access");
  });

  /* ───────── קישור שהצוות הדביק לא נדרס ───────── */
  await ok("קישור לתיק אירוע שהצוות הדביק: סנכרון הלידים מהגיליון וגיליון האירועים הסגורים לא דורסים אותו", () => {
    const OLD = "https://docs.google.com/spreadsheets/d/1OldDeletedFile000000000000/edit";
    const NEW = "https://docs.google.com/spreadsheets/d/1NewCorrectFile00000000000/edit";
    const row = { tab: "q" as const, tabName: "q", row: 2, data: { name: "דנה ויוסי", phone: "0501234567", event_file_url: OLD } };
    // יש "פעם קודמת" (הקישור הישן מהגיליון) והצוות הדביק חדש
    const lead = { id: "L1", updated_by: "ארד", event_file_url: NEW, sheet_seen: { event_file_url: OLD } };
    const r1 = planSheetSync(new Map([["L1", [row]]]) as never, new Map([["L1", lead]]), []);
    assert.ok(!r1.updates.some((u) => "event_file_url" in u.set), JSON.stringify(r1.updates));
    // אין "פעם קודמת", הליד נערך ע"י עובד (ויש לו היסטוריה מעובד)
    const r2 = planSheetSync(new Map([["L1", [row]]]) as never, new Map([["L1", { ...lead, sheet_seen: {} }]]), [], [], new Set(["L1"]));
    assert.ok(!r2.updates.some((u) => "event_file_url" in u.set), JSON.stringify(r2.updates));
    // גיליון האירועים הסגורים: ליד קיים = רק שדות ריקים
    const ROWS = [["שם", "טלפון", "תאריך חתונה", "לינק לתיק אירוע"], ["דנה ויוסי", "0501234567", "01/06/2027", OLD]];
    const p = planClosedEvents(ROWS, detectMapping(ROWS), [{ id: "L1", name: "דנה ויוסי", phone: "0501234567", status: "won", event_date: "2027-06-01", event_file_url: NEW }], [], { admin: true });
    const r = p.rows.find((x) => x.lead_id === "L1");
    assert.ok(r && r.values.event_file_url === undefined, JSON.stringify(r));
  });

  /* ───────── Postgres אמיתי + Google מדומה ───────── */
  const pg = await freshPg();
  const G = makeGoogleMock();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e: unknown) => process.env.DBG && console.error("LOG", e) } as never);
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const FILE = "1SyntheticGanttRowsFile000000000000001";
  const SHEET = (rows: string[][]) => G.setSheet(FILE, { "גאנט": [["משימה", "סטטוס", "תאריך יעד", "ע״י", "הערות"], ...rows] });
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "leads", row: { id: "E1", name: "זוג E1", phone: "0530000001", event_type: "חתונה", source: "x", created_at: "2026-01-01T00:00:00Z", status: "won", event_date: "2030-06-01", event_file_url: `https://docs.google.com/spreadsheets/d/${FILE}/edit` } })).ok);
  const st = new URL((await gpost({ action: "gcal_connect", token: gal })).url).searchParams.get("state")!;
  await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: st }), { method: "GET" }));
  const plan = async () => (await q(`select * from event_plans where id = 'E1'`))[0];
  const rowsNow = async () => cleanRows((await plan()).gantt_rows)!;
  const refresh = async () => {
    const r = await gpost({ action: "gantt_refresh", token: arad, id: "E1" });
    assert.ok(r.ok && !r.gantt.error, JSON.stringify(r));
  };
  const tasksBefore = (await q(`select count(*)::int c from tasks where lead_id = 'E1'`))[0].c;

  await ok("pg: 'קריאה מהשיטס' ממלאת את הגאנט ברבר (gantt_rows) ולא יוצרת משימות צוות", async () => {
    SHEET([["חוזה", "הושלמה", "01/01/2027", "הפקה", ""], ["טעימות", "לא התחילה", "10/03/2030", "", "להביא יין"], ["הושבה", "לא התחילה", "20/05/2030", "הזוג", ""], ["לינה", "לא רלוונטי", "", "", ""]]);
    await refresh();
    const rows = await rowsNow();
    assert.deepEqual(rows.map((r) => [r.title, r.status]), [["חוזה", "done"], ["טעימות", "todo"], ["הושבה", "todo"], ["לינה", "na"]]);
    assert.equal(rows.find((r) => r.title === "הושבה")!.couple, true);
    assert.equal((await q(`select count(*)::int c from tasks where lead_id = 'E1'`))[0].c, tasksBefore, "בלי משימות צוות מהגאנט");
    const rev = (await plan()).row_rev;
    await refresh();
    assert.equal((await plan()).row_rev, rev, "שוב בלי שינוי: בלי גרסה חדשה");
  });

  await ok("pg: עריכה ברבר (שמירה רגילה + שמירה לפי שורה) גוברת על השיטס; שורה חדשה בשיטס נוספת; נמחקה לא חוזרת", async () => {
    const p0 = await plan();
    const rows = cleanRows(p0.gantt_rows)!;
    const edit = rows.map((r) => (r.title === "טעימות" ? { ...r, due: "2030-04-01", who: "ארד" } : r.title === "לינה" ? { ...r, deleted_at: "2026-12-15T10:00:00.000Z" } : r));
    const u = await post({ action: "upsert", token: arad, table: "event_plans", row: { ...p0, gantt_rows: JSON.stringify(edit) }, base: p0 });
    assert.ok(u.ok, JSON.stringify(u));
    // לפי שורה (rever_patch): "בעבודה" בחוזה
    const id = rows.find((r) => r.title === "חוזה")!.id;
    const pt = await post({ action: "patch", token: arad, table: "event_plans", id: "E1", ops: [{ op: "set", col: "gantt_rows", id, fields: { status: "doing" }, was: { status: "done" } }] });
    assert.ok(pt.ok && pt.results.every((x: R) => x.status === "ok"), JSON.stringify(pt));
    SHEET([["חוזה", "הושלמה", "01/01/2027", "הפקה", ""], ["טעימות", "בעבודה", "15/03/2030", "", "להביא יין אדום"], ["הושבה", "לא התחילה", "20/05/2030", "הזוג", ""], ["לינה", "לא רלוונטי", "", "", ""], ["צילומים", "לא התחילה", "", "", ""]]);
    await refresh();
    const t = async (x: string) => (await rowsNow()).find((r) => r.title === x)!;
    assert.deepEqual([(await t("טעימות")).due, (await t("טעימות")).who], ["2030-04-01", "ארד"], "התאריך וע״י שנערכו ברבר נשארו");
    assert.equal((await t("טעימות")).status, "doing", "הסטטוס (לא נערך ברבר) התעדכן מהשיטס");
    assert.equal((await t("טעימות")).note, "להביא יין אדום");
    assert.equal((await t("חוזה")).status, "doing", "הסטטוס שנערך ברבר לא נדרס");
    assert.ok((await t("לינה")).deleted_at, "נמחקה ברבר ולא חזרה");
    assert.ok(await t("צילומים"));
    assert.equal((await q(`select count(*)::int c from tasks where lead_id = 'E1'`))[0].c, tasksBefore);
    assert.ok(G.sheetLog.length > 0 && G.sheetLog.every((x: R) => x.method === "GET"), "אף פעם לא כותבים לגוגל");
  });

  await ok("pg: דף הזוג מתעדכן מיד (בלי סנכרון): שורה שסומנה 'לזוג' ברבר מופיעה, עם הסטטוס הצבעוני", async () => {
    const p0 = await plan();
    const rows = cleanRows(p0.gantt_rows)!.map((r) => (r.title === "טעימות" ? { ...r, couple: true } : r));
    assert.ok((await post({ action: "upsert", token: gal, table: "event_plans", row: { ...p0, gantt_rows: JSON.stringify(rows), portal_sections: JSON.stringify({ tasks: true }), portal_enabled: true, portal_token: "tok-gantt-rows-xxxxxxxxxxxxxxx", portal_code: "135790", portal_code_ver: (Number(p0.portal_code_ver) || 0) + 1 }, base: p0 })).ok);
    const login = await post({ action: "portal_login", portal_token: "tok-gantt-rows-xxxxxxxxxxxxxxx", code: "135790" });
    assert.ok(login.session, JSON.stringify(login));
    const v = await post({ action: "portal_view", session: login.session });
    assert.deepEqual(v.view.tasks.gantt, [{ title: "טעימות", status: "doing", due: "2030-04-01" }, { title: "הושבה", status: "todo", due: "2030-05-20" }]);
  });

  await ok("parity: עמודת gantt_rows ב-Code.gs וב-code.ts, נשמרת לפי שורה (PATCH_COLS); מיגרציה 048 תוספת בלבד", () => {
    for (const src of [CODE, EDGE]) {
      assert.match(src, /\["gantt_rows", "גאנט האירוע \(ברבר\)"\]/);
      assert.match(src, /row\.gantt_rows = sanitizeGanttRows_\(row\.gantt_rows\)/);
    }
    const sql = readFileSync(new URL("../supabase/migrations/048_event_gantt_rows.sql", import.meta.url), "utf8");
    assert.ok(!/\bdrop\b|\bdelete\b|\bupdate\s+\w+\s+set\b/i.test(sql.replace(/--.*$/gm, "")), "מיגרציה: תוספת בלבד");
  });

  console.log(`\n✓ ${n} בדיקות גאנט האירוע`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
