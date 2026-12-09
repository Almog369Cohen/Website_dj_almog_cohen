"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

/**
 * אקורדיון לחלקים ארוכים (עיקרון של אלמוג: פחות גלילה). כותרת + שורת סיכום ("ספקים · 6 · 4 סגורים"), נפתח בלחיצה.
 * ברירת המחדל: defaultOpen (החלק החשוב פתוח, השאר סגורים). מצב פתוח / סגור נזכר לכל מסך (localStorage, לכל דפדפן).
 * עוטף כרטיס קיים: הכותרת הראשונה של הכרטיס (h2) מוסתרת, כי הכותרת עוברת לראש האקורדיון (CSS ב-mobile.css).
 * sub: בתוך כרטיס קיים (בלי מסגרת משלו).
 * רכיב אחד לכל המערכת. מסך שצריך לפתוח חלק מבחוץ (קיצורים, קישור עם #) מנהל את המצב עם useFolds
 * ומעביר open / onToggle; אותו מפתח שמירה, כך שהזיכרון זהה. lazy: חלק סגור לא מרונדר בכלל (כרטיס עם 300 מוזמנים נשאר מהיר).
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

export function Fold({
  id,
  title,
  summary,
  defaultOpen = false,
  sub = false,
  open: ctrl,
  onToggle,
  lazy = false,
  children,
}: {
  id: string;
  title: React.ReactNode;
  summary?: React.ReactNode;
  defaultOpen?: boolean;
  sub?: boolean;
  /** מצב מנוהל מבחוץ (useFolds) */
  open?: boolean;
  onToggle?(open: boolean): void;
  lazy?: boolean;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const k = `${path}:${id}`;
  const [own, setOwn] = useState(defaultOpen);
  useEffect(() => {
    if (ctrl !== undefined) return;
    const saved = read(k);
    if (saved !== undefined) setOwn(saved);
  }, [k, ctrl]);
  const open = ctrl ?? own;
  return (
    <details
      className={sub ? "fold fold-sub" : "card fold"}
      data-fold={id}
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open;
        if (now === open) return;
        if (onToggle) onToggle(now);
        else (setOwn(now), write(k, now));
      }}
    >
      <summary className="fold-h">
        <span className="fold-t">{title}</span>
        {summary !== undefined && summary !== "" && <span className="fold-sum">{summary}</span>}
        <span className="fold-chev" aria-hidden="true">⌄</span>
      </summary>
      <div className="fold-body">{lazy && !open ? null : children}</div>
    </details>
  );
}

/** מצב כמה חלקים במסך (לקיצורים / קישור עם #): אותו מפתח שמירה כמו Fold. ready = אחרי הקריאה מהמכשיר */
/** scope: זיכרון נפרד לכל רשומה (למשל מזהה אירוע), במקום אחד לכל הדף */
export function useFolds(defaults: Record<string, boolean>, scope?: string) {
  const page = usePathname();
  const path = scope ? `${page}:${scope}` : page;
  const [state, setState] = useState<Record<string, boolean> | null>(null);
  const ids = Object.keys(defaults).join(",");
  useEffect(() => {
    const s: Record<string, boolean> = {};
    for (const id of ids.split(",")) {
      const v = read(`${path}:${id}`);
      if (v !== undefined) s[id] = v;
    }
    setState(s);
  }, [path, ids]);
  const isOpen = useCallback((id: string) => (state && id in state ? state[id] : !!defaults[id]), [state, defaults]);
  const set = useCallback(
    (id: string, open: boolean) => {
      write(`${path}:${id}`, open);
      setState((s) => ({ ...(s ?? {}), [id]: open }));
    },
    [path],
  );
  return { ready: state !== null, isOpen, set };
}
