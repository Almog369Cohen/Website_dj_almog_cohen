"use client";
import { BackBar } from "@/components/BackBar";
import { useState } from "react";
import { useStore } from "@/lib/store";
import type { Template } from "@/lib/types";
import { uid } from "@/lib/format";
import { Field, Modal } from "@/components/ui";

const VARS = ["{שם}", "{תאריך}", "{אירוע}", "{פגישה}", "{מחיר}", "{עסק}", "{השם שלי}"];

export default function MessagesPage() {
  const { db, save, remove, can, toast } = useStore();
  const canEdit = can("templates");
  const [edit, setEdit] = useState<Template | null>(null);
  const [opened, setOpened] = useState<Template | undefined>(); // התבנית כפי שהייתה כשנפתחה (חדשה: אין)
  const [q, setQ] = useState("");
  const all = [...db.templates].sort((a, b) => a.sort - b.sort);
  const templates = q.trim() ? all.filter((t) => [t.name, t.description, t.body].join(" ").includes(q.trim())) : all;

  return (
    <>
      <BackBar parent="/today" parentLabel="היום" title="תבניות הודעה" mobileOnly />
      <div className="top">
        <div>
          <h1>תבניות הודעה</h1>
          <div className="sub">הודעות מוכנות לוואטסאפ. בשליחה המשתנים מתמלאים לבד לפי הליד.</div>
        </div>
        {canEdit && <button
          className="btn pri ml"
          onClick={() => (setOpened(undefined), setEdit({ id: uid(), name: "", description: "", body: "", sort: (all.at(-1)?.sort ?? 0) + 1 }))}
        >
          + תבנית חדשה
        </button>}
      </div>
      {all.length > 4 && <input className="search" type="search" style={{ width: "100%", marginBottom: 12 }} placeholder="🔍 חיפוש תבנית" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש תבנית" />}
      {q.trim() && !templates.length && <div className="muted" style={{ marginBottom: 12 }}>לא נמצאה תבנית</div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(320px,100%),1fr))", gap: 16 }}>
        {templates.map((t) => (
          <button key={t.id} className="card" style={{ textAlign: "right", display: "flex", flexDirection: "column", gap: 8 }} onClick={() => canEdit && (setEdit(t), setOpened(t))} disabled={!canEdit}>
            <b style={{ fontSize: 17 }}>{t.name}</b>
            <span className="muted" style={{ fontSize: 14 }}>{t.description}</span>
            <div className="bubble" style={{ maxWidth: "100%", fontSize: 14 }}>{t.body}</div>
          </button>
        ))}
      </div>
      {edit && (
        <Modal title={db.templates.some((t) => t.id === edit.id) ? "עריכת תבנית" : "תבנית חדשה"} onClose={() => setEdit(null)}>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              await save("templates", edit, opened);
              setEdit(null);
            }}
          >
            <Field label="שם *">
              <input required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="🔁 פולואפ" />
            </Field>
            <Field label="מתי משתמשים">
              <input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
            </Field>
            <Field label="ההודעה *" full>
              <textarea maxLength={5000} required rows={6} data-enter="newline" title="Ctrl/⌘+Enter לשמירה" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            </Field>
            <div className="full row" style={{ flexWrap: "wrap", gap: 6 }}>
              <span className="muted" style={{ fontSize: 13 }}>להוספה:</span>
              {VARS.map((v) => (
                <button type="button" key={v} className="btn sm" onClick={() => setEdit({ ...edit, body: edit.body + v })}>
                  {v}
                </button>
              ))}
            </div>
            <div className="mfoot full">
              <button className="btn pri">שמירה</button>
              {db.templates.some((t) => t.id === edit.id) && (
                <button
                  type="button"
                  className="btn danger"
                  onClick={async () => {
                    // מחיקה מיד, עם "ביטול" ל-6 שניות (התבנית חוזרת בדיוק כמו שהייתה)
                    const gone = db.templates.find((t) => t.id === edit.id)!;
                    await remove("templates", edit.id);
                    setEdit(null);
                    toast(`התבנית "${gone.name}" נמחקה`, { ms: 6000, undo: () => void save("templates", gone) });
                  }}
                >
                  מחיקה
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
