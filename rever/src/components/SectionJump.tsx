"use client";
import "./cards.css";
import { useEffect, useRef, useState } from "react";

/**
 * שורת קיצורים דביקה לכרטיס שבנוי מחלקים מקופלים (Fold): נגיעה פותחת את החלק וגוללת אליו.
 * "on" = החלק פתוח. "cur" = החלק שעל המסך עכשיו (לפי הגלילה): מסומן, ונגלל לתוך השורה (בטלפון היא גוללת לרוחב)
 */
export function AccJump({ items, onJump, current }: { items: { id: string; label: React.ReactNode; on?: boolean }[]; onJump(id: string): void; current?: string }) {
  // הקיצור של החלק הנוכחי נגלל למרכז השורה. גלילה של השורה בלבד (לא scrollIntoView, שעוצר גלילה של הדף באמצע)
  useEffect(() => {
    if (!current) return;
    const nav = document.querySelector<HTMLElement>(".acc-jump");
    const chip = nav?.querySelector<HTMLElement>(`.acc-jump-b[data-jump="${current}"]`);
    if (!nav || !chip || nav.scrollWidth <= nav.clientWidth) return;
    const n = nav.getBoundingClientRect(), c = chip.getBoundingClientRect();
    if (c.left >= n.left + 8 && c.right <= n.right - 8) return; // כבר נראה
    nav.scrollBy({ left: c.left + c.width / 2 - (n.left + n.width / 2) }); // מיידי: גם בכניסה מקישור (#), הקיצור כבר במקום
  }, [current]);
  // דהייה רק בקצה שיש מעבר לו עוד קיצורים (בעברית "הסוף" הוא שמאל): בלי חצי צ'יפ חתוך בלי סימן
  const ref = useRef<HTMLElement>(null);
  const [fade, setFade] = useState("");
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const f = () => {
      const x = Math.abs(nav.scrollLeft);
      const more = nav.scrollWidth - nav.clientWidth;
      setFade(more <= 1 ? "" : [x > 1 ? "start" : "", x < more - 1 ? "end" : ""].filter(Boolean).join(" "));
    };
    f();
    nav.addEventListener("scroll", f, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(f) : null;
    ro?.observe(nav);
    return () => (nav.removeEventListener("scroll", f), ro?.disconnect());
  }, [items.length]);
  return (
    <nav className="acc-jump" aria-label="קיצורים לחלקים" ref={ref} data-fade={fade || undefined}>
      {items.map((x) => (
        <button key={x.id} type="button" data-jump={x.id} className={"acc-jump-b" + (x.on ? " on" : "") + (current === x.id ? " cur" : "")} aria-current={current === x.id ? "true" : undefined} onClick={() => onJump(x.id)}>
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
