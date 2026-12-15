"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/**
 * ראש כרטיס בטלפון: הכפתור הראשי נשאר בחוץ, והשאר מאחורי "⋯" (חוסך חצי מסך של כפתורים).
 * במחשב: הכל בשורה, כמו קודם (התפריט "שקוף": display: contents). CSS ב-mobile.css.
 */
export function MoreActions({ children, label = "עוד פעולות" }: { children: React.ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();
  // התפריט נפתח מתחת ל-"⋯"; כשה-"⋯" באמצע השורה (למשל ליד שם ארוך) התפריט היה יוצא מהמסך. מזיזים אותו פנימה
  const menu = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    if (!open) return setShift(0);
    const m = menu.current;
    if (!m || getComputedStyle(m).display === "contents") return;
    const r = m.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    let dx = 0;
    if (r.right > vw - 8) dx = vw - 8 - r.right;
    if (r.left + dx < 8) dx = 8 - r.left;
    setShift(Math.round(dx));
  }, [open]);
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
      <button type="button" className="btn mact-t" aria-expanded={open} aria-controls={id} aria-label={label} onClick={() => setOpen(!open)}>
        ⋯
      </button>
      {/* חשיפה (disclosure), לא role=menu: אין ניווט חצים, ובמחשב הכפתורים פשוט בשורה */}
      <span className="mact-m" id={id} ref={menu} style={shift ? { transform: `translateX(${shift}px)` } : undefined} onClick={() => setOpen(false)}>
        {children}
      </span>
    </span>
  );
}
