"use client";
import { useEffect, useRef, useState } from "react";

/**
 * ראש כרטיס בטלפון: הכפתור הראשי נשאר בחוץ, והשאר מאחורי "⋯" (חוסך חצי מסך של כפתורים).
 * במחשב: הכל בשורה, כמו קודם (התפריט "שקוף": display: contents). CSS ב-mobile.css.
 */
export function MoreActions({ children, label = "עוד פעולות" }: { children: React.ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", k);
    return () => (document.removeEventListener("pointerdown", off), document.removeEventListener("keydown", k));
  }, [open]);
  return (
    <span className={"mact" + (open ? " open" : "")} ref={box}>
      <button type="button" className="btn mact-t" aria-expanded={open} aria-haspopup="menu" aria-label={label} onClick={() => setOpen(!open)}>
        ⋯
      </button>
      <span className="mact-m" role="menu" onClick={() => setOpen(false)}>
        {children}
      </span>
    </span>
  );
}
