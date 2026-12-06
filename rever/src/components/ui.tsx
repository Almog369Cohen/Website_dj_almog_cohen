"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { lockHolder, useLive } from "@/lib/live";
import type { LeadStatus } from "@/lib/types";
import { statusLabel } from "@/lib/types";

export function StatusTag({ s }: { s: LeadStatus }) {
  return <span className={"tag s-" + s}>{s === "won" ? statusLabel(s) + " ✓" : statusLabel(s)}</span>;
}

const AV: Record<LeadStatus, [string, string]> = {
  new: ["var(--bluebg)", "var(--blue)"],
  talk: ["var(--orangebg)", "var(--orange)"],
  meeting: ["var(--violetbg)", "var(--violet)"],
  quote: ["var(--goldbg)", "var(--gold)"],
  won: ["var(--greenbg)", "var(--green)"],
  lost: ["#f0f1f3", "var(--muted)"],
};
export function Avatar({ text, s, late }: { text: string; s: LeadStatus; late?: boolean }) {
  const [bg, fg] = late ? ["var(--redbg)", "var(--red)"] : AV[s];
  return (
    <div className="av" style={{ background: bg, color: fg }}>
      {text}
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label={title}>
        <div className="row">
          <h3>{title}</h3>
          <button className="ib ml" onClick={onClose} aria-label="סגירה">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, full, children }: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={"f" + (full ? " full" : "")}>
      <label>{label}</label>
      {children}
    </div>
  );
}

/** תג קטן עם שם העובד שמטפל */
export function Owner({ name, mine }: { name?: string; mine?: boolean }) {
  if (!name) return <span className="owner none">לא משויך</span>;
  return <span className={"owner" + (mine ? " mine" : "")}>👤 {name}</span>;
}

/**
 * שדה שנשמר ביציאה ממנו, ותמיד מציג את מה שבאמת נשמר: אם השמירה נכשלה / מישהו אחר שינה,
 * הערך מתעדכן מהנתונים (כל עוד לא מקלידים בו כרגע). במקום defaultValue, שנשאר עם טקסט שלא נשמר.
 * בכרטיס חי (live = איפה זה, למשל "timeline:<id>:title"): מודיע לאחרים "מקליד כאן", ואם מישהו אחר שינה את השדה
 * בזמן שאני מקליד בו, מה שאני כתבתי נשאר, ומעליו פס "גל שינה ל-… [קח את שלו]".
 */
export function CommitInput({ value, onCommit, live, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "onBlur"> & { value: string; onCommit(v: string): void; live?: string }) {
  const [draft, setDraft] = useState(value);
  const [focus, setFocus] = useState(false);
  const [remote, setRemote] = useState<string | null>(null);
  const atFocus = useRef(value);
  const ref = useRef<HTMLInputElement>(null);
  const ctx = useLive();
  // נעילת שדה: מישהו אחר מקליד כאן (והתחיל לפניי) = אצלי אפור ונעול, עם "🔒 גל מקליד…". מה שאני כבר הקלדתי לא נמחק.
  // משתחרר כשהוא יוצא מהשדה / 5 שניות בלי הקלדה / סוגר / מתנתק. בלי נעילה (אין חיבור חי) השמירה עובדת כרגיל
  const myStart = useRef(0);
  const holder = live && ctx ? lockHolder(ctx.peers, live) : undefined;
  const locked = !!holder && (!focus || !myStart.current || holder.since < myStart.current);
  useEffect(() => {
    if (locked && focus && live) {
      myStart.current = 0; // הפסדתי: לא מחזיק יותר את השדה
      ctx?.setTyping(null);
    }
  }, [locked, focus, live, ctx]);
  useEffect(() => {
    if (!focus) setDraft(value);
    else if (value !== atFocus.current) setRemote(value); // מישהו אחר שינה בזמן שאני כאן: לא דורסים את מה שאני כותב
  }, [value, focus]);
  const rect = remote !== null && ref.current ? ref.current.getBoundingClientRect() : null;
  return (
    <>
      <input
        {...rest}
        ref={ref}
        value={draft}
        readOnly={locked || rest.readOnly}
        aria-readonly={locked || undefined}
        className={(rest.className ?? "") + (locked ? " locked" : "")}
        onFocus={() => {
          setFocus(true);
          atFocus.current = value;
          if (live && !holder) {
            myStart.current = Date.now();
            ctx?.setTyping(live);
          }
        }}
        onChange={(e) => {
          if (locked) return;
          setDraft(e.target.value);
          if (live) {
            if (!myStart.current) myStart.current = Date.now();
            ctx?.setTyping(live);
          }
        }}
        onBlur={() => {
          setFocus(false);
          setRemote(null);
          myStart.current = 0;
          if (live) ctx?.setTyping(null);
          if (draft !== value) onCommit(draft);
        }}
      />
      {locked && holder && ref.current && (
        <span className="lock-tag" style={{ top: ref.current.offsetTop - 9, left: ref.current.offsetLeft + 4 }}>
          🔒 {holder.name} מקליד…
        </span>
      )}
      {rect &&
        createPortal(
          <div className="remote-bar" role="status" style={{ top: rect.bottom + 4, left: Math.max(8, rect.left), maxWidth: Math.min(420, window.innerWidth - 16) }}>
            <span>
              {ctx?.by || "מישהו"} שינה ל-&quot;{remote || "(ריק)"}&quot;
            </span>
            <button
              className="btn sm"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setDraft(remote ?? "");
                atFocus.current = remote ?? "";
                setRemote(null);
              }}
            >
              קח את שלו
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
