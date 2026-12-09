"use client";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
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
  layoutLanes,
  MAX_LANES,
  srcLabel,
  stepCursor,
  viewDays,
  type AgendaItem,
  type CalView,
} from "@/lib/agenda";
import { GcalSyncButton } from "@/components/Gcal";
import { DAYS, MONTHS, sameDay, time, ymd } from "@/lib/format";
import { CalendarModal } from "@/components/forms";
import { CategoriesModal } from "@/components/CalendarCats";
import { Modal } from "@/components/ui";
import { TaskSheet, useToggleDone } from "@/components/TaskSheet";
import "./gcal.css";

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
const HOUR_PX = 48;
const LIST_CHUNK = 45; // ימים שנטענים בכל פעם ברשימה
const today0 = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};

/** יומן בסגנון Google Calendar: לו״ז, יום, 3 ימים, שבוע וחודש; מיני-חודש; החלקה הצידה מחליפה תקופה; צבע לכל קטגוריה */
export default function CalendarPage() {
  const { db, settings, can } = useStore();
  const now = new Date();
  const [view, setView] = useState<CalView>("month");
  const [cursor, setCursor] = useState(today0);
  const [listFrom, setListFrom] = useState(today0);
  const [modal, setModal] = useState<null | { date?: string; hour?: number; itemId?: string }>(null);
  const [more, setMore] = useState<null | { title: string; items: AgendaItem[] }>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<AgendaItem | null>(null);
  const [showDone, setShowDone] = useState(true);
  const toggleDone = useToggleDone();
  const narrow = useMedia("(max-width: 720px)");
  const wide = useMedia("(min-width: 1100px)");
  const [menuOpen, setMenuOpen] = useState(false); // טלפון: תפריט תצוגות + יומנים (כמו ☰ בגוגל)
  const [miniOpen, setMiniOpen] = useState(false); // טלפון: לחיצה על שם החודש פותחת מיני-חודש
  const focus = view === "list" ? listFrom : cursor;
  const [miniMonth, setMiniMonth] = useState(() => new Date(focus.getFullYear(), focus.getMonth(), 1));
  useEffect(() => setMiniMonth(new Date(focus.getFullYear(), focus.getMonth(), 1)), [focus.getFullYear(), focus.getMonth()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY) as CalView | null;
      if (v && VIEWS.some((x) => x.id === v)) setView(v);
      else if (window.matchMedia("(max-width: 720px)").matches) setView("list"); // בטלפון: לו״ז כברירת מחדל
      if (localStorage.getItem(DONE_KEY) === "0") setShowDone(false);
      const h = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
      if (Array.isArray(h)) setHidden(new Set(h.map(String)));
    } catch {}
  }, []);
  const pickView = (v: CalView) => {
    setView(v);
    setMenuOpen(false);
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

  const cats = calendarCats(settings);
  // פעם אחת לכל שינוי בנתונים (לא בכל ציור): כל הפריטים → סינון לפי קטגוריה → אינדקס לפי יום
  const items = useMemo(() => agendaItems(db, { showDone }), [db, showDone]);
  const catIdOf = (a: AgendaItem) => catOf(cats, a.cat, a.kind).id;
  const catsKey = JSON.stringify(cats.map((c) => c.id));
  const visible = useMemo(() => (hidden.size ? items.filter((a) => !hidden.has(catIdOf(a))) : items), [items, hidden, catsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const index = useMemo(() => groupByDay(visible), [visible]);
  const byDay = (d: Date) => index.get(dayKeyOf(d)) ?? [];
  const days = view === "list" ? [] : viewDays(view, cursor);

  // ✅ / ❌ בסוף הכותרת בגוגל = בוצע / בוטל (תצוגה בלבד)
  const color = (a: AgendaItem) => "c-" + catOf(cats, a.cat, a.kind).color + (a.status ? " st-" + a.status : "");
  // לחיצה על פריט: חלון במקום (משימה / פגישה / אירוע), בלי לעבור דף. הקישור לכרטיס הוא כפתור משני בחלון
  const onItem = (e: React.MouseEvent, a: AgendaItem) => {
    e.stopPropagation();
    setMore(null);
    setSheet(a);
  };
  const onCheck = (e: React.SyntheticEvent, a: AgendaItem) => {
    e.stopPropagation();
    void toggleDone(a);
  };
  const editing = modal?.itemId ? db.calendar_items.find((c) => c.id === modal.itemId) : undefined;
  // ⓖ = הגיע מיומן גוגל
  const label = (a: AgendaItem) => (a.status === "done" ? "✓ " : a.status === "cancelled" ? "✕ " : "") + a.title.replace(/^(פגישה|פולואפ): /, "");
  const tip = (a: AgendaItem) => `${a.allDay ? "כל היום" : time(a.start)} · ${a.title}${a.status ? (a.status === "done" ? " · בוצע" : " · בוטל") : ""} · ${srcLabel(a)}`;
  const openList = (d: Date) => {
    setListFrom(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
    pickView("list");
  };
  const openDay = (d: Date) => {
    setCursor(d);
    pickView("day");
  };
  const showMore = (d: Date, list: AgendaItem[]) => setMore({ title: `${DAYS[d.getDay()]}, ${d.getDate()} ב${MONTHS[d.getMonth()]}`, items: list });
  const goTo = (d: Date) => {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (view === "list") setListFrom(x);
    else setCursor(x);
    setMiniOpen(false);
  };

  const yr = (d: Date) => (d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : "");
  // בטלפון, כמו בגוגל: רק שם החודש (והשנה אם היא לא השנה הנוכחית)
  const title = narrow
    ? `${MONTHS[focus.getMonth()]}${yr(focus)}`
    : view === "list"
      ? sameDay(listFrom, now)
        ? "מהיום והלאה"
        : `מ-${listFrom.getDate()} ב${MONTHS[listFrom.getMonth()]} ${listFrom.getFullYear()}`
      : view === "month"
        ? `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`
        : view === "week" || view === "3day"
          ? rangeTitle(days[0], days[days.length - 1])
          : `יום ${DAYS[cursor.getDay()]}, ${cursor.getDate()} ב${MONTHS[cursor.getMonth()]}`;
  const step = (n: number) => (view === "list" ? setListFrom(stepCursor("list", listFrom, n)) : setCursor(stepCursor(view, cursor, n)));
  const goToday = () => (view === "list" ? setListFrom(today0()) : setCursor(today0()));

  // החלקה הצידה (כמו בגוגל). RTL: אצבע ימינה = הבא, שמאלה = הקודם
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, t: Date.now() } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s || view === "list") return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - s.t < 700) step(dx > 0 ? 1 : -1);
  };

  const hasItems = (d: Date) => byDay(d).length > 0;
  const mini = (
    <MiniMonth
      month={miniMonth}
      sel={focus}
      now={now}
      has={hasItems}
      onPick={goTo}
      onMonth={(n) => setMiniMonth(new Date(miniMonth.getFullYear(), miniMonth.getMonth() + n, 1))}
    />
  );
  const viewTabs = (
    <div className={"seg cal-views" + (narrow ? " gc-menu-views" : "")} role="tablist" aria-label="תצוגה">
      {VIEWS.map((v) => (
        <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => pickView(v.id)}>
          {narrow && <i aria-hidden className={"gc-vic" + (v.id === "list" ? " ls" : "")}>{v.icon}</i>}
          {v.label}
        </button>
      ))}
    </div>
  );
  const legend = (
    <div className="legend cal-legend">
      {(wide || narrow) && <div className="gc-side-h">היומנים שלי</div>}
      {cats.map((c) => (
        <button
          key={c.id}
          type="button"
          className={"cal-chip" + (hidden.has(c.id) ? " off" : "")}
          aria-pressed={!hidden.has(c.id)}
          onClick={() => toggleCat(c.id)}
          title={hidden.has(c.id) ? "מוסתר: לחיצה מציגה" : "לחיצה מסתירה"}
        >
          <i className={"c-" + c.color} />
          {c.label}
        </button>
      ))}
      {items.some((a) => a.src === "google") && (
        <span className="muted gc-gnote">{db.settings[0]?.gcal_read_only !== false ? "פריטים מיומן גוגל עורכים בגוגל · השאר רק במערכת" : "חלק מהפריטים מסונכרנים עם יומן גוגל"}</span>
      )}
      <label className="cal-done-toggle">
        <input
          type="checkbox"
          checked={showDone}
          onChange={(e) => {
            setShowDone(e.target.checked);
            try {
              localStorage.setItem(DONE_KEY, e.target.checked ? "1" : "0");
            } catch {}
          }}
        />
        להציג מה שהושלם
      </label>
      {can("settings") && (
        <button className="link" onClick={() => setCatsOpen(true)}>
          🎨 עריכת קטגוריות
        </button>
      )}
    </div>
  );

  return (
    <div className={"gc" + (wide ? " gc-wide" : "") + (narrow ? " gc-narrow" : "")} data-view={view}>
      {wide && (
        <aside className="gc-side">
          <button className="gc-create" onClick={() => setModal({ date: ymd(view === "month" || view === "list" ? now : cursor) })}>
            <span aria-hidden>＋</span> יצירה
          </button>
          {mini}
          {legend}
        </aside>
      )}
      <div className="gc-main">
        <div className="gc-top">
          {!narrow && (
            <button className="btn gc-todaybtn" onClick={goToday} aria-label="היום">
              היום
            </button>
          )}
          <div className="gc-arrows">
            <button className="gc-ic" onClick={() => step(-1)} aria-label="הקודם">
              ›
            </button>
            <button className="gc-ic" onClick={() => step(1)} aria-label="הבא">
              ‹
            </button>
          </div>
          {narrow ? (
            <button className="gc-title" aria-expanded={miniOpen} onClick={() => setMiniOpen(!miniOpen)}>
              <h1>{title}</h1>
              <span aria-hidden className={"gc-caret" + (miniOpen ? " up" : "")}>▾</span>
            </button>
          ) : (
            <h1 className="gc-title">{title}</h1>
          )}
          <div className="gc-sp" />
          {narrow && (
            <button className="gc-ic gc-today" onClick={goToday} aria-label="היום" title="היום">
              <span>{now.getDate()}</span>
            </button>
          )}
          {!narrow && <GcalSyncButton />}
          {!narrow && viewTabs}
          {!narrow && !wide && (
            <button className="btn pri dup-fab" onClick={() => setModal({ date: ymd(view === "month" || view === "list" ? now : cursor) })}>
              + הוספה
            </button>
          )}
          {narrow && (
            <button className={"gc-ic gc-menu-btn" + (hidden.size ? " on" : "")} aria-expanded={menuOpen} aria-label="תצוגה ויומנים" onClick={() => setMenuOpen(!menuOpen)}>
              <i aria-hidden className={"gc-vic" + (view === "list" ? " ls" : "")}>{VIEWS.find((v) => v.id === view)?.icon}</i>
            </button>
          )}
        </div>
        {narrow && miniOpen && <div className="gc-mini-drop">{mini}</div>}
        {!wide && !narrow && legend}

        <div className="gc-body" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          {view === "list" && <ListView index={index} from={listFrom} now={now} cats={cats} label={label} color={color} onItem={onItem} onCheck={onCheck} onPrev={() => setListFrom(addDays(listFrom, -30))} />}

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
              onMore={(d) => (narrow ? openDay(d) : openList(d))}
            />
          )}

          {(view === "day" || view === "3day" || view === "week") && (
            <TimeGrid
              days={days}
              byDay={byDay}
              now={now}
              narrow={narrow}
              color={color}
              label={label}
              tip={tip}
              onItem={onItem}
              onCheck={onCheck}
              onMore={showMore}
              onSlot={(d, h) => setModal({ date: ymd(d), hour: h })}
              onDay={openDay}
            />
          )}
        </div>
      </div>

      {narrow && menuOpen && (
        <div className="gc-sheet-bg" onClick={() => setMenuOpen(false)}>
          <div className="gc-sheet" role="dialog" aria-label="תצוגה ויומנים" onClick={(e) => e.stopPropagation()}>
            {viewTabs}
            {legend}
            <GcalSyncButton />
            <button className="btn gc-sheet-close" onClick={() => setMenuOpen(false)}>
              סגירה
            </button>
          </div>
        </div>
      )}
      {more && (
        <Modal title={more.title} onClose={() => setMore(null)}>
          <div className="cal-agenda">
            {more.items.map((a) => (
              <AgRow key={a.key} a={a} cats={cats} label={label} color={color} onItem={onItem} onCheck={onCheck} />
            ))}
          </div>
        </Modal>
      )}
      {sheet && (() => {
        const t = sheet.task_id ? db.tasks.find((x) => x.id === sheet.task_id) : undefined;
        const it = sheet.item_id ? db.calendar_items.find((x) => x.id === sheet.item_id) : undefined;
        return (
          <TaskSheet
            task={t}
            item={t ? undefined : it}
            info={t || it ? undefined : sheet}
            onClose={() => setSheet(null)}
            onEditItem={it ? () => (setSheet(null), setModal({ itemId: it.id })) : undefined}
          />
        );
      })()}
      {modal && <CalendarModal item={editing} date={modal.date} hour={modal.hour} onClose={() => setModal(null)} />}
      {catsOpen && <CategoriesModal onClose={() => setCatsOpen(false)} />}
    </div>
  );
}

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
  const chipH = p.narrow ? 17 : 23;
  const cap = Math.max(1, Math.floor((rowH - (p.narrow ? 26 : 34)) / chipH));
  return (
    <div className="cal gc-month" ref={ref} style={h ? { height: h, gridTemplateRows: `${headH}px repeat(${weeks}, minmax(0, 1fr))` } : undefined}>
      {DAYS.map((d, i) => (
        <div key={d} className="h">
          {p.narrow ? LETTERS[i] : DAYS[i]}
        </div>
      ))}
      {p.days.map((d) => {
        const list = p.byDay(d);
        const out = d.getMonth() !== p.cursor.getMonth();
        const show = list.length > cap ? cap - 1 : cap;
        const extra = list.length - Math.min(show, list.length);
        return (
          <div
            key={ymd(d)}
            className={"d" + (out ? " out" : "") + (sameDay(d, p.now) ? " today" : "")}
            onClick={() => (p.narrow ? p.onDay(d) : p.onCreate(d))}
          >
            <button className="num" onClick={(e) => (e.stopPropagation(), p.onDay(d))} aria-label={`תצוגת יום: ${d.getDate()}`}>
              {d.getDate()}
            </button>
            {list.slice(0, show).map((a) => {
              // כמו בגוגל: אירוע של יום שלם / בטלפון = פס צבע מלא; במחשב פריט עם שעה = נקודה + שעה + כותרת
              const solid = p.narrow || a.allDay;
              return (
                <button key={a.key} className={"ev " + (solid ? "solid " : "dotted ") + p.color(a)} onClick={(e) => (p.narrow ? (e.stopPropagation(), p.onDay(d)) : p.onItem(e, a))} title={p.tip(a)}>
                  {!solid && <i className="ev-dot" />}
                  <span className="ev-t">
                    {!solid && <bdi className="ev-tm">{time(a.start)}</bdi>}{" "}
                    {p.label(a)}
                  </span>
                </button>
              );
            })}
            {extra > 0 && (
              <button className="cal-moreday gc-dense" onClick={(e) => (e.stopPropagation(), p.onMore(d))} aria-label={`עוד ${extra} ביום ${d.getDate()}`}>
                {p.narrow ? `+${extra}` : `עוד ${extra}`}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

type Cats = ReturnType<typeof calendarCats>;

/** שורה ברשימה (בסגנון "אירועים שדורשים טיפול"): שעה, פס צבע, כותרת מלאה, קטגוריה, ⓖ, קישור לכרטיס */
function AgRow({ a, cats, label, color, onItem, onCheck }: { a: AgendaItem; cats: Cats; label(a: AgendaItem): string; color(a: AgendaItem): string; onItem(e: React.MouseEvent, a: AgendaItem): void; onCheck?(e: React.SyntheticEvent, a: AgendaItem): void }) {
  const cat = catOf(cats, a.cat, a.kind);
  const href = a.lead_id ? (a.kind === "event" ? `/events/view?id=${a.lead_id}` : `/leads/view?id=${a.lead_id}`) : null;
  return (
    // השורה עצמה לא "כפתור" (נגישות: בלי פקדים זה בתוך זה): כפתור ראשי לפריט, ולצדו תיבת הסימון והקישור. לחיצה בעכבר בכל השורה עדיין פותחת
    <div className={"ag cal-ag " + color(a)} onClick={(e) => onItem(e, a)}>
      {a.checkable && onCheck ? (
        <label className="cal-chk-hit" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" className="cal-chk" checked={a.status === "done"} aria-label={`הושלם: ${a.title}`} onChange={(e) => onCheck(e, a)} />
        </label>
      ) : (
        <span className="cal-chk-space" />
      )}
      <button type="button" className="cal-ag-main" onClick={(e) => (e.stopPropagation(), onItem(e, a))}>
        <span className="tm">{a.allDay ? <small>כל היום</small> : <bdi dir="ltr">{time(a.start)}<small className="tm-end">–{time(endOf(a).toISOString())}</small></bdi>}</span>
        <span className="bar" />
        <span className="cal-ag-txt">
          <b>
            {label(a)}
            {a.src === "google" && <span className="tag t-gray"> גוגל</span>}
          </b>
          <span>
            {cat.label}
            {a.sub && a.sub !== cat.label ? ` · ${a.sub}` : ""}
          </span>
          {a.desc && <span className="cal-desc">{a.desc}</span>}
        </span>
      </button>
      {href && (
        <Link className="link cal-aglink" href={href} onClick={(e) => e.stopPropagation()}>
          {a.kind === "event" ? "לכרטיס האירוע" : "לליד"}
        </Link>
      )}
    </div>
  );
}

/** רשימה: לפי ימים, מהיום והלאה; עוד ימים נטענים בגלילה, "הקודם" חוזר 30 יום אחורה. רק ימים שיש בהם משהו */
function ListView(p: {
  index: Map<string, AgendaItem[]>;
  from: Date;
  now: Date;
  cats: Cats;
  label(a: AgendaItem): string;
  color(a: AgendaItem): string;
  onItem(e: React.MouseEvent, a: AgendaItem): void;
  onCheck(e: React.SyntheticEvent, a: AgendaItem): void;
  onPrev(): void;
}) {
  const [span, setSpan] = useState(LIST_CHUNK);
  const fromKey = dayKeyOf(p.from);
  useEffect(() => setSpan(LIST_CHUNK), [fromKey]);
  const lastKey = useMemo(() => [...p.index.keys()].sort().pop() ?? "", [p.index]);
  const end = addDays(p.from, span);
  const done = dayKeyOf(end) > lastKey; // אין פריטים אחרי הטווח שנטען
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
    <div className="card cal-agenda sch">
      <button className="btn sm cal-prev" onClick={p.onPrev}>
        ↑ הקודם (30 יום)
      </button>
      {!keys.length && <div className="muted" style={{ padding: "18px 4px" }}>אין פריטים בטווח הזה</div>}
      {keys.map((k, i) => {
        const d = new Date(k + "T00:00:00");
        const prev = i ? keys[i - 1].slice(0, 7) : "";
        // לו״ז כמו בגוגל: כותרת חודש כשהחודש מתחלף, ותאריך בעמודה בצד (מספר גדול, היום בעיגול)
        return (
          <Fragment key={k}>
            {k.slice(0, 7) !== prev && (
              <div className="sch-month">
                {MONTHS[d.getMonth()]} {d.getFullYear()}
              </div>
            )}
            <section className={"cal-aday sch-day" + (k === todayKey ? " today" : "")} aria-label={`${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`}>
              <h3 className="sch-date" title={`${k === todayKey ? "היום · " : ""}${DAYS[d.getDay()]}, ${d.getDate()} ב${MONTHS[d.getMonth()]}`}>
                <small>{SHORT_DAY(d)}</small>
                <b>{d.getDate()}</b>
                <span className="sr">
                  {k === todayKey ? "היום · " : ""}
                  {DAYS[d.getDay()]}, {d.getDate()} ב{MONTHS[d.getMonth()]}
                </span>
              </h3>
              <div className="sch-items">
                {p.index.get(k)!.map((a) => (
                  <AgRow key={a.key} a={a} cats={p.cats} label={p.label} color={p.color} onItem={p.onItem} onCheck={p.onCheck} />
                ))}
              </div>
            </section>
          </Fragment>
        );
      })}
      <div ref={sentinel} className="muted cal-end">
        {done ? "אין עוד פריטים" : "טוען עוד…"}
      </div>
    </div>
  );
}

/** תצוגת שעות (יום או שבוע): שורת "כל היום" למעלה; פריטים חופפים במסלולים, ויותר מדי = "+N" */
function TimeGrid(p: {
  days: Date[];
  byDay(d: Date): AgendaItem[];
  now: Date;
  narrow: boolean;
  color(a: AgendaItem): string;
  label(a: AgendaItem): string;
  tip(a: AgendaItem): string;
  onItem(e: React.MouseEvent, a: AgendaItem): void;
  onCheck(e: React.SyntheticEvent, a: AgendaItem): void;
  onMore(d: Date, items: AgendaItem[]): void;
  onSlot(d: Date, hour: number): void;
  onDay(d: Date): void;
}) {
  const single = p.days.length === 1;
  const perDay = p.days.map((d) => p.byDay(d));
  const timed = perDay.flat().filter((a) => !a.allDay);
  const earliest = Math.min(8, ...timed.map((a) => new Date(a.start).getHours()));
  const from = Math.max(0, earliest);
  const hours = Array.from({ length: 24 - from }, (_, i) => from + i);
  // שבוע: כל יום לפחות 220px (שני מסלולים של ~108px, בלי אירוע חתוך); במסך צר יותר הלוח גולל לרוחב בתוך הכרטיס
  // בטלפון (כמו בגוגל): כל הימים נכנסים ברוחב המסך, בלי גלילה לצד
  const fit = true;
  const gut = p.narrow ? 40 : 52;
  const cols = single || p.narrow ? `${gut}px repeat(${p.days.length}, minmax(0, 1fr))` : `${gut}px repeat(${p.days.length}, minmax(112px, 1fr))`;
  const maxLanes = single ? MAX_LANES : p.days.length <= 3 ? 3 : 2; // בשבוע: שני מסלולים + "+N". עמודת יום ברוחב מינימלי (CSS: .tg-week), כך שמסלול לא נמחץ ל-70px
  // גוללים ישר לפריט הראשון (או לשעה הנוכחית אם היום מוצג), כדי שלא יצטרכו לחפש
  const body = useRef<HTMLDivElement>(null);
  const showsToday = p.days.some((d) => sameDay(d, p.now));
  const firstMin = timed.length ? Math.min(...timed.map((a) => new Date(a.start).getHours() * 60 + new Date(a.start).getMinutes())) : null;
  const target = showsToday ? Math.min(firstMin ?? 1e9, p.now.getHours() * 60) : (firstMin ?? from * 60);
  const dayKey = p.days.map(ymd).join();
  useEffect(() => {
    if (body.current) body.current.scrollTop = Math.max(0, ((target - from * 60) / 60 - 0.5) * HOUR_PX);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey]);
  const y = (min: number) => ((min - from * 60) / 60) * HOUR_PX;
  const [fillRef, fillH] = useFill<HTMLDivElement>(320, [p.days.length, p.narrow]);

  return (
    <div className={"tg" + (single ? " single" : p.narrow ? " tg-fit" : " tg-week")} style={single || p.narrow ? undefined : { ["--tg-min" as string]: `${gut + p.days.length * 112}px` }}>
      <div className="tg-head" style={{ gridTemplateColumns: cols }}>
        <div />
        {p.days.map((d) => (
          <button key={ymd(d)} className={"tg-day" + (sameDay(d, p.now) ? " today" : "")} onClick={() => p.onDay(d)} disabled={single}>
            <small>{p.narrow ? LETTERS[d.getDay()] : DAYS[d.getDay()]}</small>
            <b>{d.getDate()}</b>
          </button>
        ))}
      </div>
      <div className="tg-all" style={{ gridTemplateColumns: cols }}>
        <div className="tg-lbl">כל היום</div>
        {p.days.map((d, i) => {
          const all = perDay[i].filter((a) => a.allDay);
          const cap = single ? 4 : p.narrow ? 1 : 2;
          return (
            <div key={ymd(d)} className="tg-allcell">
              {all.slice(0, all.length > cap ? cap - 1 : cap).map((a) => (
                <div key={a.key} className="tg-allrow">
                  {a.checkable && (
                    <button type="button" role="checkbox" aria-checked={a.status === "done"} aria-label={`הושלם: ${a.title}`} className={"tg-chk inline gc-dense" + (a.status === "done" ? " on" : "")} onClick={(e) => p.onCheck(e, a)}>
                      {a.status === "done" ? "✓" : ""}
                    </button>
                  )}
                  <button className={"ev " + p.color(a)} onClick={(e) => p.onItem(e, a)} title={p.tip(a)}>
                    <span className="ev-t">{p.label(a)}</span>
                  </button>
                </div>
              ))}
              {all.length > cap && (
                <button className="cal-moreday gc-dense" onClick={() => p.onMore(d, all)}>
                  +{all.length - cap + 1} עוד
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
          const { placed, more } = layoutLanes(
            perDay[i].filter((a) => !a.allDay),
            d,
            maxLanes,
          );
          const nowMin = sameDay(d, p.now) ? p.now.getHours() * 60 + p.now.getMinutes() : -1;
          return (
            <div key={ymd(d)} className="tg-col" style={{ height: hours.length * HOUR_PX }}>
              {hours.map((h) => (
                <button key={h} className="tg-slot" style={{ height: HOUR_PX }} onClick={() => p.onSlot(d, h)} aria-label={`הוספה ב-${h}:00`} />
              ))}
              {nowMin >= from * 60 && <div className="tg-now" style={{ top: y(nowMin) }} />}
              {placed.map(({ it, top, bottom, col, cols: n, span }) => {
                const h = Math.max(22, ((bottom - top) / 60) * HOUR_PX - 2);
                // כמה שורות נכנסות בגובה: השורה האחרונה נגמרת ב"…" (לא נחתכת באמצע)
                const lh = single ? 18.2 : p.narrow ? 13 : 16.3;
                const lines = Math.max(1, Math.floor((h - (single ? 8 : 5)) / lh));
                return (
                  <button
                    key={it.key}
                    className={"tg-ev " + p.color(it) + (h < 40 ? " short" : "")}
                    style={{ top: y(top), height: h, insetInlineStart: `calc(${(col / n) * 100}% + 1px)`, width: `calc(${(span / n) * 100}% - 3px)` }}
                    onClick={(e) => p.onItem(e, it)}
                    title={p.tip(it)}
                  >
                    <span className="tx" style={{ WebkitLineClamp: lines, ...(it.checkable ? { paddingInlineStart: 18 } : {}) }}>
                      <b className="tm">{time(it.start)}</b> <span className="tt">{p.label(it)}</span>
                      {single && it.sub && lines >= 3 && <small> · {it.sub}</small>}
                    </span>
                  </button>
                );
              })}
              {placed
                .filter(({ it }) => it.checkable)
                .map(({ it, top, col, cols: n }) => (
                  <button
                    key={"chk" + it.key}
                    type="button"
                    role="checkbox"
                    aria-checked={it.status === "done"}
                    aria-label={`הושלם: ${it.title}`}
                    className={"tg-chk gc-dense" + (it.status === "done" ? " on" : "")}
                    style={{ top: y(top) + 3, insetInlineStart: `calc(${(col / n) * 100}% + 7px)` }}
                    onClick={(e) => p.onCheck(e, it)}
                  >
                    {it.status === "done" ? "✓" : ""}
                  </button>
                ))}
              {more.map((m) => (
                <button
                  key={"more" + m.top}
                  className="tg-more gc-dense"
                  style={{ top: y(m.top), insetInlineStart: `calc(${(m.col / m.cols) * 100}% + 1px)`, width: `calc(${100 / m.cols}% - 3px)` }}
                  onClick={() => p.onMore(d, m.items)}
                  title={m.items.map(p.tip).join("\n")}
                >
                  +{m.items.length}
                </button>
              ))}
            </div>
          );
        })}
      </div>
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
