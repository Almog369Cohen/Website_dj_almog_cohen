"use client";
import { useCallback, useRef, useState } from "react";

/**
 * גרירה לשינוי סדר (עכבר ומגע, Pointer Events), אותו מנגנון כמו בחלקי Board:
 * הידית תופסת את המצביע, והפריט שמתחת לאצבע (data-drag="<id>" בתוך container) מסומן כיעד.
 * בעזיבה: onDrop(id, target). מי ששומר (במכשיר לכל עובד, או בנתונים של האירוע) מחליט בעצמו.
 * משמש: סדר החלקים בעמוד הבית (לכל עובד), סדר השורות בטבלת הכספים (של האירוע).
 */
export function useDragOrder(onDrop: (id: string, target: string) => void) {
  const container = useRef<HTMLElement | null>(null);
  const drag = useRef<{ id: string; over: string | null } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const down = useCallback((e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* מצביע שכבר שוחרר */
    }
    drag.current = { id, over: null };
    setDragId(id);
  }, []);
  const move = useCallback((e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-drag]");
    const over = el && container.current?.contains(el) ? (el.dataset.drag ?? null) : null;
    if (over !== d.over) {
      d.over = over;
      setOverId(over);
    }
    const edge = 56;
    if (e.clientY < edge) window.scrollBy(0, -16);
    else if (e.clientY > window.innerHeight - edge) window.scrollBy(0, 16);
  }, []);
  const up = useCallback(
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
      if (d && d.over && d.over !== d.id) onDrop(d.id, d.over);
    },
    [onDrop],
  );

  /** props לידית הגרירה (⠿) */
  const grip = (id: string) => ({
    onPointerDown: (e: React.PointerEvent) => down(e, id),
    onPointerMove: move,
    onPointerUp: up,
    onPointerCancel: up,
    style: { touchAction: "none" as const, cursor: dragId ? "grabbing" : "grab" },
  });
  return { container, dragId, overId, grip };
}
