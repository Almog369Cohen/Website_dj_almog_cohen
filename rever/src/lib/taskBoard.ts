import type { Lead, Member, Settings, TaskStage, TaskView, TeamTask } from "./types";

/**
 * "✅ משימות שוטפות": כל המשימות של הצוות בחמש תצוגות. כאן רק לוגיקה (בלי React), כדי שתיבדק ביחידה.
 * - משימות גאנט לכל אירוע (מהתבנית, template_id) + משימות כלליות שהצוות מוסיף (בלי lead_id = "🗂️ כללי").
 * - שלב בקנבן: stage כשהמשימה פתוחה, "הושלם" = status done (מקור אחד, כמו בכרטיס האירוע ובצ'קליסט).
 * - משימות הזוג (who = couple): מוסתרות, מופיעות רק עם המסנן "זוג". את התוכן שלהן עורך רק מנהל (נאכף בשרת).
 * - בלי שום סכום / עלות.
 */

/** חייב להתאים ל-TASK_VIEWS ב-Code.gs ולמיגרציה 025 */
export const TASK_VIEWS: { id: TaskView; label: string; short: string; icon: string }[] = [
  { id: "list", label: "רשימה לפי זמן", short: "לפי זמן", icon: "🕒" },
  { id: "kanban", label: "לוח לפי שלב", short: "לפי שלב", icon: "🗂️" },
  { id: "event", label: "לפי אירוע", short: "לפי אירוע", icon: "💍" },
  { id: "person", label: "לפי אדם", short: "לפי אדם", icon: "👥" },
  { id: "day", label: "היום שלי", short: "היום שלי", icon: "☀️" },
];
export const isTaskView = (v: unknown): v is TaskView => TASK_VIEWS.some((x) => x.id === v);

/** איזו תצוגה לפתוח: מה שהעובד בחר → ברירת המחדל של הצוות → "היום שלי" בטלפון / "רשימה לפי זמן" במחשב */
export function resolveView(me: Pick<Member, "task_view"> | undefined, settings: Pick<Settings, "task_view"> | undefined, mobile: boolean): TaskView {
  if (isTaskView(me?.task_view)) return me!.task_view!;
  if (isTaskView(settings?.task_view)) return settings!.task_view!;
  return mobile ? "day" : "list";
}

// ───── קנבן ─────
export type Column = TaskStage | "done";
export const COLUMNS: { id: Column; label: string }[] = [
  { id: "todo", label: "לעשות" },
  { id: "doing", label: "בטיפול" },
  { id: "waiting", label: "מחכה למישהו" },
  { id: "done", label: "הושלם" },
];
const STAGES: TaskStage[] = ["todo", "doing", "waiting"];
export const columnOf = (t: TeamTask): Column => (t.status === "done" ? "done" : STAGES.includes(t.stage as TaskStage) ? (t.stage as TaskStage) : "todo");
/** גרירה לעמודה: "הושלם" = בוצע (השלב נשאר, כדי שאם יחזירו ידעו מאיפה), כל עמודה אחרת = פתוחה בשלב הזה */
export function moveToColumn(t: TeamTask, col: Column): TeamTask {
  if (col === "done") return { ...t, status: "done" };
  return { ...t, status: "open", stage: col };
}
export const toggleDone = (t: TeamTask): TeamTask => ({ ...t, status: t.status === "done" ? "open" : "done" });
/** גרירה בין אנשים: מחליפה אחראי (undefined = ללא אחראי) */
export const assignTo = (t: TeamTask, memberId: string | undefined): TeamTask => ({ ...t, assignee: memberId || undefined });

// ───── תאריכים (YYYY-MM-DD, בלי אזורי זמן) ─────
export const addDays = (ymd: string, n: number) => {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10) + n));
  return d.toISOString().slice(0, 10);
};
/** ראשון של השבוע (בישראל השבוע מתחיל ביום ראשון) */
export const weekStart = (ymd: string) => addDays(ymd, -new Date(ymd + "T00:00:00Z").getUTCDay());

/** משימות הזוג מוסתרות עד שמדליקים את המסנן "זוג" */
export const withCouple = (list: TeamTask[], couple: boolean) => (couple ? list : list.filter((t) => t.who !== "couple"));

const byDue = (a: TeamTask, b: TeamTask) => (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99") || (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.title.localeCompare(b.title, "he");
export const sortByDue = (list: TeamTask[]) => [...list].sort(byDue);

// ───── רשימה לפי זמן ─────
export type Bucket = "overdue" | "today" | "week" | "later" | "far";
export const BUCKETS: { id: Bucket; label: string }[] = [
  { id: "overdue", label: "באיחור" },
  { id: "today", label: "היום" },
  { id: "week", label: "השבוע" },
  { id: "later", label: "עד חודש · בלי תאריך" },
  { id: "far", label: "בהמשך" }, // מעל 30 יום: סגור כברירת מחדל (מאות משימות תבנית לאירועים רחוקים)
];
export const FAR_DAYS = 30;
/** באיחור / היום / 6 הימים הבאים / עד 30 יום (וגם בלי תאריך) / בהמשך (מעל 30 יום) */
export function bucketOf(t: TeamTask, today: string): Bucket {
  if (!t.due) return "later";
  if (t.due < today) return "overdue";
  if (t.due === today) return "today";
  if (t.due <= addDays(today, 6)) return "week";
  return t.due <= addDays(today, FAR_DAYS) ? "later" : "far";
}

/** אירוע שעבר לפני יותר מ-14 יום: המשימות הפתוחות שלו לא ממלאות את הרשימות (קבוצה סגורה + "לסגור את כולן") */
export const STALE_DAYS = 14;
export function splitStale<T extends Pick<TeamTask, "lead_id" | "status">>(tasks: T[], leads: Pick<Lead, "id" | "event_date" | "status">[], today: string): { active: T[]; stale: T[] } {
  const cut = addDays(today, -STALE_DAYS);
  const past = new Set(leads.filter((l) => l.status === "won" && l.event_date && l.event_date.slice(0, 10) < cut).map((l) => l.id));
  const active: T[] = [], stale: T[] = [];
  for (const t of tasks) (t.status !== "done" && t.lead_id && past.has(t.lead_id) ? stale : active).push(t);
  return { active, stale };
}
export const isLate = (t: TeamTask, today: string) => t.status !== "done" && !!t.due && t.due < today;
/** רק פתוחות, ממוינות לפי תאריך יעד (בלי תאריך בסוף "בהמשך") */
export function timeGroups(list: TeamTask[], today: string): Record<Bucket, TeamTask[]> {
  const out: Record<Bucket, TeamTask[]> = { overdue: [], today: [], week: [], later: [], far: [] };
  for (const t of sortByDue(list)) if (t.status !== "done") out[bucketOf(t, today)].push(t);
  return out;
}

// ───── לפי אירוע ─────
export interface EventGroup {
  lead: Lead;
  tasks: TeamTask[];
  done: number;
  total: number;
  /** אחוז שבוצע (0-100, מעוגל) */
  pct: number;
}
export const progress = (list: TeamTask[]) => {
  const done = list.filter((t) => t.status === "done").length;
  return { done, total: list.length, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
};
/**
 * אקורדיון לכל אירוע: הקרוב ביותר ראשון (אירועים שעוד לא היו לפי תאריך, אחריהם בלי תאריך, ובסוף שעברו - האחרון ראשון).
 * משימה בלי אירוע (או שהאירוע כבר לא ברשימה, למשל בארכיון): "משימות כלליות"
 */
export function eventGroups(list: TeamTask[], leads: Lead[], today: string): { events: EventGroup[]; general: TeamTask[] } {
  const byId = new Map(leads.map((l) => [l.id, l]));
  const groups = new Map<string, TeamTask[]>();
  const general: TeamTask[] = [];
  for (const t of list) {
    if (t.lead_id && byId.has(t.lead_id)) (groups.get(t.lead_id) ?? groups.set(t.lead_id, []).get(t.lead_id)!).push(t);
    else general.push(t);
  }
  const rank = (l: Lead) => (!l.event_date ? 1 : l.event_date >= today ? 0 : 2);
  const events = [...groups.entries()]
    .map(([id, ts]) => ({ lead: byId.get(id)!, tasks: sortByDue(ts), ...progress(ts) }))
    .sort((a, b) => {
      const ra = rank(a.lead), rb = rank(b.lead);
      if (ra !== rb) return ra - rb;
      if (ra === 0) return a.lead.event_date!.localeCompare(b.lead.event_date!);
      if (ra === 2) return b.lead.event_date!.localeCompare(a.lead.event_date!);
      return a.lead.name.localeCompare(b.lead.name, "he");
    });
  return { events, general: sortByDue(general) };
}

// ───── לפי אדם ─────
export interface PersonColumn {
  id: string | null;
  name: string;
  tasks: TeamTask[];
}
/** עמודה לכל עובד פעיל (+ עובד לא פעיל שעדיין יש לו משימות פתוחות), ובסוף "ללא אחראי". רק פתוחות */
export function personColumns(list: TeamTask[], members: Member[]): PersonColumn[] {
  const open = sortByDue(list.filter((t) => t.status !== "done"));
  const known = new Set(members.map((m) => m.id));
  const cols: PersonColumn[] = members
    .filter((m) => m.active || open.some((t) => t.assignee === m.id))
    .map((m) => ({ id: m.id, name: m.name, tasks: open.filter((t) => t.assignee === m.id) }));
  cols.push({ id: null, name: "ללא אחראי", tasks: open.filter((t) => !t.assignee || !known.has(t.assignee)) });
  return cols;
}

// ───── היום שלי ─────
export type DayFilter = "mine" | "team" | "event" | "late";
export const DAY_FILTERS: { id: DayFilter; label: string }[] = [
  { id: "mine", label: "שלי" },
  { id: "team", label: "כל הצוות" },
  { id: "event", label: "לפי אירוע" },
  { id: "late", label: "רק באיחור" },
];
export function dayFilter(list: TeamTask[], f: DayFilter, meId: string | undefined, today: string, leadId?: string) {
  if (f === "mine") return list.filter((t) => t.assignee === meId);
  if (f === "late") return list.filter((t) => isLate(t, today));
  if (f === "event") return leadId ? list.filter((t) => (leadId === "general" ? !t.lead_id : t.lead_id === leadId)) : list;
  return list;
}
/** המספרים למעלה: באיחור / היום / השבוע (7 הימים הקרובים, כולל היום) / הושלמו השבוע (מיום ראשון) */
export function dayStats(list: TeamTask[], today: string) {
  const open = list.filter((t) => t.status !== "done");
  const ws = weekStart(today), end = addDays(today, 6);
  return {
    overdue: open.filter((t) => t.due && t.due < today).length,
    today: open.filter((t) => t.due === today).length,
    week: open.filter((t) => t.due && t.due >= today && t.due <= end).length,
    doneWeek: list.filter((t) => t.status === "done" && !!t.done_at && localYmd(t.done_at) >= ws).length,
  };
}
const localYmd = (iso: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** פס של 7 ימים מהיום: כמה משימות פתוחות לכל יום (נקודות), והיום מסומן אם יש באיחור */
export function weekStrip(list: TeamTask[], today: string) {
  const open = list.filter((t) => t.status !== "done");
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i);
    return { date, count: open.filter((t) => t.due === date).length, late: i === 0 && open.some((t) => t.due && t.due < today) };
  });
}

// ───── הוספה מהירה ─────
export type When = "none" | "today" | "tomorrow" | "week";
export const WHENS: { id: When; label: string }[] = [
  { id: "today", label: "היום" },
  { id: "tomorrow", label: "מחר" },
  { id: "week", label: "בעוד שבוע" },
  { id: "none", label: "בלי תאריך" },
];
export const dueOf = (when: When | string, today: string): string | undefined =>
  when === "today" ? today : when === "tomorrow" ? addDays(today, 1) : when === "week" ? addDays(today, 7) : /^\d{4}-\d{2}-\d{2}$/.test(when) ? when : undefined;
/** בלי אירוע = משימה כללית. מי יצר: השרת קובע (כאן רק לתצוגה עד שהשמירה חוזרת) */
export function quickTask(input: { title: string; leadId?: string; assignee?: string; when: When | string }, ctx: { id: string; meId?: string; today: string; now: string }): TeamTask | null {
  const title = input.title.trim().replace(/\s+/g, " ").slice(0, 200);
  if (!title) return null;
  return {
    id: ctx.id,
    title,
    status: "open",
    stage: "todo",
    lead_id: input.leadId || undefined,
    assignee: input.assignee || undefined,
    due: dueOf(input.when, ctx.today),
    created_by: ctx.meId,
    created_at: ctx.now,
  };
}

/** מי רשאי לערוך את התוכן (כותרת / הערה / תאריך / אירוע): משימה של הזוג = מנהל בלבד (גם בשרת) */
/** משימת זוג מהתבנית: רק מנהל עורך את התוכן (חייב להתאים ל-COUPLE_LOCKED ב-Code.gs). משימה מהגאנט: כל הצוות */
export const canEditContent = (t: TeamTask, me: Pick<Member, "role"> | undefined) => t.who !== "couple" || !t.template_id || me?.role === "admin";

/** אירועים שאפשר לשייך אליהם משימה (נסגרו, הקרוב ראשון) */
export function eventOptions(leads: Lead[], today: string) {
  return leads
    .filter((l) => l.status === "won" && !l.archived_at)
    .sort((a, b) => {
      const ra = !a.event_date ? 1 : a.event_date >= today ? 0 : 2, rb = !b.event_date ? 1 : b.event_date >= today ? 0 : 2;
      return ra - rb || (ra === 2 ? (b.event_date ?? "").localeCompare(a.event_date ?? "") : (a.event_date ?? "").localeCompare(b.event_date ?? "")) || a.name.localeCompare(b.name, "he");
    });
}
