"use client";
import { useOfficeLive } from "@/lib/live";
import { SaveStatus } from "./SaveStatus";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import "./mobile.css";
import { usePullSheet } from "./ImportSheet";
import { useStore } from "@/lib/store";
import { onServer, sheetsUrl } from "@/lib/repo";
import { useAuth } from "@/lib/auth";
import { initials, isDueToday } from "@/lib/format";
import type { Perm } from "@/lib/types";
import type { LabelKey } from "@/lib/labels";
import { LabelsProvider, T, useLabelEdit } from "./Labels";

/**
 * הניווט: "בית" הוא מרכז העבודה של כל הצוות. "כספת" (כספים + מאזן) רק לגל וליאל: אצל התפעול היא לא מופיעה בכלל.
 * match = כתובות נוספות ששייכות לאותו פריט (למשל מאזן שייך לכספת)
 */
// הטקסטים לפי מפתח (src/lib/labels.ts). הלוגיקה (נתיב, הרשאה) לא תלויה בטקסט
const NAV: { href: string; e: string; label: LabelKey; perm?: Perm; match?: string[] }[] = [
  { href: "/today", e: "🏠", label: "nav.today" },
  { href: "/tasks", e: "✅", label: "nav.tasks" },
  { href: "/leads", e: "👥", label: "nav.leads" },
  { href: "/calendar", e: "📅", label: "nav.calendar" },
  { href: "/events", e: "📋", label: "nav.events" },
  { href: "/suppliers", e: "🤝", label: "nav.suppliers" },
  { href: "/messages", e: "💬", label: "nav.messages" },
  { href: "/finance", e: "🔒", label: "nav.finance", perm: "vault", match: ["/balance"] },
  { href: "/settings", e: "⚙️", label: "nav.settings", perm: "settings" },
];
/** בטלפון: 5 הראשונים בסרגל התחתון, והשאר מאחורי "עוד" (9 פריטים לא נכנסים ב-390px) */
const MOBILE_PRIMARY = 5;
const isOn = (path: string, n: (typeof NAV)[number]) => [n.href, ...(n.match ?? [])].some((h) => path.startsWith(h));

export default function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  useOfficeLive(); // מישהו שמר ברשימה: מתרעננים בלי לחכות לדקה
  const { db, settings, mode, toastMsg, error, ready, me, can, reload } = useStore();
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
            נסה שוב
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

  const due = db.leads.filter((l) => !["won", "lost"].includes(l.status) && isDueToday(l.next_followup)).length;
  const navItem = NAV.find((n) => isOn(path, n));
  // מאזן (בתוך הכספת): מנהלים בלבד, גם למי שיש לו הרשאת כספים
  const blocked = navItem?.perm && !can(navItem.perm); // הכספת (כספים + מאזן): הרשאת "כספת"

  return (
    <LabelsProvider>
      <div className="app">
        <aside className="side">
          <div className="brand">
            <div className="logo">{(settings.business_name || "R").trim()[0]}</div>
            <div>
              <b>{settings.business_name || "העסק שלי"}</b>
              <small>מערכת ניהול</small>
            </div>
          </div>
          {NAV.filter((n) => !n.perm || can(n.perm)).map((n, i) => (
            <Link key={n.href} href={n.href} className={"nav" + (isOn(path, n) ? " on" : "") + (i >= MOBILE_PRIMARY ? " nav-extra" : "")}>
              <span className="e">{n.e}</span>
              <T k={n.label} />
              {n.href === "/today" && due > 0 && <span className="cnt">{due}</span>}
            </Link>
          ))}
          {/* טלפון בלבד: שאר המסכים בחלונית מלמטה */}
          <button type="button" className={"nav nav-more" + (NAV.filter((n) => !n.perm || can(n.perm)).slice(MOBILE_PRIMARY).some((n) => isOn(path, n)) ? " on" : "")} aria-expanded={more} onClick={() => setMore((x) => !x)}>
            <span className="e">☰</span>
            עוד
          </button>
          <div className="foot">
            {mode === "demo" && <span className="mode">מצב דמו · הנתונים נשמרים בדפדפן</span>}
            {mode === "sheets" && <span className="mode" style={{ color: "#7fd8a8" }}>● {onSupabase ? "מחובר" : "מחובר לגוגל שיטס"}</span>}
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
        <main className="main">
          <div className="mobilebar">
            <div className="logo">{(settings.business_name || "R").trim()[0]}</div>
            <b>{settings.business_name}</b>
            <span className="ml muted">{me.name}</span>
            <button className="btn sm" onClick={lock}>
              {mode === "demo" ? "החלפה ⇄" : "התנתקות"}
            </button>
          </div>
          {error && <div className="banner err">לא הצלחתי לטעון נתונים: {error}</div>}
          {blocked ? (
            <div className="card empty">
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
      {more && (
        <div className="more-back" onClick={() => setMore(false)}>
          <nav className="more-sheet" aria-label="עוד מסכים" onClick={(e) => e.stopPropagation()}>
            {NAV.filter((n) => !n.perm || can(n.perm))
              .slice(MOBILE_PRIMARY)
              .map((n) => (
                <Link key={n.href} href={n.href} className={"more-item" + (isOn(path, n) ? " on" : "")} onClick={() => setMore(false)}>
                  <span className="e">{n.e}</span>
                  <T k={n.label} />
                </Link>
              ))}
            <button type="button" className="more-item" onClick={() => (setMore(false), lock())}>
              <span className="e">⇄</span>
              {mode === "demo" ? "החלפת עובד" : "התנתקות"}
            </button>
          </nav>
        </div>
      )}
      <SaveStatus />
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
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
