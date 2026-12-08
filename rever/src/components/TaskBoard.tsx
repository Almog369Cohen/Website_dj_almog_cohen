"use client";
import "./taskboard.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { Modal } from "./ui";
import { DAYS, initials, todayYmd, uid } from "@/lib/format";
import {
  BUCKETS, COLUMNS, DAY_FILTERS, TASK_VIEWS, WHENS, addDays, assignTo, canEditContent, columnOf, dayFilter, dayStats, eventGroups, eventOptions,
  isLate, moveToColumn, personColumns, quickTask, resolveView, sortByDue, timeGroups, toggleDone, weekStrip, withCouple,
  type Column, type DayFilter, type When,
} from "@/lib/taskBoard";
import type { Lead, Member, TaskView, TeamTask } from "@/lib/types";

/**
 * "✅ משימות שוטפות": כל משימות הצוות בחמש תצוגות. כל עובד בוחר תצוגה, והיא נשמרת אצלו בשרת (עוברת בין מכשירים).
 * שמירה = save("tasks") הרגיל: אותו תור, אותה גרסת שורה, ונקישה בערוץ המשרד כך שכולם רואים מיד (כמו המשימות בכרטיס האירוע).
 */

const PAGE = 8; // "הצג עוד"
const AV_COLORS = [["#eaf1fd", "#2f6fde"], ["#e5f6ee", "#1f9d63"], ["#fbf4e6", "#b8893a"], ["#f1edfc", "#7b5cd6"], ["#fdf0e3", "#d9761e"], ["#fcebeb", "#d64545"]];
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
  const today = todayYmd();
  const view: TaskView = resolveView(me, settings, !!mobile);
  const tasks = useMemo(() => withCouple(db.tasks, couple), [db.tasks, couple]);
  const coupleCount = db.tasks.filter((t) => t.who === "couple" && t.status !== "done").length;
  const put = useCallback((t: TeamTask) => save("tasks", t), [save]);
  const views = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // בטלפון שורת התצוגות נגללת לרוחב: התצוגה שנבחרה תמיד גלויה
    const el = views.current?.querySelector<HTMLElement>("[aria-selected=true]");
    if (el && views.current) views.current.scrollLeft += el.getBoundingClientRect().left - views.current.getBoundingClientRect().left - (views.current.clientWidth - el.offsetWidth) / 2;
  }, [view, mobile]);

  if (mobile === null) return null; // עד שיודעים אם זה טלפון (כדי לא להבהב בין תצוגות)
  const ctx: ViewCtx = { tasks, today, put, open: setEditing };
  return (
    <div className="tb">
      <div className="top">
        <div>
          <h1>✅ משימות שוטפות</h1>
          <div className="sub">כל המשימות של הצוות: לאירועים ומשימות כלליות</div>
        </div>
      </div>
      <div className="tb-bar">
        <div className="seg tb-views" role="tablist" aria-label="תצוגה" ref={views}>
          {TASK_VIEWS.map((v) => (
            <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => view !== v.id && setMyTaskView(v.id)}>
              <span aria-hidden>{v.icon}</span> {v.short}
            </button>
          ))}
        </div>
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
      {editing && <TaskEdit t={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

interface ViewCtx {
  tasks: TeamTask[];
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
  return <span className={"tb-due" + (late ? " late" : t.due === today ? " today" : "")}>{late ? "⏰ " : ""}{dueLabel(t.due, today)}</span>;
}

function Row({ t, today, put, open, hideEvent }: { t: TeamTask; hideEvent?: boolean } & Omit<ViewCtx, "tasks">) {
  const late = isLate(t, today);
  return (
    <div className={"tb-row" + (t.status === "done" ? " done" : "") + (late ? " late" : "")} data-task={t.id}>
      <input type="checkbox" checked={t.status === "done"} onChange={() => put(toggleDone(t))} aria-label={"בוצע: " + t.title} />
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

// ───── הוספה מהירה ─────
function QuickAdd({ view }: { view: TaskView }) {
  const { db, me, save } = useStore();
  const today = todayYmd();
  const [title, setTitle] = useState("");
  const [lead, setLead] = useState("");
  const [who, setWho] = useState(me?.id ?? "");
  const [when, setWhen] = useState<When | string>(view === "day" ? "today" : "none");
  const events = useMemo(() => eventOptions(db.leads, today), [db.leads, today]);
  return (
    <form
      className="card tb-add"
      onSubmit={async (e) => {
        e.preventDefault();
        const t = quickTask({ title, leadId: lead, assignee: who, when }, { id: "tk_" + uid(), meId: me?.id, today, now: new Date().toISOString() });
        if (!t) return;
        setTitle("");
        await save("tasks", t);
      }}
    >
      <input className="search tb-add-title" placeholder="+ משימה חדשה… (Enter להוספה)" aria-label="משימה חדשה" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      <div className="tb-add-chips">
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
          <input type="date" aria-label="תאריך" value={/^\d{4}/.test(when) ? when : ""} onChange={(e) => setWhen(e.target.value || "none")} />
        </label>
        <button className="btn sm pri" disabled={!title.trim()}>
          הוספה
        </button>
      </div>
    </form>
  );
}

// ───── 1. רשימה לפי זמן ─────
function ListView(c: ViewCtx) {
  const g = timeGroups(c.tasks, c.today);
  const done = sortByDue(c.tasks.filter((t) => t.status === "done")).reverse();
  const [showDone, setShowDone] = useState(false);
  const empty = BUCKETS.every((b) => !g[b.id].length);
  return (
    <div className="card tb-list">
      {empty && <div className="muted tb-empty">אין משימות פתוחות 🎉</div>}
      {BUCKETS.map((b) =>
        g[b.id].length ? (
          <section key={b.id} className={"tb-sec " + b.id} data-bucket={b.id}>
            <h3>
              {b.label} <span className="tb-cnt">{g[b.id].length}</span>
            </h3>
            <More list={g[b.id]} render={(t) => <Row key={t.id} t={t} {...c} />} />
          </section>
        ) : null,
      )}
      {done.length > 0 && (
        <button className="link tb-more" onClick={() => setShowDone(!showDone)}>
          {showDone ? "הסתרת" : "הצגת"} משימות שהושלמו ({done.length})
        </button>
      )}
      {showDone && <More list={done} render={(t) => <Row key={t.id} t={t} {...c} />} />}
    </div>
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

function Card({ t, today, open, start, dragging, clickOk, put, hideWho }: { t: TeamTask; start(t: TeamTask): (e: React.PointerEvent) => void; dragging: string | null; clickOk(): boolean; hideWho?: boolean } & Omit<ViewCtx, "tasks">) {
  return (
    <div className={"tb-card" + (dragging === t.id ? " dragging" : "") + (t.status === "done" ? " done" : "") + (isLate(t, today) ? " late" : "")} data-task={t.id} onPointerDown={start(t)}>
      <div className="tb-card-top">
        <span className="tb-handle" aria-label="גרירה" title="גררו לעמודה אחרת">
          ⠿
        </span>
        <input type="checkbox" checked={t.status === "done"} onChange={() => put(toggleDone(t))} aria-label={"בוצע: " + t.title} />
        <button className="tb-title" onClick={() => clickOk() && open(t)}>
          {t.title}
        </button>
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
          <More list={col.list} page={col.id === "done" ? 6 : 12} render={(t) => <Card key={t.id} t={t} {...c} start={d.start} dragging={d.dragging} clickOk={d.clickOk} />} />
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
            {fin.length > 0 && <More list={fin} page={3} render={(t) => <Row key={t.id} t={t} {...c} hideEvent />} />}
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
  return (
    <div className="tb-cols people">
      {cols.map((col) => (
        <div key={col.id ?? "none"} className={"tb-col" + (d.over === (col.id ?? "none") ? " over" : "")} data-drop={col.id ?? "none"} data-col={col.id ?? "none"}>
          <h3>
            {col.id ? <Av id={col.id} /> : <span className="tb-av none">?</span>} {col.name} <span className="tb-cnt">{col.tasks.length}</span>
          </h3>
          <More list={col.tasks} page={12} render={(t) => <Card key={t.id} t={t} {...c} start={d.start} dragging={d.dragging} clickOk={d.clickOk} hideWho />} />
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
    </div>
  );
}

// ───── עריכה ─────
function TaskEdit({ t, onClose }: { t: TeamTask; onClose(): void }) {
  const { db, me, save, remove, can } = useStore();
  const [f, setF] = useState<TeamTask>(t);
  const locked = !canEditContent(t, me);
  const creator = db.members.find((m) => m.id === t.created_by)?.name;
  const canDelete = can("delete") || t.created_by === me?.id; // כמו בשרת: הרשאת מחיקה, או מי שיצר
  const events = eventOptions(db.leads, todayYmd());
  const lead = t.lead_id ? db.leads.find((l) => l.id === t.lead_id) : undefined;
  const members: Member[] = db.members.filter((m) => m.active || m.id === f.assignee);
  return (
    <Modal title={t.who === "couple" ? "משימה של הזוג" : "משימה"} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await save("tasks", { ...f, title: f.title.trim().slice(0, 200) || t.title, notes: f.notes?.trim() || undefined }, t); // רק מה ששיניתי
          onClose();
        }}
      >
        <div className="form">
          <div className="f full">
            <label>משימה</label>
            <input required maxLength={200} disabled={locked} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </div>
          <div className="f">
            <label>אחראי</label>
            <select value={f.assignee ?? ""} onChange={(e) => setF({ ...f, assignee: e.target.value || undefined })}>
              <option value="">ללא</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <label>עד מתי</label>
            <input type="date" disabled={locked} value={f.due ?? ""} onChange={(e) => setF({ ...f, due: e.target.value || undefined })} />
          </div>
          <div className="f">
            <label>סטטוס</label>
            <select value={columnOf(f)} onChange={(e) => setF(moveToColumn(f, e.target.value as Column))}>
              {COLUMNS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <label>אירוע</label>
            <select disabled={locked || !!t.template_id} value={f.lead_id ?? ""} onChange={(e) => setF({ ...f, lead_id: e.target.value || undefined })}>
              <option value="">🗂️ כללי</option>
              {lead && !events.includes(lead) && <option value={lead.id}>💍 {lead.name}</option>}
              {events.map((l) => (
                <option key={l.id} value={l.id}>
                  💍 {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="f full">
            <label>הערות</label>
            <textarea rows={3} maxLength={1000} disabled={locked} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
        </div>
        {locked && <p className="muted tb-note">👰 משימה של הזוג (מהגאנט): את התוכן עורך רק מנהל. אפשר לסמן, לשנות סטטוס ולשייך.</p>}
        {t.template_id && <p className="muted tb-note">🔁 נוצרה מתבנית האירוע.</p>}
        {creator && <p className="muted tb-note">נוצרה על ידי {creator}</p>}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn pri">שמירה</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {canDelete && (
            <button
              type="button"
              className="btn danger ml"
              onClick={async () => {
                if (!confirm("למחוק את המשימה?")) return;
                await remove("tasks", t.id);
                onClose();
              }}
            >
              מחיקה
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** הגדרות (מנהל): התצוגה שכל הצוות פותח כברירת מחדל ב"משימות שוטפות". כל עובד יכול לבחור אחרת לעצמו */
export function TaskViewSettings() {
  const { db, save, toast } = useStore();
  const cur = db.settings[0];
  if (!cur) return null;
  return (
    <div className="card">
      <h2>✅ משימות שוטפות: תצוגת ברירת מחדל לצוות</h2>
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
