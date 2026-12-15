"use client";
/**
 * "📅 פולואפ" בטבלת הלידים: חלון קטן ליד התא (מחשב) או גיליון מלמטה (טלפון).
 * צ'יפ מהיר (מחר / עוד יומיים / שבוע) = נשמר מיד ב-10:00 עם "ביטול" ונסגר. אחרת: יום בלוח + שעה + "מה לעשות" → "שמירה · יום ו׳ 11.12 12:00".
 * "ניקוי" = בלי פולואפ, עם "ביטול". Esc סוגר (Layer). הערך הוא next_followup הקיים: אותו דבר במסך היום, בכרטיס וביומן.
 */
import { useLayoutEffect, useRef, useState } from "react";
import type { Lead } from "@/lib/types";
import { useStore } from "@/lib/store";
import { DAY_HEADS, MONTHS, TIME_CHIPS, atTime, fuFull, monthGrid, quickAt, sameDay } from "@/lib/followChip";
import { Layer, Modal } from "./ui";
import { useNarrow } from "./SectionJump";

const W = 330;
const pad = (n: number) => String(n).padStart(2, "0");

export function FollowupPicker({ lead, anchor, onClose }: { lead: Lead; anchor: HTMLElement | null; onClose: () => void }) {
  const narrow = useNarrow(700);
  const body = <PickerBody lead={lead} onClose={onClose} />;
  if (narrow || !anchor) return <Modal title={`פולואפ: ${lead.name}`} onClose={onClose} sheet>{body}</Modal>;
  return <Popover anchor={anchor} title={`פולואפ: ${lead.name}`} onClose={onClose}>{body}</Popover>;
}

function Popover({ anchor, title, onClose, children }: { anchor: HTMLElement; title: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    const h = box.current?.offsetHeight ?? 420;
    const vw = window.innerWidth, vh = window.innerHeight;
    const below = r.bottom + 4, above = r.top - h - 4;
    let top: number, left: number;
    if (below + h <= vh - 8 || above >= 8) {
      // מתחת לתא (או מעליו), מיושר לקצה הימני שלו
      top = below + h <= vh - 8 ? below : above;
      left = Math.min(Math.max(8, r.right - W), vw - W - 8);
    } else {
      // אין מקום מעל / מתחת: לצד התא (משמאל ב-RTL), בגובה שלו, בתוך המסך. התא נשאר גלוי
      top = Math.max(8, Math.min(r.top - 40, vh - h - 8));
      left = r.left - W - 6 >= 8 ? r.left - W - 6 : Math.min(r.right + 6, vw - W - 8);
    }
    setPos({ top, left });
    box.current?.querySelector<HTMLElement>(".fp-quick button")?.focus();
  }, [anchor]);
  return (
    <Layer onClose={onClose}>
      <div className="fp-ov" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={box} className="fp-pop" role="dialog" aria-modal="true" aria-label={title} style={{ width: W, top: pos?.top ?? -9999, left: pos?.left ?? 0 }} data-testid="fu-popover">
          <div className="row">
            <h3>{title}</h3>
            <button className="ib ml" onClick={onClose} aria-label="סגירה">
              ✕
            </button>
          </div>
          {children}
        </div>
      </div>
    </Layer>
  );
}

function PickerBody({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { updateLead, toast } = useStore();
  const now = new Date();
  const cur = lead.next_followup ? new Date(lead.next_followup) : null;
  const start = cur && cur >= quickAt(0, now, 0) ? cur : quickAt(1, now);
  const [day, setDay] = useState<Date>(start);
  const [month, setMonth] = useState(() => new Date(start.getFullYear(), start.getMonth(), 1));
  const [time, setTime] = useState(`${pad(start.getHours())}:${pad(start.getMinutes())}`);
  const [other, setOther] = useState(!TIME_CHIPS.includes(time as (typeof TIME_CHIPS)[number]));
  const [note, setNote] = useState(lead.followup_note ?? "");
  const prev = { next_followup: lead.next_followup, followup_note: lead.followup_note };
  const chosen = atTime(day, time);

  const commit = async (d: Date, n = note) => {
    const patch = { next_followup: d.toISOString(), followup_note: n.trim() || undefined };
    const ok = await updateLead(lead, patch);
    if (ok === false) return;
    onClose();
    toast(`פולואפ: ${fuFull(d)}`, { undo: () => void updateLead({ ...lead, ...patch }, prev) });
  };
  const clear = async () => {
    const patch = { next_followup: undefined, followup_note: undefined };
    const ok = await updateLead(lead, patch);
    if (ok === false) return;
    onClose();
    toast("הפולואפ נוקה", { undo: () => void updateLead({ ...lead, ...patch }, prev) });
  };
  const today = quickAt(0, now, 0);
  const weeks = monthGrid(month.getFullYear(), month.getMonth());
  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));

  return (
    <div className="fp">
      <div className="fu-quick fp-quick" role="group" aria-label="מהיר (נשמר מיד, 10:00)">
        {(
          [
            ["מחר", 1],
            ["עוד יומיים", 2],
            ["שבוע", 7],
          ] as const
        ).map(([l, n]) => (
          // פוקוס לצ'יפ הראשון (לא לשדה ההערה: בטלפון לא קופצת מקלדת)
          <button key={l} type="button" className="chip" autoFocus={n === 1} onClick={() => void commit(quickAt(n, now))}>
            {l}
          </button>
        ))}
      </div>
      <div className="fp-cal" role="group" aria-label="יום">
        <div className="fp-mhead">
          <button type="button" className="ib" aria-label="החודש הקודם" onClick={() => shift(-1)} disabled={month <= new Date(now.getFullYear(), now.getMonth(), 1)}>
            ›
          </button>
          <b>
            {MONTHS[month.getMonth()]} {month.getFullYear()}
          </b>
          <button type="button" className="ib" aria-label="החודש הבא" onClick={() => shift(1)}>
            ‹
          </button>
        </div>
        <div className="fp-grid" role="grid">
          {DAY_HEADS.map((h) => (
            <span key={h} className="fp-dh" role="columnheader">
              {h}
            </span>
          ))}
          {weeks.flat().map((d, i) =>
            d ? (
              <button
                key={i}
                type="button"
                role="gridcell"
                className={"fp-d" + (sameDay(d, now) ? " today" : "") + (sameDay(d, day) ? " on" : "")}
                aria-pressed={sameDay(d, day)}
                aria-label={`${d.getDate()} ב${MONTHS[d.getMonth()]}`}
                disabled={d < today}
                onClick={() => setDay(d)}
              >
                {d.getDate()}
              </button>
            ) : (
              <span key={i} />
            ),
          )}
        </div>
      </div>
      <div className="fp-times" role="group" aria-label="שעה">
        {TIME_CHIPS.map((t) => (
          <button key={t} type="button" className={"chip" + (!other && time === t ? " on" : "")} aria-pressed={!other && time === t} onClick={() => (setOther(false), setTime(t))}>
            {t}
          </button>
        ))}
        <button type="button" className={"chip" + (other ? " on" : "")} aria-pressed={other} onClick={() => setOther(true)}>
          אחר…
        </button>
        {other && <input type="time" aria-label="שעה אחרת" value={time} onChange={(e) => e.target.value && setTime(e.target.value)} />}
      </div>
      <label className="fp-note">
        <span className="muted">מה לעשות</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: לבדוק אם ראו את ההצעה" />
      </label>
      <div className="mfoot">
        <button type="button" className="btn pri" data-testid="fu-save" data-enter-primary onClick={() => void commit(chosen)}>
          שמירה · {fuFull(chosen)}
        </button>
        {lead.next_followup && (
          <button type="button" className="btn" onClick={() => void clear()}>
            ניקוי
          </button>
        )}
      </div>
    </div>
  );
}
