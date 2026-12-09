"use client";
import { useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import { relDay } from "@/lib/format";
import { gcalCall } from "./Gcal";

interface Check {
  flagged_leads: number;
  flagged_after: number;
  leads_changed: number;
  removed: number;
  fresh: number;
  fresh_if_date_alone: number;
  undo: { at: string; by: string; n: number } | null;
}

/**
 * הגדרות (מנהלים) → "🧹 בדיקת 'אולי כפול'": בדיקה לפי הכלל החדש (ספירות בלבד), הסרת סימונים שכבר לא מתאימים (עם אישור), וביטול.
 * לא ממזג, לא מוחק, ולא נוגע בזוגות שכבר סומנו "לא כפול".
 */
export function DupRecheck({ busy, run }: { busy: string; run: (what: string, fn: () => Promise<void>) => Promise<void> }) {
  const { toast, refreshAll } = useStore();
  const [c, setC] = useState<Check | null>(null);
  const check = () => run("dup-check", async () => setC(await gcalCall<Check>("dup_recheck")));
  return (
    <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--line2)" }} data-testid="dup-recheck">
      <b>🧹 בדיקת &quot;אולי כפול&quot;</b>
      <p className="muted" style={{ fontSize: 13 }}>
        לידים מסומנים &quot;⚠️ אולי כפול&quot; רק כשזה באמת נראה כמו אותה חתונה: אותו טלפון עם שם אחר, אותו מייל, אותו תאריך חתונה, או שם משפחה משותף. שם פרטי משותף לבד (גם של הכלה וגם של החתן) כבר לא נחשב. הבדיקה רק סופרת. שום ליד לא מתאחד ולא נמחק.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn sm" disabled={!!busy} onClick={check}>
          {busy === "dup-check" ? "בודק…" : "🧹 בדיקה"}
        </button>
        {c && c.leads_changed > 0 && (
          <button
            className="btn sm pri"
            disabled={!!busy}
            onClick={async () => {
              if (!(await askConfirm({ title: `להסיר את הסימון "אולי כפול" מ-${c.leads_changed} לידים?`, body: "הם כבר לא נראים כפולים לפי הכלל החדש. שום ליד לא מתאחד ולא נמחק, ואפשר לבטל אחר כך.", verb: "הסרת הסימון", danger: false }))) return;
              run("dup-confirm", async () => {
                await gcalCall("dup_recheck", { confirm: true });
                toast(`הסימון הוסר מ-${c.leads_changed} לידים ✓`);
                await refreshAll();
                setC(await gcalCall<Check>("dup_recheck"));
              });
            }}
          >
            הסרת הסימון מ-{c.leads_changed} לידים
          </button>
        )}
        {c?.undo && (
          <button
            className="btn sm"
            disabled={!!busy}
            onClick={async () => {
              if (!(await askConfirm({ title: "להחזיר את הסימונים כמו שהיו?", body: `${c.undo!.n} לידים יחזרו להיות מסומנים "אולי כפול".`, verb: "החזרה", danger: false }))) return;
              run("dup-undo", async () => {
                const r = await gcalCall<{ restored: number }>("dup_recheck", { undo: true });
                toast(`הסימונים הוחזרו ל-${r.restored} לידים ✓`);
                await refreshAll();
                setC(await gcalCall<Check>("dup_recheck"));
              });
            }}
          >
            ↺ ביטול הניקוי
          </button>
        )}
      </div>
      {c && (
        <ul className="muted" style={{ fontSize: 13.5, margin: "8px 0 0", paddingInlineStart: 18 }} data-testid="dup-recheck-result">
          <li>מסומנים היום: {c.flagged_leads} לידים</li>
          <li>נשארים מסומנים לפי הכלל החדש: {c.flagged_after} לידים</li>
          <li>{c.leads_changed ? `הסימון יורד מ-${c.leads_changed} לידים` : "אין סימונים להסיר ✓"}</li>
          {c.fresh > 0 && <li>עוד {c.fresh} זוגות נראים כמו אותה חתונה ולא מסומנים (לא מסמנים אותם אוטומטית)</li>}
          {c.fresh_if_date_alone > 0 && <li>לידיעה: {c.fresh_if_date_alone} זוגות נוספים חולקים רק תאריך חתונה (בלי שום דמיון בשם). הם לא מסומנים</li>}
          {c.undo && <li>ניקוי אחרון: {relDay(c.undo.at)}{c.undo.by ? `, ע״י ${c.undo.by}` : ""} ({c.undo.n} לידים). אפשר לבטל</li>}
        </ul>
      )}
    </div>
  );
}
