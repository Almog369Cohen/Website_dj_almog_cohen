"use client";
import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { sourceStats } from "@/lib/sourceStats";

/** "📊 מקורות": לידים → פגישה → נסגר לכל מקור, עם אחוזים ו"מדגם קטן" מתחת ל-30 */
export function SourceStats() {
  const { db } = useStore();
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => (open ? sourceStats(db.leads) : []), [open, db.leads]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open]);
  return (
    <>
      <button className="fl" aria-expanded={open} onClick={() => setOpen(!open)}>
        📊 מקורות
      </button>
      {open && (
        <div className="fb-back" onClick={() => setOpen(false)}>
          <div className="fb-panel" role="dialog" aria-label="מקורות" onClick={(e) => e.stopPropagation()}>
            <div className="fb-ph">
              <b>📊 מקורות</b>
              <span className="muted">כל הלידים, כולל סגורים</span>
            </div>
            <div className="fp-scroll">
              <table className="fp-table src-table">
                <thead>
                  <tr>
                    <th>מקור</th>
                    <th>לידים</th>
                    <th>הגיעו לפגישה</th>
                    <th>נסגרו</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.source}>
                      <th>
                        <bdi>{r.source}</bdi>
                        {r.small && <small className="muted"> · מדגם קטן</small>}
                      </th>
                      <td>{r.n.toLocaleString("he-IL")}</td>
                      <td>
                        {r.meeting} <small className="muted">({r.meetingPct}%)</small>
                      </td>
                      <td>
                        {r.won} <small className="muted">({r.wonPct}%)</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="fb-foot">
              <button className="btn" onClick={() => setOpen(false)}>
                סגירה
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
