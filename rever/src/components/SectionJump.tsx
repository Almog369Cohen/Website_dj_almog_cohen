"use client";
import "./cards.css";
import { useEffect, useState } from "react";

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
  return (
    <nav className="acc-jump" aria-label="קיצורים לחלקים">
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
