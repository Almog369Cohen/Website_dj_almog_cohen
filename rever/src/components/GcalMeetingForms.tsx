"use client";
import { DateChips } from "./DateChips";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { onServer } from "@/lib/repo";
import { calendarCats } from "@/lib/agenda";
import type { CalendarItem, Lead } from "@/lib/types";
import { Field, Modal } from "./ui";
import { gcalCall } from "./Gcal";

/**
 * כתיבה ליומן Google מהמערכת (rever-gcal/write.ts). מופיע רק כשהשרת מדווח gcal_write = "live",
 * או "dry" (מצב ניסיון: השרת שולח את זה רק למנהלים). כבוי (ברירת המחדל) = שום כפתור, שום טופס
 */
export function gcalWriteUi(w: unknown, server: boolean): "dry" | "live" | null {
  if (!server) return null;
  return w === "live" || w === "dry" ? w : null;
}
export function useGcalWrite(): "dry" | "live" | null {
  const { db } = useStore();
  return gcalWriteUi(db.settings[0]?.gcal_write, onServer());
}

const DURATIONS = [30, 45, 60, 90, 120];
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** "📅 לקבוע פגישה" בכרטיס ליד: תאריך / שעה / משך / יומן → אירוע ביומן Google (כותרת, טלפון וקישור לכרטיס בתיאור) */
export function ScheduleMeeting({ l, mode, onClose }: { l: Lead; mode: "dry" | "live"; onClose(): void }) {
  const { settings, toast, refreshAll } = useStore();
  const cals = calendarCats(settings).filter((c) => c.gcal_calendar_id);
  const tomorrow = new Date(Date.now() + 86400000);
  const [f, setF] = useState({ date: localDay(tomorrow), time: "10:00", minutes: 60, cat: cals.find((c) => c.id === "new_client")?.id ?? cals.find((c) => c.id === "meeting")?.id ?? cals[0]?.id ?? "", title: `פגישה: ${l.name}`, notes: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  return (
    <Modal title="📅 לקבוע פגישה ביומן Google" onClose={onClose} sheet>
      {mode === "dry" && (
        <div className="banner" role="note" style={{ marginBottom: 8 }}>
          מצב ניסיון: הפגישה לא תיכתב ליומן. נרשם רק מה שהיה נכתב (בהגדרות &gt; חיבורים &gt; מתקדם)
        </div>
      )}
      {!cals.length ? (
        <p className="muted">אין יומן Google שמחובר לקטגוריה. בוחרים יומנים בהגדרות &gt; חיבורים.</p>
      ) : (
        <form
          className="form"
          data-testid="schedule-meeting"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setErr("");
            try {
              const r = await gcalCall<{ dry: boolean; preview?: string }>("gcal_event_create", { lead_id: l.id, ...f });
              if (r.dry) toast(`מצב ניסיון · ${r.preview ?? ""}`);
              else {
                toast("הפגישה נקבעה ביומן Google ✓");
                refreshAll();
              }
              onClose();
            } catch (x) {
              setErr((x as Error).message);
            }
            setBusy(false);
          }}
        >
          <Field label="כותרת *" full>
            <input required maxLength={300} value={f.title} onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <Field label="תאריך">
            <input type="date" lang="he-IL" required dir="ltr" value={f.date} onChange={(e) => set({ date: e.target.value })} />
            <DateChips value={f.date} onChange={(v) => set({ date: v })} label="תאריך מהיר" />
          </Field>
          <Field label="שעה">
            <input type="time" required dir="ltr" value={f.time} onChange={(e) => set({ time: e.target.value })} />
          </Field>
          <Field label="משך">
            <select value={f.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })}>
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} דק׳` : m === 60 ? "שעה" : m === 90 ? "שעה וחצי" : "שעתיים"}
                </option>
              ))}
            </select>
          </Field>
          <Field label="יומן">
            <select value={f.cat} onChange={(e) => set({ cat: e.target.value })}>
              {cals.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.gcal_calendar_name || c.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="הערות (לא חובה)" full>
            <textarea rows={2} maxLength={2000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          <p className="muted" style={{ fontSize: 12.5, gridColumn: "1 / -1" }}>בתיאור האירוע בגוגל נכנסים גם הטלפון של הזוג וקישור לכרטיס. לא נשלחות הזמנות.</p>
          {err && <div className="banner err" role="alert" style={{ gridColumn: "1 / -1" }}>{err}</div>}
          <button className="btn pri" type="submit" disabled={busy || !f.title.trim()}>
            {busy ? "שומר…" : mode === "dry" ? "ניסיון (לא נכתב)" : "לקבוע ביומן"}
          </button>
        </form>
      )}
    </Modal>
  );
}

/** עריכה של פגישה מגוגל מהיומן: כותרת / תאריך / שעה / משך / הערות → PATCH בגוגל (בלי מחיקה) */
export function EditGoogleItem({ item, mode, onClose }: { item: CalendarItem; mode: "dry" | "live"; onClose(): void }) {
  const { toast, refreshAll } = useStore();
  const s = new Date(item.start);
  const mins = item.ends_at ? Math.max(15, Math.round((+new Date(item.ends_at) - +s) / 60000)) : 60;
  const [f, setF] = useState({ title: item.title, date: localDay(s), time: `${pad(s.getHours())}:${pad(s.getMinutes())}`, minutes: mins, notes: item.description ?? "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const timeChanged = f.date !== localDay(s) || f.time !== `${pad(s.getHours())}:${pad(s.getMinutes())}` || f.minutes !== mins;
  return (
    <Modal title="עריכה ביומן Google" onClose={onClose} sheet>
      {mode === "dry" && (
        <div className="banner" role="note" style={{ marginBottom: 8 }}>
          מצב ניסיון: השינוי לא יישלח לגוגל. נרשם רק מה שהיה משתנה
        </div>
      )}
      <form
        className="form"
        data-testid="edit-google-item"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setErr("");
          try {
            const payload: Record<string, unknown> = { id: item.id };
            if (f.title !== item.title) payload.title = f.title;
            if (f.notes !== (item.description ?? "")) payload.notes = f.notes;
            if (timeChanged && !item.all_day) Object.assign(payload, { date: f.date, time: f.time, minutes: f.minutes });
            const r = await gcalCall<{ dry: boolean; preview?: string }>("gcal_event_patch", payload);
            if (r.dry) toast(`מצב ניסיון · ${r.preview ?? ""}`);
            else {
              toast("עודכן ביומן Google ✓");
              refreshAll();
            }
            onClose();
          } catch (x) {
            setErr((x as Error).message);
          }
          setBusy(false);
        }}
      >
        <Field label="כותרת *" full>
          <input required maxLength={300} value={f.title} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        {!item.all_day && (
          <>
            <Field label="תאריך">
              <input type="date" lang="he-IL" required dir="ltr" value={f.date} onChange={(e) => set({ date: e.target.value })} />
            <DateChips value={f.date} onChange={(v) => set({ date: v })} label="תאריך מהיר" />
            </Field>
            <Field label="שעה">
              <input type="time" required dir="ltr" value={f.time} onChange={(e) => set({ time: e.target.value })} />
            </Field>
            <Field label="משך (דקות)">
              <input type="number" min={15} max={480} step={15} dir="ltr" value={f.minutes} onChange={(e) => set({ minutes: Number(e.target.value) || 60 })} />
            </Field>
          </>
        )}
        <Field label="הערות" full>
          <textarea rows={3} maxLength={4000} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        {err && <div className="banner err" role="alert" style={{ gridColumn: "1 / -1" }}>{err}</div>}
        <button className="btn pri" type="submit" disabled={busy || !f.title.trim()}>
          {busy ? "שומר…" : mode === "dry" ? "ניסיון (לא נשלח)" : "שמירה בגוגל"}
        </button>
      </form>
    </Modal>
  );
}
