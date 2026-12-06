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

/** "מקליד כאן" / נעילה / "X שינה ל-…" לשדה אחד בכרטיס חי. dirty = כבר הקלדתי בשדה (מה שהקלדתי לא ננעל) */
function useFieldLive(live: string | undefined, dirty: boolean) {
  const ctx = useLive();
  const holder = live && ctx ? lockHolder(ctx.peers, live) : undefined;
  const claim = ctx?.myClaim?.();
  const iHold = !!claim && claim.at === live && !!claim.since && (!holder || claim.since < holder.since);
  // נעול = מישהו אחר מקליד כאן ואני לא התחלתי לפניו. מה שכבר הקלדתי נשאר ונשמר
  const locked = !!holder && !iHold;
  return { ctx, holder, locked, dirty, typing: () => live && ctx?.setTyping(live), stop: () => live && ctx?.setTyping(null) };
}

function LockTag({ el, name }: { el: HTMLElement | null; name: string }) {
  if (!el) return null;
  return (
    <span className="lock-tag" style={{ top: el.offsetTop - 9, left: el.offsetLeft + 4 }}>
      🔒 {name} מקליד…
    </span>
  );
}

/** פס "גל שינה ל-… [קח את שלו]" מתחת לשדה (מה שאני כתבתי לא נדרס) */
function RemoteBar({ el, by, remote, onTake }: { el: HTMLElement | null; by?: string; remote: string; onTake(): void }) {
  if (!el || typeof document === "undefined") return null;
  const rect = el.getBoundingClientRect();
  return createPortal(
    <div className="remote-bar" role="status" style={{ top: rect.bottom + 4, left: Math.max(8, rect.left), maxWidth: Math.min(420, window.innerWidth - 16) }}>
      <span>
        {by || "מישהו"} שינה ל-&quot;{remote.length > 60 ? remote.slice(0, 60) + "…" : remote || "(ריק)"}&quot;
      </span>
      <button className="btn sm" onMouseDown={(e) => e.preventDefault()} onClick={onTake}>
        קח את שלו
      </button>
    </div>,
    document.body,
  );
}

/**
 * שדה שנשמר ביציאה ממנו (שורה אחת / כמה שורות), ותמיד מציג את מה שבאמת נשמר: אם השמירה נכשלה / מישהו אחר שינה,
 * הערך מתעדכן מהנתונים (כל עוד לא מקלידים בו כרגע). במקום defaultValue, שנשאר עם טקסט שלא נשמר.
 * live = איפה זה (למשל "plan:requests", "suppliers:<id>:name"). בכרטיס חי: "✎ גל מקליד", נעילה למי שלא התחיל
 * ראשון, ואם מישהו שינה בזמן שאני כותב: מה שאני כתבתי נשאר + פס "גל שינה ל-…". נשמר רק אם באמת הקלידו.
 */
function useCommit(value: string, onCommit: (v: string) => void, live?: string) {
  const [draft, setDraft] = useState(value);
  const [focus, setFocus] = useState(false);
  const [remote, setRemote] = useState<string | null>(null);
  const atFocus = useRef(value); // מה שהיה בשדה כשהתחלתי (לא מתעדכן ברקע)
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const dirty = focus && draft !== atFocus.current;
  const L = useFieldLive(live, dirty);
  useEffect(() => {
    if (!focus || !dirty) {
      setDraft(value);
      atFocus.current = value;
      setRemote(null);
    } else if (value !== atFocus.current) setRemote(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focus]);
  const props = {
    ref,
    value: draft,
    readOnly: L.locked,
    "aria-readonly": L.locked || undefined,
    onFocus: () => {
      setFocus(true);
      atFocus.current = value;
      setDraft(value);
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (L.locked) return; // שדה נעול: לא מקלידים ולא משדרים "מקליד"
      setDraft(e.target.value);
      L.typing();
    },
    onBlur: () => {
      setFocus(false);
      L.stop();
      if (draft !== atFocus.current) {
        // מה שהקלדתי נשמר תמיד. אם מישהו שינה בינתיים: הערך שלו לא נעלם (היסטוריה + הודעה)
        if (value !== atFocus.current && draft !== value) L.ctx?.overwrote?.(live ?? "", value);
        onCommit(draft);
      }
      setRemote(null);
    },
  };
  const extra = (
    <>
      {L.locked && L.holder && <LockTag el={ref.current} name={L.holder.name} />}
      {remote !== null && (
        <RemoteBar
          el={ref.current}
          by={L.ctx?.by}
          remote={remote}
          onTake={() => {
            setDraft(remote);
            atFocus.current = remote;
            setRemote(null);
          }}
        />
      )}
    </>
  );
  return { props, extra, locked: L.locked };
}

type CommitProps<E> = Omit<E, "value" | "defaultValue" | "onChange" | "onBlur" | "onFocus" | "ref"> & { value: string; onCommit(v: string): void; live?: string };

export function CommitInput({ value, onCommit, live, className, ...rest }: CommitProps<React.InputHTMLAttributes<HTMLInputElement>>) {
  const c = useCommit(value, onCommit, live);
  return (
    <>
      <input {...rest} {...c.props} className={(className ?? "") + (c.locked ? " locked" : "")} />
      {c.extra}
    </>
  );
}

export function CommitArea({ value, onCommit, live, className, ...rest }: CommitProps<React.TextareaHTMLAttributes<HTMLTextAreaElement>>) {
  const c = useCommit(value, onCommit, live);
  return (
    <>
      <textarea {...rest} {...c.props} className={(className ?? "") + (c.locked ? " locked" : "")} />
      {c.extra}
    </>
  );
}

/**
 * שדה בחלון עריכה (נשמר בכפתור "שמירה"): גם כאן רואים מי מקליד, השדה ננעל למי שעוד לא הקליד בו,
 * ואם מישהו שינה את הערך מאז שהחלון נפתח: "גל שינה ל-… [קח את שלו]". current = מה שבשרת עכשיו, initial = כשנפתח.
 */
export function LiveText({ live, value, onChange, current, initial, multiline, className, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement> & React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & { live?: string; value: string; onChange(v: string): void; current?: string; initial?: string; multiline?: boolean }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const touched = value !== (initial ?? value);
  const L = useFieldLive(live, touched);
  const lockedNow = L.locked && !touched; // מה שכבר הקלדתי לא ננעל
  const remote = current !== undefined && initial !== undefined && current !== initial && value !== current ? current : null;
  const props = {
    ...rest,
    ref,
    value,
    readOnly: lockedNow || rest.readOnly,
    className: (className ?? "") + (lockedNow ? " locked" : ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (lockedNow) return;
      onChange(e.target.value);
      L.typing();
    },
    onBlur: () => L.stop(),
  };
  return (
    <>
      {multiline ? <textarea {...props} /> : <input {...props} />}
      {lockedNow && L.holder && <small className="live-note">🔒 {L.holder.name} מקליד כאן…</small>}
      {remote !== null && (
        <small className="live-note remote">
          {L.ctx?.by || "מישהו"} שינה ל-&quot;{remote.length > 60 ? remote.slice(0, 60) + "…" : remote || "(ריק)"}&quot;{" "}
          <button type="button" className="link" onClick={() => onChange(remote)}>
            קח את שלו
          </button>
        </small>
      )}
    </>
  );
}
