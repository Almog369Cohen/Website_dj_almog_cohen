"use client";
import "./taskboard.css";
import { askConfirm } from "@/lib/confirm";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { TaskSheet, useTaskDone } from "./TaskSheet";
import { assigneeHint, calTodos, ilDay, todoToTask } from "@/lib/calTodos";
import { DAYS, initials, todayYmd, uid } from "@/lib/format";
import {
  BUCKETS, COLUMNS, DAY_FILTERS, TASK_VIEWS, WHENS, addDays, assignTo, columnOf, dayFilter, dayStats, eventGroups, eventOptions,
  isLate, moveToColumn, personColumns, quickTask, resolveView, sortByDue, splitStale, timeGroups, weekStrip, withCouple,
  type Column, type DayFilter, type When,
} from "@/lib/taskBoard";
import type { CalendarItem, Lead, TaskView, TeamTask } from "@/lib/types";
import { HELP, HelpTip } from "./Onboarding";
import { ganttDup } from "@/lib/teamTasks";
import { markStep } from "@/lib/onboarding";

/**
 * "✅ משימות שוטפות": כל משימות הצוות בחמש תצוגות. כל עובד בוחר תצוגה, והיא נשמרת אצלו בשרת (עוברת בין מכשירים).
 * שמירה = save("tasks") הרגיל: אותו תור, אותה גרסת שורה, ונקישה בערוץ המשרד כך שכולם רואים מיד (כמו המשימות בכרטיס האירוע).
 */

const PAGE = 8; // "הצג עוד"
const AV_COLORS = [["#eaf1fd", "#2459c4"], ["#e5f6ee", "#17804f"], ["#fbf4e6", "#8a6420"], ["#f1edfc", "#5f44b8"], ["#fdf0e3", "#a4520c"], ["#fcebeb", "#c03636"]]; // טקסט על רקע: ניגודיות AA
const avColor = (id: string) => AV_COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_COLORS.length];

export function dueLabel(due: string, today: string) {
  if (due === today) return "היום";
  if (due === addDays(today, 1)) return "מחר";
  if (due === addDays(today, -1)) return "אתמול";
  const d = new Date(due + "T00:00:00");
  return `${due.slice(8, 10)}.${due.slice(5, 7)}` + (due < addDays(today, 7) && due > today ? ` (${DAYS[d.getDay()]})` : "");
}

function useMobile() {
  const [m, setM] = useState<boolean | null>(null);
  useEffect(() => {
    const q = window.matchMedia("(max-width: 720px)");
    const f = () => setM(q.matches);
    f();
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, []);
  return m;
}

export function TaskBoard() {
  const { db, me, settings, save, setMyTaskView, watch } = useStore();
  useEffect(() => watch(), [watch]); // עובדים יחד: רענון כל 15 שניות (בנוסף לנקישה בערוץ המשרד)
  const mobile = useMobile();
  const [couple, setCouple] = useState(false);
  const [editing, setEditing] = useState<TeamTask | null>(null);
  // 🗄️ ארכיון: מה שהושלם מוצג מחוק, או מוסתר. לא מוחקים כלום. נשמר במכשיר (לכל עובד)
  const [archive, setArchiveState] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(ARCHIVE_KEY) === "0") setArchiveState(false);
    } catch {}
  }, []);
  const setArchive = (on: boolean) => {
    setArchiveState(on);
    try {
      localStorage.setItem(ARCHIVE_KEY, on ? "1" : "0");
    } catch {}
  };
  const today = todayYmd();
  const view: TaskView = resolveView(me, settings, !!mobile);
  // משימות פתוחות של אירועים שעברו לפני יותר מ-14 יום: לא בתצוגות, אלא בקבוצה סגורה למטה
  // חיפוש (אלמוג 16.12: "כפתור חיפוש בכל טאב"): כותרת, הערות, שם הזוג
  const [q, setQ] = useState("");
  const dq = q.trim();
  const found = useMemo(() => {
    if (!dq) return db.tasks;
    const name = new Map(db.leads.map((l) => [l.id, l.name]));
    return db.tasks.filter((t) => [t.title, t.notes, t.lead_id ? name.get(t.lead_id) : ""].join(" ").includes(dq));
  }, [db.tasks, db.leads, dq]);
  const { active: all, stale } = useMemo(() => splitStale(withCouple(found, couple), db.leads, today), [found, db.leads, couple, today]);
  // משימות שהן שורות בגאנט (מהתבנית): לא בתוך התצוגות, אלא בשורה מקופלת "📋 מהגאנט" (אלמוג 16.12)
  const tasks = useMemo(() => all.filter((t) => !ganttDup(t)), [all]);
  const fromGantt = useMemo(() => sortByDue(all.filter((t) => ganttDup(t) && t.status !== "done")), [all]);
  const coupleCount = db.tasks.filter((t) => t.who === "couple" && t.status !== "done").length;
  const tasksNow = useRef(db.tasks);
  tasksNow.current = db.tasks;
  const put = useCallback(
    (t: TeamTask) => {
      if (t.status === "done" && tasksNow.current.find((x) => x.id === t.id)?.status !== "done") markStep("task"); // היכרות: "סימון משימה הושלם"
      return save("tasks", t);
    },
    [save],
  );
  const views = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // בטלפון שורת התצוגות נגללת לרוחב: התצוגה שנבחרה תמיד גלויה
    const el = views.current?.querySelector<HTMLElement>("[aria-selected=true]");
    if (el && views.current) views.current.scrollLeft += el.getBoundingClientRect().left - views.current.getBoundingClientRect().left - (views.current.clientWidth - el.offsetWidth) / 2;
  }, [view, mobile]);

  if (mobile === null) return null; // עד שיודעים אם זה טלפון (כדי לא להבהב בין תצוגות)
  const ctx: ViewCtx = { tasks, today, put, open: setEditing, showDone: archive, setShowDone: setArchive };
  const doneCount = tasks.filter((t) => t.status === "done").length;
  return (
    <div className="tb">
      <div className="top">
        <div>
          <h1>✅ משימות</h1><HelpTip text={HELP.tasks} />
          <div className="sub">כל המשימות של הצוות: לאירועים ומשימות כלליות</div>
        </div>
        <button
          className={"chip tb-archive ml" + (archive ? " on" : "")}
          aria-pressed={archive}
          data-testid="tasks-archive"
          onClick={() => setArchive(!archive)}
          title={archive ? "משימות שהושלמו מוצגות מחוקות. לחיצה מסתירה אותן (לא נמחקות)" : "משימות שהושלמו מוסתרות. לחיצה מציגה אותן"}
        >
          🗄️ ארכיון ({doneCount}) · {archive ? "מוצג" : "מוסתר"}
        </button>
      </div>
      <div className="tb-bar">
        <div className="seg tb-views" role="tablist" aria-label="תצוגה" ref={views}>
          {TASK_VIEWS.map((v) => (
            <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => view !== v.id && setMyTaskView(v.id)}>
              <span aria-hidden>{v.icon}</span> {v.short}
            </button>
          ))}
        </div>
        <input className="search tb-search" type="search" placeholder="🔍 חיפוש משימה או זוג" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש משימה" />
        <button className={"chip" + (couple ? " on" : "")} aria-pressed={couple} onClick={() => setCouple(!couple)} title="משימות שהזוג עושה וההפקה עוקבת (מוסתרות כברירת מחדל)">
          👰 זוג{coupleCount ? ` (${coupleCount})` : ""}
        </button>
        {me?.task_view && (
          <button className="link tb-reset" onClick={() => setMyTaskView("")} title="חזרה לתצוגה שהמנהל קבע לצוות">
            ברירת המחדל
          </button>
        )}
      </div>
      <QuickAdd view={view} />
      {view === "list" && <ListView {...ctx} />}
      {view === "kanban" && <KanbanView {...ctx} />}
      {view === "event" && <EventView {...ctx} />}
      {view === "person" && <PersonView {...ctx} />}
      {view === "day" && <DayView {...ctx} />}
      <GanttGroup list={fromGantt} today={today} open={setEditing} put={put} />
      <StaleGroup list={stale} open={setEditing} />
      {editing && <TaskSheet task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

const ARCHIVE_KEY = "rever-tasks-archive";
const GANTT_KEY = "rever-tasks-gantt-open";

/** 📋 מהגאנט: משימות פתוחות שהן שורות בגאנט של האירועים. סגור כשנכנסים; מי שפותח, זה נזכר לו במכשיר */
function GanttGroup({ list, today, open, put }: { list: TeamTask[]; today: string; open(t: TeamTask): void; put(t: TeamTask): Promise<unknown> }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(GANTT_KEY) === "1") setOn(true);
    } catch {}
  }, []);
  if (!list.length) return null;
  return (
    <details
      className="card tb-list tb-gantt"
      data-testid="tasks-gantt"
      open={on}
      onToggle={(e) => {
        const v = (e.currentTarget as HTMLDetailsElement).open;
        if (v === on) return;
        setOn(v);
        try {
          localStorage.setItem(GANTT_KEY, v ? "1" : "0");
        } catch {}
      }}
    >
      <summary>
        <h3>
          📋 משימות מהגאנט <span className="tb-cnt">{list.length}</span> <small className="muted">· של כל האירועים, לחיצה פותחת</small>
        </h3>
      </summary>
      <More list={list} render={(t) => <Row key={t.id} t={t} today={today} open={open} put={put} showDone setShowDone={() => {}} />} />
    </details>
  );
}
interface ViewCtx {
  tasks: TeamTask[];
  /** 🗄️ ארכיון: להציג (מחוק) את מה שהושלם */
  showDone: boolean;
  setShowDone(on: boolean): void;
  today: string;
  put(t: TeamTask): Promise<unknown>;
  open(t: TeamTask): void;
}

// ───── חלקים משותפים ─────
function Av({ id }: { id?: string }) {
  const { db } = useStore();
  const m = db.members.find((x) => x.id === id);
  if (!m) return <span className="tb-av none" title="ללא אחראי">?</span>;
  const [bg, fg] = avColor(m.id);
  return (
    <span className="tb-av" style={{ background: bg, color: fg }} title={m.name}>
      {initials(m.name)}
    </span>
  );
}
function EventChip({ t }: { t: TeamTask }) {
  const { db } = useStore();
  const l = t.lead_id ? db.leads.find((x) => x.id === t.lead_id) : undefined;
  if (!l) return <span className="tb-ev gen">🗂️ כללי</span>;
  return (
    <Link className="tb-ev" href={l.status === "won" ? `/events/view?id=${l.id}` : `/leads/view?id=${l.id}`} onClick={(e) => e.stopPropagation()}>
      💍 {l.name}
    </Link>
  );
}
function Due({ t, today }: { t: TeamTask; today: string }) {
  if (!t.due) return null;
  const late = isLate(t, today);
  return <span className={"tb-due" + (late ? " late" : t.due === today ? " today" : "")}>{late ? "⏰ " : ""}{dueLabel(t.due, today)}{t.due_time ? ` · ${t.due_time}` : ""}</span>;
}

function Row({ t, today, open, hideEvent }: { t: TeamTask; hideEvent?: boolean } & Omit<ViewCtx, "tasks">) {
  const late = isLate(t, today);
  const markDone = useTaskDone();
  return (
    // לחיצה על השורה פותחת את המשימה עצמה (חלון), לא את כרטיס האירוע. הסימון והצ'יפ של האירוע: לחיצה משלהם
    <div className={"tb-row" + (t.status === "done" ? " done" : "") + (late ? " late" : "")} data-task={t.id} onClick={(e) => !(e.target as HTMLElement).closest("input,a,button,label") && open(t)}>
      <label className="chk-hit">
        <input type="checkbox" checked={t.status === "done"} onChange={() => void markDone(t)} aria-label={"בוצע: " + t.title} />
      </label>
      <button className="tb-title" onClick={() => open(t)}>
        {t.title}
        {t.notes && <span className="muted"> 📝</span>}
      </button>
      <span className="tb-meta">
        {t.who === "couple" && <span className="tag t-gray" title="הזוג עושה, ההפקה עוקבת">זוג</span>}
        {columnOf(t) === "doing" && <span className="tb-st doing">בטיפול</span>}
        {columnOf(t) === "waiting" && <span className="tb-st waiting">מחכה</span>}
        {!hideEvent && <EventChip t={t} />}
        <Av id={t.assignee} />
        <Due t={t} today={today} />
      </span>
    </div>
  );
}

function More({ list, render, page = PAGE }: { list: TeamTask[]; render(t: TeamTask): React.ReactNode; page?: number }) {
  const [n, setN] = useState(page);
  return (
    <>
      {list.slice(0, n).map(render)}
      {list.length > n && (
        <button className="link tb-more" onClick={() => setN(n + page * 3)}>
          הצג עוד ({list.length - n})
        </button>
      )}
    </>
  );
}

// ───── משימות של אירועים שעברו (מעל 14 יום): קבוצה סגורה + "לסגור את כולן" ─────
function StaleGroup({ list, open }: { list: TeamTask[]; open(t: TeamTask): void }) {
  const { db, save, toast } = useStore();
  const [busy, setBusy] = useState(false);
  if (!list.length) return null;
  const today = todayYmd();
  const leadName = (id?: string) => db.leads.find((l) => l.id === id)?.name ?? "";
  return (
    <details className="card tb-stale" data-testid="tb-stale">
      <summary>
        <span aria-hidden="true">🗂️</span> משימות של אירועים שעברו <span className="tb-cnt">{list.length}</span>
      </summary>
      <p className="muted tb-stale-p">משימות שעוד פתוחות באירועים שהסתיימו לפני יותר משבועיים. לא מופיעות ברשימות, כדי שלא יציפו אותן.</p>
      <button
        type="button"
        className="btn sm danger"
        disabled={busy}
        onClick={async () => {
          if (!(await askConfirm({ title: `לסמן את כל ${list.length} המשימות כבוצעו?`, body: "אפשר לבטל מיד אחרי.", verb: "סימון כבוצעו", danger: false }))) return;
          setBusy(true);
          const prev = list.map((t) => ({ ...t }));
          for (const t of list) await save("tasks", { ...t, status: "done" }, t);
          if (list.length) markStep("task");
          setBusy(false);
          toast(`נסגרו ${prev.length} משימות`, { undo: () => void Promise.all(prev.map((t) => save("tasks", t, { ...t, status: "done" }))) });
        }}
      >
        לסגור את כולן
      </button>
      <More
        list={list}
        render={(t) => (
          <div key={t.id} className="tb-row" onClick={() => open(t)}>
            <span className="tb-title">{t.title}</span>
            <span className="tb-ev">💍 {leadName(t.lead_id)}</span>
            {t.due && <span className="tb-due">{dueLabel(t.due, today)}</span>}
          </div>
        )}
      />
    </details>
  );
}

// ───── "מהיומן של רבר": פריטי משימות מיומן Google (קריאה בלבד) ─────
function CalTodos({ today }: { today: string }) {
  const { db, calDone, save, toast, me } = useStore();
  const [n, setN] = useState(5);
  const list = calTodos(db.calendar_items, db.tasks, today);
  if (!list.length || !calDone) return null;
  const toTask = async (c: CalendarItem) => {
    const t = todoToTask(c, db.members, { id: "tk_" + uid(), meId: me?.id, now: new Date().toISOString() });
    await save("tasks", t);
    toast("נוצרה משימת צוות ✓ (הפריט נשאר ביומן)");
  };
  return (
    <details className="card tb-caltodos" open data-testid="cal-todos">
      <summary>
        <span aria-hidden="true">📅</span> מהיומן של רבר <span className="tb-cnt">{list.length}</span>
        <small className="muted"> · מיומן Google, לקריאה. ✓ נשמר רק ברבר</small>
      </summary>
      {list.slice(0, n).map((c) => {
        const day = ilDay(c.start);
        const who = assigneeHint(c.title, db.members);
        return (
          <div key={c.id} className="tb-row tb-calrow" data-cal={c.id}>
            <label className="chk-hit">
              <input
                type="checkbox"
                aria-label={"בוצע: " + c.title}
                onChange={async () => {
                  await calDone(c.id, true);
                  markStep("task");
                  toast(`✓ בוצע: ${c.title.length > 28 ? c.title.slice(0, 27) + "…" : c.title}`, { undo: () => void calDone(c.id, false) });
                }}
              />
            </label>
            <span className="tb-title tb-caltitle">{c.title}</span>
            {day < today && <span className="tb-due late">⏰ {dueLabel(day, today)}</span>}
            {who && <span className="tb-who-hint" title="רמז לפי השם בכותרת">👤 {db.members.find((m) => m.id === who)?.name}?</span>}
            <button type="button" className="btn sm" onClick={() => void toTask(c)}>
              להפוך למשימת צוות
            </button>
          </div>
        );
      })}
      {list.length > n && (
        <button className="link tb-more" onClick={() => setN(n + 15)}>
          הצג עוד ({list.length - n})
        </button>
      )}
    </details>
  );
}

// ───── הוספה מהירה ─────
function QuickAdd({ view }: { view: TaskView }) {
  const { db, me, save } = useStore();
  const today = todayYmd();
  const [title, setTitle] = useState("");
  const [lead, setLead] = useState("");
  const [who, setWho] = useState(me?.id ?? "");
  const [when, setWhen] = useState<When | string>(view === "day" ? "today" : "none");
  const events = useMemo(() => eventOptions(db.leads, today), [db.leads, today]);
  // שורה אחת: הכותרת + "הוספה". האירוע / מי / מתי מופיעים רק כשמתחילים לכתוב (או בפוקוס) — הרשימה עולה למעלה
  const [focus, setFocus] = useState(false);
  const open = focus || !!title;
  return (
    <form
      className={"card tb-add" + (open ? " open" : "")}
      onFocus={() => setFocus(true)}
      // סגירה באיחור קטן: אחרת השורה מתכווצת באמצע לחיצה (mousedown → blur) והלחיצה נוחתת על משהו אחר
      onBlur={(e) => {
        const form = e.currentTarget;
        setTimeout(() => !form.contains(document.activeElement) && setFocus(false), 250);
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        const t = quickTask({ title, leadId: lead, assignee: who, when }, { id: "tk_" + uid(), meId: me?.id, today, now: new Date().toISOString() });
        if (!t) return;
        setTitle("");
        await save("tasks", t);
      }}
    >
      <div className="tb-add-line">
        <input className="search tb-add-title" placeholder="+ משימה חדשה…" aria-label="משימה חדשה" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn pri" disabled={!title.trim()}>
          הוספה
        </button>
      </div>
      <div className="tb-add-chips" hidden={!open}>
        <label className={"chip tb-sel" + (lead ? " on" : "")}>
          <select aria-label="אירוע" value={lead} onChange={(e) => setLead(e.target.value)}>
            <option value="">🗂️ כללי</option>
            {events.map((l) => (
              <option key={l.id} value={l.id}>
                💍 {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="chip tb-sel">
          <select aria-label="מי" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">👤 ללא אחראי</option>
            {db.members.filter((m) => m.active).map((m) => (
              <option key={m.id} value={m.id}>
                👤 {m.id === me?.id ? "אני" : m.name}
              </option>
            ))}
          </select>
        </label>
        {WHENS.map((w) => (
          <button type="button" key={w.id} className={"chip" + (when === w.id ? " on" : "")} aria-pressed={when === w.id} onClick={() => setWhen(w.id)}>
            {w.label}
          </button>
        ))}
        <label className={"chip tb-sel" + (/^\d{4}/.test(when) ? " on" : "")}>
          📅
          <input type="date" lang="he-IL" aria-label="תאריך" value={/^\d{4}/.test(when) ? when : ""} onChange={(e) => setWhen(e.target.value || "none")} />
        </label>
      </div>
    </form>
  );
}

// ───── 1. רשימה לפי זמן ─────
function ListView(c: ViewCtx) {
  const g = timeGroups(c.tasks, c.today);
  const done = sortByDue(c.tasks.filter((t) => t.status === "done")).reverse();
  const { showDone } = c;
  const empty = BUCKETS.every((b) => !g[b.id].length);
  return (
    <>
    <CalTodos today={c.today} />
    <div className="card tb-list">
      {empty && <div className="muted tb-empty">אין משימות פתוחות 🎉</div>}
      {BUCKETS.map((b) =>
        !g[b.id].length ? null : b.id === "far" ? (
          // מעל 30 יום: סגור כברירת מחדל
          <details key={b.id} className={"tb-sec " + b.id} data-bucket={b.id}>
            <summary>
              <h3>
                {b.label} <span className="tb-cnt">{g[b.id].length}</span> <small className="muted">· מעל 30 יום</small>
              </h3>
            </summary>
            <More list={g[b.id]} render={(t) => <Row key={t.id} t={t} {...c} />} />
          </details>
        ) : (
          <section key={b.id} className={"tb-sec " + b.id} data-bucket={b.id}>
            <h3>
              {b.label} <span className="tb-cnt">{g[b.id].length}</span>
            </h3>
            <More list={g[b.id]} render={(t) => <Row key={t.id} t={t} {...c} />} />
          </section>
        ),
      )}
      {/* 🗄️ ארכיון: מה שהושלם, מחוק, בקבוצה סגורה בסוף (או מוסתר לגמרי) */}
      {done.length > 0 && showDone && (
        <details className="tb-arch" data-bucket="archive">
          <summary>
            <h3>
              🗄️ ארכיון · הושלמו <span className="tb-cnt">{done.length}</span>
            </h3>
          </summary>
          <More list={done} render={(t) => <Row key={t.id} t={t} {...c} />} />
        </details>
      )}
    </div>
    </>
  );
}

// ───── גרירה (עכבר ומגע): כרטיס → עמודה עם data-drop ─────
function useDrag(onDrop: (taskId: string, col: string) => void) {
  const [drag, setDrag] = useState<{ id: string; title: string; x: number; y: number; over: string | null } | null>(null);
  const st = useRef<{ id: string; title: string; x0: number; y0: number; x: number; y: number; on: boolean; pid: number; box: HTMLElement | null } | null>(null);
  const suppress = useRef(false);
  const overAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest("[data-drop]") as HTMLElement | null)?.dataset.drop ?? null;
  useEffect(() => {
    let raf = 0;
    const show = (s: NonNullable<typeof st.current>) => setDrag({ id: s.id, title: s.title, x: s.x, y: s.y, over: overAt(s.x, s.y) });
    // ליד הקצה של הלוח (בטלפון העמודות נגללות לרוחב): הלוח נגלל לבד כל עוד מחזיקים שם
    const edge = () => {
      const s = st.current;
      raf = 0;
      if (!s?.on || !s.box) return;
      const r = s.box.getBoundingClientRect(), zone = Math.min(48, r.width / 6);
      const dx = s.x < r.left + zone ? -14 : s.x > r.right - zone ? 14 : 0;
      if (dx) {
        const before = s.box.scrollLeft;
        s.box.scrollLeft += dx;
        if (s.box.scrollLeft !== before) show(s);
      }
      raf = requestAnimationFrame(edge);
    };
    const move = (e: PointerEvent) => {
      const s = st.current;
      if (!s || e.pointerId !== s.pid) return;
      s.x = e.clientX;
      s.y = e.clientY;
      if (!s.on && Math.hypot(e.clientX - s.x0, e.clientY - s.y0) < 6) return;
      if (!s.on) s.box?.classList.add("snapless"); // הצמדת העמודות מחזירה כל גלילה קטנה למקום: כבויה בזמן גרירה
      s.on = true;
      e.preventDefault();
      show(s);
      if (!raf) raf = requestAnimationFrame(edge);
    };
    const up = (e: PointerEvent) => {
      const s = st.current;
      if (!s || e.pointerId !== s.pid) return;
      st.current = null;
      s.box?.classList.remove("snapless");
      if (s.on) {
        suppress.current = true;
        setTimeout(() => (suppress.current = false), 0);
        const col = overAt(e.clientX, e.clientY);
        if (col) onDrop(s.id, col);
      }
      setDrag(null);
    };
    const cancel = () => {
      st.current?.box?.classList.remove("snapless");
      st.current = null;
      setDrag(null);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [onDrop]);
  /** עכבר: מכל הכרטיס. מגע: רק מהידית ⠿ (כדי שגלילה של הלוח תמשיך לעבוד) */
  const start = (t: TeamTask) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const handle = (e.target as HTMLElement).closest(".tb-handle");
    if (e.pointerType !== "mouse" && !handle) return;
    if (!handle && (e.target as HTMLElement).closest("input,select,a,textarea")) return;
    if (handle) (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); // מגע: התנועה מגיעה לחלון, לא נתקעת על הידית
    st.current = { id: t.id, title: t.title, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, pid: e.pointerId, box: (e.currentTarget as HTMLElement).closest(".tb-cols") };
  };
  const ghost = drag && (
    <div className="tb-ghost" style={{ left: drag.x, top: drag.y }} aria-hidden>
      {drag.title}
    </div>
  );
  return { start, ghost, dragging: drag?.id ?? null, over: drag?.over ?? null, clickOk: () => !suppress.current };
}

/** חלופה לגרירה: "⋯" בכרטיס (או לחיצה ארוכה במגע) → "העבר ל: …". מקלדת: Enter פותח, חצים בין האפשרויות, Esc סוגר */
type MoveTo = { title: string; opts: { id: string; label: string }[]; onPick(t: TeamTask, id: string): void };
function MoveMenu({ t, move, open, setOpen }: { t: TeamTask; move: MoveTo; open: boolean; setOpen(o: boolean): void }) {
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return setPos(null);
    // מיקום קבוע ליד ה-⋯ (לא נחתך בתוך עמודה שגוללת לרוחב), בתוך המסך
    const r = btn.current!.getBoundingClientRect();
    const w = 190, h = 52 + move.opts.length * 46;
    setPos({ left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), top: r.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4 });
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, { capture: true, passive: true, once: true });

    const out = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && e.target !== btn.current && setOpen(false);
    document.addEventListener("pointerdown", out);
    return () => (document.removeEventListener("pointerdown", out), window.removeEventListener("scroll", close, { capture: true }));
  }, [open, setOpen, move.opts.length]);
  // אחרי שהחלון קיבל מקום (גלוי): פוקוס לאפשרות הראשונה
  useEffect(() => {
    if (open && pos) menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
  }, [open, pos]);
  const key = (e: React.KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setOpen(false), btn.current?.focus());
    else if (e.key === "ArrowDown") (e.preventDefault(), items[(i + 1) % items.length]?.focus());
    else if (e.key === "ArrowUp") (e.preventDefault(), items[(i - 1 + items.length) % items.length]?.focus());
    else if (e.key === "Tab") setOpen(false);
  };
  return (
    <span className="tb-mv" onPointerDown={(e) => e.stopPropagation()}>
      <button ref={btn} type="button" className="tb-mv-b" aria-haspopup="menu" aria-expanded={open} aria-label={`${move.title}: ${t.title}`} title={move.title} onClick={() => setOpen(!open)}>
        ⋯
      </button>
      {open && (
        <div ref={menu} className="tb-mv-menu" role="menu" aria-label={move.title} onKeyDown={key} style={pos ?? { visibility: "hidden" }}>
          <b className="tb-mv-h" aria-hidden="true">{move.title}:</b>
          {move.opts.map((o) => (
            <button key={o.id} type="button" role="menuitem" className="tb-mv-i" data-to={o.id} onClick={() => (setOpen(false), move.onPick(t, o.id), btn.current?.focus())}>
              {o.label}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

function Card({ t, today, open, start, dragging, clickOk, hideWho, move }: { t: TeamTask; start(t: TeamTask): (e: React.PointerEvent) => void; dragging: string | null; clickOk(): boolean; hideWho?: boolean; move?: MoveTo } & Omit<ViewCtx, "tasks">) {
  const markDone = useTaskDone();
  const [menu, setMenu] = useState(false);
  // לחיצה ארוכה (מגע, לא על הידית): פותחת את "העבר ל"
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; fired: boolean } | null>(null);
  const down = (e: React.PointerEvent) => {
    start(t)(e);
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
    if (!move || e.pointerType === "mouse" || (e.target as HTMLElement).closest(".tb-handle,input,label,.tb-mv")) return;
    const p = { x: e.clientX, y: e.clientY, fired: false, timer: setTimeout(() => ((p.fired = true), setMenu(true)), 550) };
    press.current = p;
  };
  const cancelPress = () => press.current && clearTimeout(press.current.timer);
  const movePress = (e: React.PointerEvent) => press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10 && cancelPress();
  return (
    <div
      className={"tb-card" + (dragging === t.id ? " dragging" : "") + (t.status === "done" ? " done" : "") + (isLate(t, today) ? " late" : "") + (menu ? " menu-open" : "")}
      data-task={t.id}
      onPointerDown={down}
      onPointerMove={movePress}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={(e) => move && press.current?.fired && e.preventDefault()}
    >
      <div className="tb-card-top">
        <span className="tb-handle" aria-label="גרירה" title="גררו לעמודה אחרת">
          ⠿
        </span>
        <label className="chk-hit">
          <input type="checkbox" checked={t.status === "done"} onChange={() => void markDone(t)} aria-label={"בוצע: " + t.title} />
        </label>
        <button className="tb-title" onClick={() => clickOk() && !press.current?.fired && open(t)}>
          {t.title}
        </button>
        {move && <MoveMenu t={t} move={move} open={menu} setOpen={setMenu} />}
      </div>
      <div className="tb-meta">
        {t.who === "couple" && <span className="tag t-gray">זוג</span>}
        <EventChip t={t} />
        {!hideWho && <Av id={t.assignee} />}
        <Due t={t} today={today} />
      </div>
    </div>
  );
}

// ───── 2. קנבן ─────
function KanbanView(c: ViewCtx) {
  const byId = useMemo(() => new Map(c.tasks.map((t) => [t.id, t])), [c.tasks]);
  const { put } = c;
  const onDrop = useCallback(
    (id: string, col: string) => {
      const t = byId.get(id);
      if (t && columnOf(t) !== col) put(moveToColumn(t, col as Column));
    },
    [byId, put],
  );
  const d = useDrag(onDrop);
  const moveCols = (t: TeamTask): MoveTo => ({ title: "העבר ל", opts: COLUMNS.filter((x) => x.id !== columnOf(t)).map((x) => ({ id: x.id, label: x.label })), onPick: (x, id) => onDrop(x.id, id) });
  const cols = COLUMNS.map((col) => {
    const list = c.tasks.filter((t) => columnOf(t) === col.id);
    return { ...col, list: col.id === "done" ? [...list].sort((a, b) => (b.done_at ?? b.due ?? "").localeCompare(a.done_at ?? a.due ?? "")) : sortByDue(list) };
  });
  return (
    <div className="tb-cols kanban">
      {cols.map((col) => (
        <div key={col.id} className={"tb-col c-" + col.id + (d.over === col.id ? " over" : "")} data-drop={col.id} data-col={col.id}>
          <h3>
            {col.label} <span className="tb-cnt">{col.list.length}</span>
          </h3>
          {(col.id !== "done" || c.showDone) && <More list={col.list} page={col.id === "done" ? 6 : 12} render={(t) => <Card key={t.id} t={t} {...c} start={d.start} dragging={d.dragging} clickOk={d.clickOk} move={moveCols(t)} />} />}
          {col.id === "done" && !c.showDone && col.list.length > 0 && <div className="tb-drop-hint">🗄️ הארכיון מוסתר</div>}
          {!col.list.length && <div className="tb-drop-hint">גררו לכאן</div>}
        </div>
      ))}
      {d.ghost}
    </div>
  );
}

// ───── 3. לפי אירוע ─────
function EventView(c: ViewCtx) {
  const { db } = useStore();
  const { events, general } = eventGroups(c.tasks, db.leads, c.today);
  const [openIds, setOpen] = useState<Set<string>>(() => new Set(events[0] ? [events[0].lead.id] : ["general"]));
  const toggle = (id: string) => setOpen((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  const block = (id: string, head: React.ReactNode, list: TeamTask[], pct: number, done: number) => {
    const on = openIds.has(id);
    const open = sortByDue(list.filter((t) => t.status !== "done"));
    const fin = list.filter((t) => t.status === "done");
    return (
      <div key={id} className={"card tb-acc" + (on ? " on" : "")} data-event={id}>
        <button className="tb-acc-h" aria-expanded={on} onClick={() => toggle(id)}>
          <span className="tb-acc-t">{head}</span>
          <span className="tb-prog" aria-label={`${pct}% הושלמו`}>
            <span className="tb-pbar">
              <i style={{ width: pct + "%" }} />
            </span>
            <b>{pct}%</b>
            <small>
              {done}/{list.length}
            </small>
          </span>
          <span className="tb-caret">{on ? "▾" : "◂"}</span>
        </button>
        {on && (
          <div className="tb-acc-b">
            {!open.length && <div className="muted tb-empty">הכל הושלם 🎉</div>}
            <More list={open} render={(t) => <Row key={t.id} t={t} {...c} hideEvent />} />
            {fin.length > 0 && c.showDone && <More list={fin} page={3} render={(t) => <Row key={t.id} t={t} {...c} hideEvent />} />}
          </div>
        )}
      </div>
    );
  };
  const dateOf = (l: Lead) => (l.event_date ? ` · ${l.event_date.slice(8, 10)}.${l.event_date.slice(5, 7)}.${l.event_date.slice(2, 4)}` : " · בלי תאריך");
  const gp = general.length ? Math.round((general.filter((t) => t.status === "done").length / general.length) * 100) : 0;
  return (
    <div className="tb-events">
      {!events.length && !general.length && <div className="card muted tb-empty">אין משימות</div>}
      {events.map((g) =>
        block(
          g.lead.id,
          <>
            💍 <b>{g.lead.name}</b>
            <span className="muted">{dateOf(g.lead)}</span>
          </>,
          g.tasks,
          g.pct,
          g.done,
        ),
      )}
      {general.length > 0 &&
        block(
          "general",
          <>
            🗂️ <b>משימות כלליות</b>
          </>,
          general,
          gp,
          general.filter((t) => t.status === "done").length,
        )}
    </div>
  );
}

// ───── 4. לפי אדם ─────
function PersonView(c: ViewCtx) {
  const { db } = useStore();
  const byId = useMemo(() => new Map(c.tasks.map((t) => [t.id, t])), [c.tasks]);
  const { put } = c;
  const onDrop = useCallback(
    (id: string, col: string) => {
      const t = byId.get(id);
      const to = col === "none" ? undefined : col;
      if (t && (t.assignee || undefined) !== to) put(assignTo(t, to));
    },
    [byId, put],
  );
  const d = useDrag(onDrop);
  const cols = personColumns(c.tasks, db.members);
  const movePeople = (t: TeamTask): MoveTo => ({ title: "שיוך ל", opts: cols.filter((x) => (x.id ?? "none") !== (t.assignee ?? "none")).map((x) => ({ id: x.id ?? "none", label: x.name })), onPick: (x, id) => onDrop(x.id, id) });
  return (
    <div className="tb-cols people">
      {cols.map((col) => (
        <div key={col.id ?? "none"} className={"tb-col" + (d.over === (col.id ?? "none") ? " over" : "")} data-drop={col.id ?? "none"} data-col={col.id ?? "none"}>
          <h3>
            {col.id ? <Av id={col.id} /> : <span className="tb-av none">?</span>} {col.name} <span className="tb-cnt">{col.tasks.length}</span>
          </h3>
          <More list={col.tasks} page={12} render={(t) => <Card key={t.id} t={t} {...c} start={d.start} dragging={d.dragging} clickOk={d.clickOk} hideWho move={movePeople(t)} />} />
          {!col.tasks.length && <div className="tb-drop-hint">גררו לכאן כדי לשייך</div>}
        </div>
      ))}
      {d.ghost}
    </div>
  );
}

// ───── 5. היום שלי ─────
function DayView(c: ViewCtx) {
  const { db, me } = useStore();
  const [f, setF] = useState<DayFilter>("mine");
  const [lead, setLead] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const scope = f === "mine" ? dayFilter(c.tasks, "mine", me?.id, c.today) : c.tasks; // המספרים: שלי, או של כל הצוות
  const s = dayStats(scope, c.today);
  const strip = weekStrip(scope, c.today);
  let list = dayFilter(c.tasks, f, me?.id, c.today, lead).filter((t) => t.status !== "done");
  if (day) list = list.filter((t) => t.due === day);
  list = sortByDue(list);
  const events = eventOptions(db.leads, c.today).filter((l) => c.tasks.some((t) => t.lead_id === l.id));
  return (
    <div className="tb-day">
      <div className="tb-kpis">
        <div className={"tb-kpi" + (s.overdue ? " red" : "")}>
          <b>{s.overdue}</b>באיחור
        </div>
        <div className="tb-kpi">
          <b>{s.today}</b>היום
        </div>
        <div className="tb-kpi">
          <b>{s.week}</b>השבוע
        </div>
        <div className="tb-kpi green">
          <b>{s.doneWeek}</b>הושלמו השבוע
        </div>
      </div>
      <div className="card tb-strip" role="group" aria-label="7 הימים הקרובים">
        {strip.map((x, i) => (
          <button key={x.date} className={"tb-strip-d" + (day === x.date ? " on" : "") + (i === 0 ? " today" : "")} aria-pressed={day === x.date} onClick={() => setDay(day === x.date ? null : x.date)}>
            <small>{i === 0 ? "היום" : DAYS[new Date(x.date + "T00:00:00").getDay()]}</small>
            <b>{+x.date.slice(8, 10)}</b>
            <span className="tb-dots" aria-label={`${x.count} משימות`}>
              {Array.from({ length: Math.min(x.count, 4) }, (_, k) => (
                <i key={k} className={x.late && k === 0 ? "late" : ""} />
              ))}
              {x.count > 4 && <em>+</em>}
            </span>
          </button>
        ))}
      </div>
      <div className="tb-filters chips">
        {DAY_FILTERS.map((x) => (
          <button key={x.id} className={"chip" + (f === x.id ? " on" : "")} aria-pressed={f === x.id} onClick={() => setF(x.id)}>
            {x.label}
          </button>
        ))}
        {f === "event" && (
          <select className="chip" aria-label="בחירת אירוע" value={lead} onChange={(e) => setLead(e.target.value)}>
            <option value="">כל האירועים</option>
            <option value="general">🗂️ כללי</option>
            {events.map((l) => (
              <option key={l.id} value={l.id}>
                💍 {l.name}
              </option>
            ))}
          </select>
        )}
        {day && (
          <button className="link" onClick={() => setDay(null)}>
            ✕ {dueLabel(day, c.today)}
          </button>
        )}
      </div>
      <div className="card tb-list">
        <h3 className="tb-mine-h">{f === "mine" ? "המשימות שלי" : f === "late" ? "באיחור" : "משימות"} <span className="tb-cnt">{list.length}</span></h3>
        {!list.length && <div className="muted tb-empty">{f === "mine" ? "אין לך משימות פתוחות כאן 🎉" : "אין משימות"}</div>}
        <More list={list} render={(t) => <Row key={t.id} t={t} {...c} />} />
      </div>
      <CalTodos today={c.today} />
    </div>
  );
}

/** הגדרות (מנהל): התצוגה שכל הצוות פותח כברירת מחדל ב"משימות שוטפות". כל עובד יכול לבחור אחרת לעצמו */
export function TaskViewSettings() {
  const { db, save, toast } = useStore();
  const cur = db.settings[0];
  if (!cur) return null;
  return (
    <div className="card">
      <h2>✅ משימות: תצוגת ברירת מחדל לצוות</h2>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <select
          aria-label="תצוגת ברירת מחדל לצוות"
          value={cur.task_view ?? ""}
          onChange={async (e) => {
            const v = e.target.value as TaskView | "";
            await save("settings", { ...cur, task_view: v || undefined }, cur);
            toast("ברירת המחדל לצוות נשמרה");
          }}
        >
          <option value="">אוטומטי: &quot;היום שלי&quot; בטלפון, &quot;רשימה לפי זמן&quot; במחשב</option>
          {TASK_VIEWS.map((v) => (
            <option key={v.id} value={v.id}>
              {v.icon} {v.label}
            </option>
          ))}
        </select>
        <span className="muted" style={{ fontSize: 13 }}>
          עובד שבחר תצוגה לעצמו ממשיך לראות את שלו
        </span>
      </div>
    </div>
  );
}
