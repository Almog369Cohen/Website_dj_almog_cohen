"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { SHEET_FIELDS, listOf, type SheetField } from "@/lib/leadSheet";
import { HandlingSelect, OwnerSelect } from "./LeadSheet";
import { DupBadge } from "./Dupes";
import { ClosedTag, PreferredChip } from "./LeadActions";
import { isOpenLead } from "@/lib/leadList";
import { isOverdue, relDay, shortDate } from "@/lib/format";
import { NAME_KEY, ROW_H, clampW, defaultPrefs, defaultWidth, isDateColumn, moveColumn, sanitizePrefs, sortRows, visibleColumns, windowRange, type GridPrefs } from "@/lib/leadsGrid";
import "./leadsGrid.css";

/**
 * טבלת הלידים: רק השורות שעל המסך מצוירות (1,100+ לידים), כותרת דביקה, עמודת השם קבועה בגלילה לרוחב.
 * עמודות: גרירת הקצה = רוחב, גרירת הכותרת = סדר (לחיצה = מיון), "⚙️ עמודות" = הצגה / הסתרה.
 * עריכה בתוך הטבלה: סטאטוס, מטפל ופולואפ. ⏷ בכותרת פותח את הסינון של העמודה (FilterBar).
 * ההעדפות (useGridPrefs) נשמרות לכל עובד במכשיר; תצוגה שמורה מחליפה מיון + עמודות. בטלפון: כרטיסים.
 */
type Col = Omit<SheetField, "key" | "kind"> & { key: string; kind: SheetField["kind"] | "followup" };
/** עמודות הטבלה: עמודות הגיליון + פולואפ + מקור */
export const GRID_FIELDS: Col[] = [...SHEET_FIELDS, { key: "next_followup", label: "פולואפ", kind: "followup" }, { key: "source", label: "מקור", kind: "choice" }];
/** ברירת המחדל (האפיון): תאריך פניה, שם הזוג, סטאטוס, מטפל, פולואפ, תאריך מועדף, מקור. השאר מ"⚙️ עמודות" */
export const DEFAULT_COLUMNS = ["inquiry_at", "name", "handling_status", "assigned_to", "next_followup", "preferred_date", "source"];
/** עמודה → שדה בסינון (src/lib/leadFilters.ts) */
export const COLUMN_FILTER: Record<string, string> = { handling_status: "status", assigned_to: "owner", source: "source", inquiry_at: "inquiry", preferred_date: "preferred", regions: "region", guests_text: "guests", next_followup: "followup", event_file_url: "file" };

const PREFS_KEY = (id: string) => `rever-leads-grid:${id}`;
const loadPrefs = (id: string): GridPrefs => {
  try {
    return sanitizePrefs(JSON.parse(localStorage.getItem(PREFS_KEY(id)) || "null"), GRID_FIELDS, DEFAULT_COLUMNS);
  } catch {
    return defaultPrefs(GRID_FIELDS, DEFAULT_COLUMNS);
  }
};

/** העדפות הטבלה של העובד (נשמרות במכשיר). נטען מיד: הטבלה מצוירת רק בדפדפן, אחרי שהנתונים נטענו */
export function useGridPrefs() {
  const { me } = useStore();
  const uid = me?.id ?? "anon";
  const [prefs, setState] = useState<GridPrefs>(() => (typeof window === "undefined" ? defaultPrefs(GRID_FIELDS, DEFAULT_COLUMNS) : loadPrefs(uid)));
  const loaded = useRef(uid);
  useEffect(() => {
    if (loaded.current !== uid) (loaded.current = uid), setState(loadPrefs(uid));
  }, [uid]);
  const setPrefs = useCallback(
    (fn: (p: GridPrefs) => GridPrefs) =>
      setState((p) => {
        const n = sanitizePrefs(fn(p), GRID_FIELDS, DEFAULT_COLUMNS);
        try {
          localStorage.setItem(PREFS_KEY(uid), JSON.stringify(n));
        } catch {
          /* חסום: נשאר רק לחלון הזה */
        }
        return n;
      }),
    [uid],
  );
  return [prefs, setPrefs] as const;
}
export type SetPrefs = (fn: (p: GridPrefs) => GridPrefs) => void;

export function useWide() {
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
  const f = GRID_FIELDS.find((x) => x.key === key);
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

/** התאריך המקומי (YYYY-MM-DD) של פולואפ */
const localDay = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(+d) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** פולואפ בתוך הטבלה / הכרטיס: בוחרים יום (השעה נשמרת, ובלי שעה = 10:00) */
function FollowupInput({ l }: { l: Lead }) {
  const { updateLead, toast } = useStore();
  const closed = l.status === "won" || l.status === "lost";
  const late = !closed && isOverdue(l.next_followup);
  return (
    <input
      type="date"
      className={"inline-date" + (late ? " late" : "")}
      aria-label={`פולואפ: ${l.name}`}
      title={l.next_followup ? relDay(l.next_followup) : "בלי פולואפ"}
      value={localDay(l.next_followup)}
      disabled={closed}
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => {
        const v = e.target.value;
        const prev = l.next_followup ? new Date(l.next_followup) : null;
        const ok0 = prev && !Number.isNaN(+prev);
        const hh = ok0 ? prev!.getHours() : 10, mm = ok0 ? prev!.getMinutes() : 0;
        const next = v ? new Date(`${v}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`).toISOString() : undefined;
        const ok = await updateLead(l, { next_followup: next });
        if (ok !== false) toast("✓ נשמר");
      }}
    />
  );
}

export interface GridFilterHooks {
  /** ⏷ בכותרת: פתיחת הסינון של השדה */
  onFilter(filterKey: string): void;
  /** שדות סינון פעילים (לסימון בכותרת) */
  active: string[];
}

/** בחירה לפעולה על כמה לידים: מזהים שנבחרו + עדכון */
export interface GridSelection {
  sel: Set<string>;
  setSel(fn: (s: Set<string>) => Set<string>): void;
}

export function LeadsGrid({ rows, onWon, onLost, prefs, setPrefs, filter, empty, selection }: { rows: Lead[]; onWon(l: Lead): void; onLost(l: Lead): void; prefs: GridPrefs; setPrefs: SetPrefs; filter: GridFilterHooks; empty: React.ReactNode; selection?: GridSelection }) {
  const { db } = useStore();
  const wide = useWide();
  const nameOf = useCallback((id?: string) => db.members.find((m) => m.id === id)?.name, [db.members]);
  const sorted = useMemo(() => sortRows(rows, prefs.sort, GRID_FIELDS, nameOf), [rows, prefs.sort, nameOf]);
  // shift + לחיצה = טווח מהקודם שנלחץ (לפי הסדר שעל המסך)
  const last = useRef<string | null>(null);
  const toggle = useCallback(
    (id: string, shift = false) => {
      if (!selection) return;
      selection.setSel((s0) => {
        const s = new Set(s0);
        const on = !s.has(id);
        if (shift && last.current) {
          const a = sorted.findIndex((l) => l.id === last.current), b = sorted.findIndex((l) => l.id === id);
          if (a >= 0 && b >= 0) for (const l of sorted.slice(Math.min(a, b), Math.max(a, b) + 1)) on ? s.add(l.id) : s.delete(l.id);
        } else on ? s.add(id) : s.delete(id);
        last.current = id;
        return s;
      });
    },
    [selection, sorted],
  );
  const cols = visibleColumns(prefs, GRID_FIELDS);
  const [menu, setMenu] = useState(false);

  return (
    <>
      <div className="lg-bar">
        <span className="muted lg-count" aria-live="polite">
          {sorted.length.toLocaleString("he-IL")} לידים
        </span>
        {!wide && (
          <select className="fl" aria-label="מיון" value={prefs.sort ? `${prefs.sort.key}:${prefs.sort.dir}` : ""} onChange={(e) => setPrefs((p) => ({ ...p, sort: e.target.value ? { key: e.target.value.split(":")[0], dir: Number(e.target.value.split(":")[1]) as 1 | -1 } : null }))}>
            <option value="">מיון: פולואפ קרוב</option>
            {GRID_FIELDS.filter((f) => !["url", "long"].includes(f.kind)).flatMap((f) => [
              <option key={f.key + "1"} value={`${f.key}:1`}>
                {f.label} {isDateColumn(f) ? "(ישן ← חדש)" : "(א ← ת)"}
              </option>,
              <option key={f.key + "-1"} value={`${f.key}:-1`}>
                {f.label} {isDateColumn(f) ? "(חדש ← ישן)" : "(ת ← א)"}
              </option>,
            ])}
          </select>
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
            <button className="btn sm" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              ⚙️ עמודות
            </button>
          </>
        )}
        {menu && <ColumnsMenu prefs={prefs} setPrefs={setPrefs} onClose={() => setMenu(false)} />}
      </div>
      {wide ? (
        <Table rows={sorted} cols={cols} prefs={prefs} setPrefs={setPrefs} onWon={onWon} onLost={onLost} filter={filter} empty={empty} sel={selection?.sel} toggle={selection ? toggle : undefined} />
      ) : (
        <Cards rows={sorted} onWon={onWon} onLost={onLost} empty={empty} sel={selection?.sel} toggle={selection ? toggle : undefined} />
      )}
    </>
  );
}

type Toggle = (id: string, shift?: boolean) => void;
function Table({ rows, cols, prefs, setPrefs, onWon, onLost, filter, empty, sel, toggle }: { rows: Lead[]; cols: Col[]; prefs: GridPrefs; setPrefs: SetPrefs; onWon(l: Lead): void; onLost(l: Lead): void; filter: GridFilterHooks; empty: React.ReactNode; sel?: Set<string>; toggle?: Toggle }) {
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
  const w = (f: Col) => live[f.key] ?? prefs.widths[f.key] ?? defaultWidth(f);
  const template = cols.map((f) => w(f) + "px").join(" ");
  const total = cols.reduce((s, f) => s + w(f), 0);
  const { start, end, top, bottom } = windowRange(view.top, view.h, rowH, rows.length);

  const startResize = (f: Col, e: React.PointerEvent) => {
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
  const startMove = (f: Col, e: React.PointerEvent) => {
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
  const sortBy = (f: Col) => setPrefs((p) => ({ ...p, sort: p.sort?.key !== f.key ? { key: f.key, dir: 1 } : p.sort.dir === 1 ? { key: f.key, dir: -1 } : null }));

  return (
    <div className={"card lg-wrap lg-" + prefs.density} ref={box} role="grid" aria-rowcount={rows.length + 1} aria-colcount={cols.length} style={{ ["--lg-cols" as string]: template, ["--lg-w" as string]: total + "px", ["--lg-h" as string]: rowH + "px" }}>
      <div className="lg-row lg-head" role="row" aria-rowindex={1}>
        {cols.map((f) => {
          const fk = COLUMN_FILTER[f.key];
          return (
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
              {fk && (
                <button className={"lg-filter" + (filter.active.includes(fk) ? " on" : "")} onClick={() => filter.onFilter(fk)} aria-label={`סינון: ${f.label}`}>
                  ⏷
                </button>
              )}
              <span className="lg-resize" role="separator" aria-label={`שינוי רוחב: ${f.label}`} onPointerDown={(e) => startResize(f, e)} onClick={(e) => e.stopPropagation()} />
            </div>
          );
        })}
      </div>
      <div style={{ height: top }} aria-hidden="true" />
      {rows.slice(start, end).map((l, i) => (
        <div key={l.id} className={"lg-row lg-tr" + (isOpenLead(l) ? "" : " closed") + (sel?.has(l.id) ? " picked" : "")} aria-selected={sel ? sel.has(l.id) : undefined} role="row" aria-rowindex={start + i + 2} onClick={() => router.push(`/leads/view?id=${l.id}`)}>
          {cols.map((f) => (
            <Cell key={f.key} l={l} f={f} onWon={() => onWon(l)} onLost={() => onLost(l)} picked={sel?.has(l.id)} toggle={toggle} />
          ))}
        </div>
      ))}
      <div style={{ height: bottom }} aria-hidden="true" />
      {rows.length === 0 && <div className="empty">{empty}</div>}
    </div>
  );
}

function Cell({ l, f, onWon, onLost, picked, toggle }: { l: Lead; f: Col; onWon(): void; onLost(): void; picked?: boolean; toggle?: Toggle }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  if (f.key === NAME_KEY)
    return (
      <div className="lg-td pin" role="gridcell">
        {toggle && (
          <input
            type="checkbox"
            className="lg-pick"
            checked={!!picked}
            aria-label={`בחירה: ${l.name}`}
            onClick={(e) => {
              e.stopPropagation();
              toggle(l.id, e.shiftKey);
            }}
            onChange={() => {}}
          />
        )}
        <b>{l.name}</b> <DupBadge l={l} /> {openFollowup(l)} {!isOpenLead(l) && <ClosedTag l={l} />}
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
  if (f.kind === "followup")
    return (
      <div className="lg-td" role="gridcell" onClick={stop}>
        <FollowupInput l={l} />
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
  if (f.key === "preferred_date")
    return (
      <div className="lg-td" role="gridcell">
        <PreferredChip l={{ ...l, event_date: undefined }} icon={false} />
      </div>
    );
  if (f.kind === "url")
    return (
      <div className="lg-td" role="gridcell">
        {l.event_file_url ? (
          <a className="link" href={l.event_file_url} target="_blank" rel="noopener noreferrer" onClick={stop}>
            🔗 תיק אירוע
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
function Cards({ rows, onWon, onLost, empty, sel, toggle }: { rows: Lead[]; onWon(l: Lead): void; onLost(l: Lead): void; empty: React.ReactNode; sel?: Set<string>; toggle?: Toggle }) {
  const router = useRouter();
  // לחיצה ארוכה = בחירה. כשיש בחירה, לחיצה רגילה מוסיפה / מורידה (לא פותחת)
  const picking = !!sel?.size;
  const press = useRef<{ t: ReturnType<typeof setTimeout> | null; fired: boolean }>({ t: null, fired: false });
  const startPress = (id: string) => {
    if (!toggle) return;
    press.current.fired = false;
    press.current.t = setTimeout(() => {
      press.current.fired = true;
      toggle(id);
      navigator.vibrate?.(15);
    }, 500);
  };
  const endPress = () => press.current.t && clearTimeout(press.current.t);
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
        const sub = [cellText(l, "guests_text"), l.source].filter(Boolean).join(" · ");
        return (
          <div
            key={l.id}
            className={"lead-card click" + (isOpenLead(l) ? "" : " closed") + (sel?.has(l.id) ? " picked" : "")}
            aria-selected={sel ? sel.has(l.id) : undefined}
            onPointerDown={() => startPress(l.id)}
            onPointerUp={endPress}
            onPointerLeave={endPress}
            onPointerCancel={endPress}
            onContextMenu={(e) => toggle && e.preventDefault()}
            onClick={() => {
              if (press.current.fired) return void (press.current.fired = false);
              if (picking && toggle) return toggle(l.id);
              router.push(`/leads/view?id=${l.id}`);
            }}
          >
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b>
                {l.name} <DupBadge l={l} />
              </b>
              <a className="ib" href={`tel:${l.phone}`} onClick={(e) => e.stopPropagation()} aria-label={`שיחה: ${l.name}`}>
                📞
              </a>
            </div>
            {!isOpenLead(l) && <ClosedTag l={l} />}
            {(sub || l.preferred_date || l.event_date) && (
              <div className="muted" style={{ fontSize: 14 }}>
                <PreferredChip l={l} />
                {sub && (l.preferred_date || l.event_date) ? " · " : ""}
                {sub}
              </div>
            )}
            {openFollowup(l)}
            <div className="row lc-edit" onClick={(e) => e.stopPropagation()}>
              <label className="lc-fu">
                <span>מצב טיפול</span>
                <HandlingSelect l={l} onWon={() => onWon(l)} onLost={() => onLost(l)} className="inline-select" />
              </label>
              <label className="lc-fu">
                <span>מטפל</span>
                <OwnerSelect l={l} className="inline-select" />
              </label>
              <label className="lc-fu">
                <span>פולואפ</span>
                <FollowupInput l={l} />
              </label>
            </div>
            {l.call_notes && <div className="clip2">{l.call_notes}</div>}
          </div>
        );
      })}
      {n < rows.length && <div ref={more} className="muted lg-more">טוען עוד…</div>}
      {rows.length === 0 && <div className="empty">{empty}</div>}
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

function ColumnsMenu({ prefs, setPrefs, onClose }: { prefs: GridPrefs; setPrefs: SetPrefs; onClose(): void }) {
  return (
    <Pop title="⚙️ עמודות" onClose={onClose}>
      <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>גוררים כותרת כדי לשנות סדר, ואת הקצה שלה כדי לשנות רוחב. נשמר לך במכשיר הזה.</p>
      <div className="lg-cols">
        {prefs.order.map((k) => {
          const f = GRID_FIELDS.find((x) => x.key === k);
          if (!f) return null;
          return (
            <label key={k} className="row lg-col">
              <input type="checkbox" disabled={k === NAME_KEY} checked={!prefs.hidden.includes(k)} onChange={(e) => setPrefs((p) => ({ ...p, hidden: e.target.checked ? p.hidden.filter((x) => x !== k) : [...p.hidden, k] }))} />
              {f.label} {k === NAME_KEY && <small className="muted">(קבועה)</small>}
            </label>
          );
        })}
      </div>
      <button className="link" style={{ marginTop: 8 }} onClick={() => setPrefs((p) => ({ ...defaultPrefs(GRID_FIELDS, DEFAULT_COLUMNS), density: p.density, sort: p.sort }))}>
        איפוס: עמודות ברירת המחדל
      </button>
    </Pop>
  );
}
