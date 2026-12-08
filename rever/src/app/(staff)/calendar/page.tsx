"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import {
  addDays,
  agendaItems,
  calendarCats,
  catOf,
  dayKeyOf,
  daysInRange,
  groupByDay,
  layoutLanes,
  MAX_LANES,
  srcLabel,
  stepCursor,
  viewDays,
  weekStart,
  type AgendaItem,
  type CalView,
} from "@/lib/agenda";
import { GcalSyncButton } from "@/components/Gcal";
import { DAYS, MONTHS, sameDay, time, ymd } from "@/lib/format";
import { CalendarModal } from "@/components/forms";
import { CategoriesModal } from "@/components/CalendarCats";
import { Modal } from "@/components/ui";
import { TaskSheet, useToggleDone } from "@/components/TaskSheet";

const VIEWS: { id: CalView; label: string }[] = [
  { id: "list", label: "רשימה" },
  { id: "day", label: "יום" },
  { id: "week", label: "שבוע" },
  { id: "month", label: "חודש" },
];
const VIEW_KEY = "rever-cal-view";
const HIDDEN_KEY = "rever-cal-hidden";
const DONE_KEY = "rever-cal-showdone";
const HOUR_PX = 48;
const MONTH_MAX = 3; // בחודש: עד 3 פריטים ליום, והשאר "+N עוד"
const LIST_CHUNK = 45; // ימים שנטענים בכל פעם ברשימה
const today0 = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};

/** יומן: רשימה, יום, שבוע וחודש, עם צבע לכל קטגוריה. לחיצה על קטגוריה במקרא מסתירה / מציגה אותה */
export default function CalendarPage() {
  const { db, settings, can } = useStore();
  const router = useRouter();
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
  const narrow = useNarrow();
  const [legendOpen, setLegendOpen] = useState(false);

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY) as CalView | null;
      if (v && VIEWS.some((x) => x.id === v)) setView(v);
      else if (window.matchMedia("(max-width: 720px)").matches) setView("list"); // בטלפון: רשימה כברירת מחדל
      if (localStorage.getItem(DONE_KEY) === "0") setShowDone(false);
      const h = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
      if (Array.isArray(h)) setHidden(new Set(h.map(String)));
    } catch {}
  }, []);
  const pickView = (v: CalView) => {
    setView(v);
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
  void router;
  const editing = modal?.itemId ? db.calendar_items.find((c) => c.id === modal.itemId) : undefined;
  // ⓖ = הגיע מיומן Google
  const label = (a: AgendaItem) => (a.status === "done" ? "✓ " : a.status === "cancelled" ? "✕ " : "") + (a.src === "google" ? "ⓖ " : "") + a.title.replace(/^(פגישה|פולואפ): /, "");
  const tip = (a: AgendaItem) => `${a.allDay ? "כל היום" : time(a.start)} · ${a.title}${a.status ? (a.status === "done" ? " · בוצע" : " · בוטל") : ""} · ${srcLabel(a)}`;
  const openList = (d: Date) => {
    setListFrom(new Date(d.getFullYear(), d.getMonth(), d.getDate()));
    pickView("list");
  };
  const showMore = (d: Date, list: AgendaItem[]) => setMore({ title: `${DAYS[d.getDay()]}, ${d.getDate()} ב${MONTHS[d.getMonth()]}`, items: list });

  const title =
    view === "list"
      ? sameDay(listFrom, now)
        ? "מהיום והלאה"
        : `מ-${listFrom.getDate()} ב${MONTHS[listFrom.getMonth()]} ${listFrom.getFullYear()}`
      : view === "month"
        ? `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`
        : view === "week"
          ? weekTitle(weekStart(cursor))
          : `יום ${DAYS[cursor.getDay()]}, ${cursor.getDate()} ב${MONTHS[cursor.getMonth()]}`;
  const step = (n: number) => (view === "list" ? setListFrom(stepCursor("list", listFrom, n)) : setCursor(stepCursor(view, cursor, n)));

  return (
    <>
      <div className="top cal-top">
        <div>
          <h1>{title}</h1>
          <div className="sub">פגישות, אירועים של לקוחות סגורים ופולואפים במקום אחד</div>
        </div>
        <div className="seg cal-views" role="tablist" aria-label="תצוגה">
          {VIEWS.map((v) => (
            <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => pickView(v.id)}>
              {v.label}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn" onClick={() => step(-1)} aria-label="הקודם">
            ›
          </button>
          <button className="btn" onClick={() => (view === "list" ? setListFrom(today0()) : setCursor(today0()))}>
            היום
          </button>
          <button className="btn" onClick={() => step(1)} aria-label="הבא">
            ‹
          </button>
        </div>
        <GcalSyncButton />
        <button className="btn pri" onClick={() => setModal({ date: ymd(view === "month" || view === "list" ? now : cursor) })}>
          + הוספה
        </button>
      </div>

      {/* טלפון: הקטגוריות והסינון מאחורי כפתור אחד (לא 400px לפני הלוח) */}
      {narrow && (
        <button type="button" className={"fl cal-legend-btn" + (hidden.size ? " on" : "")} aria-expanded={legendOpen} onClick={() => setLegendOpen(!legendOpen)}>
          🎨 קטגוריות וסינון{hidden.size ? <i>{hidden.size} מוסתרות</i> : null}
        </button>
      )}
      <div className={"legend cal-legend" + (narrow && !legendOpen ? " cal-legend-closed" : "")}>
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
          <span className="muted">{db.settings[0]?.gcal_read_only !== false ? "ⓖ = מיומן Google (עורכים שם) · השאר רק במערכת" : "ⓖ = מיומן Google"}</span>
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

      {view === "list" && <ListView index={index} from={listFrom} now={now} cats={cats} label={label} color={color} onItem={onItem} onCheck={onCheck} onPrev={() => setListFrom(addDays(listFrom, -30))} />}

      {view === "month" && (
        <div className="cal">
          {DAYS.map((d) => (
            <div key={d} className="h">
              {narrow ? d[0] : d}
            </div>
          ))}
          {days.map((d) => {
            const list = byDay(d);
            const out = d.getMonth() !== cursor.getMonth();
            const extra = list.length > MONTH_MAX ? list.length - (MONTH_MAX - 1) : 0; // "+N" במקום השלישי, כדי שתמיד ייכנס
            return (
              <div key={ymd(d)} className={"d" + (out ? " out" : "") + (sameDay(d, now) ? " today" : "")} onClick={() => setModal({ date: ymd(d) })}>
                <button className="num" onClick={(e) => (e.stopPropagation(), setCursor(d), pickView("day"))} aria-label={`תצוגת יום: ${d.getDate()}`}>
                  {d.getDate()}
                </button>
                {/* טלפון: נקודה צבעונית לכל פריט (שעה וכותרת לא נכנסות ב-50px); לחיצה על היום = רשימת היום */}
                {narrow && list.length > 0 && (
                  <button className="cal-dots" onClick={(e) => (e.stopPropagation(), openList(d))} aria-label={`${list.length} ביום ${d.getDate()}: פתיחה ברשימה`}>
                    {list.slice(0, 4).map((a) => (
                      <i key={a.key} className={"ev-dot " + color(a)} />
                    ))}
                    {list.length > 4 && <small>+{list.length - 4}</small>}
                  </button>
                )}
                {!narrow && list.slice(0, extra ? MONTH_MAX - 1 : MONTH_MAX).map((a) => (
                  <button key={a.key} className={"ev " + color(a)} onClick={(e) => onItem(e, a)} title={tip(a)}>
                    {a.allDay ? "" : <bdi className="ev-tm">{time(a.start)} </bdi>}
                    {label(a)}
                  </button>
                ))}
                {!narrow && extra > 0 && (
                  <button className="cal-moreday" onClick={(e) => (e.stopPropagation(), openList(d))} aria-label={`עוד ${extra} ביום ${d.getDate()}: פתיחה ברשימה`}>
                    +{extra} עוד
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {view === "week" && narrow && (
        // בטלפון: שבוע כרשימה לפי ימים (7 עמודות צרות מדי)
        <div className="cal-list">
          {days.map((d) => {
            const list = byDay(d);
            return (
              <div key={ymd(d)} className={"cal-lday" + (sameDay(d, now) ? " today" : "")}>
                <button className="cal-lhead" onClick={() => (setCursor(d), pickView("day"))}>
                  <b>{DAYS[d.getDay()]}</b> <span>{d.getDate()}.{d.getMonth() + 1}</span>
                </button>
                {list.map((a) => (
                  <button key={a.key} className={"ev big " + color(a)} onClick={(e) => onItem(e, a)} title={tip(a)}>
                    <span className="t">{a.allDay ? "כל היום" : time(a.start)}</span> {label(a)}
                  </button>
                ))}
                <button className="cal-ladd" onClick={() => setModal({ date: ymd(d) })} aria-label={`הוספה ליום ${DAYS[d.getDay()]}`}>
                  +
                </button>
              </div>
            );
          })}
        </div>
      )}

      {(view === "day" || (view === "week" && !narrow)) && (
        <TimeGrid
          days={days}
          byDay={byDay}
          now={now}
          color={color}
          label={label}
          tip={tip}
          onItem={onItem}
          onCheck={onCheck}
          onMore={showMore}
          onSlot={(d, h) => setModal({ date: ymd(d), hour: h })}
          onDay={(d) => (setCursor(d), pickView("day"))}
        />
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
    </>
  );
}

type Cats = ReturnType<typeof calendarCats>;

/** שורה ברשימה (בסגנון "אירועים שדורשים טיפול"): שעה, פס צבע, כותרת מלאה, קטגוריה, ⓖ, קישור לכרטיס */
function AgRow({ a, cats, label, color, onItem, onCheck }: { a: AgendaItem; cats: Cats; label(a: AgendaItem): string; color(a: AgendaItem): string; onItem(e: React.MouseEvent, a: AgendaItem): void; onCheck?(e: React.SyntheticEvent, a: AgendaItem): void }) {
  const cat = catOf(cats, a.cat, a.kind);
  const href = a.lead_id ? (a.kind === "event" ? `/events/view?id=${a.lead_id}` : `/leads/view?id=${a.lead_id}`) : null;
  return (
    <div className={"ag cal-ag " + color(a)} role="button" tabIndex={0} onClick={(e) => onItem(e, a)} onKeyDown={(e) => e.key === "Enter" && onItem(e as unknown as React.MouseEvent, a)}>
      {a.checkable && onCheck ? (
        <input
          type="checkbox"
          className="cal-chk"
          checked={a.status === "done"}
          aria-label={`הושלם: ${a.title}`}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onCheck(e, a)}
        />
      ) : (
        <span className="cal-chk-space" />
      )}
      <div className="tm">{a.allDay ? <small>כל היום</small> : time(a.start)}</div>
      <div className="bar" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{label(a)}</b>
        <span>
          {cat.label}
          {a.src === "google" ? " · ⓖ Google" : ""}
          {a.sub && a.sub !== cat.label ? ` · ${a.sub}` : ""}
        </span>
        {a.desc && <span className="cal-desc">{a.desc}</span>}
      </div>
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
    <div className="card cal-agenda">
      <button className="btn sm cal-prev" onClick={p.onPrev}>
        ↑ הקודם (30 יום)
      </button>
      {!keys.length && <div className="muted" style={{ padding: "18px 4px" }}>אין פריטים בטווח הזה</div>}
      {keys.map((k) => {
        const d = new Date(k + "T00:00:00");
        return (
          <section key={k} className={"cal-aday" + (k === todayKey ? " today" : "")} aria-label={`${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`}>
            <h3>
              {k === todayKey ? "היום · " : ""}
              {DAYS[d.getDay()]}, {d.getDate()} ב{MONTHS[d.getMonth()]}
              {d.getFullYear() !== p.now.getFullYear() ? ` ${d.getFullYear()}` : ""}
            </h3>
            {p.index.get(k)!.map((a) => (
              <AgRow key={a.key} a={a} cats={p.cats} label={p.label} color={p.color} onItem={p.onItem} onCheck={p.onCheck} />
            ))}
          </section>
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
  const cols = single ? `52px repeat(${p.days.length}, minmax(0, 1fr))` : `52px repeat(${p.days.length}, minmax(220px, 1fr))`;
  const maxLanes = single ? MAX_LANES : 2; // בשבוע: שני מסלולים + "+N". עמודת יום ברוחב מינימלי (CSS: .tg-week), כך שמסלול לא נמחץ ל-70px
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

  return (
    <div className={"tg" + (single ? " single" : " tg-week")} style={single ? undefined : { ["--tg-min" as string]: `${52 + p.days.length * 220}px` }}>
      <div className="tg-head" style={{ gridTemplateColumns: cols }}>
        <div />
        {p.days.map((d) => (
          <button key={ymd(d)} className={"tg-day" + (sameDay(d, p.now) ? " today" : "")} onClick={() => p.onDay(d)} disabled={single}>
            <small>{DAYS[d.getDay()]}</small>
            <b>{d.getDate()}</b>
          </button>
        ))}
      </div>
      <div className="tg-all" style={{ gridTemplateColumns: cols }}>
        <div className="tg-lbl">כל היום</div>
        {p.days.map((d, i) => {
          const all = perDay[i].filter((a) => a.allDay);
          const cap = single ? 4 : 2;
          return (
            <div key={ymd(d)} className="tg-allcell">
              {all.slice(0, all.length > cap ? cap - 1 : cap).map((a) => (
                <div key={a.key} className="tg-allrow">
                  {a.checkable && (
                    <button type="button" role="checkbox" aria-checked={a.status === "done"} aria-label={`הושלם: ${a.title}`} className={"tg-chk inline" + (a.status === "done" ? " on" : "")} onClick={(e) => p.onCheck(e, a)}>
                      {a.status === "done" ? "✓" : ""}
                    </button>
                  )}
                  <button className={"ev " + p.color(a)} onClick={(e) => p.onItem(e, a)} title={p.tip(a)}>
                    {p.label(a)}
                  </button>
                </div>
              ))}
              {all.length > cap && (
                <button className="cal-moreday" onClick={() => p.onMore(d, all)}>
                  +{all.length - cap + 1} עוד
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="tg-body" ref={body} style={{ gridTemplateColumns: cols }}>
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
                const lines = Math.max(1, Math.floor((h - (single ? 8 : 5)) / (single ? 18.2 : 16.3)));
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
                    className={"tg-chk" + (it.status === "done" ? " on" : "")}
                    style={{ top: y(top) + 3, insetInlineStart: `calc(${(col / n) * 100}% + 7px)` }}
                    onClick={(e) => p.onCheck(e, it)}
                  >
                    {it.status === "done" ? "✓" : ""}
                  </button>
                ))}
              {more.map((m) => (
                <button
                  key={"more" + m.top}
                  className="tg-more"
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

function weekTitle(start: Date) {
  const end = addDays(start, 6);
  return start.getMonth() === end.getMonth()
    ? `${start.getDate()}–${end.getDate()} ב${MONTHS[start.getMonth()]}`
    : `${start.getDate()} ב${MONTHS[start.getMonth()]} – ${end.getDate()} ב${MONTHS[end.getMonth()]}`;
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(max-width: 720px)");
    const f = () => setNarrow(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return narrow;
}
