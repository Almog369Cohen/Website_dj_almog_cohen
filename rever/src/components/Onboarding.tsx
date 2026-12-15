"use client";
/**
 * היכרות לצוות: שלוש שכבות שמתווספות מעל המסכים הקיימים, בלי לשנות אותם.
 * 1. WelcomeModal: מסך פתיחה בכניסה הראשונה של כל עובד (פעם אחת)
 * 2. FirstSteps: כרטיס "צעדים ראשונים" בראש "היום", 5 פעולות אמיתיות (מסומנות ב-markStep)
 * 3. HelpTip: "?" ליד כותרת המסך, משפט אחד בעברית פשוטה. Esc / לחיצה בחוץ סוגרים
 * הכל במכשיר (src/lib/onboarding.ts), לפי מזהה העובד. לא בדף הזוג (/e) ולא אצל ספקים: רק בתוך Shell של הצוות.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { EVENT, STEPS, onboardingOff, patchOnb, readOnb, resetOnb, type OnbState } from "@/lib/onboarding";
import { Modal } from "./ui";
import "./onboarding.css";

/** מצב ההיכרות של העובד המחובר, מתעדכן כשמשהו מסומן (גם מלשונית אחרת) */
function useOnb() {
  const { me } = useStore();
  const id = me?.id ?? "";
  const [s, setS] = useState<{ st: OnbState; off: boolean } | null>(null);
  useEffect(() => {
    if (!id) return;
    const load = () => setS({ st: readOnb(id), off: onboardingOff() });
    load();
    window.addEventListener(EVENT, load);
    window.addEventListener("storage", load);
    return () => (window.removeEventListener(EVENT, load), window.removeEventListener("storage", load));
  }, [id]);
  return { id, s };
}

export function WelcomeModal() {
  const { me } = useStore();
  const { id, s } = useOnb();
  const show = !!id && !!s && !s.off && !s.st.seen;
  if (!show) return null;
  return <Welcome id={id} name={String(me?.name ?? "").trim()} />;
}

function Welcome({ id, name }: { id: string; name: string }) {
  const go = useRef<HTMLButtonElement>(null);
  // הפוקוס על "יאללה, מתחילים" (השכבה כבר מחוברת לדף כשהאפקט רץ)
  useEffect(() => go.current?.focus(), []);
  const close = () => patchOnb({ seen: true }, id);
  return (
    <Modal title={`ברוכים הבאים לרבר${name ? ", " + name : ""}`} onClose={close}>
      <div className="onb-welcome" data-testid="onb-welcome">
        <p className="onb-lead">3 דברים שעושים כאן כל יום:</p>
        <ul className="onb-rows">
          <li>
            <span className="onb-ic" aria-hidden="true">☀️</span>
            <b>היום</b>
            <span className="muted">מה יש לך היום</span>
          </li>
          <li>
            <span className="onb-ic" aria-hidden="true">📅</span>
            <b>יומן</b>
            <span className="muted">פגישות וסיורים</span>
          </li>
          <li>
            <span className="onb-ic" aria-hidden="true">✅</span>
            <b>משימות</b>
            <span className="muted">מה לסגור</span>
          </li>
        </ul>
        <button type="button" className="btn pri onb-go" onClick={close} ref={go} data-testid="onb-go">
          יאללה, מתחילים
        </button>
      </div>
    </Modal>
  );
}

export function FirstSteps() {
  const { id, s } = useOnb();
  if (!id || !s || s.off || s.st.hidden) return null;
  const done = STEPS.filter((x) => s.st.steps.includes(x.id)).length;
  if (done >= STEPS.length) return null;
  return (
    <section className="card onb-steps" aria-labelledby="onb-steps-h" data-testid="onb-steps">
      <div className="onb-steps-h">
        <h2 id="onb-steps-h">צעדים ראשונים</h2>
        <span className="tag t-gold onb-count" data-testid="onb-count">
          {done} מתוך {STEPS.length}
        </span>
        <button type="button" className="onb-x" aria-label="הסתרת הצעדים הראשונים" onClick={() => patchOnb({ hidden: true }, id)} data-testid="onb-hide">
          ✕
        </button>
      </div>
      <ol className="onb-list">
        {STEPS.map((x) => {
          const ok = s.st.steps.includes(x.id);
          return (
            <li key={x.id} className={ok ? "done" : ""} data-step={x.id}>
              <span className="onb-mark" aria-hidden="true">{ok ? "✓" : ""}</span>
              <span className="onb-t">{x.label}</span>
              {ok && <span className="onb-sr"> (בוצע)</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** "?" ליד כותרת: משפט הסבר אחד. כפתור עם aria-label, Esc סוגר ומחזיר פוקוס */
export function HelpTip({ text, label = "מה יש במסך הזה?" }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const pid = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const close = useCallback((focus: boolean) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  }, []);
  // ההסבר תמיד כולו בתוך המסך: ממוקם (fixed) מתחת ל-"?", צמוד לצד ההתחלה (ימין), ונדחף פנימה אם חורג.
  // fixed ולא absolute: חלונית שחורגת לא מרחיבה את הדף (בטלפון זה היה מוסיף גלילה לרוחב)
  useLayoutEffect(() => {
    const el = pop.current;
    const b = btn.current;
    if (!open || !el || !b) return;
    const fit = () => {
      const r = b.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const gap = 8;
      const w = el.offsetWidth;
      const rtl = getComputedStyle(b).direction === "rtl";
      let left = rtl ? r.right - w : r.left;
      left = Math.max(gap, Math.min(left, vw - gap - w));
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(r.bottom + 6)}px`;
    };
    fit();
    const onScroll = () => close(false);
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", onScroll, true);
    return () => (window.removeEventListener("resize", fit), window.removeEventListener("scroll", onScroll, true));
  }, [open, close]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") (e.stopPropagation(), close(true));
    };
    const down = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", down);
    return () => (document.removeEventListener("keydown", key, true), document.removeEventListener("pointerdown", down));
  }, [open, close]);
  return (
    <span className="hlp" ref={wrap}>
      <button
        type="button"
        ref={btn}
        className="hlp-b"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? pid : undefined}
        onClick={(e) => (e.stopPropagation(), setOpen((x) => !x))}
        data-testid="help-btn"
      >
        <span className="hlp-c" aria-hidden="true">
          ?
        </span>
      </button>
      {open && (
        <span className="hlp-pop" ref={pop} id={pid} role="note" data-testid="help-pop">
          {text}
        </span>
      )}
    </span>
  );
}

/** בהגדרות: מחזיר את מסך הפתיחה ואת "צעדים ראשונים" לעובד המחובר */
export function OnboardingReset() {
  const { me, toast } = useStore();
  if (!me) return null;
  return (
    <button
      type="button"
      className="link onb-reset ml"
      data-testid="onb-reset"
      onClick={() => {
        resetOnb(me.id);
        toast("ההיכרות תוצג שוב");
      }}
    >
      הצגת ההיכרות מחדש
    </button>
  );
}

/** המשפטים של "?" לכל מסך ראשי */
export const HELP = {
  today: "כאן מה שמחכה לך היום: פגישות, למי לחזור ומה נתקע. מתחילים מלמעלה.",
  calendar: "כאן כל הפגישות והסיורים. לוחצים על יום או על ״+ הוספה״ כדי לקבוע פגישה.",
  tasks: "כאן כל מה שצריך לסגור. לוחצים על משימה ואז ״✓ הושלם״ כשסיימתם.",
  leads: "כאן כל מי שפנה אליכם. לוחצים על הוואטסאפ הירוק כדי לענות.",
  events: "כאן כל האירועים שנסגרו. לוחצים על אירוע כדי לראות לו״ז, ספקים וצ׳קליסט.",
  suppliers: "כאן כל הספקים שעובדים איתכם. מכאן מוסיפים ספק לאירוע או מציעים אותו לזוג.",
  finance: "כאן רואים כמה רבר מרוויחה מכל אירוע (שכר הפקה ורווח מספקים), וכמה הזוגות שילמו וכמה עוד מגיע.",
  balance: "כאן רואים את ההכנסה של רבר (שכר הפקה ורווח מספקים), את הוצאות העסק ומה נשאר. התקציב של הזוגות לא נספר כהכנסה.",
  settings: "כאן מגדירים את הצוות, ההרשאות והחיבורים. שינוי כאן משפיע על כולם.",
} as const;
