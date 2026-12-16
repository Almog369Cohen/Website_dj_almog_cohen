"use client";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { FB_FIELDS, H_LOST, H_WON, SHEET_FIELDS, handlingOf, leadStatuses, listOf, statusFromHandling, type SheetField } from "@/lib/leadSheet";
import { HandlingSelect, OwnerSelect, useHandlingChange } from "./LeadSheet";
import { FollowupPicker } from "./FollowupPicker";
import { fuChip } from "@/lib/followChip";
import { WaCompose } from "./LeadContact";
import { DupBadge } from "./Dupes";
import { ImportantBadge } from "./Important";
import { ClosedTag, PreferredChip } from "./LeadActions";
import { isOpenLead } from "@/lib/leadList";
import { useOfficePeers } from "@/lib/live";
import { toneStyle } from "@/lib/handlingColors";
import { ageDays } from "@/lib/followPlan";
import { isOverdue, relDay, shortDate } from "@/lib/format";
import { inquiryLabel, inquiryText, NAME_KEY, ROW_H, clampW, defaultPrefs, defaultWidth, minWidth, isDateColumn, moveColumn, sanitizePrefs, sortRows, visibleColumns, windowRange, type GridPrefs } from "@/lib/leadsGrid";
import "./leadsGrid.css";

/**
 * טבלת הלידים: רק השורות שעל המסך מצוירות (1,100+ לידים), כותרת דביקה, עמודת השם קבועה בגלילה לרוחב.
 * עמודות: גרירת הקצה = רוחב, גרירת הכותרת = סדר (לחיצה = מיון), "⚙️ עמודות" = הצגה / הסתרה.
 * עריכה בתוך הטבלה: סטאטוס, מטפל ופולואפ. ⏷ בכותרת פותח את הסינון של העמודה (FilterBar).
 * ההעדפות (useGridPrefs) נשמרות לכל עובד במכשיר; תצוגה שמורה מחליפה מיון + עמודות. בטלפון: כרטיסים.
 */
type Col = Omit<SheetField, "key" | "kind"> & { key: string; kind: SheetField["kind"] | "followup" };
/** עמודות הטבלה: עמודות הגיליון + פולואפ + מקור */
// + עמודות הפייסבוק (גיליון 2, 16.12): סטטוס פייסבוק, שאלון, הערות כליף. מוסתרות עד שבוחרים ב"⚙️ עמודות"
export const GRID_FIELDS: Col[] = [...SHEET_FIELDS, { key: "next_followup", label: "📅 פולואפ", kind: "followup" }, { key: "source", label: "מקור", kind: "choice" }, ...FB_FIELDS.filter((f) => f.key !== "source")];
const FB_KEYS = FB_FIELDS.filter((f) => f.key !== "source").map((f) => f.key);
/** ברירת המחדל (האפיון): תאריך פניה, שם הזוג, סטאטוס, מטפל, פולואפ, תאריך מועדף, מקור. השאר מ"⚙️ עמודות" */
/** ברירת מחדל (1366×768 בלי גלילה הצידה): שם · טלפון (📞 / 💬) · מצב טיפול · 📅 פולואפ · מטפל · תאריך מועדף · מקור.
 * "תאריך פניה" לא בברירת המחדל: כפול לשורה "לפני X ימים" שמתחת לשם (אפשר להוסיף מ"⚙️ עמודות") */
export const DEFAULT_COLUMNS = ["name", "phone", "handling_status", "next_followup", "assigned_to", "preferred_date", "source"];
/** כותרת קצרה לעמודה צרה (מסך קטן): בלי חיתוך */
const SHORT_LABEL: Record<string, string> = { handling_status: "מצב", next_followup: "📅", assigned_to: "מטפל", preferred_date: "מועדף", inquiry_at: "פניה", source: "מקור", phone: "טלפון", name: "שם" };
/** עמודה → שדה בסינון (src/lib/leadFilters.ts) */
export const COLUMN_FILTER: Record<string, string> = { handling_status: "status", assigned_to: "owner", source: "source", inquiry_at: "inquiry", preferred_date: "preferred", regions: "region", guests_text: "guests", next_followup: "followup", event_file_url: "file" };

const PREFS_KEY = (id: string) => `rever-leads-grid:${id}`;
const loadPrefs = (id: string): GridPrefs => {
  try {
    const p = sanitizePrefs(JSON.parse(localStorage.getItem(PREFS_KEY(id)) || "null"), GRID_FIELDS, DEFAULT_COLUMNS);
    let out = p;
    // פעם אחת לכל משתמש: "📅 פולואפ" עובר ליד מצב הטיפול ומוצג (אחר כך אפשר להזיז / להסתיר)
    if (!localStorage.getItem(PREFS_KEY(id) + ":fu")) {
      localStorage.setItem(PREFS_KEY(id) + ":fu", "1");
      const order = out.order.filter((k) => k !== "next_followup");
      order.splice(order.indexOf("handling_status") + 1, 0, "next_followup");
      out = { ...out, order, hidden: out.hidden.filter((k) => k !== "next_followup") };
    }
    // פעם אחת: טלפון (📞 / 💬) מוצג ליד השם; "תאריך פניה" מוסתר (כפול לשורה שמתחת לשם); רוחב ברירת המחדל (בלי גלילה ב-1366)
    if (!localStorage.getItem(PREFS_KEY(id) + ":ph")) {
      localStorage.setItem(PREFS_KEY(id) + ":ph", "1");
      const order = out.order.filter((k) => k !== "phone");
      order.splice(order.indexOf(NAME_KEY) + 1, 0, "phone");
      const widths = { ...out.widths };
      for (const k of ["phone", "handling_status", "next_followup", "assigned_to", "preferred_date", "source", "inquiry_at", NAME_KEY]) delete widths[k];
      out = { ...out, order, widths, hidden: [...new Set([...out.hidden.filter((k) => k !== "phone"), "inquiry_at"])] };
    }
    // פעם אחת: עמודות הפייסבוק החדשות נכנסות מוסתרות (לא קופצות לטבלה של מי שכבר סידר עמודות)
    if (!localStorage.getItem(PREFS_KEY(id) + ":fb")) {
      localStorage.setItem(PREFS_KEY(id) + ":fb", "1");
      out = { ...out, hidden: [...new Set([...out.hidden, ...FB_KEYS])] };
    }
    return out;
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

export function useMinWidth(px: number) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const m = matchMedia(`(min-width: ${px}px)`);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [px]);
  return on;
}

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

/** מיון בטלפון (בתפריט ⋯ של הרשימה; בדסקטופ: לחיצה על כותרת עמודה) */
export function GridSortSelect({ prefs, setPrefs }: { prefs: GridPrefs; setPrefs: SetPrefs }) {
  return (
    <select
      className="fl"
      aria-label="מיון"
      value={prefs.sort ? `${prefs.sort.key}:${prefs.sort.dir}` : ""}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setPrefs((p) => ({ ...p, sort: e.target.value ? { key: e.target.value.split(":")[0], dir: Number(e.target.value.split(":")[1]) as 1 | -1 } : null }))}
    >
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
  );
}

/** ערך תא (תצוגה): רשימה = מופרד בנקודה, תאריך = קצר */
export function cellText(l: Lead, key: string): string {
  const f = GRID_FIELDS.find((x) => x.key === key);
  // תאריך פניה: מהגיליון (inquiry_at), ולליד שנוצר במערכת: מתי נוצר (כמו "לפני X ימים" שמתחת לשם)
  if (key === "inquiry_at") return inquiryText(l);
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
  // פולואפ עתידי: אייקון בלבד, התאריך במעבר עכבר (אלמוג 16.12: הליד לא קופץ למעלה, אבל רואים שיש פולואפ)
  if (!late && !relDay(l.next_followup).startsWith("היום"))
    return (
      <small className="muted lg-fu-ico" title={`פולואפ: ${relDay(l.next_followup, false)}`} aria-label={`פולואפ: ${relDay(l.next_followup, false)}`}>
        📅
      </small>
    );
  return <small className={late ? "late" : "muted"}>⏰ {relDay(l.next_followup, false)}</small>;
}

/** "📅 פולואפ" בטבלה / בכרטיס בטלפון: "+ לקבוע פולואפ" (מקווקו) / "מחר 10:00" / אדום "באיחור · אתמול 10:00". לחיצה / Enter = חלון ליד התא (בטלפון גיליון) */
function FollowupInput({ l }: { l: Lead }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const closed = l.status === "won" || l.status === "lost";
  const chip = closed ? null : fuChip(l.next_followup);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={"fu-cell" + (chip ? " set" : closed ? "" : " fu-none") + (chip?.late ? " late" : "")}
        aria-label={`פולואפ: ${l.name}${chip ? ` · ${chip.text}` : ""}`}
        aria-haspopup="dialog"
        title={l.followup_note || undefined}
        disabled={closed}
        data-testid="fu-cell"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {closed ? "—" : chip ? chip.text : "+ לקבוע פולואפ"}
      </button>
      {open && (
        <span onClick={(e) => e.stopPropagation()}>
          <FollowupPicker lead={l} anchor={btn.current} onClose={() => setOpen(false)} />
        </span>
      )}
    </>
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
  const xwide = useMinWidth(1600);
  const cols0 = visibleColumns(prefs, GRID_FIELDS);
  // מסך רחב (1600+): הערות השיחה כעמודה האחרונה שמתמלאת לרוחב (אם לא בחרו אותה בעצמם)
  const notesCol = GRID_FIELDS.find((f) => f.key === "call_notes");
  const cols = xwide && notesCol && !cols0.some((f) => f.key === "call_notes") ? [...cols0, notesCol] : cols0;
  const [menu, setMenu] = useState(false);

  return (
    <>
      <div className={"lg-bar" + (wide ? "" : " narrow")}>
        <span className="muted lg-count" aria-live="polite">
          {sorted.length.toLocaleString("he-IL")} לידים
        </span>
        <span className="muted lg-legend" data-testid="star-legend">
          ⭐ חשוב = מצב טיפול פולואפ / לא זמין (14 יום), או סימון ידני בכרטיס הליד
        </span>
        {wide && (
          <>
            <span className="seg lg-density" role="group" aria-label="צפיפות">
              <button className={prefs.density === "comfortable" ? "on" : ""} aria-pressed={prefs.density === "comfortable"} onClick={() => setPrefs((p) => ({ ...p, density: "comfortable" }))}>
                מרווח
              </button>
              <button className={prefs.density === "compact" ? "on" : ""} aria-pressed={prefs.density === "compact"} onClick={() => setPrefs((p) => ({ ...p, density: "compact" }))}>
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
  // שורה: לחיצה = פתיחה; ⌘ / Ctrl / לחיצה אמצעית = לשונית חדשה (כמו קישור אמיתי)
  const openLead = (e: React.MouseEvent, id: string) => {
    const href = `/leads/view?id=${encodeURIComponent(id)}`;
    if (e.button === 1 || e.metaKey || e.ctrlKey) {
      e.preventDefault();
      window.open((process.env.NEXT_PUBLIC_REVER_BASE || "") + href, "_blank", "noopener");
      return;
    }
    if (e.button !== 0) return;
    router.push(href);
  };
  const w = (f: Col) => live[f.key] ?? prefs.widths[f.key] ?? defaultWidth(f);
  const fixed = (f: Col) => live[f.key] !== undefined || prefs.widths[f.key] !== undefined;
  // עמודות גמישות: מתכווצות עד המינימום (בלי גלילה הצידה במסך קטן) ומתרחבות לפי המשקל. עמודה ששינו את רוחבה = קבועה
  const template = cols.map((f) => (fixed(f) ? w(f) + "px" : `minmax(${minWidth(f)}px, ${w(f)}fr)`)).join(" ");
  const total = cols.reduce((s, f) => s + (fixed(f) ? w(f) : minWidth(f)), 0);
  const { start, end, top, bottom } = windowRange(view.top, view.h, rowH, rows.length);

  const startResize = (f: Col, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    // מתחילים מהרוחב שרואים (עמודה גמישה), לא מהמשקל
    const x0 = e.clientX, w0 = fixed(f) ? w(f) : Math.round(el.parentElement?.getBoundingClientRect().width ?? w(f));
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
  // מקלדת: ↑/↓ בין שורות (שורה אחת בסדר הטאבים), Enter פותח, רווח בוחר
  const [cur, setCur] = useState(0);
  const focusRow = (i: number) => {
    const el = box.current;
    if (!el || !rows.length) return;
    const n = Math.max(0, Math.min(rows.length - 1, i));
    setCur(n);
    const top = 44 + n * rowH;
    if (top < el.scrollTop + 44) el.scrollTop = top - 44;
    else if (top + rowH > el.scrollTop + el.clientHeight) el.scrollTop = top + rowH - el.clientHeight;
    requestAnimationFrame(() => el.querySelector<HTMLElement>(`[data-i="${n}"]`)?.focus({ preventScroll: true }));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (!t.classList.contains("lg-tr")) return; // בתוך שדה / רשימה נפתחת: המקשים שלו
    const l = rows[cur];
    if (e.key === "ArrowDown") (e.preventDefault(), focusRow(cur + 1));
    else if (e.key === "ArrowUp") (e.preventDefault(), focusRow(cur - 1));
    else if (e.key === "Home") (e.preventDefault(), focusRow(0));
    else if (e.key === "End") (e.preventDefault(), focusRow(rows.length - 1));
    else if (e.key === "Enter" && l) (e.preventDefault(), router.push(`/leads/view?id=${l.id}`));
    else if (e.key === " " && l && toggle) (e.preventDefault(), toggle(l.id, e.shiftKey));
  };
  const sortBy = (f: Col) => setPrefs((p) => ({ ...p, sort: p.sort?.key !== f.key ? { key: f.key, dir: 1 } : p.sort.dir === 1 ? { key: f.key, dir: -1 } : null }));

  return (
    <div
      className={"card lg-wrap lg-" + prefs.density}
      ref={box}
      data-scroll-key="leads-grid"
      role="grid"
      aria-rowcount={rows.length + 1}
      aria-colcount={cols.length}
      tabIndex={-1}
      onKeyDown={onKey}
      // גובה = התוכן, עד מה שנשאר במסך (בלי קופסה ריקה ענקית כשיש מעט שורות)
      style={{ ["--lg-cols" as string]: template, ["--lg-w" as string]: total + "px", ["--lg-h" as string]: rowH + "px", height: `min(calc(100vh - 250px), ${44 + Math.max(rows.length, 3) * rowH + 4}px)`, minHeight: Math.min(320, 44 + Math.max(rows.length, 3) * rowH + 4) }}
    >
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
              <button className="lg-sort" aria-label={`מיון לפי ${f.label}`} onPointerDown={(e) => startMove(f, e)} onClick={() => (moved.current ? (moved.current = false) : sortBy(f))} title="לחיצה: מיון · גרירה: שינוי סדר">
                <span className="lg-label" title={f.label}>
                  <span className="lg-full">{f.label}</span>
                  {SHORT_LABEL[f.key] && <span className="lg-short">{SHORT_LABEL[f.key]}</span>}
                </span>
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
        <div key={l.id} data-i={start + i} data-row-id={l.id} tabIndex={start + i === cur ? 0 : -1} onFocus={() => setCur(start + i)} className={"lg-row lg-tr" + (isOpenLead(l) ? "" : " closed") + (sel?.has(l.id) ? " picked" : "")} aria-selected={sel ? sel.has(l.id) : undefined} role="row" aria-rowindex={start + i + 2} onClick={(e) => openLead(e, l.id)} onAuxClick={(e) => openLead(e, l.id)}>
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

/** ליד בלי שם, או ששדה השם שלו הוא מייל: "ללא שם" (תצוגה בלבד) */
const MAILISH = /^\S+@\S+\.\S+$/;
const noName = (l: Lead) => !String(l.name ?? "").trim() || MAILISH.test(String(l.name).trim());
const shownName = (l: Lead) => (noName(l) ? "ללא שם" : l.name);
const nameMail = (l: Lead) => (MAILISH.test(String(l.name ?? "").trim()) ? String(l.name).trim() : String(l.email ?? "").trim());

function Cell({ l, f, onWon, onLost, picked, toggle }: { l: Lead; f: Col; onWon(): void; onLost(): void; picked?: boolean; toggle?: Toggle }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  if (f.key === NAME_KEY)
    return (
      <div className="lg-td pin" role="gridcell">
        {toggle && (
          // מטרה של 24 (במגע 44) סביב תיבת הסימון; לחיצה על המסגרת לא פותחת את הליד
          <label className="chk-hit lg-pick-hit" onClick={stop}>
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
          </label>
        )}
        {/* שתי שורות קבועות (גובה שורה אחד): שם + ⭐ / כפול / פולואפ בלי לשבור, ומתחת גיל הליד / מייל / "לא רלוונטי" */}
        <div className="lg-nm">
          <div className="lg-nm1">
            {/* קישור אמיתי: ⌘ / Ctrl + לחיצה = לשונית חדשה */}
            <Link className="lg-name" href={`/leads/view?id=${encodeURIComponent(l.id)}`} onClick={(e) => e.stopPropagation()} onAuxClick={(e) => e.stopPropagation()} tabIndex={-1} title={shownName(l)}>
              <b className={noName(l) ? "lg-noname" : undefined}>{shownName(l)}</b>
            </Link>
            <ImportantBadge l={l} icon />
            <DupBadge l={l} />
            <RowPeers id={l.id} />
            {openFollowup(l)}
          </div>
          {noName(l) && nameMail(l) ? (
            <small className="lg-age lg-mail" dir="ltr">{nameMail(l)}</small>
          ) : l.archived_at ? (
            <span className="lg-age lg-closed-line" title="בארכיון: אפשר לשחזר מתוך הכרטיס">🗄️ בארכיון</span>
          ) : isOpenLead(l) ? (
            <AgeLine l={l} />
          ) : (
            <span className="lg-age lg-closed-line">
              <ClosedTag l={l} />
            </span>
          )}
        </div>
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
        <a href={`tel:${l.phone}`} onClick={stop} aria-label={`שיחה: ${l.name}`}>
          📞 {l.phone}
        </a>
        {l.phone && <WaButton l={l} />}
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

/** שורה שנייה בעמודת השם: "לפני 3 ימים". כתום: חדש, 2 ימים ומעלה, ועוד לא היה קשר */
/** כמו בגוגל שיטס: מי מהצוות בכרטיס של הליד הזה עכשיו (עיגול עם האות הראשונה). רק בחיבור חי; בלי = כלום */
function RowPeers({ id }: { id: string }) {
  const peers = useOfficePeers(id);
  if (!peers.length) return null;
  const names = [...new Set(peers.map((p) => p.name))];
  const label = `${names.join(", ")} בכרטיס עכשיו`;
  return (
    <span className="lg-peers" title={label} aria-label={label} data-testid="row-peers">
      {names.slice(0, 3).map((n) => (
        <span key={n} className="lg-peer" aria-hidden="true">
          {n.trim().charAt(0)}
        </span>
      ))}
      {names.length > 3 && <span className="lg-peer more" aria-hidden="true">+{names.length - 3}</span>}
    </span>
  );
}

/** מתחת לשם: מתי הליד נכנס (תאריך ושעה). כתום = חדש שלא דיברו איתו יומיים */
function AgeLine({ l }: { l: Lead }) {
  const d = ageDays(l);
  const stale = l.status === "new" && d >= 2 && !l.last_contact;
  const at = inquiryLabel(l);
  return (
    <small className={"lg-age" + (stale ? " stale" : "")} title={at?.full} data-testid="lead-in">
      {at ? at.short : d === 0 ? "היום" : d === 1 ? "אתמול" : `לפני ${d} ימים`}
    </small>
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
  const { db } = useStore();
  // עורכים בגיליון מלמטה (לא 3 רשימות בתוך כל כרטיס)
  const [sheet, setSheet] = useState<null | { kind: "status" | "owner"; l: Lead }>(null);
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
        const regions = listOf(l.regions);
        const owner = db.members.find((m) => m.id === l.assigned_to);
        const age = ageDays(l);
        return (
          <div
            key={l.id}
            data-row-id={l.id}
            className={"lead-card lc2 click" + (isOpenLead(l) ? "" : " closed") + (sel?.has(l.id) ? " picked" : "")}
            data-picked={sel?.has(l.id) ? "1" : undefined}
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
            <div className="lc2-l1">
              {toggle && (
                // בחירה מרובה גם בטלפון (כמו תיבת הסימון בטבלה במחשב), לא רק בלחיצה ארוכה. מטרת מגע 44
                <label className="chk-hit lc2-pick" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
                  <input type="checkbox" className="lg-pick" checked={!!sel?.has(l.id)} aria-label={`בחירה: ${l.name}`} onChange={() => toggle(l.id)} />
                </label>
              )}
              {/* השם = קישור לליד (מקלדת / קורא מסך, כמו שם הליד בטבלה במחשב). הלחיצה עצמה מטופלת בכרטיס (פתיחה / בחירה) */}
              <Link href={`/leads/view?id=${l.id}`} prefetch={false} className={"lc2-name" + (noName(l) ? " lg-noname" : "")} onClick={(e) => e.preventDefault()}>
                {shownName(l)}
              </Link> <ImportantBadge l={l} icon /> <DupBadge l={l} /> <RowPeers id={l.id} />
              <span className={"lc2-in" + (l.status === "new" && age >= 2 && !l.last_contact ? " stale" : "")} title={inquiryLabel(l)?.full} data-testid="lead-in">
                📥 {inquiryLabel(l)?.short.split(" · ")[0] ?? (age === 0 ? "היום" : age === 1 ? "אתמול" : `לפני ${age} ימים`)}
              </span>
              {sel?.has(l.id) && <span className="sr-only">(נבחר)</span>}
              {isOpenLead(l) ? (
                <button type="button" className={"tag s-" + l.status + " lc2-pill"} style={toneStyle(handlingOf(l))} onClick={(e) => (e.stopPropagation(), setSheet({ kind: "status", l }))}>
                  {handlingOf(l) || (age <= 30 ? "חדש" : "ללא סטטוס")} ▾
                </button>
              ) : (
                <ClosedTag l={l} />
              )}
            </div>
            <div className="lc2-l2 muted">
              {(l.preferred_date || l.event_date) && <PreferredChip l={l} />}
              {(l.guests || l.guests_text) && <span>👥 {l.guests || l.guests_text}</span>}
              {regions.length > 0 && (
                <span>
                  📍 {regions[0].replace(/\s*\(.*\)$/, "")}
                  {regions.length > 1 ? ` +${regions.length - 1}` : ""}
                </span>
              )}
              {age >= 2 && <span className={l.status === "new" && !l.last_contact ? "lg-age stale" : ""}>לפני {age} ימים</span>}
            </div>
            <div className="lc2-l3" onClick={(e) => e.stopPropagation()}>
              <FollowupInput l={l} />
              <button type="button" className="lc2-owner" aria-label={`מטפל: ${owner?.name ?? "בלי מטפל"}`} title={owner?.name ?? "בלי מטפל"} onClick={() => setSheet({ kind: "owner", l })}>
                {owner ? owner.name.slice(0, 1) : "?"}
              </button>
              <a className="ib" href={`tel:${l.phone}`} aria-label={`שיחה: ${l.name}`}>
                📞
              </a>
              {/* ב7: 💬 פותח חלון כתיבה; "שלח" פותח את וואטסאפ עם הטקסט (השליחה ידנית) */}
              <WaButton l={l} className="ib" />
            </div>
          </div>
        );
      })}
      {sheet && <PickSheet sheet={sheet} onClose={() => setSheet(null)} onWon={onWon} onLost={onLost} />}
      {n < rows.length && <div ref={more} className="muted lg-more">טוען עוד…</div>}
      {rows.length === 0 && <div className="empty">{empty}</div>}
    </div>
  );
}

/** גיליון בחירה מלמטה (טלפון): סטאטוס טיפול / מטפל */
function PickSheet({ sheet, onClose, onWon, onLost }: { sheet: { kind: "status" | "owner"; l: Lead }; onClose(): void; onWon(l: Lead): void; onLost(l: Lead): void }) {
  const { db, settings, updateLead, log } = useStore();
  const changeHandling = useHandlingChange();
  const l = sheet.l;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  const opts =
    sheet.kind === "status"
      ? [{ v: "", label: ageDays(l) <= 30 ? "חדש" : "ללא סטטוס" }, ...leadStatuses(settings).map((h) => ({ v: h, label: h }))]
      : [...db.members.filter((m) => m.active !== false).map((m) => ({ v: m.id, label: m.name })), { v: "", label: "בלי מטפל" }];
  const cur = sheet.kind === "status" ? handlingOf(l) : l.assigned_to ?? "";
  const pick = async (v: string) => {
    onClose();
    if (sheet.kind === "owner") {
      if (v === cur) return;
      await updateLead(l, { assigned_to: v || undefined });
      await log(l.id, "note", `שויך ל${db.members.find((m) => m.id === v)?.name ?? "בלי מטפל"}`);
      return;
    }
    if (v === H_WON && l.status !== "won") return onWon(l);
    if (v === H_LOST && l.status !== "lost") return onLost(l);
    if (v === cur) return;
    await changeHandling(l, v);
  };
  return (
    <div className="pick-back" onClick={onClose}>
      <div className="pick-sheet" role="dialog" aria-label={sheet.kind === "status" ? "סטאטוס טיפול" : "מטפל"} onClick={(e) => e.stopPropagation()}>
        <b>
          {sheet.kind === "status" ? "סטאטוס טיפול" : "מי מטפל"} · {l.name}
        </b>
        {opts.map((o) => (
          <button key={o.v || "-"} className={"pick-opt" + (o.v === cur ? " on" : "")} onClick={() => pick(o.v)}>
            {o.label}
            {o.v === cur ? " ✓" : ""}
          </button>
        ))}
      </div>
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

/** ב7: 💬 בשורה / בכרטיס: חלון כתיבה, ו"שלח" פותח wa.me עם הטקסט. לא שולח לבד */
function WaButton({ l, className = "lg-wa" }: { l: Lead; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="lg-wa-wrap" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.currentTarget.contains(e.target as Node) && e.stopPropagation() /* רק הכפתורים עצמם: חלון הכתיבה (portal) ממשיך ל-Enter של המסמך */}>
      <button type="button" className={className} aria-label={`וואטסאפ: ${l.name}`} title="כתיבת הודעה בוואטסאפ" onClick={() => setOpen(true)}>
        💬
      </button>
      {open && <WaCompose l={l} onClose={() => setOpen(false)} />}
    </span>
  );
}
