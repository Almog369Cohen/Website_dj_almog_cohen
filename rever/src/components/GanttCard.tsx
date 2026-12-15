"use client";
/**
 * "📊 גאנט ומשימות": גאנט האירוע ומשימות הצוות שלו ברשימה אחת (בקשת אלמוג וארד, 15.12). רבר היא המקום הראשי לעבודה.
 * כל שורה = משימה: ✓ בוצע, שם (עריכה במקום: Enter שומר, Esc מבטל), אחראי, תאריך יעד, הערות, "העבר ל" (שלב), ↑ / ↓ (סדר),
 * 🗄️ לארכיון (עם "ביטול") ושחזור מהארכיון, ו"+ משימה" (Enter מוסיף, והמיקוד נשאר לשורה הבאה).
 * השיטס (לשונית "גאנט" בתיק האירוע / קובץ גנט מהדרייב) הוא מקור משני: הסנכרון בשרת מוסיף שורות חדשות וממלא שדות שאף אחד
 * לא ערך כאן (supabase/functions/_shared/ganttTasks.ts). מה שנערך / נמחק / הועבר לארכיון כאן לא נדרס ולא חוזר. לא כותבים לגוגל.
 * שורה מהשיטס שעוד אין לה משימה (אירוע שעבר / לפני הסנכרון / הדגמה) הופכת למשימה בפעולה הראשונה עליה.
 * כל שינוי נשמר מיד (ערוץ העדכונים החי מעדכן מסכים אחרים) ונרשם בהיסטוריה של האירוע עם שם העובד.
 */
import { useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { onServer } from "@/lib/repo";
import { shortDate, todayYmd, uid } from "@/lib/format";
import { parseGanttData, type GanttData, type GanttStatus } from "../../supabase/functions/_shared/gantt";
import { GANTT_BY, ganttRows, groupRows, rowDue, rowLate, rowStatus, rowsProgress, sortRows, type GanttRow } from "../../supabase/functions/_shared/ganttTasks";
import { parseDriveFiles } from "../../supabase/functions/_shared/driveFiles";
import { gcalCall } from "./Gcal";
import { RowMenu } from "./RowMenu";
import { CommitInput, Modal, FieldLabel } from "./ui";
import { markStep } from "@/lib/onboarding";
import type { EventPlan, Lead, TaskStage, TeamTask } from "@/lib/types";

export const GANTT_STATUS: Record<GanttStatus, { label: string; cls: string }> = {
  done: { label: "הושלמה", cls: "gs-done" },
  doing: { label: "בעבודה", cls: "gs-doing" },
  todo: { label: "לא התחילה", cls: "gs-todo" },
  na: { label: "לא רלוונטי", cls: "gs-na" },
  none: { label: "—", cls: "gs-none" },
};
const STAGE: Record<TaskStage, string> = { todo: "לעשות", doing: "בטיפול", waiting: "מחכה למישהו" };

/** קובץ הגנט מהדרייב (drive_files, kind gantt): הראשון */
export const driveGanttUrl = (plan?: Pick<EventPlan, "drive_files">) => parseDriveFiles(plan?.drive_files).find((f) => f.kind === "gantt")?.url;

const when = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  const t = d.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jerusalem" });
  const day = d.toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
  return day === todayYmd() ? `היום ${t}` : `${shortDate(day)} ${t}`;
};

/** סיכום לכותרת החלק: "40% · 2/5 · 1 באיחור" (הרשימה המאוחדת) */
export function ganttSummary(plan?: Pick<EventPlan, "gantt" | "drive_files">, lead?: Pick<Lead, "event_file_url">, tasks: TeamTask[] = []): string {
  const g = parseGanttData(plan?.gantt);
  const { rows } = ganttRows(g, tasks);
  if (!rows.length) return lead?.event_file_url || driveGanttUrl(plan) ? "עוד לא נקרא מהשיטס" : "עוד אין משימות";
  const p = rowsProgress(rows, todayYmd());
  return `${p.total ? `${p.pct}% · ${p.done}/${p.total}` : `${rows.length} משימות (בלי סטטוס)`}${p.late ? ` · ${p.late} באיחור` : ""}`;
}

const cut = (s: string) => (s.length > 40 ? s.slice(0, 39) + "…" : s);

/** הפעולות על שורה: משימה קיימת = שמירה של מה שהשתנה; שורה מהשיטס בלי משימה = נוצרת משימה (עם השינוי) */
function useRowOps(l: Lead) {
  const { save, log, me, toast } = useStore();
  const who = me?.name || "מישהו";
  const note = (text: string) => void log(l.id, "note", `📊 ${who}: ${text}`);
  const fromItem = (r: GanttRow): TeamTask => {
    const it = r.item!;
    const t: TeamTask = { id: "tk_" + uid(), title: it.title.slice(0, 200), status: it.status === "done" || it.status === "na" ? "done" : "open", lead_id: l.id, created_by: me?.id, created_at: new Date().toISOString() };
    if (it.status === "doing") t.stage = "doing";
    if (it.due) t.due = it.due;
    if (it.note) t.notes = it.note;
    return t;
  };
  const put = async (r: GanttRow, patch: Partial<TeamTask>) => {
    if (r.task) {
      const cur = r.task as TeamTask;
      await save("tasks", { ...cur, ...patch }, cur);
      return { ...cur, ...patch };
    }
    const t = { ...fromItem(r), ...patch };
    await save("tasks", t);
    return t;
  };
  const title = (r: GanttRow) => r.task?.title ?? r.item?.title ?? "";
  return {
    put,
    note,
    toggle: async (r: GanttRow) => {
      const done = r.task ? r.task.status !== "done" : rowStatus(r) !== "done";
      const prev = r.task as TeamTask | undefined;
      const t = await put(r, { status: done ? "done" : "open", na: false });
      if (done) markStep("task");
      note(done ? `סימן/ה בוצע: "${title(r)}"` : `החזיר/ה לפתוח: "${title(r)}"`);
      if (done) toast(`✓ בוצע: ${cut(title(r))}`, { undo: () => void save("tasks", { ...t, status: prev?.status ?? "open" } as TeamTask, t as TeamTask) });
    },
    /** לחיצה על הסטטוס (ת1, 15.12): 4 אפשרויות. "לא רלוונטי" = na + סגורה (בכל שאר המערכת נחשבת סגורה, ולא נספרת במוכנות); השאר מנקות את na */
    setStatus: async (r: GanttRow, s: "done" | "doing" | "todo" | "na") => {
      const prev = r.task as TeamTask | undefined;
      const patch: Partial<TeamTask> =
        s === "na" ? { na: true, status: "done" } : s === "done" ? { status: "done", na: false } : { status: "open", stage: s === "doing" ? "doing" : undefined, na: false };
      const t = await put(r, patch);
      if (s === "done") markStep("task");
      note(`סטטוס "${GANTT_STATUS[s].label}": "${title(r)}"`);
      if (prev) toast(`${GANTT_STATUS[s].label}: ${cut(title(r))}`, { undo: () => void save("tasks", { ...prev }, t as TeamTask) });
    },
    archive: async (r: GanttRow) => {
      const t = (await put(r, { archived_at: new Date().toISOString() })) as TeamTask;
      note(`העביר/ה לארכיון: "${title(r)}"`);
      toast(`🗄️ הועבר לארכיון: ${cut(title(r))}`, { ms: 6000, undo: () => void (save("tasks", { ...t, archived_at: undefined }, t), note(`ביטל/ה העברה לארכיון: "${title(r)}"`)) });
    },
  };
}

export function GanttCard({ l, plan }: { l: Lead; plan?: EventPlan }) {
  const { toast, refreshCard, updateLead, allDb, db, save } = useStore();
  const [data, setData] = useState<GanttData | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [editing, setEditing] = useState<GanttRow | null>(null);
  const [showArch, setShowArch] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [inline, setInline] = useState<string | null>(null);
  const ops = useRowOps(l);
  const g = data && (!plan?.gantt || (parseGanttData(plan.gantt)?.at ?? "") < data.at) ? data : parseGanttData(plan?.gantt);
  const today = todayYmd();
  const tasks = allDb.tasks.filter((t) => t.lead_id === l.id);
  const { rows, archived } = ganttRows(g, tasks);
  const p = rowsProgress(rows, today);
  const groups = groupRows(rows, today);
  const name = (id?: string | null) => db.members.find((m) => m.id === id)?.name;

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
      toast("לא הצלחנו לרענן כרגע. נסו שוב בעוד רגע");
    } finally {
      setBusy(false);
    }
  };

  /** ↑ / ↓ בתוך הקבוצה: כל השורות בקבוצה מקבלות סדר ידני (שורה מהשיטס בלי משימה הופכת למשימה) */
  const move = async (r: GanttRow, dir: -1 | 1) => {
    const grp = groups.find((x) => x.rows.some((y) => y.id === r.id));
    if (!grp) return;
    const list = sortRows(grp.rows);
    const i = list.findIndex((y) => y.id === r.id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    for (let k = 0; k < list.length; k++) if (list[k].task?.sort_order !== (k + 1) * 10) await ops.put(list[k], { sort_order: (k + 1) * 10 });
    ops.note(`הזיז/ה ${dir < 0 ? "למעלה" : "למטה"}: "${r.task?.title ?? r.item?.title}"`);
  };

  const driveUrl = driveGanttUrl(plan);
  const openUrl = g?.url || l.event_file_url || driveUrl;
  const linked = !!(l.event_file_url || driveUrl);

  const row = (r: GanttRow, pos: { first: boolean; last: boolean }) => {
    const t = r.task;
    const st = rowStatus(r);
    const done = t ? t.status === "done" : st === "done";
    const late = rowLate(r, today);
    const due = rowDue(r);
    const dueText = !due ? r.item?.dueText : undefined;
    const title = t?.title ?? r.item?.title ?? "";
    const fromSheet = !!r.item || t?.created_by === GANTT_BY;
    const couple = r.item?.couple === true || t?.who === "couple";
    const stage = t && t.status !== "done" && (t.stage === "doing" || t.stage === "waiting") ? t.stage : null;
    return (
      <div key={r.id} className={"gantt-row" + (st === "na" ? " na" : "") + (done ? " done" : "") + (late ? " late" : "")} data-row={r.id} data-testid="gantt-row">
        <label className="chk-hit gantt-chk">
          <input type="checkbox" checked={done} onChange={() => void ops.toggle(r)} aria-label={"בוצע: " + title} />
        </label>
        <div className="gantt-main">
          {inline === r.id ? (
            <InlineTitle
              id={r.id}
              value={title}
              onDone={async (v) => {
                setInline(null);
                if (v && v !== title) {
                  await ops.put(r, { title: v.slice(0, 200) });
                  ops.note(`שינה/תה שם: "${title}" ← "${v}"`);
                }
              }}
            />
          ) : (
            <button type="button" className="gantt-title" onClick={() => setInline(r.id)} title="עריכת השם (Enter שומר, Esc מבטל)">
              {title}
            </button>
          )}
          <div className="gantt-meta">
            {fromSheet && <span className="tag t-gray gantt-src" title="שורה מהגאנט בשיטס. מה שנערך כאן גובר על השיטס">📊 גאנט</span>}
            {couple && <span className="tag t-gray gantt-couple" title='מסומן "ע"י הזוג": הזוג רואה את השורה (שם, סטטוס ותאריך)'>זוג</span>}
            <RowMenu
              label={`סטטוס: ${title}`}
              testId="gantt-status"
              btnClass={"gantt-st gantt-stb " + GANTT_STATUS[st === "none" ? "todo" : stage === "waiting" ? "doing" : st].cls}
              trigger={<>{stage === "waiting" ? STAGE.waiting : GANTT_STATUS[st === "none" ? "todo" : st].label} ▾</>}
            >
              {(["done", "doing", "todo", "na"] as const).map((s) => (
                <button key={s} type="button" role="menuitem" className={"rowm-i" + (s === st ? " on" : "")} data-st={s} aria-current={s === st || undefined} onClick={() => void ops.setStatus(r, s)}>
                  <span className={"gantt-st " + GANTT_STATUS[s].cls}>{GANTT_STATUS[s].label}</span>
                </button>
              ))}
            </RowMenu>
            <button type="button" className={"gantt-due" + (late ? " late" : "") + (dueText ? " txt" : "")} data-testid={dueText ? "gantt-duetext" : undefined} onClick={() => setEditing(r)} aria-label={`תאריך יעד: ${due ? shortDate(due) + (t?.due_time ? " " + t.due_time : "") : dueText || "אין"}`}>
              {due ? `${late ? "⏰ " : "📅 "}${shortDate(due)}${t?.due_time ? ` · ${t.due_time}` : ""}` : dueText || "📅 —"}
            </button>
            <button type="button" className="gantt-who" onClick={() => setEditing(r)} aria-label={`אחראי: ${name(t?.assignee) ?? "ללא"}`}>
              👤 {name(t?.assignee) ?? "ללא"}
            </button>
          </div>
          {(t?.notes || (!t && r.item?.note)) && (
            <button type="button" className="gantt-note" onClick={() => setEditing(r)}>
              📝 {t ? t.notes : r.item?.note}
            </button>
          )}
        </div>
        <RowMenu label={`פעולות: ${title}`} testId="gantt-more">
          <button type="button" role="menuitem" className="rowm-i" onClick={() => setEditing(r)}>
            ✏️ עריכה (אחראי, תאריך, הערות)
          </button>
          {(["todo", "doing", "waiting"] as TaskStage[])
            .filter((s) => !(t && t.status !== "done" && (t.stage ?? "todo") === s))
            .map((s) => (
              <button key={s} type="button" role="menuitem" className="rowm-i" data-to={s} onClick={async () => (await ops.put(r, { status: "open", stage: s }), ops.note(`העביר/ה ל"${STAGE[s]}": "${title}"`))}>
                ↪ העבר ל: {STAGE[s]}
              </button>
            ))}
          {!pos.first && (
            <button type="button" role="menuitem" className="rowm-i" onClick={() => void move(r, -1)}>
              ↑ למעלה
            </button>
          )}
          {!pos.last && (
            <button type="button" role="menuitem" className="rowm-i" onClick={() => void move(r, 1)}>
              ↓ למטה
            </button>
          )}
          <button type="button" role="menuitem" className="rowm-i" data-testid="gantt-archive" onClick={() => void ops.archive(r)}>
            🗄️ לארכיון
          </button>
        </RowMenu>
      </div>
    );
  };

  return (
    <div className="gantt" data-testid="gantt">
      <div className="row gantt-bar">
        <span className="muted">
          {p.total ? `${p.pct}% (${p.done}/${p.total})` : `${rows.length} משימות`}
          {p.late ? <b className="gantt-late-n"> · {p.late} באיחור</b> : null}
          {linked ? ` · ${g?.at ? `נקרא מהשיטס: ${when(g.at)}` : "עוד לא נקרא מהשיטס"}${g?.src === "drive" ? " · מקובץ הגנט בדרייב" : ""}` : ""}
        </span>
        <span className="row ml" style={{ gap: 6 }}>
          {linked && (
            <button className="btn sm" onClick={refresh} disabled={busy} data-testid="gantt-refresh">
              {busy ? "קורא…" : "🔄 קריאה מהשיטס"}
            </button>
          )}
          {openUrl && (
            <a className="btn sm" href={openUrl} target="_blank" rel="noopener noreferrer">
              פתח בשיטס ↗
            </a>
          )}
        </span>
      </div>
      {g?.error && linked && <p className="gantt-err" role="status">⚠️ {g.error}</p>}
      <AddRow l={l} />
      {groups.length === 0 && <p className="muted">עוד אין משימות. מוסיפים כאן{linked ? ", והשורות מהגאנט בשיטס ייכנסו לבד" : ""}.</p>}
      <div className="gantt-list" aria-label="גאנט ומשימות">
        {groups.map((gr) => {
          const closed = gr.id === "done" && !showDone;
          return (
            <section key={gr.id} className="gantt-grp" data-group={gr.id}>
              <h3 className="gantt-gh">
                {gr.id === "done" ? (
                  <button type="button" className="link gantt-gtog" aria-expanded={!closed} onClick={() => setShowDone(!showDone)}>
                    {gr.label} <span className="tb-cnt">{gr.rows.length}</span> {closed ? "▾" : "▴"}
                  </button>
                ) : (
                  <>
                    {gr.label} <span className="tb-cnt">{gr.rows.length}</span>
                  </>
                )}
              </h3>
              {!closed && gr.rows.map((r, i) => row(r, { first: i === 0, last: i === gr.rows.length - 1 }))}
            </section>
          );
        })}
      </div>
      {archived.length > 0 && (
        <div className="gantt-arch">
          <button type="button" className="link" aria-expanded={showArch} data-testid="gantt-arch-toggle" onClick={() => setShowArch(!showArch)}>
            🗄️ ארכיון ({archived.length}) {showArch ? "▴" : "▾"}
          </button>
          {showArch &&
            archived.map((t) => (
              <div key={t.id} className="gantt-row arch" data-testid="gantt-arch-row">
                <span className="gantt-main">
                  <span className="gantt-title">{t.title}</span>
                </span>
                <button
                  type="button"
                  className="btn sm"
                  onClick={async () => {
                    await save("tasks", { ...(t as TeamTask), archived_at: undefined }, t as TeamTask);
                    ops.note(`שחזר/ה מהארכיון: "${t.title}"`);
                    toast("שוחזר ✓");
                  }}
                >
                  ↩ שחזור
                </button>
              </div>
            ))}
        </div>
      )}
      <p className="muted tt-private" data-testid="tt-private">
        🔒 הזוג רואה רק שורות מהגאנט שמסומנות &quot;ע״י הזוג&quot; (שם, סטטוס ותאריך). כל השאר לצוות בלבד.
        {linked ? " השיטס רק מוסיף שורות חדשות וממלא מה שלא נערך כאן; מה שנערך כאן לא נדרס." : ""}
      </p>
      {!linked && (
        <details className="gantt-empty" data-testid="gantt-empty">
          <summary>📎 לקשר גאנט מהשיטס (לא חובה)</summary>
          <p>מדביקים את הקישור לתיק האירוע בשיטס, והשורות בלשונית &quot;גאנט&quot; ייכנסו לרשימה. לאירוע ישן עם קובץ גנט נפרד: מוסיפים אותו ב&quot;📁 קבצים מהדרייב&quot;. רבר לא כותבת לשיטס.</p>
          <form
            className="row"
            style={{ gap: 8 }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!/^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(link.trim())) return;
              await updateLead(l, { event_file_url: link.trim() });
              setLink("");
              toast("הקישור נשמר. הגאנט ייקרא מהשיטס");
              if (onServer()) refresh();
            }}
          >
            <input className="search" dir="ltr" enterKeyHint="done" placeholder="https://docs.google.com/spreadsheets/d/…" value={link} onChange={(e) => setLink(e.target.value)} aria-label="קישור לתיק האירוע" />
            <button className="btn pri" disabled={!/^https:\/\/docs\.google\.com\/spreadsheets\/d\//.test(link.trim())}>
              שמירה
            </button>
          </form>
        </details>
      )}
      {editing && <RowEditor r={editing} onClose={() => setEditing(null)} ops={ops} />}
    </div>
  );
}

/** עריכת השם במקום (CommitInput: "מי מקליד" ושינוי במקביל): Enter שומר, Esc מבטל, יציאה מהשדה שומרת */
function InlineTitle({ id, value, onDone }: { id: string; value: string; onDone(v: string | null): void }) {
  const cancel = useRef(false);
  const ended = useRef(false);
  const end = (v: string | null) => {
    if (ended.current) return;
    ended.current = true;
    onDone(v === null ? null : v.trim());
  };
  return (
    <span
      className="gantt-title-wrap"
      onBlur={() => end(null)}
      onKeyDownCapture={(e) => {
        // Esc = ביטול העריכה וסגירת העורך (גם בלי שינוי); Enter נשמר ע"י CommitInput
        if (e.key === "Escape") {
          cancel.current = true;
          e.stopPropagation();
          (e.target as HTMLInputElement).blur();
        }
      }}
    >
      <CommitInput
        live={`task:${id}:title`}
        className="gantt-title-in"
        autoFocus
        enterKeyHint="done"
        maxLength={200}
        aria-label="שם המשימה"
        value={value}
        onCommit={(v) => !cancel.current && end(v)}
      />
    </span>
  );
}

/** "+ משימה": Enter מוסיף, השדה מתרוקן והמיקוד נשאר בו (להקליד את הבאה). Esc מנקה */
function AddRow({ l }: { l: Lead }) {
  const { db, me, save, log } = useStore();
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState(me?.id ?? "");
  const [due, setDue] = useState("");
  const [time, setTime] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      className="tt-add gantt-add"
      onSubmit={async (e) => {
        e.preventDefault();
        const t = title.trim();
        if (!t) return;
        setTitle("");
        input.current?.focus();
        await save("tasks", { id: "tk_" + uid(), title: t.slice(0, 200), assignee: assignee || undefined, due: due || undefined, due_time: (due && time) || undefined, status: "open", lead_id: l.id, created_by: me?.id, created_at: new Date().toISOString() });
        void log(l.id, "note", `📊 ${me?.name || "מישהו"}: הוסיף/ה משימה: "${t}"`);
      }}
    >
      <input
        ref={input}
        className="search"
        placeholder="＋ משימה (Enter מוסיף)"
        aria-label="משימת צוות חדשה"
        enterKeyHint="send"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && title) (e.preventDefault(), e.stopPropagation(), setTitle(""));
          // הקלדה מהירה (ארד): Enter מוסיף מיד, גם משימה אחרי משימה. לא דרך מנגנון ה-Enter הכללי, שחוסם שליחה חוזרת תוך 600ms.
          // כפילות לא תיתכן: השדה מתרוקן מיד בשליחה, ו-Enter בשדה ריק לא עושה כלום
          else if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            if (!e.repeat) e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <select aria-label="אחראי" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
        <option value="">ללא אחראי</option>
        {db.members
          .filter((m) => m.active)
          .map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
      </select>
      <input type="date" lang="he-IL" aria-label="עד מתי" value={due} onChange={(e) => setDue(e.target.value)} />
      <input type="time" aria-label="שעה" value={time} onChange={(e) => setTime(e.target.value)} />
      <button className="btn pri" disabled={!title.trim()}>
        הוספה
      </button>
    </form>
  );
}

/** חלון עריכה: שם, אחראי, תאריך יעד, שלב, הערות. Enter בשדה = שמירה; בהערות Enter = שמירה, Shift+Enter = שורה חדשה. Esc סוגר */
function RowEditor({ r, onClose, ops }: { r: GanttRow; onClose(): void; ops: ReturnType<typeof useRowOps> }) {
  const { db } = useStore();
  const t0 = r.task;
  const it = r.item;
  const [f, setF] = useState({
    title: t0?.title ?? it?.title ?? "",
    assignee: t0?.assignee ?? "",
    due: (t0 ? t0.due : it?.due)?.slice(0, 10) ?? "",
    time: t0?.due_time ?? "",
    notes: (t0 ? t0.notes : it?.note) ?? "",
    stage: (t0?.status === "done" ? "done" : (t0?.stage as TaskStage | undefined) ?? (it?.status === "done" ? "done" : it?.status === "doing" ? "doing" : "todo")) as TaskStage | "done",
  });
  const form = useRef<HTMLFormElement>(null);
  const submit = async () => {
    const title = f.title.trim().slice(0, 200);
    if (!title) return;
    const patch: Partial<TeamTask> = {
      title,
      assignee: f.assignee || undefined,
      due: f.due || undefined,
      due_time: (f.due && f.time) || undefined,
      notes: f.notes.trim() || undefined,
      status: f.stage === "done" ? "done" : "open",
      stage: f.stage === "done" || f.stage === "todo" ? undefined : f.stage,
    };
    const before = r.task;
    const changed = !before || (Object.keys(patch) as (keyof TeamTask)[]).some((k) => (patch[k] ?? "") !== ((before as TeamTask)[k] ?? ""));
    if (changed) {
      await ops.put(r, patch);
      const who = db.members.find((m) => m.id === f.assignee)?.name;
      ops.note(`עדכן/ה "${title}"${f.due ? ` · יעד ${shortDate(f.due)}${f.time ? ` ${f.time}` : ""}` : ""}${who ? ` · אחראי: ${who}` : ""}`);
    }
    onClose();
  };
  return (
    <Modal title="משימה" onClose={onClose}>
      <form
        ref={form}
        className="tsheet"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="form">
          <div className="f full">
            <FieldLabel>משימה</FieldLabel>
            <input required maxLength={200} enterKeyHint="done" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </div>
          <div className="f">
            <FieldLabel>אחראי</FieldLabel>
            <select value={f.assignee} onChange={(e) => setF({ ...f, assignee: e.target.value })}>
              <option value="">ללא</option>
              {db.members
                .filter((m) => m.active || m.id === f.assignee)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="f">
            <FieldLabel>עד מתי</FieldLabel>
            <input type="date" lang="he-IL" enterKeyHint="done" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} />
          </div>
          <div className="f">
            <FieldLabel>שעה</FieldLabel>
            <input type="time" aria-label="שעה" value={f.time} disabled={!f.due} onChange={(e) => setF({ ...f, time: e.target.value })} />
          </div>
          <div className="f full">
            <FieldLabel>שלב</FieldLabel>
            <select aria-label="שלב" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value as TaskStage | "done" })}>
              <option value="todo">לעשות</option>
              <option value="doing">בטיפול</option>
              <option value="waiting">מחכה למישהו</option>
              <option value="done">✓ הושלם</option>
            </select>
          </div>
          <div className="f full">
            <FieldLabel>הערות (Enter שומר · Shift+Enter שורה חדשה)</FieldLabel>
            <textarea
              rows={3}
              maxLength={1000}
              enterKeyHint="done"
              value={f.notes}
              onChange={(e) => setF({ ...f, notes: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), form.current?.requestSubmit());
              }}
            />
          </div>
        </div>
        {it && <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>📊 שורה מהגאנט בשיטס. מה שנשמר כאן גובר: השיטס לא ידרוס אותו.</p>}
        <div className="row tsheet-actions">
          <button className="btn pri">שמירה</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          <button
            type="button"
            className="btn danger ml"
            onClick={async () => {
              onClose();
              await ops.archive(r);
            }}
          >
            🗄️ לארכיון
          </button>
        </div>
      </form>
    </Modal>
  );
}
