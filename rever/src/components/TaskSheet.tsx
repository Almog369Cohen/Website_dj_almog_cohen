"use client";
import "./taskboard.css";
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { Modal } from "./ui";
import { todayYmd } from "@/lib/format";
import { COLUMNS, canEditContent, columnOf, eventOptions, moveToColumn, toggleDone, type Column } from "@/lib/taskBoard";
import type { Member, TeamTask } from "@/lib/types";

/**
 * חלון משימה אחת (נפתח במקום, לא ניווט לכרטיס האירוע): כותרת, עד מתי, אחראי, סטטוס, הערות, קישור לאירוע, "✓ הושלם".
 * משותף ל"משימות שוטפות" וליומן (props: task, onClose). משימה של הזוג: התוכן נעול למי שאינו מנהל (גם בשרת).
 */
export function TaskSheet({ task: t, onClose }: { task: TeamTask; onClose(): void }) {
  const { db, me, save, remove, can } = useStore();
  const [f, setF] = useState<TeamTask>(t);
  const locked = !canEditContent(t, me);
  const creator = db.members.find((m) => m.id === t.created_by)?.name;
  const canDelete = can("delete") || t.created_by === me?.id; // כמו בשרת: הרשאת מחיקה, או מי שיצר
  const events = eventOptions(db.leads, todayYmd());
  const lead = t.lead_id ? db.leads.find((l) => l.id === t.lead_id) : undefined;
  const members: Member[] = db.members.filter((m) => m.active || m.id === f.assignee);
  return (
    <Modal title={t.who === "couple" ? "משימה של הזוג" : "משימה"} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await save("tasks", { ...f, title: f.title.trim().slice(0, 200) || t.title, notes: f.notes?.trim() || undefined }, t); // רק מה ששיניתי
          onClose();
        }}
      >
        <div className="form">
          <div className="f full">
            <label>משימה</label>
            <input required maxLength={200} disabled={locked} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </div>
          <div className="f">
            <label>אחראי</label>
            <select value={f.assignee ?? ""} onChange={(e) => setF({ ...f, assignee: e.target.value || undefined })}>
              <option value="">ללא</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <label>עד מתי</label>
            <input type="date" disabled={locked} value={f.due ?? ""} onChange={(e) => setF({ ...f, due: e.target.value || undefined })} />
          </div>
          <div className="f">
            <label>סטטוס</label>
            <select value={columnOf(f)} onChange={(e) => setF(moveToColumn(f, e.target.value as Column))}>
              {COLUMNS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <label>אירוע</label>
            <select disabled={locked || !!t.template_id} value={f.lead_id ?? ""} onChange={(e) => setF({ ...f, lead_id: e.target.value || undefined })}>
              <option value="">🗂️ כללי</option>
              {lead && !events.includes(lead) && <option value={lead.id}>💍 {lead.name}</option>}
              {events.map((l) => (
                <option key={l.id} value={l.id}>
                  💍 {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="f full">
            <label>הערות</label>
            <textarea rows={3} maxLength={1000} disabled={locked} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
        </div>
        {lead && (
          <p className="tb-note">
            <Link className="link" href={lead.status === "won" ? `/events/view?id=${lead.id}` : `/leads/view?id=${lead.id}`}>
              💍 {lead.name}: לכרטיס האירוע ←
            </Link>
          </p>
        )}
        {locked && <p className="muted tb-note">👰 משימה של הזוג (מהגאנט): את התוכן עורך רק מנהל. אפשר לסמן, לשנות סטטוס ולשייך.</p>}
        {t.template_id && <p className="muted tb-note">🔁 נוצרה מתבנית האירוע.</p>}
        {creator && <p className="muted tb-note">נוצרה על ידי {creator}</p>}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn pri">שמירה</button>
          <button
            type="button"
            className={"btn" + (t.status === "done" ? "" : " tb-donebtn")}
            onClick={async () => {
              await save("tasks", toggleDone(t)); // רק הסימון (בלי מה שהוקלד בחלון ועוד לא נשמר)
              onClose();
            }}
          >
            {t.status === "done" ? "↺ לפתוח מחדש" : "✓ הושלם"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {canDelete && (
            <button
              type="button"
              className="btn danger ml"
              onClick={async () => {
                if (!confirm("למחוק את המשימה?")) return;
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
