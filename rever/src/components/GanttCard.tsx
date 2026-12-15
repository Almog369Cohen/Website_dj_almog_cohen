"use client";
/**
 * "📊 גאנט האירוע" (אלמוג, 15.12): הגאנט של האירוע, נערך ברבר כמו הגיליון בשיטס. לא משימות צוות (אלה חלק נפרד).
 * עמודות כמו בלשונית "גאנט": משימה · סטטוס (4 ערכים בצבעים: לא התחילה / בעבודה / הושלמה / לא רלוונטי) · תאריך יעד · ע״י · לזוג · הערות.
 * כל תא נערך במקום: Enter שומר, Esc מבטל. חצים בין התאים (ימין / שמאל בין עמודות, למעלה / למטה בין שורות), Tab כרגיל.
 * הוספת שורה (Enter מוסיף והמיקוד נשאר), כותרת קבוצה, ↑ / ↓, מחיקה עם "ביטול" ושחזור. כל שינוי נשמר מיד (עדכון חי) ונרשם בהיסטוריה.
 * טלפון: כרטיס לכל שורה. מחשב / אייפד: טבלה. יעדי מגע 44px, בלי גלילה לרוחב.
 * השיטס (תיק האירוע / קובץ גנט מהדרייב) הוא מקור משני: הסנכרון מוסיף שורות חדשות וממלא מה שלא נערך כאן (_shared/ganttRows.ts). לא כותבים לגוגל.
 * "📊 יצירת גאנט ידני": מהגאנט הקבוע של רבר (הגדרות ← תבנית משימות לאירוע), העתקה מאירוע אחר, או ריק. תאריכים יחסית לתאריך האירוע.
 * קישור שבור / אין לשונית "גאנט": הודעה ברורה + הדבקת קישור נכון + גאנט ידני.
 */
import { useEffect, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { onServer } from "@/lib/repo";
import { shortDate, todayYmd, uid } from "@/lib/format";
import { parseTaskTemplate } from "@/lib/taskTemplate";
import { ganttErrorKind, parseGanttData, type GanttData, type GanttStatus } from "../../supabase/functions/_shared/gantt";
import { PILL, cleanRow, copyRows, eventRows, ganttNorm, offsetLabel, rowDue, rowLate, rowsFromTemplate, rowsJson, rowsProgress, type GanttRow } from "../../supabase/functions/_shared/ganttRows";
import { parseDriveFiles } from "../../supabase/functions/_shared/driveFiles";
import { gcalCall } from "./Gcal";
import { RowMenu } from "./RowMenu";
import { CommitArea, CommitInput, Modal, FieldLabel } from "./ui";
import type { EventPlan, Lead } from "@/lib/types";
import type { PlanView } from "@/lib/events";

export const GANTT_STATUS: Record<GanttStatus, { label: string; cls: string }> = {
  done: { label: "הושלמה", cls: "gs-done" },
  doing: { label: "בעבודה", cls: "gs-doing" },
  todo: { label: "לא התחילה", cls: "gs-todo" },
  na: { label: "לא רלוונטי", cls: "gs-na" },
  none: { label: "—", cls: "gs-none" },
};

/** קובץ הגנט מהדרייב (drive_files, kind gantt): הראשון */
export const driveGanttUrl = (plan?: Pick<EventPlan, "drive_files">) => parseDriveFiles(plan?.drive_files).find((f) => f.kind === "gantt")?.url;
const SHEET_RE = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{10,}/;

const when = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  const t = d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jerusalem" });
  const day = d.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  return day === todayYmd() ? `היום ${t}` : `${shortDate(day)} ${t}`;
};

/** סיכום לכותרת החלק: "40% · 2/5 · 1 באיחור" */
export function ganttSummary(plan?: Pick<EventPlan, "id" | "gantt" | "gantt_rows" | "drive_files">, lead?: Pick<Lead, "id" | "event_file_url" | "event_date">): string {
  const { rows } = eventRows(plan, lead?.id ?? "");
  const live = rows.filter((r) => !r.deleted_at && r.kind !== "section");
  const err = ganttErrorKind(parseGanttData(plan?.gantt));
  if (!live.length) return err === "not_found" ? "⚠️ תיק האירוע לא נמצא" : lead?.event_file_url || driveGanttUrl(plan) ? "עוד לא נקרא מהשיטס" : "עוד אין גאנט";
  const p = rowsProgress(live, lead?.event_date, todayYmd());
  return `${p.total ? `${p.pct}% · ${p.done}/${p.total}` : `${live.length} משימות (בלי סטטוס)`}${p.late ? ` · ${p.late} באיחור` : ""}`;
}

const cut = (s: string) => (s.length > 40 ? s.slice(0, 39) + "…" : s);
type Col = "title" | "status" | "due" | "who" | "couple" | "note";
const COLS: Col[] = ["title", "status", "due", "who", "couple", "note"];
const COL_LABEL: Record<Col, string> = { title: "משימה", status: "סטטוס", due: "תאריך יעד", who: "ע״י", couple: "מי רואה", note: "הערות" };

export function GanttCard({ l, plan, savePlan, fresh }: { l: Lead; plan?: EventPlan; savePlan: (p: Partial<EventPlan>) => void | Promise<void>; fresh: () => PlanView }) {
  const { toast, refreshCard, allDb, db, me, log, settings } = useStore();
  const [data, setData] = useState<GanttData | null>(null);
  const [busy, setBusy] = useState(false);
  const [editCell, setEditCell] = useState<{ id: string; col: Col } | null>(null);
  const [statusFor, setStatusFor] = useState<string | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [manual, setManual] = useState(false);
  const [focusAfter, setFocusAfter] = useState<{ id: string; col: Col } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const who = me?.name || "מישהו";
  const note = (text: string) => void log(l.id, "note", `📊 ${who}: ${text}`);

  const saved = parseGanttData(plan?.gantt);
  const g = data && (!saved || (saved.at ?? "") < data.at) ? data : saved;
  const { rows: all } = eventRows(plan, l.id);
  const rows = all.filter((r) => !r.deleted_at);
  const deleted = all.filter((r) => r.deleted_at);
  const today = todayYmd();
  const ev = l.event_date;
  const p = rowsProgress(rows, ev, today);
  const kind = ganttErrorKind(g);
  const driveUrl = driveGanttUrl(plan);
  const linked = !!(l.event_file_url || driveUrl);
  const missing = kind === "not_found" || kind === "no_access";
  const openUrl = g?.url || l.event_file_url || driveUrl;

  useEffect(() => {
    if (!focusAfter) return;
    const el = grid.current?.querySelector<HTMLElement>(`[data-cell="${focusAfter.id}:${focusAfter.col}"]`);
    el?.focus();
    setFocusAfter(null);
  }, [focusAfter, plan?.gantt_rows]);

  /** הרשימה העדכנית (גם אחרי שמירה מהירה קודמת) */
  const latest = () => eventRows(fresh().plan, l.id).rows;
  const commit = async (next: GanttRow[], text: string) => {
    await savePlan({ gantt_rows: rowsJson(next) });
    note(text);
  };
  const setRow = async (id: string, patch: Partial<GanttRow>, text: string) => {
    const next = latest().map((r) => (r.id === id ? cleanRow({ ...r, ...patch }) ?? r : r));
    await commit(next, text);
  };
  const title = (r: GanttRow) => r.title || "(בלי שם)";

  const refresh = async () => {
    if (!onServer()) return toast("בגרסת ההדגמה אין חיבור לשיטס");
    setBusy(true);
    try {
      const r = await gcalCall<{ ok?: boolean; gantt?: GanttData; error?: string }>("gantt_refresh", { id: l.id });
      if (r.error) toast(r.error);
      else if (r.gantt) {
        setData(r.gantt);
        toast(r.gantt.error ? r.gantt.error : "נקרא מהשיטס: שורות חדשות נוספו, ומה שנערך כאן לא השתנה");
        refreshCard?.(l.id);
      }
    } catch {
      toast("לא הצלחנו לקרוא מהשיטס כרגע. נסו שוב בעוד רגע");
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (r: GanttRow, st: GanttStatus) => {
    setStatusFor(null);
    if (st === r.status) return;
    await setRow(r.id, { status: st }, `סטטוס "${title(r)}": ${GANTT_STATUS[r.status].label} ← ${GANTT_STATUS[st].label}`);
    setFocusAfter({ id: r.id, col: "status" });
  };
  const move = async (r: GanttRow, dir: -1 | 1) => {
    const list = latest();
    const live = list.filter((x) => !x.deleted_at);
    const i = live.findIndex((x) => x.id === r.id), j = i + dir;
    if (i < 0 || j < 0 || j >= live.length) return;
    const a = list.indexOf(live[i]), b = list.indexOf(live[j]);
    [list[a], list[b]] = [list[b], list[a]];
    await commit(list, `הזיז/ה ${dir < 0 ? "למעלה" : "למטה"}: "${title(r)}"`);
    setFocusAfter({ id: r.id, col: "title" });
  };
  const insertAt = async (after: GanttRow | null, row: GanttRow, text: string) => {
    const list = latest();
    const at = after ? list.findIndex((x) => x.id === after.id) + 1 : list.length;
    list.splice(at, 0, row);
    await commit(list, text);
  };
  const remove = async (r: GanttRow) => {
    await setRow(r.id, { deleted_at: new Date().toISOString() }, `מחק/ה שורה: "${title(r)}"`);
    toast(`🗑 נמחקה: ${cut(title(r))}`, { ms: 6000, undo: () => void setRow(r.id, { deleted_at: undefined }, `ביטל/ה מחיקה: "${title(r)}"`) });
  };

  /** חצים בין התאים (RTL: ימינה = העמודה הקודמת), Enter / רווח פותחים את התא */
  const onGridKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const cell = t.closest<HTMLElement>("[data-cell]");
    if (!cell || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
    const [id, col] = cell.dataset.cell!.split(":") as [string, Col];
    const ids = rows.map((r) => r.id);
    const ri = ids.indexOf(id), ci = COLS.indexOf(col);
    let nr = ri, nc = ci;
    if (e.key === "ArrowDown") nr++;
    else if (e.key === "ArrowUp") nr--;
    else if (e.key === "ArrowLeft") nc++;
    else if (e.key === "ArrowRight") nc--;
    else return;
    e.preventDefault();
    for (let guard = 0; guard < 8; guard++) {
      if (nr < 0 || nr >= ids.length || nc < 0 || nc >= COLS.length) return;
      const el = grid.current?.querySelector<HTMLElement>(`[data-cell="${ids[nr]}:${COLS[nc]}"]`);
      if (el) return void el.focus();
      if (e.key === "ArrowLeft") nc++;
      else if (e.key === "ArrowRight") nc--;
      else return;
    }
  };

  const cellBtn = (r: GanttRow, col: Col, content: React.ReactNode, label: string, cls = "") => (
    <button type="button" className={"gt-cell " + cls} data-cell={`${r.id}:${col}`} aria-label={label} data-testid={cls.includes("gt-duetext") ? "gantt-duetext" : undefined} onClick={() => setEditCell({ id: r.id, col })}>
      {content}
    </button>
  );

  const rowView = (r: GanttRow, i: number) => {
    const editing = (c: Col) => editCell?.id === r.id && editCell.col === c;
    const end = (c: Col) => {
      setEditCell(null);
      setFocusAfter({ id: r.id, col: c });
    };
    const menu = (
      <RowMenu label={`פעולות: ${title(r)}`} testId="gantt-more">
        {i > 0 && (
          <button type="button" role="menuitem" className="rowm-i" onClick={() => void move(r, -1)}>
            ↑ למעלה
          </button>
        )}
        {i < rows.length - 1 && (
          <button type="button" role="menuitem" className="rowm-i" onClick={() => void move(r, 1)}>
            ↓ למטה
          </button>
        )}
        <button type="button" role="menuitem" className="rowm-i" data-testid="gantt-add-below" onClick={async () => {
          const nr = cleanRow({ id: "gr_" + uid(), title: "", status: "todo" })!;
          await insertAt(r, nr, `הוסיף/ה שורה מתחת ל"${title(r)}"`);
          setEditCell({ id: nr.id, col: "title" });
        }}>
          ＋ שורה מתחת
        </button>
        <button type="button" role="menuitem" className="rowm-i" onClick={async () => {
          const list = latest();
          const at = list.findIndex((x) => x.id === r.id);
          const nr = cleanRow({ id: "gr_" + uid(), kind: "section", title: "", status: "none" })!;
          list.splice(Math.max(0, at), 0, nr);
          await commit(list, `הוסיף/ה כותרת מעל "${title(r)}"`);
          setEditCell({ id: nr.id, col: "title" });
        }}>
          🏷️ כותרת קבוצה מעל
        </button>
        <button type="button" role="menuitem" className="rowm-i danger" data-testid="gantt-delete" onClick={() => void remove(r)}>
          🗑 מחיקה
        </button>
      </RowMenu>
    );
    if (r.kind === "section") {
      return (
        <div key={r.id} className="gt-row gt-sec" role="row" data-row={r.id} data-testid="gantt-section">
          <div className="gt-c gt-title" role="cell">
            {editing("title") ? (
              <TextEdit value={r.title} label="כותרת הקבוצה" live={`event_plans:${l.id}:gantt:${r.id}:title`} onDone={async (v) => (v !== null && v !== r.title && (await setRow(r.id, { title: v }, `כותרת: "${r.title}" ← "${v}"`)), end("title"))} />
            ) : (
              cellBtn(r, "title", <b>{r.title || "כותרת חדשה"}</b>, `כותרת קבוצה: ${r.title || "ריקה"}. לעריכה`)
            )}
          </div>
          <div className="gt-c gt-menu" role="cell">{menu}</div>
        </div>
      );
    }
    const due = rowDue(r, ev);
    const late = rowLate(r, ev, today);
    const st = GANTT_STATUS[r.status];
    return (
      <div key={r.id} className={"gt-row s-" + r.status + (late ? " late" : "")} role="row" data-row={r.id} data-testid="gantt-row">
        <div className="gt-c gt-title" role="cell">
          {editing("title") ? (
            <TextEdit value={r.title} label="שם המשימה" live={`event_plans:${l.id}:gantt:${r.id}:title`} onDone={async (v) => (v !== null && v !== r.title && (await setRow(r.id, { title: v }, r.title ? `שינה/תה שם: "${r.title}" ← "${v}"` : `הוסיף/ה שורה: "${v}"`)), end("title"))} />
          ) : (
            cellBtn(r, "title", r.title || <span className="muted">(בלי שם)</span>, `משימה: ${r.title || "בלי שם"}. לעריכה`, "gt-tt")
          )}
          {r.key && <span className="gt-src" title="שורה מהגאנט בשיטס. מה שנערך כאן גובר על השיטס">📊 מהשיטס</span>}
        </div>
        <div className="gt-c gt-status" role="cell">
          <button type="button" className={"gt-cell gantt-pill " + st.cls} data-cell={`${r.id}:status`} aria-haspopup="menu" aria-expanded={statusFor === r.id} aria-label={`סטטוס: ${st.label === "—" ? "בלי סטטוס" : st.label}. לשינוי`} data-testid="gantt-pill" onClick={() => setStatusFor(statusFor === r.id ? null : r.id)}>
            {st.label === "—" ? "בלי סטטוס" : st.label} <span aria-hidden="true">▾</span>
          </button>
          {statusFor === r.id && <StatusMenu cur={r.status} onPick={(s) => void setStatus(r, s)} onClose={() => (setStatusFor(null), setFocusAfter({ id: r.id, col: "status" }))} />}
        </div>
        <div className="gt-c gt-due" role="cell">
          {editing("due") ? (
            <TextEdit
              value={due ?? ""}
              label="תאריך יעד"
              type="date"
              live={`event_plans:${l.id}:gantt:${r.id}:due`}
              onDone={async (v) => {
                if (v !== null && v !== (due ?? "")) await setRow(r.id, { due: v || undefined, offset: undefined, dueText: v ? undefined : r.dueText }, `תאריך יעד "${title(r)}": ${v ? shortDate(v) : "בלי"}`);
                end("due");
              }}
            />
          ) : (
            cellBtn(
              r,
              "due",
              <>
                {due ? `${late ? "⏰ " : "📅 "}${shortDate(due)}` : r.dueText || "📅 —"}
                {typeof r.offset === "number" && !r.due && <small className="gt-off">{offsetLabel(r.offset)}{!ev ? " (אין תאריך אירוע)" : ""}</small>}
              </>,
              `תאריך יעד: ${due ? shortDate(due) : r.dueText || "אין"}${late ? ", באיחור" : ""}. לעריכה`,
              (late ? "late" : "") + (!due && r.dueText ? " gt-duetext" : ""),
            )
          )}
        </div>
        <div className="gt-c gt-who" role="cell">
          {editing("who") ? (
            <TextEdit value={r.who ?? ""} label="ע״י" live={`event_plans:${l.id}:gantt:${r.id}:who`} list="gantt-who-list" max={60} onDone={async (v) => (v !== null && v !== (r.who ?? "") && (await setRow(r.id, { who: v || undefined }, `ע״י "${title(r)}": ${v || "ריק"}`)), end("who"))} />
          ) : (
            cellBtn(r, "who", r.who ? `👤 ${r.who}` : <span className="muted">👤 —</span>, `ע״י: ${r.who || "ריק"}. לעריכה`)
          )}
        </div>
        <div className="gt-c gt-couple" role="cell">
          <button
            type="button"
            className={"gt-cell gantt-tocpl" + (r.couple ? " on gantt-couple" : "")}
            data-cell={`${r.id}:couple`}
            aria-pressed={!!r.couple}
            aria-label={`מי רואה: ${r.couple ? "הזוג רואה את השורה" : "רק הצוות"}. נגיעה מחליפה`}
            title={r.couple ? "הזוג רואה את השורה (שם, סטטוס ותאריך). נגיעה מסתירה" : "רק הצוות רואה. נגיעה מציגה לזוג (שם, סטטוס ותאריך)"}
            data-testid="gantt-couple-toggle"
            onClick={async () => {
              await setRow(r.id, { couple: !r.couple || undefined }, r.couple ? `הסתיר/ה מהזוג: "${title(r)}"` : `הציג/ה לזוג: "${title(r)}"`);
              toast(r.couple ? "🔒 השורה הוסתרה מהזוג" : "👥 הזוג יראה את השורה: שם, סטטוס ותאריך");
              setFocusAfter({ id: r.id, col: "couple" });
            }}
          >
            {r.couple ? "👥 הזוג רואה" : "🔒 רק צוות"}
          </button>
        </div>
        <div className="gt-c gt-note" role="cell">
          {editing("note") ? (
            <TextEdit value={r.note ?? ""} label="הערות" live={`event_plans:${l.id}:gantt:${r.id}:note`} multiline max={1000} onDone={async (v) => (v !== null && v !== (r.note ?? "") && (await setRow(r.id, { note: v || undefined }, `הערה "${title(r)}": ${cut(v || "נמחקה")}`)), end("note"))} />
          ) : (
            cellBtn(r, "note", r.note ? `📝 ${r.note}` : <span className="muted">📝 —</span>, `הערות: ${r.note || "אין"}. לעריכה`, "gt-nt")
          )}
        </div>
        <div className="gt-c gt-menu" role="cell">{menu}</div>
      </div>
    );
  };

  return (
    <div className="gantt" data-testid="gantt">
      <datalist id="gantt-who-list">
        {["ע״י הזוג", "הפקה", ...db.members.filter((m) => m.active).map((m) => m.name)].map((x) => (
          <option key={x} value={x} />
        ))}
      </datalist>
      <div className="row gantt-bar">
        <span className="muted" data-testid="gantt-progress">
          {p.total ? `${p.pct}% (${p.done}/${p.total})` : `${rows.filter((r) => r.kind !== "section").length} שורות`}
          {p.late ? <b className="gantt-late-n"> · {p.late} באיחור</b> : null}
          {linked && !missing ? ` · ${g?.at ? `נקרא מהשיטס: ${when(g.at)}` : "עוד לא נקרא מהשיטס"}${g?.src === "drive" ? " · מקובץ הגנט בדרייב" : ""}` : ""}
        </span>
        <span className="row ml" style={{ gap: 6 }}>
          {linked && (
            <button className="btn sm" onClick={refresh} disabled={busy} data-testid="gantt-refresh">
              {busy ? "קורא…" : "🔄 קריאה מהשיטס"}
            </button>
          )}
          {openUrl && !missing && (
            <a className="btn sm" href={openUrl} target="_blank" rel="noopener noreferrer">
              פתח בשיטס ↗
            </a>
          )}
          {rows.length > 0 && (
            <button className="btn sm" data-testid="gantt-manual-open" onClick={() => setManual(true)}>
              📊 יצירת גאנט ידני
            </button>
          )}
        </span>
      </div>

      {g?.error && linked && (
        <div className="gantt-err" role="status" data-testid="gantt-error" data-kind={kind}>
          <p className="gantt-err-msg">
            ⚠️ <b>{g.error}</b>
          </p>
          {kind === "not_found" && <p>הקישור ששמור באירוע מוביל לקובץ שלא קיים יותר. מדביקים כאן את הקישור הנכון, או בונים את הגאנט ברבר.</p>}
          {kind === "no_access" && <p>צריך לשתף את הקובץ עם החשבון של רבר, או להדביק קישור לקובץ אחר. אפשר גם לבנות את הגאנט ברבר.</p>}
          {kind === "no_tab" && <p>אפשר להוסיף בשיטס לשונית בשם &quot;גאנט&quot;, או לבנות את הגאנט כאן ברבר.</p>}
          {kind === "no_columns" && <p>אפשר לתקן את הכותרות בשיטס, או לבנות את הגאנט כאן ברבר.</p>}
          {missing && <LinkPaste l={l} onSaved={() => (onServer() ? refresh() : undefined)} label="הדבקת קישור לתיק האירוע הנכון" />}
          {kind !== "other" && !rows.length && (
            <button className="btn pri" data-testid="gantt-manual-err" onClick={() => setManual(true)}>
              📊 יצירת גאנט ידני
            </button>
          )}
          {missing && openUrl && (
            <p className="gantt-old">
              <a className="link" href={openUrl} target="_blank" rel="noopener noreferrer">
                הקישור השמור (לבדיקה) ↗
              </a>
            </p>
          )}
        </div>
      )}

      {rows.length === 0 && !(g?.error && linked && kind !== "other") && (
        <div className="gantt-start" data-testid="gantt-start">
          <p>עוד אין גאנט לאירוע. בונים אותו כאן, או מקשרים את הגאנט מהשיטס.</p>
          <button className="btn pri" data-testid="gantt-manual" onClick={() => setManual(true)}>
            📊 יצירת גאנט ידני
          </button>
        </div>
      )}

      {rows.length > 0 && (
        <div className="gt" role="table" aria-label="גאנט האירוע" ref={grid} onKeyDown={onGridKey} data-testid="gantt-table">
          <div className="gt-row gt-head" role="row">
            {COLS.map((c) => (
              <div key={c} role="columnheader" className={"gt-c gt-" + c}>
                {COL_LABEL[c]}
              </div>
            ))}
            <div role="columnheader" className="gt-c gt-menu">
              <span className="sr">פעולות</span>
            </div>
          </div>
          {rows.map((r, i) => rowView(r, i))}
        </div>
      )}
      <AddRow onAdd={async (t, sec) => {
        const nr = cleanRow({ id: "gr_" + uid(), title: t, status: sec ? "none" : "todo", ...(sec ? { kind: "section" } : {}) })!;
        await insertAt(null, nr, sec ? `הוסיף/ה כותרת: "${t}"` : `הוסיף/ה שורה: "${t}"`);
      }} />

      {deleted.length > 0 && (
        <div className="gantt-arch">
          <button type="button" className="link" aria-expanded={showDeleted} data-testid="gantt-deleted-toggle" onClick={() => setShowDeleted(!showDeleted)}>
            🗑 נמחקו ({deleted.length}) {showDeleted ? "▴" : "▾"}
          </button>
          {showDeleted &&
            deleted.map((r) => (
              <div key={r.id} className="gantt-row arch" data-testid="gantt-deleted-row">
                <span className="gantt-main">
                  <span className="gantt-title">{title(r)}</span>
                </span>
                <button type="button" className="btn sm" onClick={async () => (await setRow(r.id, { deleted_at: undefined }, `שחזר/ה שורה: "${title(r)}"`), toast("שוחזר ✓"))}>
                  ↩ שחזור
                </button>
              </div>
            ))}
        </div>
      )}
      <p className="muted tt-private" data-testid="tt-private">
        🔒 הזוג רואה רק שורות שמסומנות &quot;👥 לזוג&quot; (שם, סטטוס ותאריך), כשהחלק &quot;✅ המשימות שלנו&quot; פתוח בדף הזוג. כל השאר לצוות בלבד.
        {linked ? " השיטס רק מוסיף שורות חדשות וממלא מה שלא נערך כאן; מה שנערך או נמחק כאן לא נדרס ולא חוזר. רבר לא כותבת לשיטס." : ""}
      </p>
      {!linked && (
        <details className="gantt-empty" data-testid="gantt-empty">
          <summary>📎 לקשר גאנט מהשיטס (לא חובה)</summary>
          <p>מדביקים את הקישור לתיק האירוע בשיטס, והשורות בלשונית &quot;גאנט&quot; ייכנסו לכאן. לאירוע ישן עם קובץ גנט נפרד: מוסיפים אותו ב&quot;📁 קבצים מהדרייב&quot;. רבר לא כותבת לשיטס.</p>
          <LinkPaste l={l} onSaved={() => (onServer() ? refresh() : undefined)} label="קישור לתיק האירוע" />
        </details>
      )}
      {manual && (
        <ManualGantt
          l={l}
          rows={rows}
          onClose={() => setManual(false)}
          onCreate={async (made, how) => {
            const cur = latest();
            const have = new Set(cur.filter((r) => !r.deleted_at).map((r) => ganttNorm(r.title)));
            const add = made.filter((r) => r.kind === "section" || !have.has(ganttNorm(r.title)));
            await savePlan({ gantt_rows: rowsJson([...cur, ...add]) });
            note(`יצר/ה גאנט ידני (${how}): ${add.filter((r) => r.kind !== "section").length} שורות`);
            setManual(false);
            toast(add.length ? `📊 נוספו ${add.filter((r) => r.kind !== "section").length} שורות לגאנט` : "כל השורות כבר קיימות בגאנט");
          }}
          settingsTemplate={settings.task_template}
          others={allDb.leads.filter((x) => x.id !== l.id && x.status === "won")}
          plans={allDb.event_plans}
        />
      )}
    </div>
  );
}

/** תפריט הסטטוס: 4 ערכים בצבעים (כמו הרשימה הנפתחת בשיטס). חצים, Enter, Esc */
function StatusMenu({ cur, onPick, onClose }: { cur: GanttStatus; onPick(s: GanttStatus): void; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    (items.find((x) => x.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
    const out = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".gantt-pill") && onClose();
    document.addEventListener("pointerdown", out);
    return () => document.removeEventListener("pointerdown", out);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      className="gt-stmenu"
      role="menu"
      aria-label="סטטוס"
      data-testid="gantt-status-menu"
      onKeyDown={(e) => {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLElement);
        if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onClose());
        else if (e.key === "ArrowDown") (e.preventDefault(), e.stopPropagation(), items[(i + 1) % items.length]?.focus());
        else if (e.key === "ArrowUp") (e.preventDefault(), e.stopPropagation(), items[(i - 1 + items.length) % items.length]?.focus());
        else if (e.key === "Tab") onClose();
      }}
    >
      {PILL.map((s) => (
        <button key={s.id} type="button" role="menuitemradio" aria-checked={cur === s.id} className={"gt-stopt " + GANTT_STATUS[s.id].cls} data-st={s.id} onClick={() => onPick(s.id)}>
          {cur === s.id ? "✓ " : ""}
          {s.label}
        </button>
      ))}
    </div>
  );
}

/**
 * עריכה במקום (CommitInput / CommitArea: "מי מקליד", נעילה ושינוי במקביל): Enter שומר, Esc מבטל, יציאה מהשדה שומרת.
 * multiline: Shift+Enter = שורה חדשה. onDone(null) = בוטל / לא השתנה
 */
function TextEdit({ value, label, live, onDone, multiline, max = 200, list, type }: { value: string; label: string; live: string; onDone(v: string | null): void; multiline?: boolean; max?: number; list?: string; type?: "date" }) {
  const cancel = useRef(false);
  const got = useRef<string | null>(null);
  const commit = (v: string) => {
    if (!cancel.current) got.current = type === "date" ? v : v.trim();
  };
  return (
    <span
      className="gt-edit"
      onBlur={() => onDone(cancel.current ? null : got.current)}
      onKeyDownCapture={(e) => {
        if (e.key === "Escape") {
          cancel.current = true;
          e.stopPropagation();
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
      }}
    >
      {multiline ? (
        <CommitArea live={live} className="gt-in" autoFocus rows={2} maxLength={max} aria-label={label} value={value} onCommit={commit} />
      ) : (
        <CommitInput live={live} className="gt-in" autoFocus maxLength={type ? undefined : max} type={type} lang={type ? "he-IL" : undefined} aria-label={label} list={list} value={value} onCommit={commit} />
      )}
    </span>
  );
}

/** "＋ שורה": Enter מוסיף, השדה מתרוקן והמיקוד נשאר בו. "🏷️ כותרת" = כותרת קבוצה. Esc מנקה */
function AddRow({ onAdd }: { onAdd(title: string, section: boolean): Promise<void> }) {
  const [title, setTitle] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const add = async (sec: boolean) => {
    const t = title.trim();
    if (!t) return;
    setTitle("");
    input.current?.focus();
    await onAdd(t.slice(0, 200), sec);
  };
  return (
    <form className="tt-add gantt-add" onSubmit={(e) => (e.preventDefault(), void add(false))}>
      <input
        ref={input}
        className="search"
        placeholder="＋ שורה בגאנט (Enter מוסיף)"
        aria-label="שורה חדשה בגאנט"
        enterKeyHint="send"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && title) (e.preventDefault(), e.stopPropagation(), setTitle(""));
          // הקלדה מהירה: Enter מוסיף מיד, שורה אחרי שורה (השדה מתרוקן מיד: אין כפילות)
          else if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            if (!e.repeat) void add(false);
          }
        }}
      />
      <button className="btn pri" disabled={!title.trim()}>
        הוספה
      </button>
      <button type="button" className="btn" disabled={!title.trim()} onClick={() => void add(true)} data-testid="gantt-add-section">
        🏷️ ככותרת
      </button>
    </form>
  );
}

/** הדבקת קישור לתיק האירוע: נשמר בליד (event_file_url, עם היסטוריה), ואז "🔄 קריאה מהשיטס". סנכרון מהגיליונות לא דורס קישור שהצוות הדביק */
function LinkPaste({ l, onSaved, label }: { l: Lead; onSaved(): void; label: string }) {
  const { updateLead, toast, log, me } = useStore();
  const [link, setLink] = useState("");
  const ok = SHEET_RE.test(link.trim());
  return (
    <form
      className="row gantt-link"
      style={{ gap: 8 }}
      data-testid="gantt-link-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ok) return toast("צריך קישור לגיליון Google (https://docs.google.com/spreadsheets/d/…)");
        const url = link.trim();
        await updateLead(l, { event_file_url: url });
        void log(l.id, "note", `📎 ${me?.name || "מישהו"}: עדכן/ה את הקישור לתיק האירוע${l.event_file_url ? " (הקישור הקודם לא נמצא)" : ""}`);
        setLink("");
        toast(onServer() ? "הקישור נשמר. קוראים את הגאנט מהשיטס…" : "הקישור נשמר");
        onSaved();
      }}
    >
      <FieldLabel>{label}</FieldLabel>
      <input className="search" dir="ltr" enterKeyHint="done" inputMode="url" placeholder="https://docs.google.com/spreadsheets/d/…" value={link} onChange={(e) => setLink(e.target.value)} aria-label={label} />
      <button className="btn pri" disabled={!ok}>
        שמירה
      </button>
    </form>
  );
}

/** "📊 יצירת גאנט ידני": תבנית רבר / העתקה מאירוע אחר / ריק. שורות שכבר קיימות (באותו שם) לא נוצרות שוב */
function ManualGantt({ l, rows, onClose, onCreate, settingsTemplate, others, plans }: { l: Lead; rows: GanttRow[]; onClose(): void; onCreate(rows: GanttRow[], how: string): Promise<void>; settingsTemplate?: string; others: Lead[]; plans: EventPlan[] }) {
  const tpl = parseTaskTemplate(settingsTemplate);
  const sources = others
    .map((o) => ({ o, rows: eventRows(plans.find((p) => p.id === o.id), o.id).rows.filter((r) => !r.deleted_at) }))
    .filter((x) => x.rows.length)
    .sort((a, b) => (b.o.event_date ?? "").localeCompare(a.o.event_date ?? ""));
  const [how, setHow] = useState<"tpl" | "copy" | "empty">("tpl");
  const [src, setSrc] = useState(sources[0]?.o.id ?? "");
  const [couple, setCouple] = useState(false);
  const [busy, setBusy] = useState(false);
  const newId = () => "gr_" + uid();
  const go = async () => {
    if (how === "empty") return onClose();
    setBusy(true);
    try {
      if (how === "tpl") await onCreate(rowsFromTemplate(tpl, { today: todayYmd(), couple, newId }), "הגאנט הקבוע של רבר");
      else {
        const s = sources.find((x) => x.o.id === src);
        if (!s) return;
        await onCreate(copyRows(s.rows, s.o.event_date, { newId }), `העתקה מ"${s.o.name}"`);
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="📊 יצירת גאנט ידני" onClose={onClose}>
      <form className="tsheet gm" onSubmit={(e) => (e.preventDefault(), void go())} data-testid="gantt-manual-form">
        <fieldset className="gm-opts">
          <legend>מאיפה מתחילים?</legend>
          <label className="gm-opt">
            <input type="radio" name="gm" checked={how === "tpl"} onChange={() => setHow("tpl")} />
            <span>
              <b>📋 הגאנט הקבוע של רבר</b> ({tpl.length} שורות)
              <small>מהתבנית בהגדרות (&quot;תבנית משימות לאירוע&quot;). התאריכים יחסית לתאריך האירוע, וזזים איתו.</small>
            </span>
          </label>
          <label className="gm-opt">
            <input type="radio" name="gm" checked={how === "copy"} onChange={() => setHow("copy")} disabled={!sources.length} />
            <span>
              <b>📄 העתקה מאירוע אחר</b>
              <small>{sources.length ? "כל התוכן: שורות, כותרות, סטטוס, ע״י, מי רואה, הערות, ומועדים באותו מרחק מהאירוע." : "אין עדיין אירוע אחר עם גאנט"}</small>
            </span>
          </label>
          {how === "copy" && sources.length > 0 && (
            <select aria-label="מאיזה אירוע" value={src} onChange={(e) => setSrc(e.target.value)} className="gm-src">
              {sources.map((x) => (
                <option key={x.o.id} value={x.o.id}>
                  {x.o.name}
                  {x.o.event_date ? ` · ${shortDate(x.o.event_date)}` : ""} ({x.rows.filter((r) => r.kind !== "section").length} שורות)
                </option>
              ))}
            </select>
          )}
          <label className="gm-opt">
            <input type="radio" name="gm" checked={how === "empty"} onChange={() => setHow("empty")} />
            <span>
              <b>⬜ ריק</b>
              <small>מוסיפים שורות בעצמנו (&quot;＋ שורה בגאנט&quot;).</small>
            </span>
          </label>
        </fieldset>
        {how === "tpl" && (
          <div className="gm-couple">
            <p className="muted gm-what">👥 &quot;הזוג רואה&quot; = השורה מופיעה בדף של הזוג (רק שם, סטטוס ותאריך). אפשר לשנות בכל שורה.</p>
            <label className="gm-opt">
              <input type="checkbox" checked={couple} onChange={(e) => setCouple(e.target.checked)} data-testid="gantt-manual-couple" />
              <span>להציג לזוג את השורות של ע״י הזוג</span>
            </label>
          </div>
        )}
        {!l.event_date && how !== "empty" && <p className="muted">אין עדיין תאריך לאירוע: התאריכים יופיעו לבד כשייקבע.</p>}
        {rows.length > 0 && how !== "empty" && <p className="muted">יש כבר {rows.length} שורות בגאנט. מוסיפים רק שורות שעוד אין (לפי השם).</p>}
        <div className="row tsheet-actions">
          <button className="btn pri" disabled={busy || (how === "copy" && !src)} data-testid="gantt-manual-go">
            {how === "empty" ? "סגירה" : busy ? "יוצר…" : "יצירה"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </Modal>
  );
}
