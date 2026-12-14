"use client";
/**
 * גאנט האירוע בטאב "הכנה" (אפיון ג, במקום צ'קליסט ההכנה). קריאה בלבד: עורכים רק בשיטס (החלטת אלמוג, 14.12).
 * המקור: לשונית "גאנט" בתיק האירוע (event_file_url). השרת קורא כל חצי שעה; "🔄 רענן" קורא עכשיו.
 * סטטוס בצבע, תאריך יעד, משימות באיחור באדום, "זוג" למשימות "ע"י הזוג". בלי קישור: "אין גאנט מקושר".
 */
import { useState } from "react";
import { useStore } from "@/lib/store";
import { onServer } from "@/lib/repo";
import { shortDate, todayYmd } from "@/lib/format";
import { ganttProgress, parseGanttData, type GanttData, type GanttStatus } from "../../supabase/functions/_shared/gantt";
import { gcalCall } from "./Gcal";
import type { EventPlan, Lead } from "@/lib/types";

export const GANTT_STATUS: Record<GanttStatus, { label: string; cls: string }> = {
  done: { label: "הושלמה", cls: "gs-done" },
  doing: { label: "בעבודה", cls: "gs-doing" },
  todo: { label: "לא התחילה", cls: "gs-todo" },
  na: { label: "לא רלוונטי", cls: "gs-na" },
};

const when = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  const t = d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jerusalem" });
  const day = d.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  return day === todayYmd() ? `היום ${t}` : `${shortDate(day)} ${t}`;
};

/** סיכום לכותרת החלק: "גאנט 40% · 2/5 · 1 באיחור" */
export function ganttSummary(plan?: Pick<EventPlan, "gantt">, lead?: Pick<Lead, "event_file_url">): string {
  const g = parseGanttData(plan?.gantt);
  if (!g?.items.length) return lead?.event_file_url ? "עוד לא נקרא מהשיטס" : "אין גאנט מקושר";
  const p = ganttProgress(g.items, todayYmd());
  return `${p.pct}% · ${p.done}/${p.total}${p.late ? ` · ${p.late} באיחור` : ""}`;
}

export function GanttCard({ l, plan }: { l: Lead; plan?: EventPlan }) {
  const { toast, refreshCard, updateLead } = useStore();
  const [data, setData] = useState<GanttData | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const g = data ?? parseGanttData(plan?.gantt);
  const today = todayYmd();
  const p = g ? ganttProgress(g.items, today) : null;

  const refresh = async () => {
    if (!onServer()) return toast("בגרסת ההדגמה אין חיבור לשיטס");
    setBusy(true);
    try {
      const r = await gcalCall<{ ok?: boolean; gantt?: GanttData; error?: string }>("gantt_refresh", { id: l.id });
      if (r.error) toast(r.error);
      else if (r.gantt) {
        setData(r.gantt);
        toast(r.gantt.error ? r.gantt.error : "הגאנט עודכן מהשיטס");
        refreshCard?.(l.id);
      }
    } catch {
      toast("לא הצלחנו לרענן כרגע. נסו שוב בעוד רגע");
    } finally {
      setBusy(false);
    }
  };

  if (!l.event_file_url)
    return (
      <div className="gantt-empty" data-testid="gantt-empty">
        <p>
          <b>אין גאנט מקושר.</b> מדביקים כאן את הקישור לתיק האירוע בשיטס, והגאנט שבו (לשונית &quot;גאנט&quot;) יופיע כאן. העריכה עצמה נשארת בשיטס.
        </p>
        <div className="row" style={{ gap: 8 }}>
          <input className="search" dir="ltr" placeholder="https://docs.google.com/spreadsheets/d/…" value={link} onChange={(e) => setLink(e.target.value)} aria-label="קישור לתיק האירוע" />
          <button
            className="btn pri"
            disabled={!/^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(link.trim())}
            onClick={async () => {
              await updateLead(l, { event_file_url: link.trim() });
              setLink("");
              toast("הקישור נשמר. הגאנט ייקרא מהשיטס");
              if (onServer()) refresh();
            }}
          >
            שמירה
          </button>
        </div>
      </div>
    );

  return (
    <div className="gantt" data-testid="gantt">
      <div className="row gantt-bar">
        <span className="muted">
          {g?.at ? `עודכן מהשיטס: ${when(g.at)}` : "עוד לא נקרא מהשיטס"}
          {p ? ` · ${p.pct}% (${p.done}/${p.total})` : ""}
          {p?.late ? <b className="gantt-late-n"> · {p.late} באיחור</b> : null}
        </span>
        <span className="row ml" style={{ gap: 6 }}>
          <button className="btn sm" onClick={refresh} disabled={busy} data-testid="gantt-refresh">
            {busy ? "מרענן…" : "🔄 רענן"}
          </button>
          <a className="btn sm" href={l.event_file_url} target="_blank" rel="noopener noreferrer">
            פתח בשיטס ↗
          </a>
        </span>
      </div>
      {g?.error && <p className="gantt-err" role="status">⚠️ {g.error}</p>}
      {g && g.items.length > 0 ? (
        <div className="gantt-list" role="table" aria-label="גאנט האירוע">
          <div className="gantt-row gantt-head" role="row">
            <span role="columnheader">משימה</span>
            <span role="columnheader">סטטוס</span>
            <span role="columnheader">תאריך יעד</span>
            <span role="columnheader">הערות</span>
          </div>
          {g.items.map((it, i) => {
            const late = it.status !== "done" && it.status !== "na" && !!it.due && it.due < today;
            const st = GANTT_STATUS[it.status];
            return (
              <div key={i} className={"gantt-row" + (it.status === "na" ? " na" : "") + (late ? " late" : "")} role="row">
                <span className="gantt-title" role="cell">
                  {it.title}
                  {it.couple && <span className="tag t-gray gantt-couple" title='מסומן "ע"י הזוג" בשיטס'>זוג</span>}
                </span>
                <span role="cell">
                  <span className={"gantt-st " + st.cls}>{st.label}</span>
                </span>
                <span role="cell" className={late ? "gantt-due late" : "gantt-due"}>
                  {it.due ? `${late ? "⏰ " : ""}${shortDate(it.due)}` : "—"}
                </span>
                <span role="cell" className="gantt-note">
                  {it.note ?? ""}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        !g?.error && <p className="muted">עוד אין משימות. הגאנט ייקרא מהשיטס בדקות הקרובות, או לוחצים &quot;🔄 רענן&quot;.</p>
      )}
      <p className="muted gantt-ro">🔒 קריאה בלבד: עורכים בשיטס, והשינוי מופיע כאן אחרי רענון.</p>
    </div>
  );
}
