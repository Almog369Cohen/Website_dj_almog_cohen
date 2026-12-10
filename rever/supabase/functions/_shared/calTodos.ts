/**
 * פריטי "משימות" מיומן Google (המשימות של ליאל ביומן) בתוך "משימות שוטפות": קבוצה לקריאה בלבד.
 * כלל: (cat || kind) === "tasks", מגוגל, היום (שעון ישראל) או קודם ועוד לא בוצעו, בלי כותרות "משימה: …" (אלה משימות הצוות שכבר ביומן).
 * ✓ = cal_done (רק ברבר). "להפוך למשימת צוות" יוצר משימה מקושרת (cal_item_id), והפריט לא מוצג שוב (נשאר ביומן).
 */
import { MEETING_CATS, TASKS_CAT } from "./calCats.ts";

type CalendarItem = { id: string; title: string; start: string; cat?: string; kind?: string; source?: string; done_at?: string | null; lead_id?: string | null; description?: string | null; created_at?: string | null };
type Member = { id: string; name: string; active?: boolean };
type TeamTask = { id: string; title: string; status: "open" | "done"; due?: string; assignee?: string; created_by?: string; created_at?: string; cal_item_id?: string; lead_id?: string; notes?: string };

export const ilDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(iso));

export function calTodos<T extends CalendarItem>(items: T[], tasks: Pick<TeamTask, "cal_item_id">[], today: string): T[] {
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

/**
 * המרה אוטומטית בסנכרון (rever-gcal): פריט ביומן שהוא משימה / פולואפ → משימת צוות כללית (todoToTask, מקושרת cal_item_id).
 * רק פריטים שנוצרו אצלנו אחרי since (created_at של השורה; בלי created_at = לא ממירים). קטגוריית משימות / פולואפ,
 * או כותרת / שם קטגוריה עם "פולואפ" / "משימה". לא: פגישות (קטגוריות פגישה), ימי אירוע, מה שבוצע,
 * "משימה: …" (משימות הצוות שכבר ביומן), ומה שכבר מקושר למשימה.
 */
const FU_WORD = /(^|[\s:·\-–(])(פולואפ|פולו\s?אפ|משימה|משימות)(?=$|[\s:·\-–)])/;
export function autoTaskCandidates<T extends CalendarItem>(items: T[], linked: Set<string>, since: number, catLabel: (id: string) => string = () => ""): T[] {
  return items.filter((c) => {
    const t = Date.parse(String(c.created_at ?? ""));
    if (!Number.isFinite(since) || !Number.isFinite(t) || t <= since) return false;
    if (c.done_at || c.kind === "event" || linked.has(c.id) || !String(c.title ?? "").trim()) return false;
    if (/^\s*משימה\s*:/.test(c.title)) return false;
    // קטגוריה מפורשת בלבד (פריט מגוגל בלי קטגוריה הוא kind=meeting כברירת מחדל: הכותרת קובעת)
    const cat = c.cat || (c.kind === "followup" ? "followup" : "");
    if (MEETING_CATS.includes(cat)) return false;
    return cat === TASKS_CAT || cat === "followup" || FU_WORD.test(c.title) || FU_WORD.test(catLabel(cat));
  });
}
