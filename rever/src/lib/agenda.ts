import type { CalendarKind, DB, Settings } from "./types";
import { firstLine } from "./gcalDetails";
import { DEFAULT_EXTRA_CATS, isEventTitle, sameWedding, taskCalTitle, taskOnCalendar, TASKS_CAT, titleStatus } from "../../supabase/functions/_shared/calCats";
/** פגישות (כל קטגוריית פגישה): המיפוי היחיד, גם למקרא היומן ולמסך היום */
export { MEETING_CATS, MEETING_SHORT, countMeetings } from "../../supabase/functions/_shared/calCats";
export { TASKS_CAT, taskCalTitle, taskOnCalendar };

export interface AgendaItem {
  key: string;
  kind: CalendarKind;
  title: string;
  sub: string;
  start: string;
  allDay: boolean;
  end?: string;
  cat: string; // מזהה קטגוריית הצבע
  lead_id?: string;
  item_id?: string; // אם הגיע מטבלת calendar_items (ניתן לעריכה)
  src?: "google" | "system"; // תווית: "מגוגל" / "מהמערכת"
  /** ✅ / ❌ בסוף הכותרת בגוגל: בוצע / בוטל (תצוגה בלבד; הכותרת נשמרת כמו שהיא) */
  status?: "done" | "cancelled";
  /** יום חתונה שנרשם ידנית ביומן גוגל ("אירוע …"): לא נערך במערכת */
  locked?: boolean;
  /** משימת צוות עם תאריך יעד */
  task_id?: string;
  /** אפשר לסמן "✓ הושלם" מהיומן: משימת צוות, או פריט בקטגוריית משימות / תזכורת (גם מגוגל: נשמר רק במערכת) */
  checkable?: boolean;
  /** שורה ראשונה מהתיאור ביומן גוגל (לרשימה) */
  desc?: string;
}


/** פריט מגוגל שהוא יום חתונה ידני ב"רבר הפקה" */
export const isManualWedding = (c: { source?: string; kind?: string; title?: string }) => c.source === "google" && c.kind === "event" && isEventTitle(c.title);

/* ───────── קטגוריות צבע ─────────
 * נשמרות בהגדרות העסק (רק מנהל משנה). שלוש הראשונות קבועות: אירועים של לקוחות, פגישות ופולואפים.
 */
export const CAL_COLORS = ["green", "violet", "orange", "blue", "red", "gold", "teal", "pink", "gray"] as const;
export type CalColor = (typeof CAL_COLORS)[number];
export interface CalendarCat {
  id: string;
  label: string;
  color: CalColor;
  /** היומן בגוגל שהקטגוריה מסתנכרנת איתו (rever-gcal). בלי = לא מסונכרנת */
  gcal_calendar_id?: string;
  gcal_calendar_name?: string;
  /** פגישה בקטגוריה בלי יומן משלה נכתבת ליומן של הקטגוריה הזו */
  gcal_default?: boolean;
}
export const BUILTIN_CATS: CalendarCat[] = [
  { id: "event", label: "אירוע", color: "green" },
  { id: "meeting", label: "פגישה", color: "violet" },
  { id: "followup", label: "פולואפ", color: "orange" },
  // משימות: קבועה (אפשר לשנות שם וצבע, לא למחוק). הסנכרון עם גוגל וההגדרות סומכים עליה (TASKS_CAT)
  { id: "tasks", label: "משימות", color: "teal" },
];
export const MAX_CATS = 12;

/** הקטגוריות מההגדרות: הקבועות תמיד קיימות (אפשר לשנות להן שם וצבע), ועוד עד 8 של העסק */
export function calendarCats(settings?: Pick<Settings, "calendar_cats">): CalendarCat[] {
  let raw: unknown = [];
  try {
    raw = JSON.parse(settings?.calendar_cats || "[]");
  } catch {}
  if (!Array.isArray(raw) || !raw.length) raw = DEFAULT_EXTRA_CATS; // עוד לא נשמרו: הקטגוריות של רבר
  return sanitizeCats(raw);
}
export function sanitizeCats(raw: unknown): CalendarCat[] {
  const list = Array.isArray(raw) ? raw : [];
  const clean = (c: Record<string, unknown>, fallback?: CalendarCat): CalendarCat | null => {
    const id = String(c?.id ?? fallback?.id ?? "").slice(0, 40);
    const label = String(c?.label ?? "").trim().slice(0, 50) || fallback?.label || "";
    const color = (CAL_COLORS as readonly string[]).includes(String(c?.color)) ? (c.color as CalColor) : fallback?.color || "gray";
    const cal = typeof c?.gcal_calendar_id === "string" && c.gcal_calendar_id.length <= 300 ? c.gcal_calendar_id : "";
    const gcal = cal ? { gcal_calendar_id: cal, gcal_calendar_name: String(c?.gcal_calendar_name ?? "").slice(0, 100), ...(c?.gcal_default === true ? { gcal_default: true } : {}) } : {};
    return id && label ? { id, label, color, ...gcal } : null;
  };
  const builtins = BUILTIN_CATS.map((b) => clean(list.find((c) => c?.id === b.id) ?? {}, b)!);
  const seen = new Set(builtins.map((b) => b.id));
  const extra: CalendarCat[] = [];
  for (const c of list) {
    const x = c && typeof c === "object" ? clean(c as Record<string, unknown>) : null;
    if (x && !seen.has(x.id) && extra.length < MAX_CATS - builtins.length) (seen.add(x.id), extra.push(x));
  }
  return [...builtins, ...extra];
}
/**
 * מחיקת קטגוריה (העורך ביומן). קבועה = לא נמחקת. מחוברת ליומן גוגל:
 * "move" = החיבור (יומן, שם, ברירת מחדל) עובר לקטגוריה to; "stop" = הסנכרון של היומן נעצר (הסנכרון יבקש אישור להסיר את מה שהגיע ממנו).
 * הפריטים של הקטגוריה עוברים ל-to (בשרת: cal_recat). מחזיר את הרשימה החדשה
 */
export function planCatDelete(list: CalendarCat[], id: string, to: string, link: "move" | "stop" = "move"): { list: CalendarCat[]; recat: { from: string; to: string } | null } {
  const c = list.find((x) => x.id === id);
  if (!c || BUILTIN_CATS.some((b) => b.id === id) || !list.some((x) => x.id === to) || to === id) return { list, recat: null };
  let out = list.filter((x) => x.id !== id);
  if (c.gcal_calendar_id && link === "move") {
    const dest = out.find((x) => x.id === to);
    if (dest && !dest.gcal_calendar_id)
      out = out.map((x) => (x.id === to ? { ...x, gcal_calendar_id: c.gcal_calendar_id, gcal_calendar_name: c.gcal_calendar_name, ...(c.gcal_default ? { gcal_default: true } : {}) } : x));
  }
  return { list: out, recat: { from: id, to } };
}
/** הקטגוריה של פריט. נמחקה? חוזר לקטגוריה של הסוג שלו */
export const catOf = (cats: CalendarCat[], id: string, kind: string = "meeting") => cats.find((c) => c.id === id) ?? cats.find((c) => c.id === kind) ?? cats[1];

/* ───────── תצוגות ───────── */
export type CalView = "day" | "3day" | "week" | "month" | "list";
/** תחילת השבוע (יום ראשון) */
export function weekStart(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - x.getDay());
  return x;
}
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** הימים שמוצגים בכל תצוגה */
export function viewDays(view: CalView, cursor: Date): Date[] {
  if (view === "list") return Array.from({ length: 30 }, (_, i) => addDays(cursor, i));
  if (view === "day") return [new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate())];
  if (view === "3day") return Array.from({ length: 3 }, (_, i) => addDays(cursor, i));
  if (view === "week") return Array.from({ length: 7 }, (_, i) => addDays(weekStart(cursor), i));
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
  const weeks = Math.ceil((first.getDay() + last.getDate()) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(weekStart(first), i));
}
/** קדימה/אחורה: יום, שבוע או חודש */
export function stepCursor(view: CalView, cursor: Date, n: number) {
  if (view === "day") return addDays(cursor, n);
  if (view === "3day") return addDays(cursor, 3 * n);
  if (view === "list") return addDays(cursor, 30 * n);
  if (view === "week") return addDays(cursor, 7 * n);
  return new Date(cursor.getFullYear(), cursor.getMonth() + n, 1);
}

/** סוף הפריט: מה שנשמר, ואם אין (או שהוא לפני ההתחלה) שעה אחרי ההתחלה */
export const endOf = (a: Pick<AgendaItem, "start" | "end">) => {
  const s = +new Date(a.start), e = a.end ? +new Date(a.end) : NaN;
  return new Date(e > s ? e : s + 3600e3);
};

/**
 * פריסה בתצוגת שעות: פריטים חופפים יושבים זה לצד זה.
 * מחזיר לכל פריט עמודה ומספר עמודות בקבוצה, ומיקום בדקות מתחילת היום.
 */
export function layoutDay<T extends Pick<AgendaItem, "key" | "start" | "end">>(items: T[], day: Date) {
  const d0 = +new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const rows = items
    .map((it) => {
      const top = Math.max(0, (+new Date(it.start) - d0) / 60000);
      const bottom = Math.min(24 * 60, (+endOf(it) - d0) / 60000);
      return { it, top, bottom: Math.max(bottom, top + 20), col: 0, cols: 1 };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  let group: typeof rows = [];
  let groupEnd = -1;
  const close = () => {
    const cols = Math.max(1, ...group.map((g) => g.col + 1));
    group.forEach((g) => (g.cols = cols));
    group = [];
  };
  for (const r of rows) {
    if (r.top >= groupEnd && group.length) close();
    const used = new Set(group.filter((g) => g.bottom > r.top).map((g) => g.col));
    while (used.has(r.col)) r.col++;
    group.push(r);
    groupEnd = Math.max(groupEnd, r.bottom);
  }
  if (group.length) close();
  return rows;
}

/** בכמה "מסלולים" לכל היותר מוצגים פריטים חופפים זה לצד זה; מעבר לזה "+N" שנפתח לרשימה */
export const MAX_LANES = 3;
export interface Placed<T> { it: T; top: number; bottom: number; col: number; cols: number; span: number }
export interface More<T> { top: number; bottom: number; col: number; cols: number; items: T[] }

/**
 * פריסת יום כמו בגוגל: קבוצה של פריטים חופפים מתחלקת למסלולים (עמודות). פריט מתרחב ימינה
 * על פני מסלולים שאין בהם פריט חופף, כך שפריט קצר לא מצר את כולם.
 * יותר מ-maxLanes מסלולים: maxLanes − 1 מסלולים מוצגים, והשאר נאספים ל-"+N" (לפי זמן) במסלול האחרון.
 * top / bottom בדקות מתחילת היום.
 */
export function layoutLanes<T extends Pick<AgendaItem, "key" | "start" | "end">>(items: T[], day: Date, maxLanes = MAX_LANES): { placed: Placed<T>[]; more: More<T>[] } {
  const d0 = +new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const rows = items
    .map((it) => {
      const top = Math.max(0, (+new Date(it.start) - d0) / 60000);
      const bottom = Math.min(24 * 60, (+endOf(it) - d0) / 60000);
      return { it, top, bottom: Math.max(bottom, top + 20), col: 0, cols: 1, span: 1 };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom || String(a.it.key).localeCompare(String(b.it.key)));
  const placed: Placed<T>[] = [];
  const more: More<T>[] = [];
  const overlap = (a: { top: number; bottom: number }, b: { top: number; bottom: number }) => a.top < b.bottom && b.top < a.bottom;
  const flush = (group: typeof rows) => {
    if (!group.length) return;
    const cols = Math.max(...group.map((g) => g.col + 1));
    const shown = cols > maxLanes ? maxLanes - 1 : cols;
    const lanes = cols > maxLanes ? maxLanes : cols;
    const hidden: typeof rows = [];
    for (const g of group) {
      if (g.col >= shown) {
        hidden.push(g);
        continue;
      }
      g.cols = lanes;
      // מתרחב ימינה עד מסלול שיש בו פריט חופף (או עד ה-"+N")
      let span = 1;
      while (g.col + span < shown && !group.some((o) => o !== g && o.col === g.col + span && overlap(o, g))) span++;
      g.span = span;
      placed.push(g);
    }
    // הנסתרים: "+N" לכל רצף חופף שלהם
    hidden.sort((a, b) => a.top - b.top);
    let cur: More<T> | null = null;
    for (const h of hidden) {
      if (cur && h.top < cur.bottom) {
        cur.items.push(h.it);
        cur.bottom = Math.max(cur.bottom, h.bottom);
      } else {
        cur = { top: h.top, bottom: h.bottom, col: maxLanes - 1, cols: maxLanes, items: [h.it] };
        more.push(cur);
      }
    }
  };
  let group: typeof rows = [];
  let groupEnd = -1;
  for (const r of rows) {
    if (r.top >= groupEnd && group.length) {
      flush(group);
      group = [];
    }
    const used = new Set(group.filter((g) => g.bottom > r.top).map((g) => g.col));
    while (used.has(r.col)) r.col++;
    group.push(r);
    groupEnd = Math.max(groupEnd, r.bottom);
  }
  flush(group);
  return { placed, more };
}

/** מפתח יום מקומי (YYYY-MM-DD) */
export const dayKeyOf = (v: string | Date) => {
  const d = new Date(v);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** פריטים לפי יום (מפתח מקומי), כל יום ממוין: כל-היום קודם, ואז לפי שעה. פעם אחת לכל הנתונים, לא בכל ציור */
export function groupByDay<T extends Pick<AgendaItem, "start" | "allDay" | "title">>(items: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const it of items) {
    const k = dayKeyOf(it.start);
    const list = out.get(k);
    if (list) list.push(it);
    else out.set(k, [it]);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || +new Date(a.start) - +new Date(b.start) || a.title.localeCompare(b.title));
  return out;
}
/** הימים (מפתחות) שיש בהם פריטים בטווח [from, from + days), ממוינים */
export function daysInRange(index: Map<string, unknown[]>, from: Date, days: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const k = dayKeyOf(addDays(from, i));
    if (index.has(k)) out.push(k);
  }
  return out;
}

/** כל מה שמופיע ביומן: פריטים ידניים + אירועים של לקוחות סגורים + פולואפים של לידים פתוחים */
/** פריט ביומן שהוא משימה (נסגר ב"✓ הושלם"): קטגוריית משימות או תזכורת. פגישה / אירוע = לא */
export const isTaskItem = (c: { cat?: string; kind?: string }) => c.cat === TASKS_CAT || c.kind === "followup";
/** משימה ביומן: קטגוריית משימות / פולואפ, או כותרת שמתחילה ב"משימה:" (פריט מגוגל שנרשם כך) */
export const isTaskLike = (c: { cat?: string; kind?: string; title?: string }) => isTaskItem(c) || /^\s*משימה\s*:/.test(c.title ?? "");

export function agendaItems(db: DB, opts: { showDone?: boolean } = {}): AgendaItem[] {
  const showDone = opts.showDone !== false; // ברירת מחדל: מה שהושלם מוצג מחוק
  const out: AgendaItem[] = [];
  // יום שלם מגוגל נשמר כחצות בשעון ישראל: משווים לפי היום בישראל (לא לפי אזור הזמן של הדפדפן)
  const localDay = (v: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(v));
  // יום חתונה ידני מגוגל ("אירוע שירה ו-עידו") של ליד סגור באותו יום: מוצג פעם אחת ונפתח בכרטיס האירוע
  const manual = new Map<string, string>(); // ליד → פריט
  for (const c of db.calendar_items) {
    if (!isManualWedding(c)) continue;
    const l = db.leads.find((x) => x.status === "won" && x.event_date && x.event_date.slice(0, 10) === localDay(c.start) && sameWedding(c.title, x.name));
    if (l && !manual.has(l.id)) manual.set(l.id, c.id);
  }
  const leadOfManual = new Map([...manual].map(([l, c]) => [c, l]));
  // ב5: פריט ביומן שהפך למשימת צוות (cal_item_id, מהיומן הכללי של רבר / גוגל): לחיצה פותחת את המשימה עצמה,
  // ו"✓ הושלם" מסמן את המשימה. המשימה לא מוצגת פעם שנייה ("משימה: …") כשהפריט שלה ביומן
  const taskOfItem = new Map<string, NonNullable<DB["tasks"]>[number]>();
  for (const t of db.tasks ?? []) if (t.cal_item_id && !taskOfItem.has(t.cal_item_id)) taskOfItem.set(t.cal_item_id, t);
  const itemIds = new Set(db.calendar_items.map((c) => c.id));
  for (const c of db.calendar_items) {
    const linked = leadOfManual.get(c.id);
    const l = db.leads.find((x) => x.id === (c.lead_id || linked));
    const ts = titleStatus(c.title);
    const locked = isManualWedding(c);
    const tk = linked ? undefined : taskOfItem.get(c.id);
    const done = tk ? tk.status === "done" : !!c.done_at || ts.status === "done";
    if (done && !showDone) continue;
    out.push({
      key: "c" + c.id,
      kind: c.kind,
      title: ts.title,
      ...(c.done_at ? { status: "done" as const } : ts.status ? { status: ts.status } : {}),
      ...(locked ? { locked: true } : {}),
      ...(!linked && isTaskLike({ cat: c.cat || c.kind, kind: c.kind, title: c.title }) ? { checkable: true } : {}),
      sub: [c.kind === "meeting" ? "פגישה" : c.kind === "event" ? "אירוע" : "תזכורת", c.location, l?.event_type].filter(Boolean).join(" · "),
      start: c.start,
      end: c.ends_at,
      allDay: !!c.all_day,
      cat: c.cat || c.kind,
      lead_id: c.lead_id || linked,
      ...(linked ? {} : { item_id: c.id }), // מקושר לליד: לחיצה פותחת את כרטיס האירוע
      src: c.source === "google" ? "google" : "system",
      ...(c.description ? { desc: firstLine(c.description).slice(0, 200) } : {}),
      // מקושר למשימת צוות: המשימה קובעת (בוצע / פתוח), והסימון נשמר במשימה
      ...(tk ? { task_id: tk.id, checkable: true, ...(tk.status === "done" ? { status: "done" as const } : {}) } : {}),
    });
    if (tk && tk.status !== "done" && out[out.length - 1].status === "done") delete out[out.length - 1].status; // ✅ בגוגל אבל המשימה פתוחה: המשימה קובעת
  }
  for (const l of db.leads) {
    if (l.status === "won" && l.event_date && !manual.has(l.id)) {
      out.push({
        key: "e" + l.id,
        kind: "event",
        title: `${l.event_type}: ${l.name}`,
        sub: [l.venue, l.guests ? `${l.guests} איש` : ""].filter(Boolean).join(" · ") || "אירוע",
        start: new Date(l.event_date + "T20:00:00").toISOString(),
        allDay: true,
        cat: "event",
        lead_id: l.id,
        src: "system",
      });
    }
    if (!["won", "lost"].includes(l.status) && l.next_followup) {
      // לא להכפיל אם כבר יש פגישה לאותו ליד באותה שעה
      // השוואה כזמן ולא כמחרוזת: "2026-05-05T10:00" ו-"2026-05-05T10:00:00.000Z" יכולים להיות אותו רגע
      const at = +new Date(l.next_followup);
      const dup = db.calendar_items.some((c) => c.lead_id === l.id && +new Date(c.start) === at);
      if (!dup)
        out.push({
          key: "f" + l.id,
          kind: "followup",
          title: `פולואפ: ${l.name}`,
          sub: l.followup_note || "לחזור ללקוח",
          start: l.next_followup,
          allDay: false,
          cat: "followup",
          lead_id: l.id,
        });
    }
  }
  for (const t of db.tasks ?? []) {
    if (t.cal_item_id && itemIds.has(t.cal_item_id)) continue; // מוצגת דרך הפריט שלה ביומן (ב5)
    // משימה שבוצעה: מחוקה ביומן (או מוסתרת, לפי "להציג מה שהושלם"); בגוגל היא יורדת (taskOnCalendar)
    const done = t.status === "done";
    if (done ? !showDone || !taskOnCalendar({ ...t, status: "open" }) : !taskOnCalendar(t)) continue;
    const who = db.members.find((m) => m.id === t.assignee)?.name;
    // לאיזה אירוע המשימה שייכת (ארד, 15.12): בכותרת עצמה, כדי שיופיע גם בתצוגה המצומצמת של היום
    const ev = t.lead_id ? db.leads.find((x) => x.id === t.lead_id)?.name?.trim() : "";
    out.push({
      key: "t" + t.id,
      kind: "followup",
      title: taskCalTitle(t.title) + (ev ? ` · ${ev}` : ""),
      sub: ["משימה", ev, who].filter(Boolean).join(" · "),
      // שעה (מיגרציה 049): משימה עם שעה מופיעה בשעה שלה, חצי שעה. בלי שעה: כל היום, כמו קודם
      start: new Date(t.due!.slice(0, 10) + "T" + (t.due_time || "09:00") + ":00").toISOString(),
      ...(t.due_time ? { end: new Date(Date.parse(t.due!.slice(0, 10) + "T" + t.due_time + ":00") + 30 * 60000).toISOString() } : {}),
      allDay: !t.due_time,
      cat: TASKS_CAT,
      lead_id: t.lead_id || undefined,
      task_id: t.id,
      checkable: true,
      ...(done ? { status: "done" as const } : {}),
      src: "system",
    });
  }
  return out.sort((a, b) => +new Date(a.start) - +new Date(b.start));
}

/** "מגוגל" / "מהמערכת" (לתווית ולטולטיפ) */
export const srcLabel = (a: Pick<AgendaItem, "src">) => (a.src === "google" ? "מגוגל" : "מהמערכת");

export interface GridPlaced<T> extends Placed<T> {
  /** באשכול יש "+N": המסלולים משאירים פס צר בצד ל-"+N" */
  reserve: boolean;
  /** פריט ארוך (BG_MIN דקות ומעלה, למשל "יום במשרד 09:30–18:00"): מצויר ברקע ברוחב מלא ולא תופס עמודה (כמו בגוגל) */
  bg?: boolean;
  /** פריט רגיל שיושב מעל פריט רקע: מוזח מעט, כדי שהרקע ייראה */
  overBg?: boolean;
}
/** מכמה דקות פריט שעות הופך לפריט רקע בתצוגת היום / השבוע (אפיון ב3: עמודות רק בחפיפה אמיתית) */
export const BG_MIN = 240;
/**
 * פריסת שעות לפי מפרט היומן (כמו Google Calendar בטלפון): אשכול חופף מקבל עד maxCols עמודות.
 * כשיש יותר: העמודות הולכות לפריטים לפי rank (נמוך = קודם; פגישות לפני משימות) ואז לפי אורך (ארוך קודם);
 * פריט שבוצע (rank ≥ 2) לא תופס עמודה. כל השאר = בלוק "+N" אחד לאורך כל האשכול, בפס צר בצד.
 */
export function layoutGrid<T extends Pick<AgendaItem, "key" | "start" | "end">>(items: T[], day: Date, maxCols: number, rank: (it: T) => number = () => 0, minDur = 15): { placed: GridPlaced<T>[]; more: More<T>[] } {
  const d0 = +new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const all = items
    .map((it) => {
      const top = Math.max(0, (+new Date(it.start) - d0) / 60000);
      const bottom = Math.min(24 * 60, (+endOf(it) - d0) / 60000);
      return { it, top, bottom: Math.max(bottom, top + minDur), col: 0, cols: 1, span: 1, reserve: false, len: bottom - top };
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom || String(a.it.key).localeCompare(String(b.it.key)));
  // פריטים ארוכים: רקע ברוחב מלא, לא נכנסים לחלוקה לעמודות. השאר נפרסים ביניהם בלבד
  const bgRows = all.filter((r) => r.len >= BG_MIN && rank(r.it) < 2);
  const rows = all.filter((r) => !bgRows.includes(r));
  const placed: GridPlaced<T>[] = bgRows.map(({ len: _len, ...r }) => ({ ...r, col: 0, cols: 1, span: 1, reserve: false, bg: true }));
  const more: More<T>[] = [];
  const overlap = (a: { top: number; bottom: number }, b: { top: number; bottom: number }) => a.top < b.bottom && b.top < a.bottom;
  const spans = (shown: typeof rows, lanes: number) => {
    for (const g of shown) {
      let span = 1;
      while (g.col + span < lanes && !shown.some((o) => o !== g && o.col === g.col + span && overlap(o, g))) span++;
      g.span = span;
    }
  };
  const flush = (group: typeof rows) => {
    if (!group.length) return;
    // עמודות טבעיות (לפי זמן)
    const nat = group.map((g) => ({ ...g }));
    for (const r of nat) {
      const used = new Set(nat.filter((g) => g !== r && g.col !== -1 && nat.indexOf(g) < nat.indexOf(r) && overlap(g, r)).map((g) => g.col));
      r.col = 0;
      while (used.has(r.col)) r.col++;
    }
    const cols = Math.max(...nat.map((g) => g.col + 1));
    if (cols <= maxCols) {
      for (const g of nat) g.cols = cols;
      spans(nat, cols);
      placed.push(...nat);
      return;
    }
    // יותר מדי: בחירה לפי עדיפות
    const order = [...group].sort((a, b) => rank(a.it) - rank(b.it) || b.bottom - b.top - (a.bottom - a.top) || a.top - b.top);
    const lanes: (typeof rows)[] = Array.from({ length: maxCols }, () => []);
    const shown: typeof rows = [];
    const hidden: typeof rows = [];
    for (const r of order) {
      const l = rank(r.it) >= 2 ? -1 : lanes.findIndex((lane) => !lane.some((o) => overlap(o, r)));
      if (l < 0) hidden.push(r);
      else {
        const g = { ...r, col: l, cols: maxCols, reserve: true };
        lanes[l].push(g);
        shown.push(g);
      }
    }
    spans(shown, maxCols);
    placed.push(...shown);
    if (hidden.length)
      more.push({ top: Math.min(...group.map((g) => g.top)), bottom: Math.max(...group.map((g) => g.bottom)), col: maxCols, cols: maxCols, items: hidden.sort((a, b) => a.top - b.top).map((h) => h.it) });
  };
  let group: typeof rows = [];
  let groupEnd = -1;
  for (const r of rows) {
    if (r.top >= groupEnd && group.length) (flush(group), (group = []));
    group.push(r);
    groupEnd = Math.max(groupEnd, r.bottom);
  }
  flush(group);
  for (const g of placed) if (!g.bg && bgRows.some((b) => overlap(b, g))) g.overBg = true;
  return { placed, more };
}
