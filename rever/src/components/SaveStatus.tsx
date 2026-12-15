"use client";
import { useEffect, useRef, useState } from "react";
import { useStore } from "@/lib/store";

const LABEL: Record<string, string> = { leads: "ליד", event_plans: "כרטיס אירוע", tasks: "משימה", calendar_items: "יומן", suppliers: "ספק", payments: "תשלום" };

/**
 * מחוון שמירה: "שומר… / ממתין (N)" כשיש שינויים שעוד לא אושרו, "נשמר ✓" לרגע אחרי, ובאדום מה שהשרת דחה
 * (עם הסבר, "נסה שוב" ו"בטל"). וגם: פריט שמחקתי בזמן שמישהו ערך אותו, עם "שחזר".
 */
export function SaveStatus() {
  const { outbox, retryFailed, discardFailed, restorable, restore, dismissRestore } = useStore();
  const [saved, setSaved] = useState(false);
  const had = useRef(0);
  useEffect(() => {
    if (had.current > 0 && outbox.waiting === 0 && !outbox.failed.length) {
      setSaved(true);
      const t = setTimeout(() => setSaved(false), 1800);
      had.current = 0;
      return () => clearTimeout(t);
    }
    if (outbox.waiting > 0) had.current = outbox.waiting;
  }, [outbox.waiting, outbox.failed.length]);
  const online = typeof navigator === "undefined" || navigator.onLine;
  if (!outbox.waiting && !outbox.failed.length && !saved && !restorable) return null;
  return (
    <div className="savestatus" role="status" aria-live="polite">
      {outbox.failed.map((f) => (
        <div key={f.key} className="ss-row ss-err">
          <span>
            ⚠️ לא נשמר ({LABEL[f.table] ?? f.table}): {f.error}
          </span>
          <span className="row" style={{ gap: 6 }}>
            <button className="btn sm" onClick={() => retryFailed(f.key)}>
              ניסיון חוזר
            </button>
            <button className="btn sm" onClick={() => discardFailed(f.key)}>
              ביטול
            </button>
          </span>
        </div>
      ))}
      {restorable && (
        <div className="ss-row">
          <span>🗑️ מחקת פריט ש{restorable.by ? restorable.by + " " : "מישהו "}ערך הרגע</span>
          <span className="row" style={{ gap: 6 }}>
            <button className="btn sm pri" onClick={restore}>
              שחזור
            </button>
            <button className="btn sm" onClick={dismissRestore}>
              סגור
            </button>
          </span>
        </div>
      )}
      {/* אחרי 2 ניסיונות שנכשלו (גם כשהדפדפן "מחובר"): ממתין לחיבור, לא "שומר…" בלי סוף */}
      {outbox.waiting > 0 && <div className="ss-row ss-wait">{online && !outbox.stuck ? `שומר… (${outbox.waiting})` : `ממתין לחיבור (${outbox.waiting}). השינויים שמורים במכשיר`}</div>}
      {!outbox.waiting && !outbox.failed.length && saved && <div className="ss-row ss-ok">נשמר ✓</div>}
    </div>
  );
}
