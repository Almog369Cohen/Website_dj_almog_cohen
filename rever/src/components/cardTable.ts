"use client";
import { useEffect, useRef } from "react";

/**
 * טבלה שהופכת לכרטיסים בטלפון (מתחת ל-640px, CSS: .tbl-cards).
 * לכל תא מוסיפים data-label מכותרת העמודה שלו, כדי שבכרטיס יופיע "עלות: ₪6,000" ולא עמודות צרות של אות-שתיים.
 * רץ אחרי כל רינדור (שורות נוספות / נמחקות).
 */
export function useCardLabels<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.querySelectorAll("table.tbl-cards").forEach((t) => {
      const heads = [...t.querySelectorAll("thead th")].map((th) => (th.getAttribute("data-card") ?? th.textContent ?? "").trim());
      t.querySelectorAll("tbody tr").forEach((tr) => [...tr.children].forEach((td, i) => heads[i] && (td as HTMLElement).setAttribute("data-label", heads[i])));
    });
  });
  return ref;
}
