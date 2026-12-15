"use client";
/**
 * כותרת דף פנימי אחת לכל המערכת: "→" חזרה (מימין, 44×44) + מיקום (פירורי לחם) + שם הדף, ופעולות בצד השני.
 * דביקה למעלה (גם בטלפון ובאייפד, עם safe-area). בכרטיס ארוך: כשה-h1 יוצא מהמסך, השם עולה לסרגל (כמו כותרות של iOS).
 *
 * חזרה: אם המסך הקודם הוא מסך שלנו → router.back() (הרשימה חוזרת עם החיפוש והגלילה).
 * אחרת (קישור ישיר / רענון) → router.replace להורה הקבוע. שם ההורה דינמי ("→ היום" כשהגעת מהיום).
 * מקלדת: [ / Alt+← חוזרים; Esc חוזר מכרטיס כשאין חלון פתוח.
 */
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { entryLabel, markForcedBack, navKey, prevEntry, setNavTitle, type NavEntry } from "@/lib/nav";

/** מקש בתוך שדה טקסט: לא חוטפים */
export const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};
/** חלון / תפריט פתוח: Esc שייך לו */
export const overlayOpen = () => !!document.querySelector('.layer-host, [aria-modal="true"], [role="dialog"], [role="alertdialog"], .mact.open, .more-back, .av-back, .fab-menu');

export function BackBar({
  parent,
  parentLabel,
  title,
  section,
  end,
  escBack,
  replaceOnly,
  mobileOnly,
  onBack,
  search = true,
  className,
}: {
  /** ההורה הקבוע (קישור ישיר / רענון) */
  parent: string;
  parentLabel: string;
  /** שם הדף (שם הזוג / הספק) */
  title: string;
  /** לשם הלשונית: "<שם> · <section> · רבר" */
  section?: string;
  end?: React.ReactNode;
  /** Esc חוזר (כרטיסים) */
  escBack?: boolean;
  /** תמיד להורה (לא router.back): למשל ארכיון הלידים */
  replaceOnly?: boolean;
  /** רק כשאין תפריט צד (טלפון / אייפד לאורך) */
  mobileOnly?: boolean;
  /** חזרה מיוחדת (התצוגה המקדימה של /e) */
  onBack?: () => void;
  /** 🔍 חיפוש בכל המערכת (בטלפון, במקום הסרגל העליון) */
  search?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const path = usePathname() ?? "";
  const [prev, setPrev] = useState<NavEntry | null>(null);
  const [compact, setCompact] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const keyRef = useRef("");

  // המסך הקודם + שם הלשונית + השם במחסנית (להורה דינמי במסך הבא)
  useEffect(() => {
    const key = navKey(path, location.search);
    keyRef.current = key;
    setPrev(replaceOnly || onBack ? null : prevEntry(key));
    setNavTitle(key, title);
    document.title = [title, section, "רבר"].filter(Boolean).join(" · ");
  }, [path, title, section, replaceOnly, onBack]);

  const label = prev ? entryLabel(prev) : parentLabel;
  const back = useRef<() => void>(() => {});
  back.current = () => {
    if (onBack) return onBack();
    if (prev && !replaceOnly) return router.back();
    markForcedBack(navKey(parent.split("?")[0], parent.includes("?") ? "?" + parent.split("?")[1] : ""));
    router.replace(parent);
  };

  // גובה הסרגל: לשורות דביקות אחרות (קיצורי הכרטיס) ולגלילה לחלק
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    document.body.classList.add("has-backbar");
    const set = () => document.documentElement.style.setProperty("--bb-h", (el.offsetParent ? el.offsetHeight : 0) + "px");
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener("resize", set);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", set);
      document.body.classList.remove("has-backbar");
      document.documentElement.style.removeProperty("--bb-h");
    };
  }, []);

  // כותרת קומפקטית: ה-h1 של הדף יצא מהמסך (או גללו יותר מ-120px כשאין h1)
  useEffect(() => {
    const h1 = [...document.querySelectorAll<HTMLElement>(".main h1, .portal h1")].find((h) => !bar.current?.contains(h));
    if (!h1 || typeof IntersectionObserver === "undefined") {
      const on = () => setCompact(window.scrollY > 120);
      on();
      window.addEventListener("scroll", on, { passive: true });
      return () => window.removeEventListener("scroll", on);
    }
    const io = new IntersectionObserver(([e]) => setCompact(!e.isIntersecting && e.boundingClientRect.top < 0), { rootMargin: `-${(bar.current?.offsetHeight ?? 52) + 4}px 0px 0px 0px` });
    io.observe(h1);
    return () => io.disconnect();
  }, [title]);

  // מקלדת: [ / Alt+← בכל דף פנימי; Esc רק מכרטיס, ורק כשאין חלון / תפריט פתוח
  useEffect(() => {
    // מצב החלונות לפני שמישהו טיפל במקש (תפריט "⋯" נסגר ב-Esc עוד לפני שהמאזין הזה רץ): Esc שסגר תפריט לא חוזר אחורה
    let busy = false;
    const snap = () => void (busy = overlayOpen());
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTyping(e.target) || busy || overlayOpen()) return;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      const hit = (escBack && plain && e.key === "Escape") || (plain && e.key === "[") || (e.altKey && !e.metaKey && !e.ctrlKey && e.key === "ArrowLeft");
      if (!hit) return;
      e.preventDefault();
      back.current();
    };
    window.addEventListener("keydown", snap, true);
    window.addEventListener("keydown", k);
    return () => (window.removeEventListener("keydown", snap, true), window.removeEventListener("keydown", k));
  }, [escBack]);

  const href = prev?.u ?? parent;
  return (
    <div ref={bar} className={"backbar no-print" + (compact ? " compact" : "") + (mobileOnly ? " bb-mobile" : "") + (className ? " " + className : "")} data-testid="backbar">
      <button type="button" className="bb-back" aria-label={`חזרה ל${label}`} title={`חזרה ל${label} ( [ )`} onClick={() => back.current()} data-testid="back">
        <span aria-hidden="true">→</span>
      </button>
      <nav className="bb-crumb" aria-label="מיקום">
        <ol>
          <li className="bb-parent">
            <a
              href={(process.env.NEXT_PUBLIC_REVER_BASE || "") + href}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // לשונית חדשה: כרגיל
                e.preventDefault();
                back.current();
              }}
            >
              {label}
            </a>
          </li>
          <li className="bb-cur" aria-current="page">
            <span>{title}</span>
          </li>
        </ol>
      </nav>
      {(end || search) && (
        <span className="bb-end">
          {end}
          {search && (
            <button type="button" className="bb-ib bb-search" aria-label="חיפוש בכל המערכת" onClick={() => window.dispatchEvent(new Event("rv-search"))}>
              <span aria-hidden="true">🔍</span>
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** שם הלשונית לדפי הרשימות: "<page> · רבר" */
export function useDocTitle(t: string) {
  useEffect(() => {
    document.title = [t, "רבר"].filter(Boolean).join(" · ");
  }, [t]);
}
