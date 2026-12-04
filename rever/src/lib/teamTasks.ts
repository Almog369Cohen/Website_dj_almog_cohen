import type { TeamTask } from "./types";

/** משימות צוות: פתוחות קודם, לפי תאריך יעד (בלי תאריך בסוף), ואז שבוצעו */
export function sortTasks(list: TeamTask[]) {
  const key = (t: TeamTask) => (t.status === "done" ? "2" : "1") + (t.due ?? "9999-99-99") + (t.created_at ?? "");
  return [...list].sort((a, b) => key(a).localeCompare(key(b)));
}
export const taskLate = (t: TeamTask, today: string) => t.status !== "done" && !!t.due && t.due < today;
/** "שלי" = משויכות אליי. "של כולם" = הכל */
export const scopeTasks = (list: TeamTask[], scope: "mine" | "all", meId?: string) => (scope === "all" ? list : list.filter((t) => t.assignee === meId));
