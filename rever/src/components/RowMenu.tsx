"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * "⋯" בשורה: תפריט פעולות משניות (קישורים / כפתורים). מקלדת: Enter פותח, חצים בין הפריטים, Esc סוגר וחוזר ל-⋯.
 * החלון במיקום קבוע (fixed) ליד הכפתור: לא נחתך בתוך טבלה / כרטיס עם overflow.
 * children: פריטים עם role="menuitem" (a / button). לחיצה על פריט סוגרת.
 */
export function RowMenu({ label, children, testId, trigger, btnClass }: { label: string; children: React.ReactNode; testId?: string; /** מה שמוצג על הכפתור (ברירת מחדל: ⋯) */ trigger?: React.ReactNode; btnClass?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return setPos(null);
    const r = btn.current!.getBoundingClientRect();
    const m = menu.current;
    const w = m?.offsetWidth ?? 200, h = m?.offsetHeight ?? 120;
    setPos({ left: Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)), top: r.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4 });
    const out = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node) && setOpen(false);
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", out);
    window.addEventListener("resize", close);
    return () => (document.removeEventListener("pointerdown", out), window.removeEventListener("resize", close));
  }, [open]);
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
    <span className="rowm">
      <button ref={btn} type="button" className={btnClass ?? "btn rowm-b"} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} data-testid={testId} onClick={() => setOpen(!open)}>
        {trigger ?? <span aria-hidden="true">⋯</span>}
      </button>
      {open && (
        <div ref={menu} className="rowm-menu" role="menu" aria-label={label} onKeyDown={key} onClick={(e) => (e.target as HTMLElement).closest("[role=menuitem]") && setOpen(false)} style={pos ?? { visibility: "hidden", top: 0, left: 0 }}>
          {children}
        </div>
      )}
    </span>
  );
}
