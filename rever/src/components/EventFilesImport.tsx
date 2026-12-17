"use client";
import { useEffect, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useStore } from "@/lib/store";
import { relDay } from "@/lib/format";
import { gcalCall } from "./Gcal";

/** מצב הייבוא מהשרת (rever-gcal/eventImport.ts). ספירות בלבד: בלי שמות ובלי מזהי קבצים */
export interface EventsImportStatus {
  running: Progress | null;
  last: (Progress & { done?: boolean; at?: string; undone?: string; restored?: number; kept_edited?: number; leads?: number }) | null;
  batch: string | null;
}
interface Totals {
  files_total: number; read: number; matched: number; created: number; past: number; partial: number; already: number;
  errors: Record<string, number>; exception_types: Record<string, number>;
  money: number; suppliers: number; tasks: number; tasks_template: number; guests: number; contacts: number; suspects: number;
  skipped: Record<string, number>; written: Record<string, number> | null;
}
interface Progress { mode: "dry" | "write"; refill?: "suppliers"; batch: string | null; pos: number; total: number; totals: Totals; done?: boolean }

const ERR: Record<string, string> = { no_access: "אין גישה לקובץ", not_found: "הקובץ לא נמצא", rate_limited: "עומס בגוגל (ננסה שוב)", parse: "לא הצלחנו לקרוא", other: "שגיאה אחרת" };

function Counts({ t, mode }: { t: Totals; mode: "dry" | "write" }) {
  const errs = Object.entries(t.errors ?? {}).filter(([, v]) => v > 0);
  const ex = Object.entries(t.exception_types ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const row = (label: string, v: number | string) => (
    <div className="field" key={label}>
      <span>{label}</span>
      <b>{v}</b>
    </div>
  );
  return (
    <div style={{ fontSize: 13.5 }}>
      {row("קבצים", `${t.read} נקראו מתוך ${t.files_total}${t.already ? ` · ${t.already} כבר יובאו` : ""}`)}
      {row("מקושרים לליד / כרטיסים חדשים", `${t.matched} / ${t.created}${t.suspects ? ` · ${t.suspects} "⚠️ אולי כפול"` : ""}`)}
      {row("אירועים שעברו (ל\"📁 עברו\")", t.past)}
      {row("תבנית ישנה (ייבוא חלקי, לבדיקה)", t.partial)}
      {row(mode === "dry" ? "ייכנסו" : "נמצאו", `${t.suppliers} ספקים · ${t.money} שורות כסף · ${t.tasks} משימות (${t.tasks_template} מהתבנית) · ${t.guests} מוזמנים · ${t.contacts} אנשי קשר`)}
      {t.written && row("נכתב בפועל", `${t.written.leads ?? 0} כרטיסים · ${t.written.suppliers ?? 0} ספקים · ${t.written.money ?? 0} שורות כסף · ${t.written.tasks ?? 0} משימות · ${t.written.guests ?? 0} מוזמנים · ${t.written.contacts ?? 0} אנשי קשר`)}
      {errs.length > 0 && row("שגיאות", errs.map(([k, v]) => `${ERR[k] ?? k}: ${v}`).join(" · "))}
      {ex.length > 0 && (
        <details style={{ marginTop: 4 }}>
          <summary className="muted">חריגים לפי סוג ({ex.reduce((s, [, v]) => s + v, 0)})</summary>
          <ul style={{ margin: "4px 18px 0", fontSize: 12.5 }}>
            {ex.map(([k, v]) => (
              <li key={k}>
                {k}: {v}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * הגדרות → Google: ייבוא "תיק אירוע" מהחשבון של רבר (קריאה בלבד). בדיקה = ספירות בלבד; ייבוא אמיתי רק עם אישור;
 * כל לחיצה מריצה חבילות עד הסוף (וה-cron ממשיך אם סוגרים את הדף); "ביטול הייבוא" מחזיר הכל.
 */
export function EventFilesImport({ s, busy, run }: { s: EventsImportStatus; busy: string; run(what: string, fn: () => Promise<void>): Promise<void> }) {
  const { toast, refreshAll } = useStore();
  const [live, setLive] = useState<Progress | null>(null);
  // הגיעו מ"ייבוא מהתיק" בכרטיס אירוע ריק / מרשימת האירועים
  useEffect(() => {
    if (location.hash === "#events-import") document.getElementById("events-import")?.scrollIntoView({ block: "start" });
  }, []);
  const go = (what: string, payload: Record<string, unknown>) =>
    run(what, async () => {
      let r = await gcalCall<Progress & { ok: boolean }>("gcal_events_import", payload);
      setLive(r);
      for (let i = 0; i < 60 && !r.done; i++) {
        r = await gcalCall<Progress & { ok: boolean }>("gcal_events_import", { dry: payload.dry, confirm: payload.confirm, ...(payload.refill ? { refill: payload.refill } : {}) });
        setLive(r);
      }
      setLive(null);
      if (r.mode === "write") await refreshAll();
    });
  const cur = live ?? s.running;
  const last = s.last;
  return (
    <div id="events-import" style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--line2)", scrollMarginTop: 16 }}>
      <b>📁 ייבוא תיקי האירוע</b>
      <p className="muted" style={{ fontSize: 13 }}>
        קורא (בלי לשנות) את קבצי &quot;תיק אירוע&quot; שהקישור שלהם בעמודה &quot;לינק לתיק אירוע&quot;, ומכניס לכרטיס: ספקים ושורות כסף (העלות והרווח רק במצב מנהל), הגאנט כמשימות, מוזמנים ואנשי קשר. הכל מוסתר מהזוג. ממלא רק מה שריק, ולא מכפיל בהרצה חוזרת.
      </p>
      {cur && (
        <div className="banner" style={{ marginBottom: 8 }} role="status">
          {cur.refill ? "🧩 השלמת ספקים · " : ""}
          {cur.mode === "dry" ? "🔍 בדיקה" : "⬇️ ייבוא"}: {cur.pos} מתוך {cur.total} קבצים{!live && " · ממשיך לבד כל 5 דקות"}
        </div>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn sm" disabled={!!busy || cur?.mode === "write"} onClick={() => go("ev-dry", { restart: true })}>
          🔍 בדיקה (ספירות בלבד)
        </button>
        <button
          className="btn sm pri"
          disabled={!!busy}
          onClick={async () => {
            if (!(await askConfirm(cur?.mode === "write" ? { title: "להמשיך את הייבוא?", verb: "המשך", danger: false } : { title: "לייבא את תיקי האירוע למערכת?", body: "אפשר לבטל את כל הייבוא אחר כך.", verb: "ייבוא", danger: false }))) return;
            go("ev-write", { dry: false, confirm: true, restart: cur?.mode !== "write" });
          }}
        >
          {cur?.mode === "write" ? "⬇️ המשך הייבוא" : "⬇️ ייבוא"}
        </button>
        {cur && (
          <button className="btn sm" disabled={!!busy} onClick={() => run("ev-cancel", async () => void (await gcalCall("gcal_events_import", { cancel: true })))}>
            עצירה
          </button>
        )}
        {s.batch && (
          <span className="muted" style={{ fontSize: 12.5 }} title="הכפתור מחק גם כרטיסים שנערכו מאז ואלפי משימות. שינוי בייבוא: דרך אלמוג">
            🔒 ביטול הייבוא כבוי (16.12)
          </span>
        )}
      </div>
      {/* 17.12 (סעיף 49): תיקים שיובאו לפני שקראנו את לשונית "ספקים". קוראים שוב רק אותם, וכותבים רק ספקים לאירוע בלי ספקים */}
      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }} data-testid="refill-suppliers">
        <span className="muted" style={{ fontSize: 13 }}>🧩 השלמת ספקים לאירועים שיובאו בלי ספקים:</span>
        <button className="btn sm" disabled={!!busy || cur?.mode === "write"} onClick={() => go("ev-refill-dry", { refill: "suppliers", restart: true })}>
          🔍 בדיקה
        </button>
        <button
          className="btn sm"
          disabled={!!busy || (!!cur && !cur.refill)}
          onClick={async () => {
            if (!(await askConfirm({ title: "להשלים ספקים מהתיקים?", body: "נכנסים רק ספקים, ורק לאירוע שאין בו אף ספק. שום שדה אחר לא משתנה. הכל מוסתר מהזוג.", verb: "השלמה", danger: false }))) return;
            go("ev-refill", { refill: "suppliers", dry: false, confirm: true, restart: true });
          }}
        >
          🧩 השלמה
        </button>
      </div>
      {cur && <Counts t={cur.totals} mode={cur.mode} />}
      {!cur && last?.totals && (
        <div style={{ marginTop: 8 }}>
          <div className="muted" style={{ fontSize: 12.5 }}>
            {last.mode === "dry" ? "בדיקה אחרונה" : "ייבוא אחרון"}
            {last.at ? ` · ${relDay(last.at)}` : ""}
          </div>
          <Counts t={last.totals} mode={last.mode} />
        </div>
      )}
      {!cur && last?.undone && <div className="muted" style={{ fontSize: 13, marginTop: 8 }}>הייבוא האחרון בוטל{last.at ? ` (${relDay(last.at)})` : ""}.</div>}
    </div>
  );
}
