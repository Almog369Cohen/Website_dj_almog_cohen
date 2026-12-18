"use client";
import { BrandLogo } from "./BrandLogo";
import { useSystemHealth } from "./SystemHealth";
import { ConfirmHost, Modal } from "./ui";
import { askConfirm } from "@/lib/confirm";
import { useOfficeLive } from "@/lib/live";
import { SaveStatus } from "./SaveStatus";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { installNav, navKey, recordNav, syncHref, useSheetHistory } from "@/lib/nav";
import { isTyping, overlayOpen } from "./BackBar";
import "./mobile.css";
import { QuickAddFab } from "./QuickAdd";
import { SearchPalette, useSearchShortcut } from "./SearchPalette";
import { usePullSheet } from "./ImportSheet";
import { AddDocument } from "./AddDocument";
import { useStore } from "@/lib/store";
import { onServer, sheetsUrl } from "@/lib/repo";
import { useAuth } from "@/lib/auth";
import { initials, isDueToday } from "@/lib/format";
import type { Perm } from "@/lib/types";
import type { LabelKey } from "@/lib/labels";
import { LabelsProvider, T, useLabelEdit } from "./Labels";
import { WelcomeModal } from "./Onboarding";
import { setOnboardingStaff } from "@/lib/onboarding";

/**
 * הניווט: "בית" הוא מרכז העבודה של כל הצוות. "כספת" (כספים + מאזן) רק לגל וליאל: אצל התפעול היא לא מופיעה בכלל.
 * match = כתובות נוספות ששייכות לאותו פריט (למשל מאזן שייך לכספת)
 */
// הטקסטים לפי מפתח (src/lib/labels.ts). הלוגיקה (נתיב, הרשאה) לא תלויה בטקסט
const NAV: { href: string; e: string; label: LabelKey; perm?: Perm; match?: string[] }[] = [
  { href: "/today", e: "☀️", label: "nav.today" },
  { href: "/tasks", e: "✅", label: "nav.tasks" },
  { href: "/leads", e: "👥", label: "nav.leads" },
  { href: "/calendar", e: "📅", label: "nav.calendar" },
  { href: "/events", e: "📋", label: "nav.events" },
  { href: "/suppliers", e: "🤝", label: "nav.suppliers" },
  { href: "/messages", e: "💬", label: "nav.messages" },
  { href: "/finance", e: "🔒", label: "nav.finance", perm: "vault", match: ["/balance"] },
  { href: "/settings", e: "⚙️", label: "nav.settings", perm: "settings" },
];
/**
 * בטלפון (<900px): סרגל תחתון עם 5 לשוניות + "☰ עוד" (שאר המסכים והתנתקות). במחשב: התפריט בצד.
 * אותם שמות בשניהם (labels: nav.*, אפשר לערוך בהגדרות). אירועים = עבודה יומית, ולכן בסרגל (6 × ~65px ב-390)
 */
const TABS: { href: string; e: string; label: LabelKey }[] = [
  { href: "/today", e: "☀️", label: "nav.today" },
  { href: "/leads", e: "👥", label: "nav.leads" },
  { href: "/events", e: "📋", label: "nav.events" },
  { href: "/calendar", e: "📅", label: "nav.calendar" },
  { href: "/tasks", e: "✅", label: "nav.tasks" },
];
const inTabs = (href: string) => TABS.some((t) => t.href === href);

/** הודעות הבדיקה של הדפדפן ("Please fill out this field") בעברית, בכל טופס במערכת */
function useHebrewValidation() {
  useEffect(() => {
    const msg = (el: HTMLInputElement) => {
      const v = el.validity;
      if (v.valueMissing) return el.type === "checkbox" ? "צריך לסמן" : el.tagName === "SELECT" ? "צריך לבחור" : "צריך למלא את השדה הזה";
      if (v.typeMismatch) return el.type === "email" ? "כתובת מייל לא תקינה" : el.type === "url" ? "קישור לא תקין (צריך להתחיל ב-https://)" : "ערך לא תקין";
      if (v.rangeUnderflow) return `לפחות ${el.min}`;
      if (v.rangeOverflow) return `עד ${el.max}`;
      if (v.tooShort) return `לפחות ${el.minLength} תווים`;
      if (v.patternMismatch) return el.title || "ערך לא תקין";
      if (v.badInput) return "ערך לא תקין";
      return "";
    };
    const onInvalid = (e: Event) => {
      const el = e.target as HTMLInputElement;
      if (!el || typeof el.setCustomValidity !== "function") return;
      el.setCustomValidity("");
      if (!el.validity.valid) el.setCustomValidity(msg(el));
    };
    const onInput = (e: Event) => {
      const el = e.target as HTMLInputElement;
      if (el && typeof el.setCustomValidity === "function") el.setCustomValidity("");
    };
    document.addEventListener("invalid", onInvalid, true);
    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onInput, true);
    return () => (document.removeEventListener("invalid", onInvalid, true), document.removeEventListener("input", onInput, true), document.removeEventListener("change", onInput, true));
  }, []);
}

/** המקלדת פתוחה בטלפון (שדה טקסט בפוקוס / המסך התכווץ): הסרגל והכפתור הצף מתחבאים */
function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const typing = (el: Element | null) => !!el && (el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "range", "file", "color"].includes((el as HTMLInputElement).type)) || (el as HTMLElement).isContentEditable);
    const vv = window.visualViewport;
    const check = () => setOpen(matchMedia("(max-width: 900px)").matches && (typing(document.activeElement) || (!!vv && window.innerHeight - vv.height > 150)));
    const later = () => setTimeout(check, 0);
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", later);
    vv?.addEventListener("resize", check);
    return () => (document.removeEventListener("focusin", check), document.removeEventListener("focusout", later), vv?.removeEventListener("resize", check));
  }, []);
  return open;
}
/** כל מסך שנפתח נרשם במחסנית הניווט (src/lib/nav.ts): "→ חזרה" יודע אם המסך הקודם הוא שלנו */
function NavTracker() {
  const path = usePathname() ?? "";
  const sp = useSearchParams();
  const id = sp.get("id") ?? "";
  const qs = sp.toString();
  useEffect(() => installNav(), []);
  useEffect(() => recordNav(navKey(path, id ? "?id=" + id : "")), [path, id]);
  useEffect(() => syncHref(), [path, qs]);
  return null;
}

/** "?": רשימת קיצורי המקלדת */
const SHORTCUTS: [string, string][] = [
  ["⌘K / Ctrl+K", "חיפוש בכל המערכת"],
  ["/", "חיפוש בלידים"],
  ["N", "ליד חדש (בלידים)"],
  ["↑ ↓", "מעבר בין שורות ותוצאות"],
  ["Enter", "פתיחת השורה / התוצאה"],
  ["[  ·  Alt+←", "חזרה למסך הקודם"],
  ["Esc", "סגירת חלון; בכרטיס (בלי חלון פתוח): חזרה"],
  ["?", "החלון הזה"],
];
function ShortcutsDialog({ onClose }: { onClose(): void }) {
  return (
    <Modal title="⌨️ קיצורי מקלדת" onClose={onClose}>
      <dl className="kbd-list">
        {SHORTCUTS.map(([k, t]) => (
          <div key={k}>
            <dt>
              <kbd>{k}</kbd>
            </dt>
            <dd>{t}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

const isOn = (path: string, n: (typeof NAV)[number]) => [n.href, ...(n.match ?? [])].some((h) => path.startsWith(h));

export default function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  useOfficeLive(); // מישהו שמר ברשימה: מתרעננים בלי לחכות לדקה
  const { db, settings, mode, toastMsg, toastUndo, dismissToast, error, ready, me, can, reload } = useStore();
  const healthRed = useSystemHealth();
  const [avOpen, setAvOpen] = useState(false); // "מצב המערכת": נקודה אדומה ליד ⚙️ (מנהלים)
  const pull = usePullSheet();
  const pulled = useRef(false);
  // משיכה אוטומטית של לידים חדשים מהגיליון, פעם אחת בכל כניסה
  useEffect(() => {
    // במערכת האמיתית הלידים נקלטים בצד השרת: בלי משיכה מגיליון ציבורי מהדפדפן
    if (!ready || !me || pulled.current || onServer() || !db.settings[0]?.sheet_url || !db.settings[0]?.sheet_auto) return;
    pulled.current = true;
    pull(true);
  }, [ready, me, db.settings, pull]);
  const { lock } = useAuth();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [path]);
  // "עוד" והחשבון בטלפון: גיליונות בהיסטוריה ("אחורה" / החלקה סוגרים אותם קודם)
  const dismissMore = useSheetHistory(() => setMore(false), more);
  const dismissAv = useSheetHistory(() => setAvOpen(false), avOpen);
  const [keys, setKeys] = useState(false);
  const kb = useKeyboardOpen();
  useHebrewValidation();
  const [searching, setSearching] = useState(false);
  const [addingDoc, setAddingDoc] = useState(false); // "📎 הוספת מסמך" מהתפריט (אלמוג 18.12)
  useSearchShortcut(useCallback(() => setSearching(true), []));
  // 🔍 בסרגל של דף פנימי (BackBar) · "?" = קיצורי מקלדת
  useEffect(() => {
    const s = () => setSearching(true);
    const k = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || overlayOpen()) return;
      e.preventDefault();
      setKeys(true);
    };
    window.addEventListener("rv-search", s);
    document.addEventListener("keydown", k);
    return () => (window.removeEventListener("rv-search", s), document.removeEventListener("keydown", k));
  }, []);
  const onSupabase = /\/functions\/v1\/rever-api/.test(sheetsUrl() ?? ""); // שרת ה-Edge (rever-api) מדבר כמו הגיליון, אבל הנתונים ב-Supabase

  if (!ready) return <div className="empty">טוען…</div>;
  // הטעינה נכשלה (רשת / שרת): לא "העובד לא פעיל", ולא מנתקים. מציעים לנסות שוב
  if (!me && error)
    return (
      <div className="loginwrap">
        <div className="modal logincard" role="alert">
          <h3>אין חיבור כרגע</h3>
          <p className="muted">לא הצלחנו לטעון את הנתונים. בדקו את האינטרנט ונסו שוב. שינויים שעשיתם ועוד לא נשמרו שמורים במכשיר, ויישלחו לבד כשהחיבור יחזור.</p>
          <button className="btn pri" style={{ width: "100%" }} onClick={() => reload()}>
            ניסיון חוזר
          </button>
        </div>
          <SaveStatus />
      </div>
    );
  if (!me)
    return (
      <div className="loginwrap">
        <div className="modal logincard">
          <h3>העובד הזה לא פעיל</h3>
          <p className="muted">ייתכן שהוסר או הושבת. בקשו מגל או מליאל.</p>
          <button className="btn pri" style={{ width: "100%" }} onClick={lock}>
            חזרה לבחירת עובד
          </button>
        </div>
      </div>
    );

  setOnboardingStaff(me.id); // היכרות: הצעדים הראשונים נרשמים לעובד המחובר
  const health = healthRed;
  const due = db.leads.filter((l) => !["won", "lost"].includes(l.status) && isDueToday(l.next_followup)).length;
  const navItem = NAV.find((n) => isOn(path, n));
  // מאזן (בתוך הכספת): מנהלים בלבד, גם למי שיש לו הרשאת כספים
  const blocked = navItem?.perm && !can(navItem.perm); // הכספת (כספים + מאזן): הרשאת "כספת"

  const sideNav = NAV.filter((n) => !n.perm || can(n.perm) || (n.href === "/settings" && can("rules")));
  const navLink = (n: (typeof NAV)[number]) => (
    <Link key={n.href} href={n.href} className={"nav" + (isOn(path, n) ? " on" : "")} aria-current={isOn(path, n) ? "page" : undefined}>
      <span className="e" aria-hidden="true">{n.e}</span>
      <T k={n.label} />
      {n.href === "/today" && due > 0 && <span className="cnt">{due}</span>}
      {n.href === "/settings" && health.red && <span className="nav-red" role="img" aria-label="יש משהו לטיפול במצב המערכת" />}
    </Link>
  );

  return (
    <LabelsProvider>
      <a className="skip-link" href="#main-content">דלג לתוכן</a>
      <Suspense fallback={null}>
        <NavTracker />
      </Suspense>
      {addingDoc && <AddDocument onClose={() => setAddingDoc(false)} />}
      <div className="app">
        <aside className="side">
          <div className="brand">
            <BrandLogo size="side" tone="light" />
            <small className="brand-sub">מערכת ניהול</small>
          </div>
          {/* הקישורים בגלילה פנימית; שורת המשתמש נשארת בתחתית (מסך נמוך, למשל 1366×768: כל הפריטים נגישים) */}
          <nav className="side-nav" aria-label="ניווט ראשי">
          <button type="button" className="nav nav-search" onClick={() => setSearching(true)} title="חיפוש בכל המערכת (⌘K / Ctrl+K)">
            <span className="e" aria-hidden="true">🔍</span>
            חיפוש
            <kbd>⌘K</kbd>
          </button>
          {sideNav.filter((n) => n.href !== "/settings").map(navLink)}
          <button type="button" className="nav" data-testid="nav-add-doc" onClick={() => setAddingDoc(true)}>
            <span className="e" aria-hidden="true">📎</span>
            הוספת מסמך
          </button>
          </nav>
          <div className="foot">
            {/* הגדרות + המשתמש: תמיד בתחתית, גם במסך נמוך (1093×560) */}
            {sideNav.filter((n) => n.href === "/settings").map(navLink)}
            {mode === "demo" && <span className="mode">גרסת הדגמה · השינויים נשמרים רק במכשיר הזה</span>}
            {mode === "sheets" && <span className="mode" style={{ color: "#7fd8a8" }}>● {onSupabase ? "מחובר" : "מחובר לגיליון גוגל"}</span>}
            <div className="userbox">
              <div className="av">{initials(me.name)}</div>
              <div style={{ minWidth: 0 }}>
                <b>{me.name}</b>
              </div>
              <button className="ml switchbtn" onClick={lock} title={mode === "demo" ? "החלפת עובד" : "התנתקות: המכשיר לא יזכור אותך"}>
                {mode === "demo" ? "החלפה ⇄" : "התנתקות"}
              </button>
            </div>
          </div>
        </aside>
        {/* טלפון: הסרגל העליון (banner), דביק למעלה. בדף פנימי מוחלף ב-BackBar (→ חזרה) */}
        <header className="mobilebar">
            <BrandLogo size="bar" />
            <span className="ml" />
            {/* 🔍 בכל מסך, גם בלידים (החיפוש בדף מחפש רק לידים) */}
            <button className="btn sm mb-search" onClick={() => setSearching(true)} aria-label="חיפוש בכל המערכת">
              🔍
            </button>
            {/* אווטאר: גיליון עם "החלפת עובד" / "התנתקות מהמכשיר" (לא התנתקות בלחיצה אחת) */}
            <button type="button" className="mb-av" aria-label={`${me.name}: החלפת עובד / התנתקות`} aria-expanded={avOpen} onClick={() => setAvOpen(true)} data-testid="mb-avatar">
              <span className="av">{initials(me.name)}</span>
            </button>
        </header>
        <main className="main" id="main-content" tabIndex={-1}>
          {avOpen && (
            <div className="av-back" onClick={dismissAv}>
              <div className="av-sheet" role="dialog" aria-label="חשבון" onClick={(e) => e.stopPropagation()}>
                <div className="av-who">
                  <span className="av">{initials(me.name)}</span>
                  <b>{me.name}</b>
                </div>
                <button type="button" className="av-item" onClick={() => (setAvOpen(false), void lock())}>
                  ⇄ החלפת עובד
                </button>
                {mode !== "demo" && (
                  <button
                    type="button"
                    className="av-item danger"
                    onClick={async () => {
                      setAvOpen(false);
                      if (await askConfirm({ title: "להתנתק מהמכשיר?", body: `המכשיר לא יזכור את ${me.name}. בכניסה הבאה צריך את הקוד האישי.`, verb: "התנתקות" })) void lock();
                    }}
                  >
                    ⎋ התנתקות מהמכשיר
                  </button>
                )}
                <button type="button" className="av-item" onClick={dismissAv}>
                  סגירה
                </button>
              </div>
            </div>
          )}
          {error && <div className="banner err">לא הצלחנו לטעון נתונים: {error}</div>}
          {blocked ? (
            <div className="card empty">
              <h1 className="vault-h1">🔒 {navItem ? <T k={navItem.label} /> : "אין הרשאה"}</h1>
              {navItem?.perm === "vault" ? "🔒 הכספת פתוחה רק למי שקיבל הרשאת \"כספת\". גל או ליאל יכולים לפתוח אותה בהגדרות." : navItem?.perm === "settings" ? "🔒 המסך הזה למנהלים בלבד." : "🔒 אין לך הרשאה למסך הזה. גל או ליאל יכולים לפתוח לך אותו בהגדרות."}
              <div style={{ marginTop: 12 }}>
                <Link className="link" href="/today">
                  חזרה לבית
                </Link>
              </div>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
      {/* טלפון: סרגל תחתון (4 + עוד), מתחבא כשהמקלדת פתוחה */}
      <nav className={"tabbar" + (kb ? " kb" : "") + (more ? " more-open" : "")} aria-label="ניווט">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} className={"tab-i" + (path.startsWith(t.href) ? " on" : "")} aria-current={path.startsWith(t.href) ? "page" : undefined}>
            <span className="e" aria-hidden="true">{t.e}</span>
            <span className="tab-l">
              <T k={t.label} />
            </span>
            {t.href === "/today" && due > 0 && <span className="cnt">{due}</span>}
          </Link>
        ))}
        <button type="button" className={"tab-i" + (NAV.some((n) => !inTabs(n.href) && isOn(path, n)) ? " on" : "")} aria-expanded={more} aria-haspopup="dialog" data-testid="tab-more" onClick={() => (more ? dismissMore() : setMore(true))}>
          <span className="e" aria-hidden="true">☰</span>
          עוד
          {health.red && <span className="nav-red" role="img" aria-label="יש משהו לטיפול במצב המערכת" />}
        </button>
      </nav>
      {/* בכרטיס ליד / אירוע אין ＋ צף: הוא הסתיר את כפתור השליחה ושורות בלו"ז (יש פעולות בכרטיס עצמו) */}
      <QuickAddFab hidden={kb || more || /^\/(leads|events)\/view|^\/calendar/.test(path ?? "")} />
      {searching && <SearchPalette onClose={() => setSearching(false)} />}
      {keys && <ShortcutsDialog onClose={() => setKeys(false)} />}
      {more && (
        <div className="more-back" onClick={dismissMore}>
          <nav className="more-sheet" aria-label="עוד מסכים" onClick={(e) => e.stopPropagation()}>
            <div className="more-head">
              <span className="sheet-handle" aria-hidden="true" />
              <b>עוד מסכים</b>
              <button type="button" className="ib more-x" aria-label="סגירה" onClick={dismissMore} data-testid="more-close">
                ✕
              </button>
            </div>
            {NAV.filter((n) => (!n.perm || can(n.perm) || (n.href === "/settings" && can("rules"))) && !inTabs(n.href))
              .map((n) => (
                <Link key={n.href} href={n.href} className={"more-item" + (isOn(path, n) ? " on" : "")} onClick={() => setMore(false)}>
                  <span className="e" aria-hidden="true">{n.e}</span>
                  <T k={n.label} />
                  {n.href === "/settings" && health.red && <span className="nav-red" role="img" aria-label="יש משהו לטיפול במצב המערכת" />}
                </Link>
              ))}
            <button type="button" className="more-item" onClick={() => (setMore(false), setAddingDoc(true))}>
              <span className="e" aria-hidden="true">📎</span>
              הוספת מסמך
            </button>
            {can("portal") && (
              <Link href="/events/links" className={"more-item" + (path.startsWith("/events/links") ? " on" : "")} onClick={() => setMore(false)}>
                <span className="e" aria-hidden="true">🔗</span>
                לינקים לזוגות
              </Link>
            )}
            <button type="button" className="more-item" onClick={() => (setMore(false), lock())}>
              <span className="e" aria-hidden="true">⇄</span>
              {mode === "demo" ? "החלפת עובד" : "התנתקות"}
            </button>
          </nav>
        </div>
      )}
      <SaveStatus />
      <ConfirmHost />
      <WelcomeModal />
      {toastMsg && (
        <div className={"toast" + (toastUndo ? " has-undo" : "")} role="status">
          <span>{toastMsg}</span>
          {toastUndo && (
            <button type="button" className="toast-undo" onClick={() => (toastUndo(), dismissToast())}>
              ביטול
            </button>
          )}
        </div>
      )}
      <EditBar />
    </LabelsProvider>
  );
}

/** במצב עריכת טקסטים: פס קטן עם "סיום" (מנהלים בלבד) */
function EditBar() {
  const c = useLabelEdit();
  if (!c?.edit) return null;
  return (
    <div className="lbl-bar" role="status">
      ✏️ מצב עריכת טקסטים: לוחצים על העיפרון ליד טקסט
      <button className="btn sm" onClick={() => c.setEdit(false)}>
        סיום
      </button>
    </div>
  );
}
