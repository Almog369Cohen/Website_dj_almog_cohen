"use client";
import "./cards.css";
import { useCallback, useEffect, useState } from "react";

/**
 * "אקורדיון ולא קיר" (אפיון, כלל 3): כל חלק ארוך מקופל, עם שורת סיכום בכותרת. החלק החשוב פתוח, והמערכת זוכרת מה פתחת.
 * הזיכרון: לכל מסך (screen) במכשיר (localStorage), לא בשרת. חלק סגור לא מרונדר בכלל (כרטיס עם 300 מוזמנים נשאר מהיר).
 */
const KEY = (screen: string) => "rever-acc:" + screen;

export function readAcc(screen: string): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(screen)) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/** מה פתוח במסך: ברירת המחדל, ומעליה מה שהמשתמש פתח / סגר (נשמר). force = נפתח עכשיו (קישור עם #) */
export function useAccordion(screen: string, defaults: Record<string, boolean>) {
  const [state, setState] = useState<Record<string, boolean> | null>(null);
  useEffect(() => setState(readAcc(screen)), [screen]);
  const write = useCallback(
    (next: Record<string, boolean>) => {
      setState(next);
      try {
        localStorage.setItem(KEY(screen), JSON.stringify(next));
      } catch {
        /* גלישה פרטית: נשאר רק בזיכרון */
      }
    },
    [screen],
  );
  const isOpen = (id: string) => (state && id in state ? state[id] : !!defaults[id]);
  const set = (id: string, open: boolean) => write({ ...(state ?? {}), [id]: open });
  return { ready: state !== null, isOpen, set, toggle: (id: string) => set(id, !isOpen(id)) };
}

export function Acc({
  id,
  title,
  summary,
  open,
  onToggle,
  children,
  extra,
}: {
  id: string;
  title: React.ReactNode;
  summary?: React.ReactNode;
  open: boolean;
  onToggle(): void;
  children?: React.ReactNode;
  /** כפתור בכותרת (לא חלק מהלחיצה שפותחת / סוגרת) */
  extra?: React.ReactNode;
}) {
  return (
    <section className={"acc-sec" + (open ? " open" : "")} id={"sec-" + id} data-acc={id}>
      <div className="acc-h">
        <button type="button" className="acc-btn" aria-expanded={open} aria-controls={"acc-b-" + id} onClick={onToggle}>
          <span className="acc-title">{title}</span>
          {summary ? <span className="acc-sum">{summary}</span> : null}
          <span className="acc-caret" aria-hidden>
            {open ? "▴" : "▾"}
          </span>
        </button>
        {extra}
      </div>
      {open && (
        <div className="acc-b" id={"acc-b-" + id}>
          {children}
        </div>
      )}
    </section>
  );
}

/** שורת קיצורים דביקה: נגיעה פותחת את החלק וגוללת אליו */
export function AccJump({ items, onJump }: { items: { id: string; label: React.ReactNode; on?: boolean }[]; onJump(id: string): void }) {
  return (
    <nav className="acc-jump" aria-label="קיצורים לחלקים">
      {items.map((x) => (
        <button key={x.id} type="button" className={"acc-jump-b" + (x.on ? " on" : "")} onClick={() => onJump(x.id)}>
          {x.label}
        </button>
      ))}
    </nav>
  );
}

/** טלפון / מחשב (כמו התפריט: עד 900px = טלפון). null עד שיודעים */
export function useNarrow(max = 900) {
  const [m, setM] = useState<boolean | null>(null);
  useEffect(() => {
    const q = window.matchMedia(`(max-width: ${max}px)`);
    const f = () => setM(q.matches);
    f();
    q.addEventListener("change", f);
    return () => q.removeEventListener("change", f);
  }, [max]);
  return m;
}
