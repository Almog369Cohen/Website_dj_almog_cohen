"use client";
import { DateChips } from "./DateChips";
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { calendarCats, catOf, isTaskLike, type AgendaItem } from "@/lib/agenda";
import { shortDate, time } from "@/lib/format";
import { createdBy, googleOpenLink, linkParts, recurrenceText } from "@/lib/gcalDetails";
import type { CalendarItem, TeamTask } from "@/lib/types";
import { Modal, FieldLabel } from "./ui";
import { markStep } from "@/lib/onboarding";

/**
 * חלון משימה / פריט ביומן, במקום (בלי לעבור דף). לשימוש חוזר: יומן, רשימות משימות.
 * - task: משימת צוות (טבלת tasks): כותרת, תאריך יעד, אחראי, הערות, "✓ הושלם".
 * - item: פריט ביומן. משימה / תזכורת = "✓ הושלם" (גם פריט מגוגל: נשמר רק במערכת). פגישה = פרטים.
 *   פריט מגוגל כשהסנכרון בקריאה בלבד: כותרת ושעה לא נערכים.
 * - info: פריט שנגזר מליד (יום חתונה, פולואפ של ליד): פרטים + קישור לכרטיס.
 * הקישור לכרטיס האירוע / הליד הוא כפתור משני, לא הפעולה של הלחיצה.
 */
export function TaskSheet({ task, item, info, onClose, onEditItem }: { task?: TeamTask; item?: CalendarItem; info?: AgendaItem; onClose(): void; onEditItem?(): void }) {
  const { db, calDone, lead, settings, toast } = useStore();
  const cats = calendarCats(settings);
  const leadId = task?.lead_id || item?.lead_id || info?.lead_id;
  const l = lead(leadId);
  const cardHref = l ? (l.status === "won" ? `/events/view?id=${l.id}` : `/leads/view?id=${l.id}`) : null;
  const cardLink = cardHref && (
    <Link className="btn sm" href={cardHref}>
      {l!.status === "won" ? "לכרטיס האירוע ←" : "לכרטיס הליד ←"}
    </Link>
  );

  if (task) return <TaskForm t={task} onClose={onClose} cardLink={cardLink} />;

  if (item) {
    const fromG = item.source === "google";
    const ro = fromG && db.settings[0]?.gcal_read_only !== false;
    const checkable = isTaskLike({ cat: item.cat || item.kind, kind: item.kind, title: item.title });
    const done = !!item.done_at;
    const cat = catOf(cats, item.cat || item.kind, item.kind);
    // רק פתיחה בגוגל (קישור), בלי כתיבה
    const gLink = googleOpenLink(item, cats.find((c) => c.id === (item.cat || item.kind))?.gcal_calendar_id);
    return (
      <Modal title={checkable ? "משימה ביומן" : "פרטי הפגישה"} onClose={onClose}>
        <div className={"tsheet" + (done ? " done" : "")}>
          <h4 className="tsheet-title">{item.title}</h4>
          <div className="tsheet-meta">
            <span>🕒 {item.all_day ? `${shortDate(item.start)} · כל היום` : `${shortDate(item.start)} · ${time(item.start)}${item.ends_at ? `–${time(item.ends_at)}` : ""}`}</span>
            <span className={"tag c-" + cat.color}>{cat.label}</span>
            {item.location && <span>📍 {item.location}</span>}
            {l && <span>👥 {l.name}</span>}
          </div>
          {item.description && (
            <div className="tsheet-desc" data-testid="tsheet-desc">
              {linkParts(item.description).map((p, i) =>
                p.href ? (
                  <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" dir="ltr">
                    {p.text}
                  </a>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )}
            </div>
          )}
          {(() => {
            const who = createdBy(item, db.members);
            // החזרה כמו בחלון האירוע ביומן: הכלל ("🔁 כל שבוע"), לא מספר מופעים
            const rec = item.recurring_event_id ? recurrenceText(item, db.calendar_items) || "חוזר קבוע" : "";
            return who || rec ? (
              <div className="tsheet-meta" style={{ marginTop: 8 }}>
                {who && <span data-testid="tsheet-creator">✍️ נוצר ע״י {who}</span>}
                {rec && <span>🔁 {rec}</span>}
              </div>
            ) : null;
          })()}
          {fromG && <p className="muted tsheet-note">מיומן גוגל{ro ? (checkable ? ": הסימון נשמר רק במערכת. עורכים כותרת ושעה בגוגל" : ": עורכים בגוגל") : ""}</p>}
          <div className="row tsheet-actions">
            {checkable && calDone && (
              <button
                className={"btn " + (done ? "" : "pri big")}
                onClick={async () => {
                  await calDone(item.id, !done);
                  if (!done) markStep("task");
                  if (done) toast("הוחזר לפתוח");
                  else toast(`✓ בוצע: ${cut(item.title)}`, { undo: () => void calDone(item.id, false) });
                  onClose();
                }}
              >
                {done ? "↺ להחזיר לפתוח" : "✓ הושלם"}
              </button>
            )}
            {!ro && onEditItem && (
              <button className="btn" onClick={onEditItem}>
                ✏️ עריכה
              </button>
            )}
            {gLink && (
              <a className="btn sm" href={gLink} target="_blank" rel="noopener noreferrer" data-testid="open-in-google">
                פתח בגוגל ↗
              </a>
            )}
            <span className="ml">{cardLink}</span>
          </div>
        </div>
      </Modal>
    );
  }

  if (info)
    return (
      <Modal title={info.kind === "event" ? "יום אירוע" : "פולואפ"} onClose={onClose}>
        <div className="tsheet">
          <h4 className="tsheet-title">{info.title}</h4>
          <div className="tsheet-meta">
            <span>🕒 {info.allDay ? shortDate(info.start) : `${shortDate(info.start)} · ${time(info.start)}`}</span>
            {info.sub && <span>{info.sub}</span>}
          </div>
          <div className="row tsheet-actions">
            <span className="ml">{cardLink}</span>
          </div>
        </div>
      </Modal>
    );
  return null;
}

/** משימת צוות: עריכה במקום + "✓ הושלם" בולט */
function TaskForm({ t, onClose, cardLink }: { t: TeamTask; onClose(): void; cardLink: React.ReactNode }) {
  const { db, save, toast, settings } = useStore();
  const [f, setF] = useState<TeamTask>(t);
  const done = t.status === "done";
  const cat = catOf(calendarCats(settings), "tasks", "followup");
  const commit = async (patch: Partial<TeamTask> = {}) => {
    await save("tasks", { ...f, ...patch, title: (patch.title ?? f.title).trim().slice(0, 200) || t.title, notes: (patch.notes ?? f.notes)?.trim() || undefined }, t);
  };
  return (
    <Modal title="משימה" onClose={onClose}>
      <form
        className={"tsheet" + (done ? " done" : "")}
        onSubmit={async (e) => {
          e.preventDefault();
          await commit();
          toast("נשמר");
          onClose();
        }}
      >
        <div className="form">
          <div className="f full">
            <FieldLabel>משימה</FieldLabel>
            <input required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </div>
          <div className="f">
            <FieldLabel>עד מתי</FieldLabel>
            <span className="row" style={{ gap: 6 }}>
              <input type="date" lang="he-IL" value={f.due?.slice(0, 10) ?? ""} onChange={(e) => setF({ ...f, due: e.target.value || undefined, due_time: e.target.value ? f.due_time : undefined })} />
              {/* שעה (מיגרציה 049): לא חובה, רק עם תאריך */}
              <input type="time" aria-label="שעה" title={f.due ? "שעה (לא חובה)" : "קודם בוחרים תאריך"} disabled={!f.due} value={f.due_time ?? ""} onChange={(e) => setF({ ...f, due_time: e.target.value || undefined })} />
            </span>
            <DateChips value={f.due?.slice(0, 10) ?? ""} onChange={(v) => setF({ ...f, due: v })} label="עד מתי: מהיר" />
          </div>
          <div className="f">
            <FieldLabel>אחראי</FieldLabel>
            <select value={f.assignee ?? ""} onChange={(e) => setF({ ...f, assignee: e.target.value || undefined })}>
              <option value="">ללא</option>
              {db.members.filter((m) => m.active || m.id === f.assignee).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <FieldLabel>קטגוריה</FieldLabel>
            <span className={"tag c-" + cat.color} style={{ alignSelf: "flex-start" }}>
              {cat.label}
              {t.who === "couple" ? " · זוג" : ""}
            </span>
          </div>
          <div className="f full">
            <FieldLabel>הערות</FieldLabel>
            <textarea rows={3} maxLength={1000} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
        </div>
        <div className="row tsheet-actions">
          <button
            type="button"
            className={"btn " + (done ? "" : "pri big")}
            onClick={async () => {
              await commit({ status: done ? "open" : "done" });
              if (!done) markStep("task");
              if (done) toast("הוחזר לפתוח");
              else toast(`✓ בוצע: ${cut(f.title || t.title)}`, { undo: () => void save("tasks", { ...t, ...f, status: t.status }) });
              onClose();
            }}
          >
            {done ? "↺ להחזיר לפתוח" : "✓ הושלם"}
          </button>
          <button className="btn">שמירה</button>
          <span className="ml">{cardLink}</span>
        </div>
      </form>
    </Modal>
  );
}

const cut = (s: string) => (s.length > 28 ? s.slice(0, 27) + "…" : s);

/** סימון משימת צוות כבוצעה / פתוחה. בוצע = הודעה "✓ בוצע · ביטול" ל-5 שניות (המשימה לא נעלמת בלי משוב) */
export function useTaskDone() {
  const { save, toast } = useStore();
  return async (t: TeamTask, done = t.status !== "done") => {
    const n: TeamTask = { ...t, status: done ? "done" : "open" };
    await save("tasks", n, t);
    if (done) markStep("task"); // היכרות: "סימון משימה הושלם"
    if (done) toast(`✓ בוצע: ${cut(t.title)}`, { undo: () => void save("tasks", { ...n, status: t.status }, n) });
  };
}

/** "✓" קטן לשורה / בלוק ביומן: משימת צוות או פריט-משימה (בלי לפתוח את החלון) */
export function useToggleDone() {
  const { db, calDone, toast } = useStore();
  const taskDone = useTaskDone();
  return async (a: Pick<AgendaItem, "task_id" | "item_id" | "status" | "title">) => {
    const done = a.status === "done";
    if (a.task_id) {
      const t = db.tasks.find((x) => x.id === a.task_id);
      if (t) await taskDone(t, !done);
    } else if (a.item_id && calDone) {
      const id = a.item_id;
      await calDone(id, !done);
      if (!done) markStep("task");
      if (!done) toast(`✓ בוצע: ${cut(a.title.replace(/^(משימה|תזכורת): /, ""))}`, { undo: () => void calDone(id, false) });
    }
  };
}
