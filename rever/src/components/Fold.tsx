"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * אקורדיון לחלקים ארוכים (עיקרון של אלמוג: פחות גלילה). כותרת + שורת סיכום ("ספקים · 6 · 4 סגורים"), נפתח בלחיצה.
 * ברירת המחדל: defaultOpen (החלק החשוב פתוח, השאר סגורים). מצב פתוח / סגור נזכר לכל מסך (localStorage, לכל דפדפן).
 * עוטף כרטיס קיים: הכותרת הראשונה של הכרטיס (h2) מוסתרת, כי הכותרת עוברת לראש האקורדיון (CSS ב-mobile.css).
 * sub: בתוך כרטיס קיים (בלי מסגרת משלו).
 */
const KEY = "rever-fold:";
const read = (k: string): boolean | undefined => {
  try {
    const v = localStorage.getItem(KEY + k);
    return v === "1" ? true : v === "0" ? false : undefined;
  } catch {
    return undefined;
  }
};
const write = (k: string, open: boolean) => {
  try {
    localStorage.setItem(KEY + k, open ? "1" : "0");
  } catch {
    /* מצב פרטי / חסום: פשוט לא נזכר */
  }
};

export function Fold({ id, title, summary, defaultOpen = false, sub = false, children }: { id: string; title: React.ReactNode; summary?: React.ReactNode; defaultOpen?: boolean; sub?: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const k = `${path}:${id}`;
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    const saved = read(k);
    if (saved !== undefined) setOpen(saved);
  }, [k]);
  return (
    <details
      className={sub ? "fold fold-sub" : "card fold"}
      data-fold={id}
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open;
        if (now !== open) (setOpen(now), write(k, now));
      }}
    >
      <summary className="fold-h">
        <span className="fold-t">{title}</span>
        {summary !== undefined && summary !== "" && <span className="fold-sum">{summary}</span>}
        <span className="fold-chev" aria-hidden="true">⌄</span>
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}
