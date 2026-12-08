"use client";
import "./cards.css";
import { useEffect, useState } from "react";

/**
 * שורת קיצורים דביקה לכרטיס שבנוי מחלקים מקופלים (Fold): נגיעה פותחת את החלק וגוללת אליו.
 * "on" = החלק פתוח. הקיצור האחרון שנבחר נגלל לתוך השורה (בטלפון היא גוללת לרוחב)
 */
export function AccJump({ items, onJump, current }: { items: { id: string; label: React.ReactNode; on?: boolean }[]; onJump(id: string): void; current?: string }) {
  useEffect(() => {
    if (!current) return;
    document.querySelector<HTMLElement>(`.acc-jump-b[data-jump="${current}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);
  return (
    <nav className="acc-jump" aria-label="קיצורים לחלקים">
      {items.map((x) => (
        <button key={x.id} type="button" data-jump={x.id} className={"acc-jump-b" + (x.on ? " on" : "")} aria-current={current === x.id ? "true" : undefined} onClick={() => onJump(x.id)}>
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
