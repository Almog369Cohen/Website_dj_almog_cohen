"use client";
import { useTaskDone } from "./TaskSheet";
import { askConfirm } from "@/lib/confirm";
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { Modal, FieldLabel } from "./ui";
import { eventTeamTasks, ganttDup, scopeTasks, sortTasks, taskLate } from "@/lib/teamTasks";
import { shortDate, todayYmd, uid } from "@/lib/format";
import type { TeamTask } from "@/lib/types";

/**
 * משימות צוות. בבית: "שלי" / "של כולם". בכרטיס אירוע: רק המשימות של האירוע (leadId).
 * כולם רואים ויוצרים; מחיקה: מי שיצר, או מי שיש לו הרשאת מחיקה.
 */
export function TeamTasks({ leadId, home }: { leadId?: string; home?: boolean }) {
  const { db, me, save } = useStore();
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [title, setTitle] = useState("");
  const [assignee, setAssignee] = useState(me?.id ?? "");
  const [due, setDue] = useState("");
  const [time, setTime] = useState("");
  const [showGantt, setShowGantt] = useState(false);
  const [editing, setEditing] = useState<TeamTask | null>(null);
  const [showDone, setShowDone] = useState(false);
  const today = todayYmd();
  // בכרטיס אירוע: בלי משימות שהן שורות בגאנט (מהתבנית). מוסתרות, לא נמחקות; "הצגת N מהגאנט" מחזיר אותן לתצוגה
  const ganttHidden = leadId ? db.tasks.filter((t) => t.lead_id === leadId && !t.archived_at && ganttDup(t)) : [];
  const base = leadId ? [...eventTeamTasks(db.tasks, leadId), ...(showGantt ? ganttHidden : [])] : scopeTasks(db.tasks, scope, me?.id);
  const all = sortTasks(base);
  const open = all.filter((t) => t.status !== "done");
  const done = all.filter((t) => t.status === "done");
  const name = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const leadOf = (id?: string) => db.leads.find((l) => l.id === id);
  const toggle = useTaskDone();

  const row = (t: TeamTask) => {
    const l = !leadId ? leadOf(t.lead_id) : undefined;
    return (
      <div key={t.id} className={"tt-row" + (t.status === "done" ? " done" : "")}>
        <label className="chk-hit">
          <input type="checkbox" checked={t.status === "done"} onChange={() => toggle(t)} aria-label={t.title} />
        </label>
        <button className="tt-title" onClick={() => setEditing(t)}>
          {t.title}
          {t.notes && <span className="muted"> 📝</span>}
          {t.template_id && <span className="muted" title="נוצרה אוטומטית מתבנית האירוע"> 🔁</span>}
        </button>
        {t.who === "couple" && <span className="tag t-gray" title="הזוג עושה, ההפקה עוקבת (לא ביומן)">זוג</span>}
        {l && (
          <Link className="tag t-gray tt-ev" href={l.status === "won" ? `/events/view?id=${l.id}` : `/leads/view?id=${l.id}`}>
            {l.name}
          </Link>
        )}
        {t.assignee && (scope === "all" || leadId) && <span className="tag t-gold">{name(t.assignee) ?? "—"}</span>}
        {t.due && (
          <span className={"ck-due" + (taskLate(t, today) ? " late" : "")}>
            {taskLate(t, today) ? "⏰ " : ""}
            {shortDate(t.due)}
            {t.due_time ? ` · ${t.due_time}` : ""}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="card tt">
      <h2>
        ✅ {leadId ? "משימות צוות לאירוע" : "משימות צוות"}
        {home && (
          <span className="seg r" role="tablist">
            <button role="tab" aria-selected={scope === "mine"} className={scope === "mine" ? "on" : ""} onClick={() => setScope("mine")}>
              שלי
            </button>
            <button role="tab" aria-selected={scope === "all"} className={scope === "all" ? "on" : ""} onClick={() => setScope("all")}>
              של כולם
            </button>
          </span>
        )}
      </h2>
      <form
        className="tt-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          await save("tasks", { id: "tk_" + uid(), title: title.trim().slice(0, 200), assignee: assignee || undefined, due: due || undefined, due_time: (due && time) || undefined, status: "open", lead_id: leadId, created_by: me?.id, created_at: new Date().toISOString() });
          setTitle("");
          setDue("");
          setTime("");
        }}
      >
        <input className="search" placeholder={leadId ? "＋ משימה" : "+ משימה חדשה"} aria-label="משימת צוות חדשה" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        <select aria-label="אחראי" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">ללא אחראי</option>
          {db.members.filter((m) => m.active).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <input type="date" lang="he-IL" aria-label="עד מתי" value={due} onChange={(e) => setDue(e.target.value)} />
        <input type="time" aria-label="שעה" title={due ? "שעה (לא חובה)" : "קודם בוחרים תאריך"} disabled={!due} value={time} onChange={(e) => setTime(e.target.value)} />
        <button className="btn pri" disabled={!title.trim()}>
          הוספה
        </button>
      </form>
      {leadId && (
        <p className="muted tt-private" data-testid="tt-private">
          🔒 רק הצוות רואה. המשימות האלה לא מופיעות בדף של הלקוח
        </p>
      )}
      {!open.length && <div className="muted tt-empty">{scope === "mine" && !leadId ? "אין לך משימות פתוחות 🎉" : "אין משימות פתוחות"}</div>}
      {open.map(row)}
      {done.length > 0 && (
        <button className="link tt-donebtn" onClick={() => setShowDone(!showDone)}>
          {showDone ? "הסתרת" : "הצגת"} משימות שבוצעו ({done.length})
        </button>
      )}
      {showDone && done.map(row)}
      {ganttHidden.length > 0 && (
        <button className="link tt-donebtn" data-testid="tt-gantt-toggle" onClick={() => setShowGantt(!showGantt)}>
          {showGantt ? "הסתרת" : "הצגת"} {ganttHidden.length} משימות מהגאנט הקבוע (הן כבר ב&quot;גאנט האירוע&quot;)
        </button>
      )}
      {editing && <TaskModal t={editing} withLead={!leadId} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TaskModal({ t, withLead, onClose }: { t: TeamTask; withLead: boolean; onClose(): void }) {
  const { db, me, save, remove, can } = useStore();
  const [f, setF] = useState<TeamTask>(t);
  const creator = db.members.find((m) => m.id === t.created_by)?.name;
  const canDelete = can("delete") || t.created_by === me?.id;
  return (
    <Modal title="משימת צוות" onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await save("tasks", { ...f, title: f.title.trim().slice(0, 200), notes: f.notes?.trim() || undefined }, t); // רק מה ששיניתי
          onClose();
        }}
      >
        <div className="form">
          <div className="f full">
            <FieldLabel>משימה</FieldLabel>
            <input required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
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
            <FieldLabel>עד מתי</FieldLabel>
            <input type="date" lang="he-IL" value={f.due ?? ""} onChange={(e) => setF({ ...f, due: e.target.value || undefined, due_time: e.target.value ? f.due_time : undefined })} />
          </div>
          <div className="f">
            <FieldLabel>שעה</FieldLabel>
            <input type="time" aria-label="שעה" disabled={!f.due} value={f.due_time ?? ""} onChange={(e) => setF({ ...f, due_time: e.target.value || undefined })} />
          </div>
          {withLead && (
            <div className="f full">
              <FieldLabel>ליד / אירוע (לא חובה)</FieldLabel>
              <select value={f.lead_id ?? ""} onChange={(e) => setF({ ...f, lead_id: e.target.value || undefined })}>
                <option value="">—</option>
                {db.leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="f full">
            <FieldLabel>הערות</FieldLabel>
            <textarea rows={3} maxLength={1000} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
          <label className="f full row" style={{ gap: 8 }}>
            <input type="checkbox" checked={f.status === "done"} onChange={(e) => setF({ ...f, status: e.target.checked ? "done" : "open" })} /> בוצע
          </label>
        </div>
        {creator && <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>נוצרה על ידי {creator}</p>}
        {t.template_id && (
          <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
            🔁 נוצרה מתבנית האירוע. {t.due_manual ? "תאריך היעד שונה ביד, ולכן לא יזוז עם תאריך האירוע." : "תאריך היעד זז עם תאריך האירוע, עד שמשנים אותו ביד."}
          </p>
        )}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn pri">שמירה</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {canDelete && (
            <button
              type="button"
              className="btn danger ml"
              onClick={async () => {
                if (!(await askConfirm({ title: "למחוק את המשימה?", body: t.title, verb: "מחיקה" }))) return;
                await remove("tasks", t.id);
                onClose();
              }}
            >
              מחיקה
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
