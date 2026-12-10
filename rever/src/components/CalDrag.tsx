"use client";
import { useEffect, useRef } from "react";
import type { AgendaItem } from "@/lib/agenda";
import { dragKind, dropText, snap15, type DropTarget } from "@/lib/calDrag";
import { time } from "@/lib/format";

/**
 * גרירה ביומן (Pointer Events, עכבר / עט): פריט עם data-drag-key → תא עם data-day (עמודת שעות: גם השעה, בהצמדה ל-15 דק׳).
 * רק פולואפ ומשימת צוות (dragKind). פריט מגוגל: לא זז, ומופיע "🔒 מגוגל – קריאה בלבד". מגע: לא (גלילה והחלקה בטלפון).
 * ההאזנה על השורש (delegation), כך שהרינדור של היומן לא משתנה. Esc מבטל
 */
export function useCalDrag(opts: { root: React.RefObject<HTMLElement | null>; find(key: string): AgendaItem | undefined; hourPx: number; onDrop(a: AgendaItem, t: DropTarget): void; onLocked(a: AgendaItem): void }) {
  const o = useRef(opts);
  o.current = opts;
  useEffect(() => {
    const root = o.current.root.current;
    if (!root) return;
    let st: null | { el: HTMLElement; a: AgendaItem; x: number; y: number; grab: number; active: boolean; target: DropTarget | null; over: HTMLElement | null; id: number } = null;
    const clear = () => {
      if (!st) return;
      st.el.classList.remove("cal-dragging");
      st.el.style.transform = "";
      delete st.el.dataset.dragTo;
      st.over?.classList.remove("cal-drop");
      document.body.classList.remove("cal-drag-on");
      st = null;
    };
    const targetAt = (x: number, y: number): { t: DropTarget; el: HTMLElement } | null => {
      const cell = document.elementsFromPoint(x, y).map((e) => (e as HTMLElement).closest?.("[data-day]") as HTMLElement | null).find((e) => !!e && root.contains(e));
      if (!cell) return null;
      const day = cell.dataset.day!;
      if (cell.classList.contains("tg-col")) {
        const r = cell.getBoundingClientRect();
        return { t: { day, min: snap15(((y - r.top) / o.current.hourPx) * 60 - (st?.grab ?? 0)) }, el: cell };
      }
      return { t: { day }, el: cell };
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === "touch") return;
      const el = (e.target as HTMLElement).closest?.("[data-drag-key]") as HTMLElement | null;
      if (!el || !root.contains(el)) return;
      const a = o.current.find(el.dataset.dragKey!);
      if (!a) return;
      if (!dragKind(a)) {
        if (a.src === "google") el.dataset.lockTry = "1"; // לחיצה רגילה עדיין פותחת; גרירה = הודעה
        st = { el, a, x: e.clientX, y: e.clientY, grab: 0, active: false, target: null, over: null, id: e.pointerId };
        return;
      }
      const r = el.getBoundingClientRect();
      const inGrid = !!el.closest(".tg-col");
      st = { el, a, x: e.clientX, y: e.clientY, grab: inGrid ? ((e.clientY - r.top) / o.current.hourPx) * 60 : 0, active: false, target: null, over: null, id: e.pointerId };
    };
    const move = (e: PointerEvent) => {
      if (!st || e.pointerId !== st.id) return;
      const dx = e.clientX - st.x, dy = e.clientY - st.y;
      if (!st.active) {
        if (Math.hypot(dx, dy) < 6) return;
        if (!dragKind(st.a)) {
          if (st.a.src === "google") o.current.onLocked(st.a);
          st = null;
          return;
        }
        st.active = true;
        st.el.classList.add("cal-dragging");
        document.body.classList.add("cal-drag-on");
      }
      e.preventDefault();
      st.el.style.transform = `translate(${dx}px, ${dy}px)`;
      const hit = targetAt(e.clientX, e.clientY);
      if (st.over !== (hit?.el ?? null)) {
        st.over?.classList.remove("cal-drop");
        hit?.el.classList.add("cal-drop");
        st.over = hit?.el ?? null;
      }
      st.target = hit?.t ?? null;
      st.el.dataset.dragTo = hit ? dropText(hit.t, st.a.allDay ? undefined : time(st.a.start)) : "";
    };
    const up = (e: PointerEvent) => {
      if (!st || e.pointerId !== st.id) return;
      const s = st;
      if (!s.active) {
        st = null;
        return;
      }
      const t = s.target;
      clear();
      // הלחיצה שאחרי הגרירה לא פותחת את הפריט
      const stop = (ev: Event) => (ev.stopPropagation(), ev.preventDefault());
      window.addEventListener("click", stop, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 0);
      if (t) o.current.onDrop(s.a, t);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && st?.active && clear();
    root.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", clear);
    window.addEventListener("keydown", key);
    return () => {
      root.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", clear);
      window.removeEventListener("keydown", key);
    };
  }, []);
}
