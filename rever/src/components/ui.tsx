"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { lockHolder, useLive } from "@/lib/live";
import { registerConfirmHost, type ConfirmOpts, type PendingConfirm } from "@/lib/confirm";
import { clearDraft, draftKey, readDraft, saveDraft } from "@/lib/drafts";
import { useSheetHistory } from "@/lib/nav";
import { enterIntent } from "@/lib/enterSubmit";
import { confirmLeave, hasUnsaved } from "@/lib/unsaved";
import { normalizePhone } from "@/lib/phone";
export { askConfirm, type ConfirmOpts } from "@/lib/confirm";
import type { LeadStatus } from "@/lib/types";
import { statusLabel } from "@/lib/types";

export function StatusTag({ s }: { s: LeadStatus }) {
  return <span className={"tag s-" + s}>{s === "won" ? statusLabel(s) + " ✓" : statusLabel(s)}</span>;
}

const AV: Record<LeadStatus, [string, string]> = {
  new: ["var(--bluebg)", "var(--blue)"],
  talk: ["var(--orangebg)", "var(--orangetx)"],
  meeting: ["var(--violetbg)", "var(--violettx)"],
  quote: ["var(--goldbg)", "var(--goldtx)"],
  won: ["var(--greenbg)", "var(--green)"],
  lost: ["#f0f1f3", "var(--muted)"],
};
export function Avatar({ text, s, late }: { text: string; s: LeadStatus; late?: boolean }) {
  const [bg, fg] = late ? ["var(--redbg)", "var(--red)"] : AV[s];
  return (
    <div className="av" style={{ background: bg, color: fg }} aria-hidden="true">
      {text}
    </div>
  );
}

/**
 * שכבת חלון (מודאל אמיתי, נגישות): מרונדרת ב-body (portal), כל השאר inert (מקלדת וקורא מסך לא מגיעים לרקע),
 * פוקוס לשדה הראשון, Tab נשאר בתוך החלון, Esc סוגר (רק את העליון כשיש כמה), ובסגירה הפוקוס חוזר למי שפתח.
 * משמש את Modal ואת החיפוש (⌘K).
 */
const layers: HTMLElement[] = [];
const FIELDS = "[autofocus],input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled])";
const FOCUSABLE = "a[href],button:not([disabled]),input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex='-1'])";
const TEXT_ENTRY = "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=color]),textarea,select,[contenteditable=true]";
export const touchScreen = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer:coarse)").matches;
export function Layer({ onClose, children, dismissRef }: { onClose: () => void; children: React.ReactNode; /** סגירה ב-✕ / רקע: מוציאה גם את הרשומה מההיסטוריה */ dismissRef?: React.MutableRefObject<(() => void) | null> }) {
  // השכבה נוצרת מיד ומחוברת לדף לפני הציור (useLayoutEffect): החלון מופיע באותו רינדור שבו נפתח
  const [host] = useState<HTMLElement | null>(() => (typeof document === "undefined" ? null : Object.assign(document.createElement("div"), { className: "layer-host" })));
  const close = useRef(onClose);
  close.current = onClose;
  // היסטוריה: החלון נרשם (pushState). "אחורה" / החלקה סוגרים אותו; Esc / ✕ / רקע = history.back (src/lib/nav.ts)
  // יש שינויים שלא נשמרו (src/lib/unsaved.ts): ✕ / רקע / Esc / "אחורה" שואלים קודם. "ביטול" בטופס = יציאה בלי שאלה
  const dismiss0 = useSheetHistory(onClose, true, { dirty: () => hasUnsaved(host), ask: () => confirmLeave(host) });
  const dismiss = () => void confirmLeave(host).then((ok) => ok && dismiss0());
  const dismissR = useRef(dismiss);
  dismissR.current = dismiss;
  if (dismissRef) dismissRef.current = dismiss;
  useLayoutEffect(() => {
    const h = host;
    if (!h) return;
    document.body.appendChild(h);
    const opener = document.activeElement as HTMLElement | null;
    layers.push(h);
    const inerted = [...document.body.children].filter((e) => e !== h && !e.hasAttribute("inert"));
    inerted.forEach((e) => e.setAttribute("inert", ""));
    const key = (e: KeyboardEvent) => {
      if (layers[layers.length - 1] !== h) return;
      if (e.key === "Escape") {
        if (e.defaultPrevented) return; // שדה שטיפל ב-Esc בעצמו (ביטול עריכה): החלון נשאר פתוח
        e.preventDefault();
        dismissR.current();
        return;
      }
      if (e.key !== "Tab") return;
      const all = [...h.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && (document.activeElement === first || !h.contains(document.activeElement))) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && (document.activeElement === last || !h.contains(document.activeElement))) (e.preventDefault(), first.focus());
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      layers.splice(layers.indexOf(h), 1);
      inerted.forEach((e) => e.removeAttribute("inert"));
      h.remove();
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [host]);
  // פוקוס לשדה הראשון: אחרי שהתוכן כבר בתוך השכבה (הרינדור הראשון שלה).
  // מסך מגע (pointer:coarse): לא לשדה (המקלדת קופצת ומסתירה את הבחירות המהירות), אלא לכותרת החלון (tabIndex=-1).
  // חלון בלי כותרת (החיפוש ⌘K): כרגיל, השדה הוא כל העניין
  useEffect(() => {
    if (!host) return;
    const heading = touchScreen() ? host.querySelector<HTMLElement>("[role=dialog] h1, [role=dialog] h2, [role=dialog] h3") : null;
    if (heading) {
      const a = document.activeElement as HTMLElement | null;
      if (a && host.contains(a) && !a.matches(TEXT_ENTRY)) return; // autoFocus על כפתור (למשל "מחר"): לא פותח מקלדת
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      return;
    }
    if (host.contains(document.activeElement)) return; // autoFocus כבר עשה את שלו
    (host.querySelector<HTMLElement>(FIELDS) ?? host.querySelector<HTMLElement>(FOCUSABLE))?.focus();
  }, [host]);
  return host ? createPortal(children, host) : null;
}

/* ── מערכת הכפתורים (globals.css: --ctl-h / --ctl-h-sm / --ctl-h-lg) ──
 * גדלים: sm 32 / md 40 / lg 48 (בטלפון 40+מגע 44 / 44 / 52).
 * וריאנטים: pri — כהה, אחד לכותרת דף ואחד לכרטיס; secondary (ברירת מחדל); ghost; danger — לבן + אדום (מלא רק בחלון אישור: solid); wa — רק כשזו הפעולה הראשית.
 * הקלאסים הישנים (.btn / .btn.sm / .gl-btn / .ib / .fl / .chip) ממופים לאותם גדלים ב-CSS. */
type BtnVariant = "pri" | "secondary" | "ghost" | "danger" | "wa";
type BtnSize = "sm" | "md" | "lg";
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Button({ variant = "secondary", size = "md", solid, className, type = "button", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize; solid?: boolean }) {
  return <button type={type} className={cx("btn", variant !== "secondary" && variant, size !== "md" && size, solid && "solid", className)} {...rest} />;
}

/** כפתור אייקון: חייב שם (aria-label). danger: "הסרה" באדום עמום (במקום ✕ זעיר) */
export function IconButton({ label, size = "md", tone, className, children, type = "button", ...rest }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { label: string; size?: "sm" | "md"; tone?: "danger" }) {
  return (
    <button type={type} className={cx("ib", size === "sm" && "sm", tone === "danger" && "rm", className)} aria-label={label} title={label} {...rest}>
      <span aria-hidden="true">{children ?? (tone === "danger" ? "🗑" : null)}</span>
    </button>
  );
}

/** צ'יפ: מתג / מסנן. on = מילוי כהה (לא זהב) */
export function Chip({ on, className, type = "button", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return <button type={type} aria-pressed={on} className={cx("chip", on && "on", className)} {...rest} />;
}

/** בורר מקטעים: גובה אחד (md = כמו שדה; sm) */
export function Seg<T extends string>({ value, options, onChange, label, size = "md", className }: { value: T; options: { id: T; label: React.ReactNode }[]; onChange(v: T): void; label: string; size?: "sm" | "md"; className?: string }) {
  return (
    <div className={cx("seg", size === "sm" && "sm", className)} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} className={o.id === value ? "on" : undefined} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** חלון. sheet: בטלפון נפתח מלמטה (גיליון), במחשב כמו חלון רגיל */
export function Modal({ title, onClose, children, sheet }: { title: string; onClose: () => void; children: React.ReactNode; sheet?: boolean }) {
  const tid = useId();
  const dismiss = useRef<(() => void) | null>(null);
  const close = () => (dismiss.current ?? onClose)();
  return (
    <Layer onClose={onClose} dismissRef={dismiss}>
      <div className={"overlay" + (sheet ? " sheet-ov" : "")} onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby={tid}>
          <div className="row">
            <h3 id={tid} tabIndex={-1}>
              {title}
            </h3>
            <button className="ib ml" onClick={close} aria-label="סגירה">
              ✕
            </button>
          </div>
          {children}
        </div>
      </div>
    </Layer>
  );
}

/**
 * חלון אישור אחד לכל המערכת (במקום confirm של הדפדפן): הכותרת = הפעולה, שורה עם התוצאה (ומספרים),
 * כפתור פעולה (אדום כשזה הורס / מוחק) ו"ביטול" שמקבל את הפוקוס, כך ש-Enter לא מאשר בטעות (enterConfirms: אישור קל, הפוקוס על הפעולה). שימוש: askConfirm (src/lib/confirm.ts)
 */
export function ConfirmDialog({ title, body, verb, danger = true, enterConfirms, onConfirm, onCancel }: ConfirmOpts & { onConfirm(): void; onCancel(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  // ברירת מחדל: הפוקוס על "ביטול" (Enter לא מאשר בטעות). enterConfirms (אישור קל והפיך): על הפעולה, Enter = אישור
  useEffect(() => (enterConfirms && !danger ? yes : cancel).current?.focus(), [danger, enterConfirms]);
  return (
    <Modal title={title} onClose={onCancel}>
      <div className="confirm-dlg" role="alertdialog" aria-label={title}>
        {body && <div className="confirm-body">{body}</div>}
        <div className="mfoot">
          <button type="button" ref={yes} className={"btn " + (danger ? "danger solid" : "pri")} onClick={onConfirm} data-testid="confirm-yes">
            {verb}
          </button>
          <button type="button" className="btn" ref={cancel} onClick={onCancel} data-testid="confirm-no">
            ביטול
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ConfirmHost() {
  const [q, setQ] = useState<PendingConfirm | null>(null);
  useEffect(() => {
    registerConfirmHost((p) => setQ((cur) => (cur ? (p.resolve(false), cur) : p))); // אחד בכל פעם
    return () => registerConfirmHost(null);
  }, []);
  if (!q) return null;
  const done = (ok: boolean) => (q.resolve(ok), setQ(null));
  return <ConfirmDialog {...q} onConfirm={() => done(true)} onCancel={() => done(false)} />;
}

export function Field({ label, full, children }: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={"f" + (full ? " full" : "")}>
      <FieldLabel>{label}</FieldLabel>
      {children}
    </div>
  );
}

/**
 * תווית של שדה בטופס (.f): מחוברת לשדה שאחריה (htmlFor + id), כדי שקורא מסך יקריא אותה ושלחיצה עליה תתמקד בשדה.
 * השדה = האח הבא, או השדה הראשון בתוכו (input / select / textarea). id שכבר קיים נשמר
 */
export function FieldLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLLabelElement>(null);
  const id = useId();
  useEffect(() => {
    const l = ref.current;
    const n = l?.nextElementSibling;
    if (!l || !n) return;
    const ctl = n.matches("input:not([type=hidden]),select,textarea") ? n : n.querySelector("input:not([type=hidden]),select,textarea");
    if (!ctl) return;
    if (!ctl.id) ctl.id = "f" + id.replace(/[^a-zA-Z0-9_-]/g, "");
    l.htmlFor = ctl.id;
  });
  return (
    <label ref={ref} className={className}>
      {children}
    </label>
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
function useCommit(value: string, onCommit: (v: string) => void, live?: string, field?: string) {
  const [draft, setDraft] = useState(value);
  const [focus, setFocus] = useState(false);
  const [remote, setRemote] = useState<string | null>(null);
  const atFocus = useRef(value); // מה שהיה בשדה כשהתחלתי (לא מתעדכן ברקע)
  const cancelled = useRef(false); // Esc: יציאה בלי לשמור
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const dirty = focus && draft !== atFocus.current;
  const L = useFieldLive(live, dirty);
  // טיוטה (src/lib/drafts.ts): מה שמקלידים נשמר במכשיר תוך כדי, ונשמר לשרת גם כשהטאב מוסתר / נסגר (בלי blur)
  const key = () => draftKey(live ?? field);
  const cur = useRef({ draft, focus, value, onCommit });
  cur.current = { draft, focus, value, onCommit };
  useEffect(() => {
    const flush = () => {
      const c = cur.current;
      if (!c.focus || c.draft === atFocus.current) return;
      atFocus.current = c.draft;
      c.onCommit(c.draft);
      clearDraft(key());
    };
    const onVis = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flush);
    return () => (document.removeEventListener("visibilitychange", onVis), window.removeEventListener("pagehide", flush));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, field]);
  // אחרי כניסה מחדש / רענון: טיוטה שלא נשמרה. השדה לא השתנה מאז = נשמרת עכשיו; השתנה = חוזרת לשדה כשנכנסים אליו
  useEffect(() => {
    const d = readDraft(key());
    if (!d || focus) return;
    if (d.v === value) clearDraft(key());
    else if (d.base === value) {
      atFocus.current = d.v;
      setDraft(d.v);
      onCommit(d.v);
      clearDraft(key());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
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
    "data-autosave": "", // נשמר ביציאה: לא "שינויים שלא נשמרו" (src/lib/unsaved.ts)
    readOnly: L.locked,
    "aria-readonly": L.locked || undefined,
    onFocus: () => {
      setFocus(true);
      atFocus.current = value;
      const d = readDraft(key()); // טיוטה שלא נשמרה (השדה השתנה מאז): חוזרת לשדה, נשמרת ביציאה ממנו
      setDraft(d && d.v !== value ? d.v : value);
    },
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (L.locked) return; // שדה נעול: לא מקלידים ולא משדרים "מקליד"
      setDraft(e.target.value);
      saveDraft(key(), e.target.value, atFocus.current);
      L.typing();
    },
    // Enter = שמירה (יציאה מהשדה); בשדה כמה שורות Shift+Enter = שורה חדשה. Esc = ביטול מה שהקלדתי
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key === "Escape" && draft !== atFocus.current) {
        e.preventDefault();
        cancelled.current = true;
        setDraft(atFocus.current);
        e.currentTarget.blur();
        return;
      }
      if (enterIntent(e.nativeEvent, e.currentTarget) !== "submit") return;
      e.preventDefault();
      e.currentTarget.blur();
    },
    onBlur: () => {
      setFocus(false);
      L.stop();
      if (cancelled.current) {
        cancelled.current = false;
        clearDraft(key());
        setDraft(atFocus.current);
        setRemote(null);
        return;
      }
      // טלפון: אותו ניקוי כמו בכל שדה טלפון (src/lib/phoneInput.ts). כאן כי ה-onBlur רואה את הטיוטה שלפני הניקוי
      const out = ref.current?.type === "tel" ? normalizePhone(draft) : draft;
      if (out !== draft) setDraft(out);
      if (out !== atFocus.current) {
        // מה שהקלדתי נשמר תמיד. אם מישהו שינה בינתיים: הערך שלו לא נעלם (היסטוריה + הודעה)
        if (value !== atFocus.current && out !== value) L.ctx?.overwrote?.(live ?? "", value);
        onCommit(out);
      }
      clearDraft(key());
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
  return { props, extra, locked: L.locked, focus };
}

type CommitProps<E> = Omit<E, "value" | "defaultValue" | "onChange" | "onBlur" | "onFocus" | "onKeyDown" | "ref"> & { value: string; onCommit(v: string): void; live?: string };

/** display: איך הערך נראה כשלא עורכים (למשל ₪9,000). בעריכה: הערך הגולמי */
/** מזהה השדה לטיוטה כשאין live: רק name מפורש (לא placeholder: שורות ברשימה חולקות אותו, וטיוטה הייתה עוברת לשורה אחרת) */
const fieldId = (r: { name?: string }) => r.name || undefined;

export function CommitInput({ value, onCommit, live, className, display, ...rest }: CommitProps<React.InputHTMLAttributes<HTMLInputElement>> & { display?: (v: string) => string }) {
  const c = useCommit(value, onCommit, live, fieldId(rest));
  const shown = display && !c.focus ? { value: display(c.props.value) } : null;
  return (
    <>
      <input enterKeyHint="done" {...rest} {...c.props} {...shown} className={(className ?? "") + (c.locked ? " locked" : "")} />
      {c.extra}
    </>
  );
}

export function CommitArea({ value, onCommit, live, className, ...rest }: CommitProps<React.TextareaHTMLAttributes<HTMLTextAreaElement>>) {
  const c = useCommit(value, onCommit, live, fieldId(rest));
  return (
    <>
      <textarea enterKeyHint="done" {...rest} {...c.props} className={(className ?? "") + (c.locked ? " locked" : "")} />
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
