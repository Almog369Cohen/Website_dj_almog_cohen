import type { TeamTask } from "./types";

/** משימות צוות: פתוחות קודם, לפי תאריך יעד (בלי תאריך בסוף), ואז שבוצעו */
export function sortTasks(list: TeamTask[]) {
  const key = (t: TeamTask) => (t.status === "done" ? "2" : "1") + (t.due ?? "9999-99-99") + (t.due_time ?? "99:99") + (t.created_at ?? "");
  return [...list].sort((a, b) => key(a).localeCompare(key(b)));
}
export const taskLate = (t: TeamTask, today: string) => t.status !== "done" && !!t.due && t.due < today;
/** "שלי" = משויכות אליי. "של כולם" = הכל */
export const scopeTasks = (list: TeamTask[], scope: "mine" | "all", meId?: string) => (scope === "all" ? list : list.filter((t) => t.assignee === meId));

/**
 * משימה שהיא בעצם שורה בגאנט (ארד, 15.12: "עדיין כתוב שם משימות של הגנט"): נוצרה מתבנית האירוע (template_id)
 * מסנכרון גאנט ישן (id "gantt:"), או מייבוא תיקי האירוע (id "gt_", 196 פתוחות שפוספסו ב-f45224e0).
 * בכרטיס האירוע מוסתרות מ"משימות צוות" כי הן כבר ב"גאנט האירוע" (זה מה שארד ביקש).
 * לא נמחקות: נשארות ביומן, ב"שלי" ובלוח המשימות, ואפשר להציג אותן בכרטיס בלחיצה.
 */
export const ganttDup = (t: Pick<TeamTask, "id" | "template_id">) => !!t.template_id || t.id.startsWith("gantt:") || t.id.startsWith("gt_");
/** משימות הצוות של אירוע, כפי שמוצגות בכרטיס: בלי כפילויות של הגאנט ובלי ארכיון */
export const eventTeamTasks = (list: TeamTask[], leadId: string) => list.filter((t) => t.lead_id === leadId && !t.archived_at && !ganttDup(t));
