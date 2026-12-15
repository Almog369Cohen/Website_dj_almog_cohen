"use client";
import { useEffect, useState } from "react";

/**
 * כפתור צף (＋) שמסתתר בגלילה למטה ומופיע בגלילה למעלה (דפוס Material): לא מכסה תוכן בזמן קריאה.
 * בראש הדף תמיד גלוי. threshold: כמה פיקסלים של תנועה לפני שמחליפים מצב (בלי ריצוד).
 */
export function useHideOnScroll(threshold = 12): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let raf = 0;
    const tick = () => {
      raf = 0;
      const y = window.scrollY;
      if (y < 48) {
        setAway(false);
        last = y;
        return;
      }
      if (Math.abs(y - last) < threshold) return;
      setAway(y > last);
      last = y;
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [threshold]);
  return away;
}
