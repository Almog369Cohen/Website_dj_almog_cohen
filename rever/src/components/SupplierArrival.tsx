"use client";
import { CommitInput } from "./ui";
import { hhmm } from "@/lib/supplierView";
import type { Supplier } from "@/lib/types";

/**
 * ביום האירוע: שעת הגעה ומיקום / הערה (לא חובה). שדה מורחב בעריכת ספק באירוע.
 * בדף הזוג: בתצוגת "ציר זמן" (רק כשהספק מסומן "הזוג רואה"). בלי שעה = "בלי שעה" בסוף הציר.
 */
export function SupplierArrival({ s, set, onBad }: { s: Supplier; set: (id: string, patch: Partial<Supplier>) => void; onBad: (msg: string) => void }) {
  const has = !!(s.arrival_time || s.arrival_note);
  return (
    <details className="evs-arr" open={has}>
      <summary className="muted" style={{ fontSize: 13, cursor: "pointer" }}>🕒 ביום האירוע{has ? `: ${[s.arrival_time, s.arrival_note].filter(Boolean).join(" · ")}` : " (שעת הגעה ומיקום)"}</summary>
      <div className="evs-two" style={{ marginTop: 6 }}>
        <CommitInput
          live={`suppliers:${s.id}:arrival_time`}
          className="cell"
          dir="ltr"
          inputMode="numeric"
          aria-label={`שעת הגעה: ${s.name}`}
          placeholder="שעת הגעה (16:30, הזוג רואה)"
          maxLength={5}
          value={s.arrival_time ?? ""}
          onCommit={(val) => {
            const t = hhmm(val.trim().replace(/^(\d{1,2})$/, "$1:00").replace(/^(\d{1,2})(\d{2})$/, "$1:$2"));
            if (val.trim() && !t) return onBad("שעה לא תקינה (למשל 16:30)");
            if ((t ?? "") !== (s.arrival_time ?? "")) set(s.id, { arrival_time: t });
          }}
        />
        <CommitInput live={`suppliers:${s.id}:arrival_note`} className="cell" aria-label={`מיקום / הערה ליום האירוע: ${s.name}`} maxLength={80} placeholder="מיקום / הערה לצוות (לא מוצג לזוג)" value={s.arrival_note ?? ""} onCommit={(val) => val.trim() !== (s.arrival_note ?? "") && set(s.id, { arrival_note: val.trim() || undefined })} />
      </div>
    </details>
  );
}
