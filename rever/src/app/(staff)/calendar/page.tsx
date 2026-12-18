"use client";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useDocTitle } from "@/components/BackBar";
import { urlParam, useUrlWriter } from "@/lib/nav";
import { useStore } from "@/lib/store";
import {
  addDays,
  agendaItems,
  calendarCats,
  catOf,
  dayKeyOf,
  endOf,
  daysInRange,
  groupByDay,
  isTaskItem,
  isTaskLike,
  layoutGrid,
  stepCursor,
  viewDays,
  type AgendaItem,
  type CalendarCat,
  type CalView,
} from "@/lib/agenda";
import { GcalSyncButton } from "@/components/Gcal";
import { CalStaleBanner } from "@/components/CalStale";
import { DAYS, MONTHS, sameDay, time, ymd } from "@/lib/format";
import { CalendarModal } from "@/components/forms";
import { CategoriesModal } from "@/components/CalendarCats";
import { TaskSheet, useToggleDone } from "@/components/TaskSheet";
import { QuickTask } from "@/components/QuickAdd";
import { EditGoogleItem, useGcalWrite } from "@/components/GcalMeetingForms";
import { useCalDrag } from "@/components/CalDrag";
import { dragKind, dropPatch, dropText } from "@/lib/calDrag";
import { legendItems } from "@/lib/meetingKinds";
import { creatorName, googleOpenLink, linkParts, recurrenceText } from "@/lib/gcalDetails";
import { nameSuggestions } from "../../../../supabase/functions/_shared/meetingLink";
import type { Member } from "@/lib/types";
import { WaCompose } from "@/components/LeadContact";
import "./gcal.css";
import { HELP, HelpTip } from "@/components/Onboarding";

const VIEWS: { id: CalView; label: string; icon: string }[] = [
  { id: "list", label: "לו״ז", icon: "☰" },
  { id: "day", label: "יום", icon: "1" },
  { id: "3day", label: "3 ימים", icon: "3" },
  { id: "week", label: "שבוע", icon: "7" },
  { id: "month", label: "חודש", icon: "31" },
];
/** אותיות הימים כמו ביומן גוגל בעברית */
const LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
const SHORT_DAY = (d: Date) => (d.getDay() === 6 ? "שבת" : `יום ${LETTERS[d.getDay()]}׳`);
const VIEW_KEY = "rever-cal-view";
const HIDDEN_KEY = "rever-cal-hidden";
const DONE_KEY = "rever-cal-showdone";
const TASKS_KEY = "rever-cal-tasks:"; // + תצוגה: "1" / "0"
const HOUR_PX = 48;
const LIST_CHUNK = 45; // ימים שנטענים בכל פעם בלו״ז
const today0 = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};
const isTask = (a: AgendaItem) => !!a.task_id || !!a.checkable;
/** עד כמה פריטים זה לצד זה (יותר = "+N"): טלפון יום 3 / 3 ימים 2 / שבוע 1; מחשב 4 / 3 / 2 */
const maxCols = (view: CalView, narrow: boolean) => (view === "day" ? (narrow ? 3 : 4) : view === "3day" ? (narrow ? 2 : 3) : narrow ? 1 : 2);

/** שם היומן כמו שהצוות מכיר אותו: יומן אישי (p_*) = שם העובד; אף פעם לא מייל */
function calName(c: CalendarCat, members: Pick<Member, "id" | "name" | "google_email">[]): string {
  if (c.id.startsWith("p_")) {
    const key = c.id.slice(2).toLowerCase();
    const m = members.find((x) => x.id.toLowerCase().endsWith(key) || (x.google_email ?? "").toLowerCase().split("@")[0] === key || (x.google_email ?? "").toLowerCase() === (c.gcal_calendar_name ?? "").toLowerCase());
    if (m) return m.name;
  }
  return c.label.includes("@") ? c.label.split("@")[0] : c.label;
}

/** יומן בסגנון Google Calendar (מפרט הצוות): לו״ז, יום, 3 ימים, שבוע וחודש; מגירה מימין; החלקה הצידה; חלון אירוע מלא */
export default function CalendarPage() {
  const { db, settings, can, me, updateLead, save, toast } = useStore();
  const now = new Date();
  const [view, setView] = useState<CalView>("month");
  const [cursor, setCursor] = useState(today0);
  const [listFrom, setListFrom] = useState(today0);
  const [modal, setModal] = useState<null | { date?: string; hour?: number; itemId?: string }>(null);
  const [slot, setSlot] = useState<null | { title: string; items: AgendaItem[] }>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<AgendaItem | null>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null); // הפריט שנלחץ: במחשב / אייפד החלון נפתח לידו
  const [showDone, setShowDone] = useState(true);
  const [tasksPref, setTasksPref] = useState<Record<string, boolean>>({});
  const narrow = useMedia("(max-width: 720px)");
  const wide = useMedia("(min-width: 1100px)");
  const [drawer, setDrawer] = useState(false);
  const [fab, setFab] = useState(false); // טלפון: ＋ של היומן (פגישה / משימה)
  const [quickTask, setQuickTask] = useState(false);
  const [miniOpen, setMiniOpen] = useState(false);
  const focus = view === "list" ? listFrom : cursor;
  const [miniMonth, setMiniMonth] = useState(() => new Date(focus.getFullYear(), focus.getMonth(), 1));
  useEffect(() => setMiniMonth(new Date(focus.getFullYear(), focus.getMonth(), 1)), [focus.getFullYear(), focus.getMonth()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY) as CalView | null;
      if (v && VIEWS.some((x) => x.id === v)) setView(v);
      else if (window.matchMedia("(max-width: 720px)").matches) setView("list");
      if (localStorage.getItem(DONE_KEY) === "0") setShowDone(false);
      const h = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
      if (Array.isArray(h)) setHidden(new Set(h.map(String)));
      const t: Record<string, boolean> = {};
      for (const x of VIEWS) {
        const s = localStorage.getItem(TASKS_KEY + x.id);
        if (s === "1" || s === "0") t[x.id] = s === "1";
      }
      setTasksPref(t);
    } catch {}
    // ?view=…&d=YYYY-MM-DD (קישור / "אחורה"): גובר על מה שנזכר
    const uv = urlParam("view") as CalView | null, ud = urlParam("d");
    if (uv && VIEWS.some((x) => x.id === uv)) setView(uv);
    if (ud && /^\d{4}-\d{2}-\d{2}$/.test(ud)) {
      const d = new Date(ud + "T00:00:00");
      if (!isNaN(+d)) (setCursor(d), setListFrom(d));
    }
    urlRead.current = true;
  }, []);
  // התצוגה והתאריך בכתובת (router.replace): "אחורה" מכרטיס חוזר לאותו יום / חודש
  const router = useRouter();
  const urlRead = useRef(false);
  const writeUrl = useUrlWriter(useCallback((h: string) => router.replace(h, { scroll: false }), [router]));
  const focusYmd = ymd(view === "list" ? listFrom : cursor);
  useEffect(() => {
    if (urlRead.current) writeUrl({ view, d: focusYmd === ymd(today0()) ? null : focusYmd });
  }, [view, focusYmd, writeUrl]);
  useDocTitle("יומן");
  // בטלפון: סרגל אחד של היומן במקום הכותרת של האפליקציה
  // המגירה (☰): Esc סוגר, כמו כל חלון אחר במערכת
  useEffect(() => {
    if (!drawer) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setDrawer(false));
    document.addEventListener("keydown", k, true);
    return () => document.removeEventListener("keydown", k, true);
  }, [drawer]);
  useEffect(() => {
    document.body.classList.add("cal-route");
    return () => document.body.classList.remove("cal-route");
  }, []);
  const pickView = (v: CalView) => {
    setView(v);
    setDrawer(false);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {}
  };
  const toggleCat = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      try {
        localStorage.setItem(HIDDEN_KEY, JSON.stringify([...n]));
      } catch {}
      return n;
    });
  // "משימות": ברירת מחדל דלוק ביום / לו״ז, כבוי בשבוע / חודש בטלפון; נזכר לכל תצוגה
  const tasksOn = tasksPref[view] ?? !(narrow && (view === "week" || view === "month"));
  const setTasksOn = (on: boolean) => {
    setTasksPref((p) => ({ ...p, [view]: on }));
    try {
      localStorage.setItem(TASKS_KEY + view, on ? "1" : "0");
    } catch {}
  };

  const cats = calendarCats(settings);
  const items = useMemo(() => agendaItems(db, { showDone }), [db, showDone]);
  const catIdOf = (a: AgendaItem) => catOf(cats, a.cat, a.kind).id;
  const catsKey = JSON.stringify(cats.map((c) => c.id));
  const visible = useMemo(
    () => items.filter((a) => !hidden.has(catIdOf(a)) && (tasksOn || !isTask(a))),
    [items, hidden, catsKey, tasksOn], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const index = useMemo(() => groupByDay(visible), [visible]);
  // גרירה: רק פולואפ ומשימת צוות (src/lib/calDrag.ts). נשמר בליד / במשימה, אף פעם לא בגוגל. ביטול בהודעה
  const gcBody = useRef<HTMLDivElement>(null);
  useCalDrag({
    root: gcBody,
    hourPx: HOUR_PX,
    find: (k) => items.find((a) => a.key === k),
    onLocked: () => toast("🔒 מגוגל – קריאה בלבד. משנים ביומן גוגל"),
    onDrop: async (a, t) => {
      const kind = dragKind(a);
      if (kind === "followup") {
        const l = db.leads.find((x) => x.id === a.lead_id);
        const pt = l && dropPatch("followup", { start: a.start }, t);
        if (!l || !pt) return;
        const ok = await updateLead(l, { next_followup: pt.value });
        if (ok === false) return;
        toast(`הפולואפ של ${l.name} הועבר ל${dropText(t, time(a.start))}`, { undo: () => void updateLead({ ...l, next_followup: pt.value }, { next_followup: pt.old }) });
      } else if (kind === "task") {
        const tk = db.tasks.find((x) => x.id === a.task_id);
        const pt = tk && dropPatch("task", { start: a.start, due: tk.due, due_time: tk.due_time }, t);
        if (!tk || !pt) return;
        const n = { ...tk, due: pt.value, due_time: pt.time };
        await save("tasks", n, tk);
        toast(`המשימה הועברה ל${dropText({ day: t.day }, pt.time)}`, { undo: () => void save("tasks", { ...n, due: pt.old, due_time: pt.oldTime }, n) });
      }
    },
  });
  const legend = (
    <div className="gc-legend" role="list" aria-label="מקרא" data-testid="cal-legend">
      {legendItems(settings).map((k) => (
        <span key={k.id} role="listitem" className={"gc-leg c-" + k.color} title={k.label}>
          <i aria-hidden="true" />
          <b>{k.label}</b>
        </span>
      ))}
    </div>
  );
  const byDay = (d: Date) => index.get(dayKeyOf(d)) ?? [];
  const days = view === "list" ? [] : viewDays(view, cursor);

  // ראשי תיבות של מי שיצר (מגוגל, לפי מייל העובד): עיגול קטן על הכרטיס
  const initials = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of db.calendar_items) {
      if (!c.creator_email && !c.organizer_email) continue;
      const n = creatorName(c, db.members);
      if (n && db.members.some((x) => x.name === n)) m.set(c.id, n.slice(0, 1));
    }
    return m;
  }, [db.calendar_items, db.members]);
  const ini = (a: AgendaItem) => (a.item_id ? initials.get(a.item_id) : undefined);
  const color = (a: AgendaItem) => "c-" + catOf(cats, a.cat, a.kind).color + (a.status ? " st-" + a.status : "");
  const onItem = (e: React.MouseEvent, a: AgendaItem) => {
    e.stopPropagation();
    setSlot(null);
    setAnchor((e.currentTarget as HTMLElement | null)?.getBoundingClientRect?.() ?? null);
    setSheet(a);
  };
  const editing = modal?.itemId ? db.calendar_items.find((c) => c.id === modal.itemId) : undefined;
  // כותרת נקייה: בלי ✓ / ⓖ / "פגישה:" (בוצע = מחוק ושקוף, ב-CSS)
  const label = (a: AgendaItem) => a.title.replace(/^(פגישה|פולואפ): /, "");
  const tip = (a: AgendaItem) => `${a.allDay ? "כל היום" : time(a.start)} · ${a.title}${a.status ? (a.status === "done" ? " · בוצע" : " · בוטל") : ""}${a.src === "google" ? " · 🔒 מגוגל – קריאה בלבד" : dragKind(a) ? " · אפשר לגרור" : ""}`;
  const openDay = (d: Date) => {
    setCursor(d);
    pickView("day");
  };
  const showSlot = (d: Date, list: AgendaItem[]) => setSlot({ title: `${DAYS[d.getDay()]}, ${d.getDate()} ב${MONTHS[d.getMonth()]}`, items: list });
  const goTo = (d: Date) => {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (view === "list") setListFrom(x);
    else setCursor(x);
    setMiniOpen(false);
    setDrawer(false);
  };

  const yr = (d: Date) => (d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : "");
  // בטלפון: רק שם החודש (אורך קבוע בערך, והכפתורים לא זזים בכל מקרה)
  const title = narrow
    ? `${MONTHS[focus.getMonth()]}${yr(focus)}`
    : view === "list"
      ? `${MONTHS[listFrom.getMonth()]} ${listFrom.getFullYear()}`
      : view === "month"
        ? `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`
        : view === "week" || view === "3day"
          ? rangeTitle(days[0], days[days.length - 1])
          : `יום ${DAYS[cursor.getDay()]}, ${cursor.getDate()} ב${MONTHS[cursor.getMonth()]}`;
  const step = (n: number) => (view === "list" ? setListFrom(stepCursor("list", listFrom, n)) : setCursor(stepCursor(view, cursor, n)));
  const goToday = () => (view === "list" ? setListFrom(today0()) : setCursor(today0()));
  // "היום" כשהיום כבר מוצג: כבוי (לא כפתור שלא עושה כלום)
  const atToday = view === "list" ? sameDay(listFrom, today0()) : view === "month" ? cursor.getMonth() === now.getMonth() && cursor.getFullYear() === now.getFullYear() : viewDays(view, cursor).some((d) => sameDay(d, now));

  // החלקה הצידה (כמו בגוגל). RTL: אצבע ימינה = הבא
  // התוכן זז עם האצבע; עוברים תקופה ב-30% מהרוחב או בהחלקה מהירה (0.3px/ms), אחרת חוזר למקום
  const touch = useRef<{ x: number; y: number; t: number; horiz: boolean | null } | null>(null);
  const swipeEl = useRef<HTMLDivElement>(null);
  const setX = (x: number, anim: boolean) => {
    const el = swipeEl.current;
    if (!el) return;
    el.style.transition = anim ? "transform .18s ease-out" : "none";
    el.style.transform = x ? `translateX(${x}px)` : "";
  };
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now(), horiz: null } : null;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    const s = touch.current;
    if (!s || view === "list" || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - s.x,
      dy = t.clientY - s.y;
    if (s.horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) s.horiz = Math.abs(dx) > Math.abs(dy) * 1.3;
    if (s.horiz) setX(dx, false);
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s || view === "list") return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x,
      dy = t.clientY - s.y;
    const w = window.innerWidth;
    const go = Math.abs(dx) > Math.abs(dy) * 1.3 && (Math.abs(dx) > w * 0.3 || (Math.abs(dx) > 40 && Math.abs(dx) / Math.max(1, Date.now() - s.t) > 0.3));
    if (!go) return setX(0, true);
    setX(dx > 0 ? w : -w, true);
    window.setTimeout(() => {
      step(dx > 0 ? 1 : -1);
      setX(0, false);
    }, 170);
  };

  const hasItems = (d: Date) => byDay(d).length > 0;
  const mini = (
    <MiniMonth
      month={miniMonth}
      sel={focus}
      now={now}
      has={narrow ? () => false : hasItems}
      onPick={goTo}
      onMonth={(n) => setMiniMonth(new Date(miniMonth.getFullYear(), miniMonth.getMonth() + n, 1))}
    />
  );
  const myCals = (
    <div className="gc-cals" role="group" aria-label="היומנים שלי">
      <div className="gc-side-h">היומנים שלי</div>
      {[...cats].sort((a, b) => Number(b.id === "tasks") - Number(a.id === "tasks")).map((c) => {
        const on = c.id === "tasks" ? tasksOn && !hidden.has(c.id) : !hidden.has(c.id);
        return (
          <label key={c.id} className={"gc-cal c-" + c.color}>
            <input
              type="checkbox"
              checked={on}
              onChange={() => {
                if (c.id === "tasks") {
                  if (hidden.has("tasks")) toggleCat("tasks");
                  setTasksOn(!on);
                } else toggleCat(c.id);
              }}
            />
            <span>{calName(c, db.members)}</span>
          </label>
        );
      })}
      <label className="gc-switch">
        <input
          type="checkbox"
          role="switch"
          checked={showDone}
          onChange={(e) => {
            setShowDone(e.target.checked);
            try {
              localStorage.setItem(DONE_KEY, e.target.checked ? "1" : "0");
            } catch {}
          }}
        />
        <span>הצג משימות שבוצעו</span>
      </label>
      {can("settings") && (
        <button type="button" className="gc-row-btn" onClick={() => (setDrawer(false), setCatsOpen(true))}>
          🎨 עריכת קטגוריות
        </button>
      )}
    </div>
  );
  const viewSwitch = (
    <div className="seg cal-views" role="tablist" aria-label="תצוגה">
      {VIEWS.map((v) => (
        <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => pickView(v.id)}>
          {v.label}
        </button>
      ))}
    </div>
  );
  const createDate = ymd(view === "month" || view === "list" ? now : cursor);

  return (
    <div className={"gc" + (wide ? " gc-wide" : "") + (narrow ? " gc-narrow" : "")} data-view={view} data-cursor={ymd(focus)}>
      {wide && (
        <aside className="gc-side">
          <button className="gc-create" onClick={() => setModal({ date: createDate })}>
            <span aria-hidden>＋</span> יצירה
          </button>
          {/* מקרא קומפקטי בראש העמודה (לפני "היומנים שלי"): נראה כולו גם ב-1366×768 */}
          {legend}
          {mini}
          {myCals}
          <p className="muted gc-gnote">העריכה של אירועים מגוגל נעשית ביומן גוגל</p>
        </aside>
      )}
      <div className="gc-main">
        <CalStaleBanner />
        {narrow ? (
          // סרגל אחד, 56px, דביק. מקומות קבועים: ☰ · שם החודש · ‹ › · 🔍 · היום · אני (החלקה עובדת, והחצים כמו במחשב)
          <div className="gc-bar" role="toolbar" aria-label="יומן">
            <button className="gc-ic gc-menu-btn" aria-expanded={drawer} aria-label="תפריט: תצוגה ויומנים" onClick={() => setDrawer(true)}>
              ☰
            </button>
            <button className="gc-title" aria-expanded={miniOpen} onClick={() => setMiniOpen(!miniOpen)}>
              <h1>{title}</h1>
              <span aria-hidden className={"gc-caret" + (miniOpen ? " up" : "")}>
                ▾
              </span>
            </button>
            <HelpTip text={HELP.calendar} />
            <span className="gc-sp" />
            <button className="gc-ic gc-step" onClick={() => step(-1)} aria-label="הקודם">
              ›
            </button>
            <button className="gc-ic gc-step" onClick={() => step(1)} aria-label="הבא">
              ‹
            </button>
            <button className="gc-ic" aria-label="חיפוש" onClick={() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))}>
              🔍
            </button>
            <button className="gc-ic gc-today" onClick={goToday} aria-label="היום" title={atToday ? "היום כבר מוצג" : "היום"} disabled={atToday}>
              <span className="tnum">{now.getDate()}</span>
            </button>
            <span className="gc-me" aria-hidden="true">
              {(me?.name ?? "?").slice(0, 1)}
            </span>
          </div>
        ) : (
          <div className="gc-top">
            <button className="btn gc-todaybtn" onClick={goToday} aria-label="היום" title={atToday ? "היום כבר מוצג" : undefined} disabled={atToday}>
              היום
            </button>
            <div className="gc-arrows">
              <button className="gc-ic" onClick={() => step(-1)} aria-label="הקודם">
                ›
              </button>
              <button className="gc-ic" onClick={() => step(1)} aria-label="הבא">
                ‹
              </button>
            </div>
            <h1 className="gc-title">{title}</h1>
            <HelpTip text={HELP.calendar} />
            <span className="gc-sp" />
            <GcalSyncButton />
            {viewSwitch}
            {!wide && (
              <button className="gc-ic gc-menu-btn" aria-expanded={drawer} aria-label="תפריט: תצוגה ויומנים" onClick={() => setDrawer(true)}>
                ☰
              </button>
            )}
            {!wide && (
              <button className="btn pri dup-fab" onClick={() => setModal({ date: createDate })}>
                + הוספה
              </button>
            )}
          </div>
        )}
        <div className={"gc-mini-drop" + (narrow && miniOpen ? " open" : "")} aria-hidden={!(narrow && miniOpen)}>
          {narrow && miniOpen && mini}
        </div>

        {!wide && !narrow && legend}
        <div className="gc-body" ref={gcBody} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
          <div className="gc-swipe" ref={swipeEl}>
          {view === "list" && <ScheduleView index={index} from={listFrom} now={now} label={label} color={color} onItem={onItem} ini={ini} />}
          {view === "month" && (
            <MonthGrid
              days={days}
              cursor={cursor}
              now={now}
              narrow={narrow}
              byDay={byDay}
              color={color}
              label={label}
              tip={tip}
              onItem={onItem}
              onDay={openDay}
              onCreate={(d) => setModal({ date: ymd(d) })}
              onMore={(d) => (narrow ? openDay(d) : showSlot(d, byDay(d)))}
            />
          )}
          {(view === "day" || view === "3day" || view === "week") && (
            <TimeGrid
              days={days}
              byDay={byDay}
              now={now}
              narrow={narrow}
              cols={maxCols(view, narrow)}
              color={color}
              label={label}
              tip={tip}
              onItem={onItem}
              onMore={showSlot}
              onSlot={(d, h) => setModal({ date: ymd(d), hour: h })}
              onDay={openDay}
              ini={view === "day" ? ini : undefined}
            />
          )}
          </div>
        </div>
      </div>
      {narrow && (
        <>
          {fab && <div className="gc-fab-back" onClick={() => setFab(false)} />}
          {fab && (
            <div className="gc-fab-menu" role="menu">
              <button role="menuitem" onClick={() => (setFab(false), setModal({ date: createDate }))}>
                <span aria-hidden>📅</span> פגישה
              </button>
              <button role="menuitem" onClick={() => (setFab(false), setQuickTask(true))}>
                <span aria-hidden>✅</span> משימה
              </button>
            </div>
          )}
          <button className="gc-fab" aria-label="הוספה ליומן" aria-expanded={fab} onClick={() => setFab(!fab)}>
            {fab ? "✕" : "＋"}
          </button>
        </>
      )}
      {quickTask && <QuickTask onClose={() => setQuickTask(false)} />}

      {drawer && (
        <div className="gc-drawer-bg" onClick={() => setDrawer(false)}>
          <nav className="gc-drawer" aria-label="תצוגה ויומנים" onClick={(e) => e.stopPropagation()}>
            <div className="gc-drawer-h">
              <b>יומן</b>
              <button className="gc-ic" aria-label="סגירה" onClick={() => setDrawer(false)}>
                ✕
              </button>
            </div>
            <div className="gc-dviews" role="tablist" aria-label="תצוגה">
              {VIEWS.map((v) => (
                <button key={v.id} role="tab" aria-label={v.label} aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => pickView(v.id)}>
                  <i aria-hidden className={"gc-vic" + (v.id === "list" ? " ls" : "")}>{v.icon}</i>
                  {v.label}
                </button>
              ))}
            </div>
            {/* 721–1099 (מחשב 1093, אייפד): אין לוח חודש בצד ואין חץ ליד שם החודש. בלי זה אין מעבר לתאריך רחוק */}
            {!wide && !narrow && <div className="gc-drawer-mini">{mini}</div>}
            <hr />
            {myCals}
            {legend}
            <div className="gc-sync">
              <GcalSyncButton />
            </div>
            <p className="muted gc-gnote">העריכה של אירועים מגוגל נעשית ביומן גוגל</p>
          </nav>
        </div>
      )}
      {slot && (
        <EventSheetFrame title={slot.title} onClose={() => setSlot(null)}>
          <div className="sch-items">
            {slot.items.map((a) => (
              <SchCard key={a.key} a={a} label={label} color={color} onItem={onItem} />
            ))}
          </div>
        </EventSheetFrame>
      )}
      {sheet && (() => {
        const t = sheet.task_id ? db.tasks.find((x) => x.id === sheet.task_id) : undefined;
        if (t) return <TaskSheet task={t} onClose={() => setSheet(null)} />;
        const it = sheet.item_id ? db.calendar_items.find((x) => x.id === sheet.item_id) : undefined;
        // משימה ביומן בלי משימת צוות (קטגוריית משימות / "משימה:"): חלון קטן עם "✓ הושלם" (נשמר אצלנו בלבד) וקישור, בלי לצאת מהיומן
        if (it && isTaskLike({ cat: it.cat || it.kind, kind: it.kind, title: it.title })) return <TaskSheet item={it} onClose={() => setSheet(null)} onEditItem={() => (setSheet(null), setModal({ itemId: it.id }))} />;
        return <EventSheet a={sheet} item={it} cats={cats} anchor={anchor} onClose={() => setSheet(null)} onEdit={it ? () => (setSheet(null), setModal({ itemId: it.id })) : undefined} />;
      })()}
      {modal && <CalendarModal item={editing} date={modal.date} hour={modal.hour} onClose={() => setModal(null)} />}
      {catsOpen && <CategoriesModal onClose={() => setCatsOpen(false)} />}
    </div>
  );
}

/**
 * מסגרת חלון. טלפון: גיליון מלמטה בגובה חלקי (~55%, "⌃" מגדיל למסך מלא), עם שורת פעולות קבועה בתחתית.
 * מחשב / אייפד (1024 ומעלה) עם anchor: חלון קטן צמוד לפריט שנלחץ (לא באמצע המסך). אחרת: כרטיס קטן במרכז.
 * ✕ בהתחלה, פעולה (למשל "פתח בגוגל") בסוף
 */
function EventSheetFrame({ title, end, acts, anchor, onClose, children }: { title?: string; end?: React.ReactNode; acts?: React.ReactNode; anchor?: DOMRect | null; onClose(): void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    box.current?.focus({ preventScroll: true });
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!anchor || !el || window.innerWidth < 1024) return setPos(null);
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    // ב-RTL: קודם משמאל לפריט, אחר כך מימין, ואם אין מקום: מתחת / מעל, ממורכז עליו. תמיד בתוך המסך
    let left: number, top: number;
    if (anchor.left - w - 10 >= 8) left = anchor.left - w - 10;
    else if (anchor.right + 10 + w <= vw - 8) left = anchor.right + 10;
    else left = anchor.left + anchor.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, vw - w - 8));
    top = Math.max(8, Math.min(anchor.top - 12, vh - h - 8));
    setPos({ top, left });
  }, [anchor]);
  return (
    <div className={"gc-sheet-bg" + (pos ? " pop" : "")} onClick={onClose}>
      <div
        className={"gc-esheet" + (acts ? " has-acts" : "") + (full ? " full" : "") + (pos ? " pop" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={title || "פרטים"}
        tabIndex={-1}
        ref={box}
        style={pos ? { top: pos.top, left: pos.left } : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="gc-grab" aria-label={full ? "הקטנת החלון" : "הגדלת החלון למסך מלא"} aria-expanded={full} onClick={() => setFull(!full)}>
          <i aria-hidden="true" />
        </button>
        <div className="gc-esheet-h">
          <button className="gc-ic" aria-label="סגירה" onClick={onClose}>
            ✕
          </button>
          {title && <b className="gc-esheet-t">{title}</b>}
          <span className="gc-sp" />
          {end}
        </div>
        <div className="gc-esheet-b">{children}</div>
        {acts && (
          <div className="gc-esheet-acts" data-testid="sheet-acts">
            {acts}
          </div>
        )}
      </div>
    </div>
  );
}

/** חלון אירוע (כמו בגוגל): ריבוע צבע + כותרת, תאריך ושעות, חזרה, יומן, מי יצר, תיאור; "✓ סמן כבוצע" למשימות */
function EventSheet({ a, item, cats, anchor, onClose, onEdit }: { a: AgendaItem; item?: import("@/lib/types").CalendarItem; cats: CalendarCat[]; anchor?: DOMRect | null; onClose(): void; onEdit?(): void }) {
  const { db, lead, calLink, toast } = useStore();
  const toggleDone = useToggleDone();
  const cat = catOf(cats, a.cat, a.kind);
  // הצעת קישור לזוג (שם מלא בכותרת; לא נכתב לגוגל)
  const sugg = item && calLink ? nameSuggestions(item, db.leads.filter((x) => x.status !== "lost")) : [];
  const l = lead(a.lead_id);
  const d = new Date(a.start);
  const when = `יום ${DAYS[d.getDay()]}, ${d.getDate()} ב${MONTHS[d.getMonth()]}` + (a.allDay ? " · כל היום" : ` · ${time(a.start)}–${time(endOf(a).toISOString())}`);
  const rec = item ? recurrenceText(item, db.calendar_items) : "";
  const who = item ? creatorName(item, db.members) : "";
  const fromG = a.src === "google";
  const ro = fromG && db.settings[0]?.gcal_read_only !== false;
  // כתיבה ליומן Google דלוקה (כבוי כברירת מחדל): פגישה מגוגל נערכת מכאן (כותרת / זמן / הערות), בלי מחיקה. ימי חתונה: לא
  const gw = useGcalWrite();
  const [gEdit, setGEdit] = useState(false);
  const canGEdit = !!(gw && ro && item?.gcal_id && item.kind !== "event");
  const done = a.status === "done";
  const desc = item?.description;
  const [wa, setWa] = useState(false);
  const tel = l ? String(l.phone ?? "").replace(/[^\d+]/g, "") : "";
  const cardHref = l ? (l.status === "won" ? `/events/view?id=${l.id}` : `/leads/view?id=${l.id}`) : "";
  // שורת הפעולות (קבועה בתחתית הגיליון): ✓ הושלם · 📞 / 💬 לזוג · פתיחת הכרטיס · עריכה
  const acts =
    a.checkable || l || (!ro && onEdit) ? (
      <>
        {a.checkable && (
          <button
            className={"btn " + (done ? "" : "pri")}
            data-testid="sheet-done"
            onClick={async () => {
              await toggleDone(a);
              onClose();
            }}
          >
            {done ? "↺ בטל סימון" : "✓ הושלם"}
          </button>
        )}
        {l && tel && (
          <a className="btn gc-act-ic" href={`tel:${tel}`} aria-label={`חיוג ל${l.name}`} title="חיוג" data-testid="sheet-call">
            📞
          </a>
        )}
        {l && tel && (
          <button type="button" className="btn gc-act-ic" aria-label={`וואטסאפ ל${l.name}`} title="וואטסאפ" data-testid="sheet-wa" onClick={() => setWa(true)}>
            💬
          </button>
        )}
        {l && (
          <Link className="btn" href={cardHref} data-testid="sheet-card">
            פתיחת הכרטיס
          </Link>
        )}
        {!ro && onEdit && (
          <button className="btn" onClick={onEdit}>
            ✏️ עריכה
          </button>
        )}
      </>
    ) : undefined;
  return (
    <EventSheetFrame
      onClose={onClose}
      anchor={anchor}
      acts={acts}
      end={
        item && googleOpenLink(item, cat.gcal_calendar_id) ? (
          <a className="btn sm" href={googleOpenLink(item, cat.gcal_calendar_id)} target="_blank" rel="noopener noreferrer" data-testid="open-in-google">
            פתח בגוגל ↗
          </a>
        ) : null
      }
    >
      <div className={"gc-ev" + (done ? " done" : "")}>
        <div className="gc-ev-title">
          <i className={"gc-sq c-" + cat.color} aria-hidden="true" />
          <h2>{a.title.replace(/^(פגישה|פולואפ): /, "")}</h2>
          {!fromG && (
            <span className="gc-r" title="רק במערכת (לא ביומן גוגל)">
              R
            </span>
          )}
        </div>
        <div className="gc-ev-line">
          <bdi>{when.split(" · ")[0]}</bdi>
          {!a.allDay && (
            <>
              {" · "}
              <bdi dir="ltr">{`${time(a.start)}–${time(endOf(a).toISOString())}`}</bdi>
            </>
          )}
          {a.allDay && " · כל היום"}
        </div>
        {rec && <div className="gc-ev-line">🔁 {rec}</div>}
        <div className="gc-ev-line">📅 {calName(cat, db.members)}</div>
        {item?.location && <div className="gc-ev-line">📍 {item.location}</div>}
        {who && <div className="gc-ev-line" data-testid="tsheet-creator">✍️ נוצר ע״י {who}</div>}
        {l && <div className="gc-ev-line">👥 {l.name}</div>}
        {sugg.map((s) => (
          <div className="gc-ev-line" key={s.id}>
            <button
              className="chip"
              data-testid="link-suggest"
              onClick={async () => {
                await calLink!(item!.id, s.id);
                toast(`קושר ל${s.name} ✓`, { undo: () => void calLink!(item!.id, null, s.id) });
                onClose();
              }}
            >
              🔗 לקשר ל{s.name}?
            </button>
          </div>
        ))}
        {a.sub && !item && <div className="gc-ev-line muted">{a.sub}</div>}
        {desc && (
          <div className="gc-ev-desc" data-testid="tsheet-desc">
            {linkParts(desc).map((p, i) =>
              p.href ? (
                <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" dir="ltr">
                  {p.text}
                </a>
              ) : (
                <span key={i}>{p.text}</span>
              ),
            )}
          </div>
        )}
        <div className="gc-ev-acts">
          {canGEdit && (
            <button className="btn" data-testid="gcal-edit" onClick={() => setGEdit(true)}>
              ✏️ עריכה ביומן Google{gw === "dry" ? " (ניסיון)" : ""}
            </button>
          )}
        </div>
        {wa && l && <WaCompose l={l} onClose={() => setWa(false)} />}
        {gEdit && item && gw && <EditGoogleItem item={item} mode={gw} onClose={() => (setGEdit(false), onClose())} />}
        {fromG && ro && !canGEdit && <p className="muted gc-gnote">העריכה של אירועים מגוגל נעשית ביומן גוגל{a.checkable ? ". הסימון ✓ נשמר רק במערכת" : ""}</p>}
      </div>
    </EventSheetFrame>
  );
}

/** כרטיס בלו״ז: צבע היומן, כותרת בשורה אחת, ותמיד שעות (או "כל היום") בשורה השנייה */
function SchCard({ a, label, color, onItem, ini }: { a: AgendaItem; label(a: AgendaItem): string; color(a: AgendaItem): string; onItem(e: React.MouseEvent, a: AgendaItem): void; ini?(a: AgendaItem): string | undefined }) {
  const who = ini?.(a);
  const toggleDone = useToggleDone();
  const card = (
    <button type="button" className={"sch-card " + color(a)} onClick={(e) => onItem(e, a)}>
      <span className="sch-t">
        {who && (
          <i className="gc-ini" aria-hidden="true">
            {who}
          </i>
        )}
        {label(a)}
      </span>
      <span className="sch-tm">{a.allDay ? "כל היום" : <bdi dir="ltr">{`${time(a.start)}–${time(endOf(a).toISOString())}`}</bdi>}</span>
    </button>
  );
  if (!a.checkable) return card;
  // ב5: "✓ הושלם" ישר מהלו״ז, בלי לפתוח חלון ובלי לצאת מהיומן (משימת צוות / פריט משימה; מגוגל = נשמר רק במערכת)
  const done = a.status === "done";
  return (
    <div className="sch-row">
      {card}
      <button
        type="button"
        className={"sch-tick" + (done ? " on" : "")}
        aria-pressed={done}
        aria-label={(done ? "להחזיר לפתוח: " : "✓ הושלם: ") + label(a)}
        title={done ? "↺ להחזיר לפתוח" : "✓ הושלם"}
        onClick={(e) => {
          e.stopPropagation();
          void toggleDone(a);
        }}
      >
        {done ? "↺" : "✓"}
      </button>
    </div>
  );
}

/** לו״ז: עמודת יום (יום בשבוע מעל מספר; היום בעיגול כחול) + כרטיסים. ימים ריקים לא מוצגים. היום: קו אדום בין מה שעבר למה שבא */
function ScheduleView(p: { index: Map<string, AgendaItem[]>; from: Date; now: Date; label(a: AgendaItem): string; color(a: AgendaItem): string; onItem(e: React.MouseEvent, a: AgendaItem): void; ini?(a: AgendaItem): string | undefined }) {
  const [span, setSpan] = useState(LIST_CHUNK);
  const [openDone, setOpenDone] = useState<Set<string>>(new Set()); // ימים שבהם "N בוצעו" פתוח
  const fromKey = dayKeyOf(p.from);
  useEffect(() => setSpan(LIST_CHUNK), [fromKey]);
  const lastKey = useMemo(() => [...p.index.keys()].sort().pop() ?? "", [p.index]);
  const end = addDays(p.from, span);
  const done = dayKeyOf(end) > lastKey;
  const keys = useMemo(() => daysInRange(p.index, p.from, span), [p.index, fromKey, span]); // eslint-disable-line react-hooks/exhaustive-deps
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || done) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSpan((s) => s + LIST_CHUNK), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [done, keys.length]);
  const todayKey = dayKeyOf(p.now);
  return (
    <div className="sch">
      {!keys.length && <div className="muted sch-empty">אין כלום בטווח הזה</div>}
      {keys.map((k, i) => {
        const d = new Date(k + "T00:00:00");
        const prev = i ? keys[i - 1].slice(0, 7) : "";
        const all = p.index.get(k)!;
        // מה שבוצע מתקפל ל"N בוצעו ▾" בסוף היום
        const doneItems = all.filter((a) => a.status === "done");
        const list = doneItems.length > 1 ? all.filter((a) => a.status !== "done") : all;
        const isToday = k === todayKey;
        const nowAt = isToday ? list.findIndex((a) => !a.allDay && +endOf(a) > +p.now) : -1;
        return (
          <Fragment key={k}>
            {k.slice(0, 7) !== prev && (
              <div className="sch-month">
                {MONTHS[d.getMonth()]} {d.getFullYear()}
              </div>
            )}
            <section className={"cal-aday sch-day" + (isToday ? " today" : "")} aria-label={`${isToday ? "היום · " : ""}${DAYS[d.getDay()]}, ${d.getDate()} ב${MONTHS[d.getMonth()]}`}>
              <h3 className="sch-date">
                <small>{SHORT_DAY(d)}</small>
                <b>{d.getDate()}</b>
                <span className="sr">
                  {isToday ? "היום · " : ""}
                  {DAYS[d.getDay()]}, {d.getDate()} ב{MONTHS[d.getMonth()]}
                </span>
              </h3>
              <div className="sch-items">
                {list.map((a, j) => (
                  <Fragment key={a.key}>
                    {j === nowAt && <div className="sch-now" aria-hidden="true" />}
                    <SchCard a={a} label={p.label} color={p.color} onItem={p.onItem} ini={p.ini} />
                  </Fragment>
                ))}
                {isToday && nowAt === -1 && <div className="sch-now" aria-hidden="true" />}
                {doneItems.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="sch-done-btn"
                      aria-expanded={openDone.has(k)}
                      onClick={() =>
                        setOpenDone((s) => {
                          const n = new Set(s);
                          if (n.has(k)) n.delete(k);
                          else n.add(k);
                          return n;
                        })
                      }
                    >
                      {doneItems.length} בוצעו <span aria-hidden="true">{openDone.has(k) ? "▴" : "▾"}</span>
                    </button>
                    {openDone.has(k) && doneItems.map((a) => <SchCard key={a.key} a={a} label={p.label} color={p.color} onItem={p.onItem} ini={p.ini} />)}
                  </>
                )}
              </div>
            </section>
          </Fragment>
        );
      })}
      <div ref={sentinel} className="muted cal-end">
        {done ? "" : "טוען עוד…"}
      </div>
    </div>
  );
}

/** שעות (יום / 3 ימים / שבוע): תמיד 00–24; נפתח שעה לפני עכשיו (אם היום מוצג) או ב-08:00. בלי תיבות סימון */
function TimeGrid(p: {
  days: Date[];
  byDay(d: Date): AgendaItem[];
  now: Date;
  narrow: boolean;
  cols: number;
  color(a: AgendaItem): string;
  label(a: AgendaItem): string;
  tip(a: AgendaItem): string;
  onItem(e: React.MouseEvent, a: AgendaItem): void;
  onMore(d: Date, items: AgendaItem[]): void;
  onSlot(d: Date, hour: number): void;
  onDay(d: Date): void;
  /** ראשי תיבות של היוצר (רק ביום) */
  ini?(a: AgendaItem): string | undefined;
}) {
  const single = p.days.length === 1;
  const perDay = p.days.map((d) => p.byDay(d));
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const gut = p.narrow ? 40 : 52;
  const cols = single || p.narrow ? `${gut}px repeat(${p.days.length}, minmax(0, 1fr))` : `${gut}px repeat(${p.days.length}, minmax(112px, 1fr))`;
  const body = useRef<HTMLDivElement>(null);
  const showsToday = p.days.some((d) => sameDay(d, p.now));
  const dayKey = p.days.map(ymd).join();
  useEffect(() => {
    const min = showsToday ? Math.max(0, p.now.getHours() * 60 + p.now.getMinutes() - 60) : 8 * 60;
    if (body.current) body.current.scrollTop = (min / 60) * HOUR_PX;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey]);
  const [fillRef, fillH] = useFill<HTMLDivElement>(320, [p.days.length, p.narrow]);
  const y = (min: number) => (min / 60) * HOUR_PX;
  const rank = (a: AgendaItem) => (a.status === "done" ? 2 : isTask(a) ? 1 : 0);
  const RES = p.narrow ? 16 : 24; // פס ה-"+N"
  // פריט מעל פריט רקע (ארוך): מוזח BG_GAP פיקסלים, כדי שהרקע ייראה (כמו בגוגל)
  const BG_GAP = 14;
  const pos = (col: number, span: number, n: number, reserve: boolean, overBg = false) => {
    const g = overBg ? BG_GAP : 0;
    return reserve
      ? { insetInlineStart: `calc((100% - ${RES + g}px) * ${col / n} + ${1 + g}px)`, width: `calc((100% - ${RES + g}px) * ${span / n} - 2px)` }
      : { insetInlineStart: `calc((100% - ${g}px) * ${col / n} + ${1 + g}px)`, width: `calc((100% - ${g}px) * ${span / n} - 2px)` };
  };

  return (
    <div className={"tg" + (single ? " single" : p.narrow ? " tg-fit" : " tg-week")} style={single || p.narrow ? undefined : { ["--tg-min" as string]: `${gut + p.days.length * 112}px` }}>
      <div className="tg-head" style={{ gridTemplateColumns: cols }}>
        <div />
        {p.days.map((d) => (
          <button key={ymd(d)} className={"tg-day" + (sameDay(d, p.now) ? " today" : "")} onClick={() => p.onDay(d)} disabled={single} aria-label={`${DAYS[d.getDay()]} ${d.getDate()}`}>
            <small>{p.narrow ? LETTERS[d.getDay()] : DAYS[d.getDay()]}</small>
            <b>{d.getDate()}</b>
          </button>
        ))}
      </div>
      <div className="tg-all" style={{ gridTemplateColumns: cols }}>
        <div className="tg-lbl">כל היום</div>
        {p.days.map((d, i) => {
          const all = perDay[i].filter((a) => a.allDay);
          const cap = 2;
          return (
            <div key={ymd(d)} className="tg-allcell" data-day={ymd(d)}>
              {all.slice(0, all.length > cap ? cap - 1 : cap).map((a) => (
                <button key={a.key} className={"ev solid " + p.color(a)} onClick={(e) => p.onItem(e, a)} title={p.tip(a)} {...dragAttrs(a)}>
                  <span className="ev-t">{p.label(a)}</span>
                </button>
              ))}
              {all.length > cap && (
                <button className="cal-moreday gc-dense" onClick={() => p.onMore(d, all)}>
                  +{all.length - cap + 1}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div ref={fillRef} />
      <div className="tg-body" ref={body} style={{ gridTemplateColumns: cols, ...(fillH ? { maxHeight: fillH, height: fillH } : {}) }}>
        <div className="tg-hours">
          {hours.map((h) => (
            <div key={h} style={{ height: HOUR_PX }}>
              {String(h).padStart(2, "0")}:00
            </div>
          ))}
        </div>
        {p.days.map((d, i) => {
          const { placed, more } = layoutGrid(
            perDay[i].filter((a) => !a.allDay),
            d,
            p.cols,
            rank,
            Math.ceil((18 / HOUR_PX) * 60), // בלוק קצר מצויר ב-18px: לא לחפוף את הבא אחריו
          );
          const nowMin = sameDay(d, p.now) ? p.now.getHours() * 60 + p.now.getMinutes() : -1;
          return (
            <div key={ymd(d)} className="tg-col" data-day={ymd(d)} style={{ height: 24 * HOUR_PX }}>
              {hours.map((h) => (
                <button key={h} className="tg-slot" style={{ height: HOUR_PX }} onClick={() => p.onSlot(d, h)} aria-label={`הוספה ב-${h}:00`} />
              ))}
              {placed.map(({ it, top, bottom, col, cols: n, span, reserve, bg, overBg }) => {
                const short = bottom - top < 30;
                const h = short ? 18 : Math.max(18, ((bottom - top) / 60) * HOUR_PX - 2);
                return (
                  <button
                    key={it.key}
                    className={"tg-ev " + p.color(it) + (short ? " short" : "") + (bg ? " bg" : "")}
                    style={{ top: y(top), height: h, ...pos(col, span, n, reserve, overBg) }}
                    onClick={(e) => p.onItem(e, it)}
                    title={p.tip(it)}
                    {...dragAttrs(it)}
                  >
                    {short ? (
                      <span className="tx1">
                        <bdi className="tm" dir="ltr">
                          {time(it.start)}
                        </bdi>{" "}
                        <span className="tt">{p.label(it)}</span>
                      </span>
                    ) : (
                      <>
                        <span className="tt">
                          {p.ini?.(it) && (
                            <i className="gc-ini" aria-hidden="true">
                              {p.ini(it)}
                            </i>
                          )}
                          {p.label(it)}
                        </span>
                        <bdi className="tm" dir="ltr">{`${time(it.start)}–${time(endOf(it).toISOString())}`}</bdi>
                      </>
                    )}
                  </button>
                );
              })}
              {more.map((m) => (
                <button
                  key={"more" + m.top}
                  className="tg-more gc-dense"
                  style={{ top: y(m.top), height: Math.max(18, y(m.bottom) - y(m.top) - 2), insetInlineEnd: 0, width: RES - 2 }}
                  onClick={() => p.onMore(d, m.items)}
                  title={m.items.map(p.tip).join("\n")}
                  aria-label={`עוד ${m.items.length}`}
                >
                  <span dir="ltr">+{m.items.length}</span>
                </button>
              ))}
              {nowMin >= 0 && <div className="tg-now" style={{ top: y(nowMin) }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** גרירה: מזהה לפריט שאפשר לגרור / לנעול; פריט מגוגל מסומן (🔒 במעבר עכבר) */
const dragAttrs = (a: AgendaItem) => ({ "data-drag-key": a.key, ...(dragKind(a) ? { "data-drag": "1" } : a.src === "google" ? { "data-gsrc": "1" } : {}) });

/** מיני-חודש (כמו בצד של Google Calendar): נקודה מתחת ליום שיש בו משהו; לחיצה עוברת ליום */
function MiniMonth(p: { month: Date; sel: Date; now: Date; has(d: Date): boolean; onPick(d: Date): void; onMonth(n: number): void }) {
  const days = viewDays("month", p.month);
  return (
    <div className="mm">
      <div className="mm-h">
        <b>
          {MONTHS[p.month.getMonth()]} {p.month.getFullYear()}
        </b>
        <button className="gc-ic sm" onClick={() => p.onMonth(-1)} aria-label="חודש קודם">
          ›
        </button>
        <button className="gc-ic sm" onClick={() => p.onMonth(1)} aria-label="חודש הבא">
          ‹
        </button>
      </div>
      <div className="mm-g">
        {LETTERS.map((l, i) => (
          <span key={i} className="mm-w">
            {l}
          </span>
        ))}
        {days.map((d) => (
          <button
            key={ymd(d)}
            className={"mm-d gc-dense" + (d.getMonth() !== p.month.getMonth() ? " out" : "") + (sameDay(d, p.now) ? " today" : "") + (sameDay(d, p.sel) ? " sel" : "") + (p.has(d) ? " has" : "")}
            onClick={() => p.onPick(d)}
            aria-label={`${d.getDate()} ב${MONTHS[d.getMonth()]}`}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

/** גובה שממלא את המסך מתחת לאלמנט (כמו בגוגל: החודש / שעות היום עד תחתית המסך) */
function useFill<T extends HTMLElement>(min: number, deps: unknown[]) {
  const ref = useRef<T>(null);
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const f = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const tab = document.querySelector(".tabbar") as HTMLElement | null;
      const bottom = tab && getComputedStyle(tab).display !== "none" ? tab.offsetHeight + 8 : 16;
      setH(Math.max(min, Math.round(window.innerHeight - top - bottom)));
    };
    f();
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [ref, h] as const;
}

/** חודש: התאים ממלאים את המסך; בכל יום כמה פריטים שנכנסים בגובה, והשאר "+N" */
function MonthGrid(p: {
  days: Date[];
  cursor: Date;
  now: Date;
  narrow: boolean;
  byDay(d: Date): AgendaItem[];
  color(a: AgendaItem): string;
  label(a: AgendaItem): string;
  tip(a: AgendaItem): string;
  onItem(e: React.MouseEvent, a: AgendaItem): void;
  onDay(d: Date): void;
  onCreate(d: Date): void;
  onMore(d: Date): void;
}) {
  const weeks = p.days.length / 7;
  const [ref, h] = useFill<HTMLDivElement>(p.narrow ? 420 : 560, [weeks, p.narrow]);
  const headH = p.narrow ? 26 : 38;
  const rowH = h ? (h - headH) / weeks : p.narrow ? 90 : 118;
  const chipH = p.narrow ? 17 : 26;
  const cap = p.narrow ? 3 : Math.max(1, Math.floor((rowH - 34) / chipH));
  return (
    <div className="cal gc-month" ref={ref} style={h ? { height: h, gridTemplateRows: `${headH}px repeat(${weeks}, minmax(0, 1fr))` } : undefined}>
      {DAYS.map((d, i) => (
        <div key={d} className="h">
          {p.narrow ? LETTERS[i] : DAYS[i]}
        </div>
      ))}
      {p.days.map((d) => {
        const all = p.byDay(d);
        // טלפון: משימות = צ'יפ אחד "N משימות" (לא 12 פסים)
        const tasks = p.narrow ? all.filter((a) => !!a.task_id || !!a.checkable) : [];
        const list = tasks.length > 1 ? all.filter((a) => !tasks.includes(a)) : all;
        const out = d.getMonth() !== p.cursor.getMonth();
        const show = list.length > cap ? cap - 1 : cap;
        const extra = list.length - Math.min(show, list.length);
        return (
          <div
            key={ymd(d)}
            className={"d" + (out ? " out" : "") + (sameDay(d, p.now) ? " today" : "") + (list.length * 2 <= cap && !(tasks.length > 1) ? " wrap2" : "")}
            data-day={ymd(d)}
            onClick={() => (p.narrow ? p.onDay(d) : p.onCreate(d))}
          >
            <button className="num" onClick={(e) => (e.stopPropagation(), p.onDay(d))} aria-label={`תצוגת יום: ${d.getDate()}`}>
              {d.getDate()}
            </button>
            {list.slice(0, show).map((a) => {
              // כמו בגוגל: אירוע של יום שלם / בטלפון = פס צבע מלא; במחשב פריט עם שעה = נקודה + שעה + כותרת
              const solid = p.narrow || a.allDay;
              return (
                <button key={a.key} className={"ev " + (solid ? "solid " : "dotted ") + p.color(a)} onClick={(e) => (p.narrow ? (e.stopPropagation(), p.onDay(d)) : p.onItem(e, a))} title={p.tip(a)} {...dragAttrs(a)}>
                  {!solid && <i className="ev-dot" />}
                  <span className="ev-t">
                    {!solid && <bdi className="ev-tm">{time(a.start)}</bdi>}{" "}
                    {p.label(a)}
                  </span>
                </button>
              );
            })}
            {tasks.length > 1 && (
              <button className="ev solid c-teal gc-tasks" onClick={(e) => (e.stopPropagation(), p.onDay(d))}>
                <span className="ev-t">{tasks.length} משימות</span>
              </button>
            )}
            {extra > 0 && (
              <button className="cal-moreday gc-dense" onClick={(e) => (e.stopPropagation(), p.onMore(d))} aria-label={`עוד ${extra} ביום ${d.getDate()}`}>
                {p.narrow ? <bdi dir="ltr">+{extra}</bdi> : `עוד ${extra}`}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}



function rangeTitle(start: Date, end: Date) {
  return start.getMonth() === end.getMonth()
    ? `${start.getDate()}–${end.getDate()} ב${MONTHS[start.getMonth()]}`
    : `${start.getDate()} ב${MONTHS[start.getMonth()]} – ${end.getDate()} ב${MONTHS[end.getMonth()]}`;
}

function useMedia(q: string) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [q]);
  return on;
}
