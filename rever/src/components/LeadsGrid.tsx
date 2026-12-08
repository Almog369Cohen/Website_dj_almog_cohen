"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { SHEET_FIELDS, listOf, type SheetField } from "@/lib/leadSheet";
import { HandlingSelect, OwnerSelect } from "./LeadSheet";
import { DupBadge } from "./Dupes";
import { isOverdue, relDay, shortDate } from "@/lib/format";
import { NAME_KEY, ROW_H, clampW, defaultPrefs, defaultWidth, inDateRange, isDateColumn, moveColumn, sanitizePrefs, sortRows, visibleColumns, windowRange, type GridPrefs } from "@/lib/leadsGrid";
import "./leadsGrid.css";

/**
 * טבלת הלידים: רק השורות שעל המסך מצוירות (1,100+ לידים), כותרת דביקה, עמודת השם קבועה בגלילה לרוחב.
 * עמודות: גרירת הקצה = רוחב, גרירת הכותרת = סדר, "⚙️ עמודות" = הצגה / הסתרה. לחיצה על כותרת = מיון.
 * סינון: סטאטוס ומטפל (אותו סינון כמו בשורת הסינון, בכתובת), ותאריך מ-עד בעמודות תאריך.
 * הכל נשמר לכל עובד במכשיר (localStorage). בטלפון: כרטיסים, עם אותו מיון וסינון.
 */
const PREFS_KEY = (id: string) => `rever-leads-grid:${id}`;
const loadPrefs = (id: string): GridPrefs => {
  try {
    return sanitizePrefs(JSON.parse(localStorage.getItem(PREFS_KEY(id)) || "null"), SHEET_FIELDS);
  } catch {
    return defaultPrefs(SHEET_FIELDS);
  }
};

function useWide() {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const m = matchMedia("(min-width: 901px)");
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

/** ערך תא (תצוגה): רשימה = מופרד בנקודה, תאריך = קצר */
export function cellText(l: Lead, key: string): string {
  const f = SHEET_FIELDS.find((x) => x.key === key);
  const v = (l as unknown as Record<string, unknown>)[key];
  if (v === undefined || v === null || v === "") return "";
  if (f?.kind === "multi") return listOf(String(v)).join(" · ");
  if (f?.kind === "date") return shortDate(String(v));
  return String(v);
}

/** פולואפ שהגיע (בתוך עמודת השם / הכרטיס) */
export function openFollowup(l: Lead) {
  if (["won", "lost"].includes(l.status) || !l.next_followup) return null;
  const late = isOverdue(l.next_followup);
  if (!late && !relDay(l.next_followup).startsWith("היום")) return null;
  return <small className={late ? "late" : "muted"}>⏰ {relDay(l.next_followup, false)}</small>;
}

export interface GridFilters {
  status: string;
  owner: string;
  statuses: string[];
  onStatus(st: string): void;
  onOwner(ow: string): void;
}

export function LeadsGrid({ rows, onWon, onLost, filters }: { rows: Lead[]; onWon(l: Lead): void; onLost(l: Lead): void; filters: GridFilters }) {
  const { me, db } = useStore();
  const wide = useWide();
  const uid = me?.id ?? "anon";
  // נטען מיד (הטבלה מצוירת רק בדפדפן, אחרי שהנתונים נטענו): בלי הבהוב של עמודות ברירת המחדל
  const [prefs, setPrefsState] = useState<GridPrefs>(() => (typeof window === "undefined" ? defaultPrefs(SHEET_FIELDS) : loadPrefs(uid)));
  const loaded = useRef(uid);
  useEffect(() => {
    if (loaded.current !== uid) (loaded.current = uid), setPrefsState(loadPrefs(uid));
  }, [uid]);
  const setPrefs = useCallback(
    (fn: (p: GridPrefs) => GridPrefs) =>
      setPrefsState((p) => {
        const n = fn(p);
        try {
          localStorage.setItem(PREFS_KEY(uid), JSON.stringify(n));
        } catch {
          /* חסום: נשאר רק לחלון הזה */
        }
        return n;
      }),
    [uid],
  );
  const nameOf = useCallback((id?: string) => db.members.find((m) => m.id === id)?.name, [db.members]);
  const sorted = useMemo(() => sortRows(rows.filter((l) => inDateRange(l, prefs.date)), prefs.sort, SHEET_FIELDS, nameOf), [rows, prefs.date, prefs.sort, nameOf]);
  const cols = visibleColumns(prefs, SHEET_FIELDS);
  const [menu, setMenu] = useState<null | "cols" | { filter: string }>(null);

  const toolbar = (
    <div className="lg-bar">
      <span className="muted lg-count" aria-live="polite">
        {sorted.length.toLocaleString("he-IL")} לידים
      </span>
      {prefs.date && (
        <button className="fl on" onClick={() => setPrefs((p) => ({ ...p, date: null }))} title="ניקוי סינון התאריך">
          📅 {SHEET_FIELDS.find((f) => f.key === prefs.date!.key)?.label}: {prefs.date.from ? shortDate(prefs.date.from) : "…"}–{prefs.date.to ? shortDate(prefs.date.to) : "…"} ✕
        </button>
      )}
      {!wide && (
        <select className="fl" aria-label="מיון" value={prefs.sort ? `${prefs.sort.key}:${prefs.sort.dir}` : ""} onChange={(e) => setPrefs((p) => ({ ...p, sort: e.target.value ? { key: e.target.value.split(":")[0], dir: Number(e.target.value.split(":")[1]) as 1 | -1 } : null }))}>
          <option value="">מיון: פולואפ קרוב</option>
          {SHEET_FIELDS.filter((f) => !["url", "long"].includes(f.kind)).flatMap((f) => [
            <option key={f.key + "1"} value={`${f.key}:1`}>
              {f.label} {isDateColumn(f) ? "(ישן ← חדש)" : "(א ← ת)"}
            </option>,
            <option key={f.key + "-1"} value={`${f.key}:-1`}>
              {f.label} {isDateColumn(f) ? "(חדש ← ישן)" : "(ת ← א)"}
            </option>,
          ])}
        </select>
      )}
      {!wide && (
        <button className="fl" onClick={() => setMenu({ filter: "event_date" })}>
          📅 תאריך
        </button>
      )}
      {wide && (
        <>
          <span className="seg lg-density" role="group" aria-label="צפיפות">
            <button className={prefs.density === "comfortable" ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, density: "comfortable" }))}>
              מרווח
            </button>
            <button className={prefs.density === "compact" ? "on" : ""} onClick={() => setPrefs((p) => ({ ...p, density: "compact" }))}>
              צפוף
            </button>
          </span>
          <button className="btn sm" aria-expanded={menu === "cols"} onClick={() => setMenu(menu === "cols" ? null : "cols")}>
            ⚙️ עמודות
          </button>
        </>
      )}
      {menu === "cols" && <ColumnsMenu prefs={prefs} setPrefs={setPrefs} onClose={() => setMenu(null)} />}
      {menu && typeof menu === "object" && <FilterMenu field={SHEET_FIELDS.find((f) => f.key === menu.filter)!} prefs={prefs} setPrefs={setPrefs} filters={filters} onClose={() => setMenu(null)} />}
    </div>
  );

  return (
    <>
      {toolbar}
      {wide ? (
        <Table rows={sorted} cols={cols} prefs={prefs} setPrefs={setPrefs} onWon={onWon} onLost={onLost} filters={filters} openFilter={(k) => setMenu({ filter: k })} />
      ) : (
        <Cards rows={sorted} onWon={onWon} onLost={onLost} />
      )}
    </>
  );
}

function Table({ rows, cols, prefs, setPrefs, onWon, onLost, filters, openFilter }: { rows: Lead[]; cols: SheetField[]; prefs: GridPrefs; setPrefs: (fn: (p: GridPrefs) => GridPrefs) => void; onWon(l: Lead): void; onLost(l: Lead): void; filters: GridFilters; openFilter(k: string): void }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 800 });
  const [live, setLive] = useState<Record<string, number>>({}); // רוחב בזמן גרירה (נשמר בשחרור)
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const rowH = ROW_H[prefs.density];
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setView({ top: el.scrollTop, h: el.clientHeight }));
    };
    on();
    el.addEventListener("scroll", on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => (el.removeEventListener("scroll", on), ro.disconnect(), cancelAnimationFrame(raf));
  }, []);
  const w = (f: SheetField) => live[f.key] ?? prefs.widths[f.key] ?? defaultWidth(f);
  const template = cols.map((f) => w(f) + "px").join(" ");
  const total = cols.reduce((s, f) => s + w(f), 0);
  const { start, end, top, bottom } = windowRange(view.top, view.h, rowH, rows.length);

  const startResize = (f: SheetField, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX, w0 = w(f);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    // ימין-לשמאל: גוררים את הקצה השמאלי שמאלה = רחב יותר
    const move = (ev: PointerEvent) => setLive({ [f.key]: clampW(w0 + (x0 - ev.clientX)) });
    const up = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      const nw = clampW(w0 + (x0 - ev.clientX));
      setLive({});
      setPrefs((p) => ({ ...p, widths: { ...p.widths, [f.key]: nw } }));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  // שינוי סדר: גוררים כותרת (אחרי 8px תזוזה) ומשחררים על כותרת אחרת. לחיצה בלי תזוזה = מיון
  const moved = useRef(false);
  const startMove = (f: SheetField, e: React.PointerEvent) => {
    if (f.key === NAME_KEY || e.button !== 0) return;
    const x0 = e.clientX, el = e.currentTarget as HTMLElement;
    moved.current = false;
    const keyAt = (ev: PointerEvent) => (document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".lg-th") as HTMLElement | null)?.dataset.key;
    const move = (ev: PointerEvent) => {
      if (!moved.current && Math.abs(ev.clientX - x0) > 8) (moved.current = true), setDrag(f.key), el.setPointerCapture(ev.pointerId);
      if (moved.current) setOver(keyAt(ev) ?? null);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved.current) {
        const to = keyAt(ev);
        if (to) setPrefs((p) => ({ ...p, order: moveColumn(p.order, f.key, to) }));
      }
      setDrag(null);
      setOver(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const sortBy = (f: SheetField) =>
    setPrefs((p) => ({ ...p, sort: p.sort?.key !== f.key ? { key: f.key, dir: 1 } : p.sort.dir === 1 ? { key: f.key, dir: -1 } : null }));
  const filtered = (f: SheetField) => (f.kind === "status" && filters.status !== "all") || (f.kind === "member" && !!filters.owner) || prefs.date?.key === f.key;

  return (
    <div className={"card lg-wrap lg-" + prefs.density} ref={box} role="grid" aria-rowcount={rows.length + 1} aria-colcount={cols.length} style={{ ["--lg-cols" as string]: template, ["--lg-w" as string]: total + "px", ["--lg-h" as string]: rowH + "px" }}>
      <div className="lg-row lg-head" role="row" aria-rowindex={1}>
        {cols.map((f) => (
          <div
            key={f.key}
            role="columnheader"
            aria-sort={prefs.sort?.key === f.key ? (prefs.sort.dir === 1 ? "ascending" : "descending") : "none"}
            className={"lg-th" + (f.key === NAME_KEY ? " pin" : "") + (drag === f.key ? " dragging" : "") + (drag && over === f.key && f.key !== drag && f.key !== NAME_KEY ? " droppable" : "")}
            data-key={f.key}
            data-movable={f.key !== NAME_KEY || undefined}
          >
            <button className="lg-sort" onPointerDown={(e) => startMove(f, e)} onClick={() => (moved.current ? (moved.current = false) : sortBy(f))} title="לחיצה: מיון · גרירה: שינוי סדר">
              <span className="lg-label">{f.label}</span>
              {prefs.sort?.key === f.key && <span aria-hidden="true">{prefs.sort.dir === 1 ? " ▲" : " ▼"}</span>}
            </button>
            {(f.kind === "status" || f.kind === "member" || isDateColumn(f)) && (
              <button className={"lg-filter" + (filtered(f) ? " on" : "")} onClick={() => openFilter(f.key)} aria-label={`סינון: ${f.label}`}>
                ⏷
              </button>
            )}
            <span className="lg-resize" role="separator" aria-label={`שינוי רוחב: ${f.label}`} onPointerDown={(e) => startResize(f, e)} onClick={(e) => e.stopPropagation()} />
          </div>
        ))}
      </div>
      <div style={{ height: top }} aria-hidden="true" />
      {rows.slice(start, end).map((l, i) => (
        <div key={l.id} className="lg-row lg-tr" role="row" aria-rowindex={start + i + 2} onClick={() => router.push(`/leads/view?id=${l.id}`)}>
          {cols.map((f) => (
            <Cell key={f.key} l={l} f={f} onWon={() => onWon(l)} onLost={() => onLost(l)} />
          ))}
        </div>
      ))}
      <div style={{ height: bottom }} aria-hidden="true" />
      {rows.length === 0 && <div className="empty">אין לידים להצגה. אפשר לנקות את הסינון או את החיפוש.</div>}
    </div>
  );
}

function Cell({ l, f, onWon, onLost }: { l: Lead; f: SheetField; onWon(): void; onLost(): void }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  if (f.key === NAME_KEY)
    return (
      <div className="lg-td pin" role="gridcell">
        <b>{l.name}</b> <DupBadge l={l} /> {openFollowup(l)}
      </div>
    );
  if (f.kind === "status")
    return (
      <div className="lg-td" role="gridcell" onClick={stop}>
        <HandlingSelect l={l} onWon={onWon} onLost={onLost} className="inline-select" />
      </div>
    );
  if (f.kind === "member")
    return (
      <div className="lg-td" role="gridcell" onClick={stop}>
        <OwnerSelect l={l} className="inline-select" />
      </div>
    );
  if (f.kind === "phone")
    return (
      <div className="lg-td num" role="gridcell" dir="ltr">
        <a href={`tel:${l.phone}`} onClick={stop}>
          {l.phone}
        </a>
      </div>
    );
  if (f.kind === "url")
    return (
      <div className="lg-td" role="gridcell">
        {l.event_file_url ? (
          <a className="link" href={l.event_file_url} target="_blank" rel="noopener noreferrer" onClick={stop}>
            🔗 תיק
          </a>
        ) : null}
      </div>
    );
  const t = cellText(l, f.key);
  return (
    <div className="lg-td" role="gridcell" title={t.length > 30 ? t : undefined} dir={f.kind === "email" ? "ltr" : undefined}>
      {t}
    </div>
  );
}

/** טלפון: כרטיס לכל ליד (שם, סטאטוס, תאריך, הפעולה הבאה). 60 בכל פעם, עוד נטענים בגלילה */
function Cards({ rows, onWon, onLost }: { rows: Lead[]; onWon(l: Lead): void; onLost(l: Lead): void }) {
  const router = useRouter();
  const [n, setN] = useState(60);
  const more = useRef<HTMLDivElement>(null);
  useEffect(() => setN(60), [rows]);
  useEffect(() => {
    const el = more.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setN((x) => x + 60), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [rows, n]);
  return (
    <div className="lg-cards">
      {rows.slice(0, n).map((l) => {
        const date = cellText(l, "preferred_date") || cellText(l, "event_date");
        const sub = [date && "📅 " + date, cellText(l, "guests_text"), cellText(l, "regions")].filter(Boolean).join(" · ");
        return (
          <div key={l.id} className="lead-card click" onClick={() => router.push(`/leads/view?id=${l.id}`)}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>
                {l.name} <DupBadge l={l} />
              </b>
              <a className="ib" href={`tel:${l.phone}`} onClick={(e) => e.stopPropagation()} aria-label={`שיחה: ${l.name}`}>
                📞
              </a>
            </div>
            {sub && <div className="muted" style={{ fontSize: 13.5 }}>{sub}</div>}
            {openFollowup(l) ?? (l.next_followup && !["won", "lost"].includes(l.status) ? <small className="muted">הפעולה הבאה: {relDay(l.next_followup, false)}</small> : null)}
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }} onClick={(e) => e.stopPropagation()}>
              <HandlingSelect l={l} onWon={() => onWon(l)} onLost={() => onLost(l)} className="inline-select" />
              <OwnerSelect l={l} className="inline-select" />
            </div>
            {l.call_notes && <div className="clip2">{l.call_notes}</div>}
          </div>
        );
      })}
      {n < rows.length && <div ref={more} className="muted lg-more">טוען עוד…</div>}
      {rows.length === 0 && <div className="empty">אין לידים להצגה. אפשר לנקות את הסינון או את החיפוש.</div>}
    </div>
  );
}

function Pop({ title, onClose, children }: { title: string; onClose(): void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="lg-pop-back" onClick={onClose}>
      <div className="lg-pop" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <b>{title}</b>
          <button className="btn sm" onClick={onClose} aria-label="סגירה">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ColumnsMenu({ prefs, setPrefs, onClose }: { prefs: GridPrefs; setPrefs: (fn: (p: GridPrefs) => GridPrefs) => void; onClose(): void }) {
  return (
    <Pop title="⚙️ עמודות" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>גוררים כותרת כדי לשנות סדר, ואת הקצה שלה כדי לשנות רוחב. נשמר לך במכשיר הזה.</p>
      <div className="lg-cols">
        {prefs.order.map((k) => {
          const f = SHEET_FIELDS.find((x) => x.key === k)!;
          return (
            <label key={k} className="row lg-col">
              <input
                type="checkbox"
                disabled={k === NAME_KEY}
                checked={!prefs.hidden.includes(k)}
                onChange={(e) => setPrefs((p) => ({ ...p, hidden: e.target.checked ? p.hidden.filter((x) => x !== k) : [...p.hidden, k] }))}
              />
              {f.label} {k === NAME_KEY && <small className="muted">(קבועה)</small>}
            </label>
          );
        })}
      </div>
      <button className="link" style={{ marginTop: 8 }} onClick={() => setPrefs((p) => ({ ...defaultPrefs(SHEET_FIELDS), density: p.density }))}>
        איפוס: כל העמודות, בסדר של הגיליון
      </button>
    </Pop>
  );
}

function FilterMenu({ field, prefs, setPrefs, filters, onClose }: { field: SheetField; prefs: GridPrefs; setPrefs: (fn: (p: GridPrefs) => GridPrefs) => void; filters: GridFilters; onClose(): void }) {
  const { db } = useStore();
  if (field.kind === "status")
    return (
      <Pop title={`סינון: ${field.label}`} onClose={onClose}>
        <select className="lg-input" value={filters.status} onChange={(e) => (filters.onStatus(e.target.value), onClose())} autoFocus>
          <option value="all">הכל (חוץ מלא רלוונטי)</option>
          <option value="-">חדש (בלי סטאטוס)</option>
          {filters.statuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </Pop>
    );
  if (field.kind === "member")
    return (
      <Pop title={`סינון: ${field.label}`} onClose={onClose}>
        <select className="lg-input" value={filters.owner} onChange={(e) => (filters.onOwner(e.target.value), onClose())} autoFocus>
          <option value="">כולם</option>
          <option value="-">בלי מטפל</option>
          {db.members
            .filter((m) => m.active)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
      </Pop>
    );
  const cur = prefs.date?.key === field.key ? prefs.date : null;
  return <DateMenu field={field} cur={cur} onApply={(d) => (setPrefs((p) => ({ ...p, date: d })), onClose())} onClose={onClose} />;
}

function DateMenu({ field, cur, onApply, onClose }: { field: SheetField; cur: GridPrefs["date"]; onApply(d: GridPrefs["date"]): void; onClose(): void }) {
  const dateCols = SHEET_FIELDS.filter(isDateColumn);
  const [key, setKey] = useState<string>(field.key);
  const [from, setFrom] = useState(cur?.from ?? "");
  const [to, setTo] = useState(cur?.to ?? "");
  return (
    <Pop title="סינון לפי תאריך" onClose={onClose}>
      <div className="lg-date">
        <label>
          עמודה
          <select className="lg-input" value={key} onChange={(e) => setKey(e.target.value)}>
            {dateCols.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          מ-
          <input className="lg-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          עד
          <input className="lg-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 10 }}>
        <button className="btn pri" disabled={!from && !to} onClick={() => onApply({ key, from: from || undefined, to: to || undefined })}>
          סינון
        </button>
        {cur && (
          <button className="btn" onClick={() => onApply(null)}>
            ניקוי
          </button>
        )}
      </div>
    </Pop>
  );
}
