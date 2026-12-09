/**
 * אירועים + משימות (P0): משימות של אירועים שעברו, "בהמשך" (מעל 30 יום), פריטי משימות מיומן Google, הצעת תאריך. נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { addDays, bucketOf, splitStale, timeGroups } from "../src/lib/taskBoard";
import { assigneeHint, calTodos, todoToTask } from "../src/lib/calTodos";
import { dateSuggestions } from "../src/lib/dateSuggest";
import type { CalendarItem, Lead, TeamTask } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const TODAY = "2026-12-09";
const T = (id: string, p: Partial<TeamTask> = {}): TeamTask => ({ id, title: id, status: "open", ...p });
const L = (id: string, event_date?: string, status: Lead["status"] = "won") => ({ id, event_date, status }) as Lead;

ok("אירוע שעבר לפני יותר מ-14 יום: המשימות הפתוחות שלו בקבוצה נפרדת; 14 יום בדיוק / שבוצעו / כלליות — ברשימה", () => {
  const leads = [L("old", addDays(TODAY, -15)), L("edge", addDays(TODAY, -14)), L("soon", addDays(TODAY, 10))];
  const tasks = [T("a", { lead_id: "old" }), T("b", { lead_id: "old", status: "done" }), T("c", { lead_id: "edge" }), T("d", { lead_id: "soon" }), T("e")];
  const { active, stale } = splitStale(tasks, leads, TODAY);
  assert.deepEqual(stale.map((t) => t.id), ["a"]);
  assert.deepEqual(active.map((t) => t.id), ["b", "c", "d", "e"]);
});
ok("לפי זמן: מעל 30 יום = 'בהמשך' (far, סגור); עד 30 יום ובלי תאריך = later", () => {
  assert.equal(bucketOf(T("x", { due: addDays(TODAY, 30) }), TODAY), "later");
  assert.equal(bucketOf(T("x", { due: addDays(TODAY, 31) }), TODAY), "far");
  assert.equal(bucketOf(T("x"), TODAY), "later");
  const g = timeGroups([T("f", { due: addDays(TODAY, 90) }), T("l", { due: addDays(TODAY, 8) })], TODAY);
  assert.deepEqual([g.far.map((t) => t.id), g.later.map((t) => t.id)], [["f"], ["l"]]);
});
const C = (id: string, p: Partial<CalendarItem> = {}): CalendarItem => ({ id, kind: "event", title: "להתקשר לאולם", start: "2026-12-09T08:00:00Z", source: "google", cat: "tasks", ...p });
ok("מהיומן: רק cat/kind 'tasks' מגוגל, היום או קודם, לא בוצע, בלי 'משימה: ', ובלי מה שכבר הפך למשימה", () => {
  const items = [
    C("today"),
    C("old", { start: "2026-12-01T08:00:00Z" }),
    C("future", { start: "2026-12-10T08:00:00Z" }),
    C("done", { done_at: "2026-12-09T09:00:00Z" }),
    C("ours", { title: "משימה: לשלוח לו״ז" }),
    C("system", { source: "system" }),
    C("meeting", { cat: "meeting", kind: "meeting" }),
    C("kindonly", { cat: undefined, kind: "tasks" as CalendarItem["kind"] }),
    C("linked"),
    // 23:30 שעון ישראל = עדיין היום (לא מחר ב-UTC)
    C("late-night", { start: "2026-12-09T21:30:00Z" }),
  ];
  const got = calTodos(items, [{ cal_item_id: "linked" }], TODAY).map((c) => c.id).sort();
  assert.deepEqual(got, ["kindonly", "late-night", "old", "today"].sort());
  assert.ok(!calTodos([C("x", { start: "2026-12-09T22:30:00Z" })], [], TODAY).length, "00:30 שעון ישראל = מחר");
});
ok("רמז לאחראי: שם פרטי של עובד פעיל כמילה שלמה (גם 'לגל'), לא חלק ממילה, לא שני שמות", () => {
  const members = [{ id: "m-gal", name: "גל כהן", active: true }, { id: "m-liel", name: "ליאל", active: true }, { id: "m-x", name: "דן", active: false }];
  assert.equal(assigneeHint("לשלוח לגל את הלו״ז", members), "m-gal");
  assert.equal(assigneeHint("גלגלים לאולם", members), undefined);
  assert.equal(assigneeHint("גל וליאל: פגישה", members), undefined);
  assert.equal(assigneeHint("להזכיר לדן", members), undefined, "עובד לא פעיל");
});
ok("להפוך למשימת צוות: משימה מקושרת (cal_item_id), תאריך היום בישראל, אחראי לפי הרמז או אני", () => {
  const t = todoToTask(C("c1", { title: "לשלוח לגל הצעה", description: "פרטים", lead_id: "L1" }), [{ id: "m-gal", name: "גל", active: true }], { id: "tk1", meId: "m-liel", now: "2026-12-09T10:00:00Z" });
  assert.deepEqual(t, { id: "tk1", title: "לשלוח לגל הצעה", status: "open", due: "2026-12-09", assignee: "m-gal", created_by: "m-liel", created_at: "2026-12-09T10:00:00Z", cal_item_id: "c1", lead_id: "L1", notes: "פרטים" });
  assert.equal(todoToTask(C("c2"), [], { id: "tk2", meId: "m-liel", now: "x" }).assignee, "m-liel");
});
const now = new Date("2026-12-09T10:00:00Z");
ok("הצעת תאריך: 'תאריך מועדף' ברמת יום; חודש / עונה = לא מציעים; עבר = לא", () => {
  assert.deepEqual(dateSuggestions({ name: "נועה ועידו", preferred_date: "14.3.27" }, [], now).map((s) => s.date), ["2027-03-14"]);
  assert.equal(dateSuggestions({ name: "נועה ועידו", preferred_date: "מרץ 2027" }, [], now).length, 0);
  assert.equal(dateSuggestions({ name: "נועה ועידו", preferred_date: "1.1.26" }, [], now).length, 0);
  assert.equal(dateSuggestions({ name: "נועה ועידו", preferred_date: "14.3.27", event_date: "2027-03-14" }, [], now).length, 0, "יש כבר תאריך");
});
ok("הצעת תאריך מגוגל: חתונה ידנית עם שם תואם; שם אחר / לא אירוע — לא", () => {
  const cal = [
    { source: "google" as const, kind: "event" as const, title: "אירוע נועה ועידו", start: "2027-05-20T16:00:00Z" },
    { source: "google" as const, kind: "event" as const, title: "אירוע דנה ויובל", start: "2027-06-01T16:00:00Z" },
    { source: "google" as const, kind: "meeting" as const, title: "פגישה נועה ועידו", start: "2027-01-01T16:00:00Z" },
  ];
  const s = dateSuggestions({ name: "נועה ועידו" }, cal, now);
  assert.deepEqual(s.map((x) => [x.date, x.source]), [["2027-05-20", "google"]]);
});
console.log(`\nכל ${n} הבדיקות עברו`);
