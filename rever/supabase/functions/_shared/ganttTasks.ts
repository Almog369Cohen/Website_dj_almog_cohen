/**
 * גאנט + משימות צוות = רשימה אחת (בקשת אלמוג וארד, 15.12). רבר היא המקום הראשי לעבודה; השיטס הוא מקור משני.
 *
 * כל שורה בלשונית "גאנט" מקושרת למשימת צוות (tasks) של האירוע, לפי זהות קבועה: השם המנורמל + מספר מופע (key).
 * הסנכרון (rever-gcal/ganttSync.ts) קורא מהשיטס בלבד. אף פעם לא כותבים לגוגל.
 *
 * חוקי ההתנגשות (כמו sheet_seen בסנכרון הלידים):
 * - seen = מה שהשיטס אמר בפעם הקודמת, לכל שדה (שם, תאריך, הערות, סטטוס).
 * - שדה שבמשימה עדיין שווה ל-seen = אף אחד לא נגע בו במערכת: השיטס מעדכן אותו.
 * - שדה שבמשימה שונה מ-seen = נערך במערכת: המערכת קובעת, השיטס לא דורס.
 * - שורה חדשה בשיטס = משימה חדשה (רק לאירוע שעוד לא עבר, ולא "לא רלוונטי").
 * - משימה שנמחקה במערכת = gone: לא נוצרת מחדש לעולם. משימה בארכיון = נשארת בארכיון (archived), לא חוזרת.
 * - משימת צוות קיימת עם אותו שם (למשל מהתבנית) = מקושרת אליה, לא כפילות; המערכת קובעת, השיטס רק ממלא שדות ריקים.
 *
 * אותן פונקציות משמשות את המסך (ganttRows: איך הרשימה מוצגת עוד לפני הסנכרון הבא) ואת השרת.
 */
import { ganttCounted, ganttLate, type GanttData, type GanttItem, type GanttStatus } from "./gantt.ts";

/** created_by של משימה שנוצרה מהגאנט (המקור "גאנט") */
export const GANTT_BY = "📊 גאנט";
export const GONE_MAX = 600;

export interface GanttTaskLike {
  id: string;
  title: string;
  due?: string | null;
  notes?: string | null;
  status: string;
  stage?: string | null;
  who?: string | null;
  lead_id?: string | null;
  archived_at?: string | null;
  created_by?: string | null;
  created_at?: string | null;
  row_rev?: number | null;
  sort_order?: number | null;
  assignee?: string | null;
  /** "לא רלוונטי" שסומן במערכת (מיגרציה 048) */
  na?: boolean | null;
  /** שעה ליעד "HH:MM" (מיגרציה 048) */
  due_time?: string | null;
}

/** השם לזיהוי: בלי רווחים, פיסוק ומרכאות, אותיות קטנות */
export const ganttNorm = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[\s"'״׳`?!.,:;()[\]{}\-–—_/\\+*|]/g, "");

/** מפתח לכל שורה: "שם" ובמופע השני והלאה "שם#2" (שתי שורות באותו שם הן שתי משימות) */
export function ganttKeys(items: Pick<GanttItem, "title">[]): string[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const n = ganttNorm(it.title) || "_";
    const c = (seen.get(n) ?? 0) + 1;
    seen.set(n, c);
    return c > 1 ? `${n}#${c}` : n;
  });
}

const fnv = (s: string, seed: number) => {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
};
/** מזהה קבוע למשימה של שורה (שני סנכרונים במקביל לא יוצרים פעמיים: אותו מזהה) */
export const ganttTaskId = (leadId: string, key: string) => `gantt:${leadId}:${fnv(key, 2166136261)}${fnv(key, 3735928559)}`;

type State = "done" | "doing" | "waiting" | "todo";
/** הסטטוס בשיטס כמצב משימה: "לא רלוונטי" = לא ברשימה לעשות (done) */
export const sheetState = (s: GanttStatus | undefined): State => (s === "done" || s === "na" ? "done" : s === "doing" ? "doing" : "todo");
export const taskState = (t: Pick<GanttTaskLike, "status" | "stage">): State => (t.status === "done" ? "done" : t.stage === "doing" ? "doing" : t.stage === "waiting" ? "waiting" : "todo");
const stateValues = (st: State) => (st === "done" ? { status: "done" } : { status: "open", stage: st === "todo" ? null : st });

const day = (v: unknown) => (typeof v === "string" ? v.slice(0, 10) : "");
const txt = (v: unknown) => String(v ?? "").trim();
type Seen = NonNullable<GanttItem["seen"]>;
/** השדות שהשיטס מזין, כמו שהם בשיטס ובמשימה */
const FIELDS = {
  title: { sheet: (s: Seen) => txt(s.title), task: (t: GanttTaskLike) => txt(t.title), put: (s: Seen) => ({ title: txt(s.title).slice(0, 200) }) },
  due: { sheet: (s: Seen) => day(s.due), task: (t: GanttTaskLike) => day(t.due), put: (s: Seen) => ({ due: s.due || null }) },
  notes: { sheet: (s: Seen) => txt(s.note), task: (t: GanttTaskLike) => txt(t.notes), put: (s: Seen) => ({ notes: txt(s.note) || null }) },
  state: { sheet: (s: Seen) => sheetState(s.status), task: (t: GanttTaskLike) => taskState(t), put: (s: Seen) => stateValues(sheetState(s.status)) },
} as const;

/** הסטטוס לתצוגה (ולזוג) של שורה מקושרת: מהמשימה. "לא רלוונטי" בשיטס + סגורה במערכת = "לא רלוונטי" */
export function effectiveStatus(t: Pick<GanttTaskLike, "status" | "stage" | "na">, sheet: GanttStatus | undefined): GanttStatus {
  if (t.na === true) return "na";
  if (t.status === "done") return sheet === "na" ? "na" : "done";
  if (t.stage === "doing" || t.stage === "waiting") return "doing";
  return sheet === "none" ? "none" : "todo";
}

/** השורה כפי שהיא אחרי המיזוג עם המשימה (מה שנשמר ב-gantt ומה שהזוג רואה): שם, סטטוס ותאריך מהמשימה */
export function mergedItem(it: GanttItem, t: GanttTaskLike): GanttItem {
  const due = day(t.due);
  const out: GanttItem = { ...it, title: txt(t.title).slice(0, 200) || it.title, status: effectiveStatus(t, it.seen?.status ?? it.status), task: t.id };
  delete out.due;
  delete out.dueText;
  if (due) out.due = due;
  else if (it.seen?.dueText ?? it.dueText) out.dueText = it.seen?.dueText ?? it.dueText;
  return out;
}

export interface LinkInput {
  leadId: string;
  prev: GanttData | null;
  /** מה שנקרא עכשיו מהשיטס (parseGantt) */
  items: GanttItem[];
  /** כל משימות הצוות של האירוע, כולל בארכיון */
  tasks: GanttTaskLike[];
  /** ליצור משימות לשורות חדשות (אירוע שעוד לא עבר) */
  create: boolean;
  now: string;
}
export interface LinkResult {
  items: GanttItem[];
  archived: GanttItem[];
  gone: string[];
  inserts: GanttTaskLike[];
  updates: { id: string; values: Record<string, unknown>; rev: number | null }[];
}

/** המיזוג בשרת: השורות מהשיטס ↔ משימות הצוות. בלי צד-שלישי (פונקציה טהורה) */
export function linkGantt(inp: LinkInput): LinkResult {
  const keys = ganttKeys(inp.items);
  const prevAll = [...(inp.prev?.items ?? []), ...(inp.prev?.archived ?? [])];
  const prevByKey = new Map(prevAll.filter((i) => i.key).map((i) => [i.key!, i]));
  const gone = new Set(inp.prev?.gone ?? []);
  const byId = new Map(inp.tasks.map((t) => [t.id, t]));
  const claimed = new Set<string>();
  for (const k of keys) {
    const p = prevByKey.get(k);
    if (p?.task && byId.has(p.task)) claimed.add(p.task);
  }
  // שורה ששמה שונה בשיטס: המפתח הישן נעלם. באותו מקום ברשימה (אותו אינדקס) = אותה שורה, לא משימה חדשה
  const newKeys = new Set(keys);
  const vanished = new Map<number, GanttItem>();
  (inp.prev?.items ?? []).forEach((p, i) => p.key && p.task && !newKeys.has(p.key) && byId.has(p.task) && !claimed.has(p.task) && vanished.set(i, p));

  const items: GanttItem[] = [];
  const archived: GanttItem[] = [];
  const inserts: GanttTaskLike[] = [];
  const updates: LinkResult["updates"] = [];
  const usedIds = new Set(inp.tasks.map((t) => t.id));
  inp.items.forEach((raw, i) => {
    const key = keys[i];
    if (gone.has(key)) return; // נמחקה במערכת: לא חוזרת
    const sheet: Seen = { title: raw.title, status: raw.status };
    if (raw.due) sheet.due = raw.due;
    if (raw.dueText) sheet.dueText = raw.dueText;
    if (raw.note) sheet.note = raw.note;
    const base: GanttItem = { ...raw, key, seen: sheet };
    delete base.task;
    const p = prevByKey.get(key);
    let task = p?.task ? byId.get(p.task) : undefined;
    let prevSeen = p?.seen;
    if (p?.task && !task) {
      gone.add(key); // הייתה מקושרת והמשימה נמחקה
      return;
    }
    if (!task && vanished.has(i)) {
      const v = vanished.get(i)!;
      task = byId.get(v.task!);
      prevSeen = v.seen;
      claimed.add(task!.id);
    }
    let matched = false;
    if (!task) {
      const n = ganttNorm(raw.title);
      task = inp.tasks.find((t) => !claimed.has(t.id) && ganttNorm(t.title) === n);
      if (task) (claimed.add(task.id), (matched = true), (prevSeen = undefined));
    }
    if (task) {
      if (!task.archived_at) {
        let patch: Record<string, unknown> = {};
        if (prevSeen) {
          for (const f of Object.values(FIELDS)) {
            // לא נערך במערכת (המשימה = מה שהשיטס אמר קודם) והשיטס השתנה: השיטס מעדכן
            if (f.task(task) === f.sheet(prevSeen) && f.sheet(sheet) !== f.sheet(prevSeen)) patch = { ...patch, ...f.put(sheet) };
          }
        } else if (matched) {
          // משימה שכבר הייתה במערכת: המערכת קובעת. השיטס רק ממלא שדה ריק
          if (!day(task.due) && sheet.due) patch.due = sheet.due;
          if (!txt(task.notes) && sheet.note) patch.notes = sheet.note;
          // סטטוס: השיטס רק מקדם (הושלם בשיטס ופתוחה במערכת = הושלמה). לא מחזיר משימה שהושלמה במערכת לפתוחה
          const ss = sheetState(sheet.status), ts = taskState(task);
          if (ss === "done" && ts !== "done") patch.status = "done";
          else if (ss === "doing" && ts === "todo") patch.stage = "doing";
        }
        if (Object.keys(patch).length) {
          updates.push({ id: task.id, values: patch, rev: task.row_rev ?? null });
          task = { ...task, ...(patch as Partial<GanttTaskLike>) };
        }
      }
      const m = mergedItem(base, task);
      (task.archived_at ? archived : items).push(m);
      return;
    }
    if (inp.create && raw.status !== "na") {
      let id = ganttTaskId(inp.leadId, key);
      for (let n = 2; usedIds.has(id); n++) id = ganttTaskId(inp.leadId, `${key}~${n}`);
      usedIds.add(id);
      const st = stateValues(sheetState(raw.status));
      const t: GanttTaskLike = { id, title: raw.title.slice(0, 200), status: st.status, lead_id: inp.leadId, who: raw.couple ? "couple" : "production", created_by: GANTT_BY, created_at: inp.now, row_rev: 1 };
      if (st.stage) t.stage = st.stage;
      if (raw.due) t.due = raw.due;
      if (raw.note) t.notes = raw.note;
      inserts.push(t);
      items.push(mergedItem(base, t));
      return;
    }
    items.push(base); // בלי משימה (אירוע שעבר / "לא רלוונטי"): השורה כמו בשיטס
  });
  return { items, archived, gone: [...gone].slice(-GONE_MAX), inserts, updates };
}

/* ───────────── המסך: הרשימה המאוחדת ───────────── */

export interface GanttRow {
  /** מפתח לתצוגה */
  id: string;
  /** השורה מהשיטס (אם יש) */
  item?: GanttItem;
  /** משימת הצוות (אם יש). בלי = שורה מהשיטס שעוד אין לה משימה (אירוע שעבר / הדגמה / לפני הסנכרון) */
  task?: GanttTaskLike;
  /** המקום בשיטס (לסדר) */
  idx: number;
}

/**
 * הרשימה המאוחדת: כל שורות הגאנט + כל משימות הצוות של האירוע, כל אחת פעם אחת.
 * שורה מקושרת = המשימה. שורה בלי קישור עם משימה באותו שם = אותה משימה (נוצרה במסך לפני הסנכרון).
 * משימה בארכיון לא ברשימה (archived). משימה שנמחקה: גם השורה שלה לא מוצגת.
 */
export function ganttRows(data: GanttData | null | undefined, tasks: GanttTaskLike[]): { rows: GanttRow[]; archived: GanttTaskLike[] } {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const claimed = new Set<string>();
  const all = [...(data?.items ?? []), ...(data?.archived ?? [])];
  for (const it of all) if (it.task && byId.has(it.task)) claimed.add(it.task);
  const rows: GanttRow[] = [];
  all.forEach((it, idx) => {
    let t = it.task ? byId.get(it.task) : undefined;
    if (it.task && !t) return; // המשימה נמחקה
    if (!t) {
      const n = ganttNorm(it.title);
      t = tasks.find((x) => !claimed.has(x.id) && ganttNorm(x.title) === n);
      if (t) claimed.add(t.id);
    }
    if (t?.archived_at) return;
    if (!t && idx >= (data?.items.length ?? 0)) return; // בארכיון בסנכרון האחרון ובלי משימה
    rows.push({ id: t ? "t:" + t.id : "g:" + (it.key ?? idx), item: it, task: t, idx });
  });
  const base = all.length;
  tasks.forEach((t, i) => !claimed.has(t.id) && !t.archived_at && rows.push({ id: "t:" + t.id, task: t, idx: base + i }));
  return { rows, archived: tasks.filter((t) => t.archived_at) };
}

const rowStatus = (r: GanttRow): GanttStatus => (r.task ? effectiveStatus(r.task, r.item?.seen?.status ?? r.item?.status) : (r.item?.status ?? "todo"));
/** "לא רלוונטי" / גאנט ישן בלי סטטוס (שורה בלי משימה): לא נספרות במוכנות */
export const rowCounted = (r: GanttRow) => (r.task ? rowStatus(r) !== "na" : ganttCounted(r.item!));
export const rowDone = (r: GanttRow) => (r.task ? r.task.status === "done" && r.task.na !== true : r.item?.status === "done");
export const rowDue = (r: GanttRow): string | undefined => (r.task ? day(r.task.due) || undefined : r.item?.due);
export const rowLate = (r: GanttRow, today: string) =>
  r.task ? r.task.status !== "done" && r.task.na !== true && !!rowDue(r) && rowDue(r)! < today : ganttLate(r.item!, today);
export { rowStatus };

export function rowsProgress(rows: GanttRow[], today: string) {
  const rel = rows.filter(rowCounted);
  const done = rel.filter(rowDone).length;
  const late = rel.filter((r) => rowLate(r, today)).length;
  return { total: rel.length, done, late, pct: rel.length ? Math.round((done / rel.length) * 100) : 0 };
}

export type RowGroup = "late" | "week" | "month" | "later" | "nodate" | "done";
export const ROW_GROUPS: { id: RowGroup; label: string }[] = [
  { id: "late", label: "⏰ באיחור" },
  { id: "week", label: "📅 השבוע" },
  { id: "month", label: "🗓️ החודש" },
  { id: "later", label: "🔭 בהמשך" },
  { id: "nodate", label: "📌 בלי תאריך" },
  { id: "done", label: "✅ הושלמו / לא רלוונטי" },
];
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export function rowGroup(r: GanttRow, today: string): RowGroup {
  const noStatus = !r.task && r.item?.status === "none"; // גאנט ישן בלי סטטוס: לפי התאריך, לא "הושלמו"
  if (rowDone(r) || (!rowCounted(r) && !noStatus)) return "done";
  const d = rowDue(r);
  if (!d) return "nodate";
  if (d < today) return noStatus ? "nodate" : "late";
  if (d <= addDays(today, 7)) return "week";
  if (d <= addDays(today, 31)) return "month";
  return "later";
}
/** סדר בתוך קבוצה: סדר ידני (sort_order) קודם, אחר כך תאריך, אחר כך הסדר בשיטס */
export function sortRows(rows: GanttRow[]) {
  const so = (r: GanttRow) => (typeof r.task?.sort_order === "number" ? r.task.sort_order : Number.POSITIVE_INFINITY);
  return [...rows].sort((a, b) => so(a) - so(b) || (rowDue(a) ?? "9999").localeCompare(rowDue(b) ?? "9999") || a.idx - b.idx);
}
export function groupRows(rows: GanttRow[], today: string): { id: RowGroup; label: string; rows: GanttRow[] }[] {
  return ROW_GROUPS.map((g) => ({ ...g, rows: sortRows(rows.filter((r) => rowGroup(r, today) === g.id)) })).filter((g) => g.rows.length);
}
