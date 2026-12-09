/**
 * פריטי "משימות" מיומן Google (המשימות של ליאל ביומן) בתוך "משימות שוטפות": קבוצה לקריאה בלבד.
 * כלל: (cat || kind) === "tasks", מגוגל, היום (שעון ישראל) או קודם ועוד לא בוצעו, בלי כותרות "משימה: …" (אלה משימות הצוות שכבר ביומן).
 * ✓ = cal_done (רק ברבר). "להפוך למשימת צוות" יוצר משימה מקושרת (cal_item_id), והפריט לא מוצג שוב (נשאר ביומן).
 */
import type { CalendarItem, Member, TeamTask } from "./types";

export const ilDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(iso));

export function calTodos(items: CalendarItem[], tasks: Pick<TeamTask, "cal_item_id">[], today: string): CalendarItem[] {
  const linked = new Set(tasks.map((t) => t.cal_item_id).filter(Boolean));
  return items
    .filter((c) => (c.cat || c.kind) === "tasks" && c.source === "google" && !c.done_at && !/^\s*משימה:\s/.test(c.title ?? "") && !linked.has(c.id) && !!c.start && ilDay(c.start) <= today)
    .sort((a, b) => b.start.localeCompare(a.start)); // החדשים קודם (היום, אחר כך מה שנשאר מאתמול וקודם)
}

/** רמז בלבד: שם פרטי של עובד פעיל כמילה שלמה בכותרת ("לשלוח לגל את…") */
export function assigneeHint(title: string, members: Pick<Member, "id" | "name" | "active">[]): string | undefined {
  const words = new Set(String(title ?? "").split(/[^\p{L}\p{N}]+/u).map((w) => w.replace(/^[לוב](?=\p{L}{2,})/u, "")).filter(Boolean));
  const hit = members.filter((m) => m.active !== false && words.has(String(m.name ?? "").trim().split(/\s+/)[0]));
  return hit.length === 1 ? hit[0].id : undefined;
}

/** משימת צוות מקושרת לפריט ביומן */
export function todoToTask(c: CalendarItem, members: Pick<Member, "id" | "name" | "active">[], o: { id: string; meId?: string; now: string }): TeamTask {
  return {
    id: o.id,
    title: c.title.trim().slice(0, 200),
    status: "open",
    due: ilDay(c.start),
    assignee: assigneeHint(c.title, members) ?? o.meId,
    created_by: o.meId,
    created_at: o.now,
    cal_item_id: c.id,
    ...(c.lead_id ? { lead_id: c.lead_id } : {}),
    ...(c.description ? { notes: c.description.slice(0, 1000) } : {}),
  };
}
