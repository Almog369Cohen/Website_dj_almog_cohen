"use client";
import { usePathname } from "next/navigation";
import { Children, createContext, isValidElement, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useAuth } from "@/lib/auth";
import { applyOrder, isCustom, moveBy, moveTo, orderKey, readOrder, writeOrder } from "@/lib/boardOrder";
import { useFolds } from "./Fold";
import "./board.css";

/**
 * חוק הפריסה (docs/LAYOUT-LAW.md): רכיב פריסה אחד לכל מסך עם חלקים.
 * <Board id> ובתוכו <Section id title width summary actions>.
 * - פתוח / סגור: useFolds, נשמר לכל עובד + מסך + רשומה (scope).
 * - פריסה: grid עם auto-fill + container query. כמה חלקים בשורה נקבע לפי הרוחב הפנוי, לא לפי יחס קבוע.
 *   narrow = עמודה אחת, wide = שתיים כשיש מקום, full = כל השורה.
 * - סדר: גרירה בידית (עכבר ומגע, Pointer Events) או ↑↓ במקלדת. נשמר לכל עובד, עם "איפוס סידור".
 * הכותרת היא כפתור נפרד (לא <summary>), כי כפתורים בתוך summary הם "כפתור בתוך כפתור" לקורא מסך.
 */

type Width = "narrow" | "wide" | "full";
export type SectionProps = {
  id: string;
  title: React.ReactNode;
  /** שם קצר לקורא מסך ולכפתורי ההזזה, כשהכותרת אינה טקסט פשוט */
  label?: string;
  width?: Width;
  summary?: React.ReactNode;
  actions?: React.ReactNode;
  /** לפני הכותרת (בעברית: מימין), מחוץ לכפתור הפתיחה. למשל מתג "מוצג ללקוח" */
  start?: React.ReactNode;
  defaultOpen?: boolean;
  /** חלק סגור לא מרונדר (רשימות ארוכות) */
  lazy?: boolean;
  children: React.ReactNode;
};

type Api = {
  board: string;
  isOpen(id: string): boolean;
  set(id: string, open: boolean): void;
  index: number;
  count: number;
  move(id: string, d: -1 | 1): void;
  dragId: string | null;
  overId: string | null;
  gripDown(e: React.PointerEvent, id: string): void;
  gripMove(e: React.PointerEvent): void;
  gripUp(e: React.PointerEvent): void;
};
const Ctx = createContext<Api | null>(null);

const textOf = (n: React.ReactNode): string => (typeof n === "string" || typeof n === "number" ? String(n) : "");
const ident = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "-");

/** מעבר מונפש כשהדפדפן תומך ולא ביקשו פחות תנועה */
function withTransition(fn: () => void) {
  const d = typeof document !== "undefined" ? (document as Document & { startViewTransition?: (cb: () => void) => unknown }) : null;
  const calm = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (d?.startViewTransition && !calm) d.startViewTransition(() => flushSync(fn));
  else fn();
}

/** arrange: בטלפון / מגע ההזזה (⋮⋮ ↑↓) מוסתרת עד שלוחצים "סידור" (כמו "עריכה" באייפון), כדי שהכותרת תקבל את כל השורה */
export function Board({ id, scope, tools = true, arrange = false, children }: { id: string; scope?: string; tools?: boolean; arrange?: boolean; children: React.ReactNode }) {
  const [arranging, setArranging] = useState(false);
  const path = usePathname();
  const { staffId } = useAuth();
  const items = Children.toArray(children).filter((c): c is React.ReactElement<SectionProps> => isValidElement(c) && typeof (c.props as SectionProps).id === "string");
  const ids = items.map((c) => c.props.id);
  const idsKey = ids.join(",");
  const defaults = useMemo(() => Object.fromEntries(items.map((c) => [c.props.id, !!c.props.defaultOpen])), [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const folds = useFolds(defaults, `${id}:${staffId || "-"}${scope ? ":" + scope : ""}`);

  const key = orderKey(staffId, path, id);
  const [saved, setSaved] = useState<string[] | null>(null);
  useEffect(() => setSaved(readOrder(typeof localStorage === "undefined" ? undefined : localStorage, key)), [key]);
  const order = applyOrder(ids, saved);
  const custom = isCustom(ids, order);

  const [say, setSay] = useState("");
  const commit = useCallback(
    (next: string[], moved?: string) => {
      const store = typeof localStorage === "undefined" ? undefined : localStorage;
      const plain = !isCustom(ids, next);
      withTransition(() => setSaved(plain ? null : next));
      writeOrder(store, key, plain ? null : next);
      if (moved) setSay(`הועבר למקום ${next.indexOf(moved) + 1} מתוך ${next.length}`);
    },
    [key, idsKey], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /* גרירה: הידית תופסת את המצביע, והחלק שמתחת לאצבע מסומן כיעד */
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; over: string | null } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const gripDown = useCallback((e: React.PointerEvent, sid: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* מצביע שכבר שוחרר: ממשיכים בלי לכידה */
    }
    drag.current = { id: sid, over: null };
    setDragId(sid);
  }, []);
  const gripMove = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-sec]");
    const over = el && grid.current?.contains(el) ? el.dataset.sec ?? null : null;
    if (over !== d.over) {
      d.over = over;
      setOverId(over);
    }
    // גלילה כשמתקרבים לקצה המסך
    const edge = 56;
    if (e.clientY < edge) window.scrollBy(0, -16);
    else if (e.clientY > window.innerHeight - edge) window.scrollBy(0, 16);
  }, []);
  const gripUp = useCallback(
    (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      try {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        /* כבר שוחרר */
      }
      setDragId(null);
      setOverId(null);
      if (d && d.over && d.over !== d.id) commit(moveTo(order, d.id, d.over), d.id);
    },
    [order, commit],
  );

  const allOpen = folds.ready && ids.every((x) => folds.isOpen(x));
  const toggleAll = () => {
    const open = !allOpen;
    for (const x of ids) folds.set(x, open);
  };

  const byId = new Map(items.map((c) => [c.props.id, c]));
  return (
    <div className={"board" + (arrange ? " arr" : "") + (arranging ? " arranging" : "")} data-board={id}>
      {tools && ids.length > 1 && (
        <div className="board-tools">
          {arrange && (
            <button type="button" className={"btn sm " + (arranging ? "pri" : "ghost") + " board-arr"} aria-pressed={arranging} data-testid="board-arrange" onClick={() => setArranging(!arranging)}>
              {arranging ? "✓ סיום סידור" : "↕ סידור"}
            </button>
          )}
          <button type="button" className="btn sm ghost" onClick={toggleAll} aria-label={allOpen ? "סגירת כל החלקים" : "פתיחת כל החלקים"}>
            {allOpen ? "סגור הכל" : "פתח הכל"}
          </button>
          {custom && (
            <button type="button" className="btn sm ghost" onClick={() => commit(ids)}>
              איפוס סידור
            </button>
          )}
        </div>
      )}
      <div className="board-grid" ref={grid}>
        {order.map((sid, i) => (
          <Ctx.Provider
            key={sid}
            value={{
              board: id,
              isOpen: folds.isOpen,
              set: folds.set,
              index: i,
              count: order.length,
              move: (x, d) => commit(moveBy(order, x, d), x),
              dragId,
              overId,
              gripDown,
              gripMove,
              gripUp,
            }}
          >
            {byId.get(sid)}
          </Ctx.Provider>
        ))}
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {say}
      </span>
    </div>
  );
}

export function Section({ id, title, label, width = "wide", summary, actions, start, defaultOpen = false, lazy = false, children }: SectionProps) {
  const b = useContext(Ctx);
  const bodyId = useId();
  // מחוץ ל-Board (שימוש בודד): פתוח / סגור מקומי
  const [own, setOwn] = useState(defaultOpen);
  const open = b ? b.isOpen(id) : own;
  const set = (o: boolean) => (b ? b.set(id, o) : setOwn(o));
  const name = label ?? (textOf(title) || id);
  const cls =
    "card fold bsec w-" + width + (b?.dragId === id ? " dragging" : "") + (b?.overId === id && b.dragId !== id ? " drop-to" : "");
  return (
    <section className={cls} data-sec={id} data-open={open ? "" : undefined} style={b ? ({ viewTransitionName: ident(`bsec-${b.board}-${id}`) } as React.CSSProperties) : undefined} aria-label={name}>
      <div className="fold-h bsec-h">
        {start && <div className="bsec-start">{start}</div>}
        <button type="button" className="bsec-tog" aria-expanded={open} aria-controls={bodyId} onClick={() => set(!open)}>
          <span className="fold-t">{title}</span>
          {summary !== undefined && summary !== "" && <span className="fold-sum">{summary}</span>}
          <span className="fold-chev" aria-hidden="true">
            ⌄
          </span>
        </button>
        {actions && <div className="bsec-acts">{actions}</div>}
        {b && b.count > 1 && (
          <span className="bsec-move">
            <button
              type="button"
              className="bsec-grip"
              aria-label={`גרירה לשינוי המקום: ${name}`}
              title="גרירה לשינוי המקום"
              onPointerDown={(e) => b.gripDown(e, id)}
              onPointerMove={b.gripMove}
              onPointerUp={b.gripUp}
              onPointerCancel={b.gripUp}
            >
              <span aria-hidden="true">⋮⋮</span>
            </button>
            <button type="button" className="bsec-mv" aria-label={`הזזה למעלה: ${name}`} disabled={b.index === 0} onClick={() => b.move(id, -1)}>
              <span aria-hidden="true">↑</span>
            </button>
            <button type="button" className="bsec-mv" aria-label={`הזזה למטה: ${name}`} disabled={b.index === b.count - 1} onClick={() => b.move(id, 1)}>
              <span aria-hidden="true">↓</span>
            </button>
          </span>
        )}
      </div>
      <div className="fold-body" id={bodyId} hidden={!open}>
        {lazy && !open ? null : children}
      </div>
    </section>
  );
}
