// משימות צוות: סדר, איחור, "שלי"/"של כולם"
import assert from "node:assert/strict";
import { eventTeamTasks, ganttDup, scopeTasks, sortTasks, taskLate } from "../src/lib/teamTasks";
import type { TeamTask } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const T = (id: string, p: Partial<TeamTask> = {}): TeamTask => ({ id, title: id, status: "open", ...p });

ok("סדר: פתוחות לפי תאריך יעד (בלי תאריך בסוף), ואז שבוצעו", () => {
  const list = [T("a"), T("b", { due: "2026-12-10" }), T("c", { status: "done", due: "2026-01-01" }), T("d", { due: "2026-12-01" })];
  assert.deepEqual(sortTasks(list).map((t) => t.id), ["d", "b", "a", "c"]);
});
ok("איחור: רק פתוחה עם תאריך שעבר", () => {
  assert.deepEqual([T("a", { due: "2026-12-01" }), T("b", { due: "2026-12-01", status: "done" }), T("c"), T("d", { due: "2026-12-09" })].map((t) => taskLate(t, "2026-12-04")), [true, false, false, false]);
});
ok("שלי / של כולם", () => {
  const list = [T("a", { assignee: "gal" }), T("b", { assignee: "arad" }), T("c")];
  assert.deepEqual(scopeTasks(list, "mine", "arad").map((t) => t.id), ["b"]);
  assert.equal(scopeTasks(list, "all", "arad").length, 3);
});
ok("כרטיס אירוע (ארד 15.12): בלי משימות מהתבנית / מהגאנט הישן ובלי ארכיון; שאר המשימות של האירוע נשארות", () => {
  const list = [T("tk_1", { lead_id: "L" }), T("tpl:L:g01", { lead_id: "L", template_id: "g01" }), T("gantt:L:x", { lead_id: "L" }), T("tk_2", { lead_id: "L", archived_at: "2026-12-15" }), T("tk_3", { lead_id: "M" })];
  assert.deepEqual(eventTeamTasks(list, "L").map((t) => t.id), ["tk_1"]);
  assert.deepEqual(list.filter(ganttDup).map((t) => t.id), ["tpl:L:g01", "gantt:L:x"]);
});
ok("שורות גאנט מייבוא תיקי האירוע (gt_) מוסתרות בכרטיס; משימה ידנית נשארת", () => {
  const list = [T("gt_abc123", { lead_id: "L" }), T("tpl:L:g02", { lead_id: "L", template_id: "g02" }), T("b6f1c2d0-1111-4222-8333-944455556666", { lead_id: "L" }), T("tk_free")];
  assert.deepEqual(eventTeamTasks(list, "L").map((t) => t.id), ["b6f1c2d0-1111-4222-8333-944455556666"]);
  assert.deepEqual(list.filter(ganttDup).map((t) => t.id), ["gt_abc123", "tpl:L:g02"]);
});
console.log(`כל ${n} בדיקות משימות הצוות עברו`);
