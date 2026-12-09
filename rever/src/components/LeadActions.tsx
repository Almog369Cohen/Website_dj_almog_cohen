"use client";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { REOPEN, isLost, isWon } from "@/lib/leadList";
import { parsePreferred, preferredLabel } from "@/lib/preferredDate";

/** "להחזיר לטיפול": ליד לא רלוונטי חוזר לפולו אפ, עם שורה בהיסטוריה */
export function useReopen() {
  const { updateLead, log, toast } = useStore();
  return async (l: Lead) => {
    const ok = await updateLead(l, { ...REOPEN, lost_reason: undefined });
    if (ok === false) return false;
    await log(l.id, "status", `הוחזר לטיפול (היה: לא רלוונטי${l.lost_reason ? ` · ${l.lost_reason}` : ""})`);
    toast(`${l.name} חזר/ה לטיפול ✓`);
    return true;
  };
}

/** תג לליד סגור ברשימה (בחיפוש): "לא רלוונטי" + להחזיר לטיפול, או "נסגר" */
export function ClosedTag({ l }: { l: Lead }) {
  const reopen = useReopen();
  if (isWon(l)) return <span className="tag t-green lg-closed">נסגר · אירוע</span>;
  if (!isLost(l)) return null;
  return (
    <span className="lg-closed">
      <span className="tag t-gray">לא רלוונטי</span>{" "}
      <button
        className="link"
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          reopen(l);
        }}
      >
        להחזיר לטיפול
      </button>
    </span>
  );
}

/** תאריך מועדף: "📅 אוג׳ 27" + נקודת "משוער" כשהוא לא יום מדויק. הטקסט המקורי בריחוף */
export function PreferredChip({ l, icon = true }: { l: Lead; icon?: boolean }) {
  if (l.event_date) {
    const [y, m, d] = l.event_date.split("-");
    return <span className="pref-chip" title="תאריך האירוע">{icon ? "📅 " : ""}{+d}.{+m}.{y.slice(2)}</span>;
  }
  const p = parsePreferred(l.preferred_date, l.inquiry_at || l.created_at);
  if (!p.raw) return null;
  const rough = p.precision !== "day";
  return (
    <span className={"pref-chip" + (p.precision === "unknown" ? " unknown" : "")} title={`הזוג כתב: "${p.raw}"${rough ? " (משוער)" : ""}`}>
      {icon ? "📅 " : ""}
      {preferredLabel(p)}
      {rough && p.precision !== "unknown" && <i className="pref-rough" aria-label="משוער" />}
    </span>
  );
}
