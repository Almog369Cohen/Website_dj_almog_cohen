"use client";
import { CopyButton } from "@/components/CopyButton";
import { UNDO_MS, UNDO_MSG, removeWithUndo, restoreAt } from "@/lib/undo";
import { DateSuggest } from "@/components/DateSuggest";
import { askConfirm } from "@/lib/confirm";
import { MoreActions } from "@/components/MoreActions";
import { CardLive, typingText, useCardLive, useLive } from "@/lib/live";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import type { Doc, EventPlan, Guest, Lead, PlanPayment, PortalSection, Supplier, TimelineItem } from "@/lib/types";
import { DOC_STATUS, DOC_TYPES, PORTAL_SECTIONS, SUPPLIER_CATEGORIES } from "@/lib/types";
import { copyText, nis, relDay, shortDate, todayYmd, uid } from "@/lib/format";
import { AccJump, useNarrow } from "@/components/SectionJump";
import { Fold, useFolds } from "@/components/Fold";
import { Board, Section } from "@/components/Board";
import { ClientControl } from "@/components/ClientControl";
import { suggestedIds } from "@/lib/catalog";
import { eventSummaries, lateText, nextUp } from "@/lib/cardSummary";
import { TaskSheet, useTaskDone } from "@/components/TaskSheet";
import { eventTeamTasks } from "@/lib/teamTasks";
import type { TeamTask } from "@/lib/types";
import { Checklist } from "@/components/Checklist";
import { TeamTasks } from "@/components/TeamTasks";
import { FilesPanel, SignedContract } from "@/components/FilesPanel";
import { CatalogPanel } from "@/components/CatalogPanel";
import { EventVenue } from "@/components/EventVenue";
import { eventVenue } from "@/lib/eventVenue";
import { EventSuppliers, SupplierCosts } from "@/components/EventSuppliers";
import { AFTER_STEPS, CHECKS, TIMELINE_AUDIENCES, byTime, checkItems, daysUntil, eventProgress, planOf, planView, timelineRows, timelineTemplate, timelineText, type PlanView, type TimelineAudience } from "@/lib/events";
import { CLIENT_STEP_LABELS, DEFAULT_CLIENT_STEPS, sectionsOf, producerShown, rawSections, allocatePlan, clientPath, clientView, forStaffPreview, newPortalCode, newPortalToken, PREVIEW_PATH } from "@/lib/portal";
import { fillTemplate, waLink } from "@/lib/whatsapp";
import { coupleMessage } from "@/lib/coupleLinks";
import { TASKS_LOG_PREFIX, lateTasks, parseTasks, partnersOf, starterTasks } from "@/lib/tasks";
import { TaskList } from "@/components/TaskList";
import { MoneyPanel } from "@/components/MoneyPanel";
import { printHtml, timelinePrintHtml } from "@/lib/printTimeline";
import { ApplyTemplateButton, BundleBar, useApplyTemplates } from "@/components/EventTemplates";
import { GanttCard, ganttSummary } from "@/components/GanttCard";
import { DriveFilesCard, driveFilesSummary } from "@/components/DriveFilesCard";
import { GuestList } from "@/components/GuestList";
import { SupplierLayoutPicker } from "@/components/SupplierLayoutPicker";
import { T } from "@/components/Labels";
import { BackBar } from "@/components/BackBar";
import { CommitArea, CommitInput, FieldLabel, IconButton } from "@/components/ui";
import { AdminFrame, AdminModeButton, useAdminModeScope } from "@/components/AdminMode";
import type { LabelKey } from "@/lib/labels";
import { MAX_GUESTS } from "@/lib/guests";
import { eventStage, runOfShow, stageFolds } from "@/lib/eventStage";
import { parseTaskTemplate } from "@/lib/taskTemplate";
import { addDays } from "@/lib/taskBoard";
import { markStep } from "@/lib/onboarding";

type Tab = "timeline" | "suppliers" | "prep" | "tasks" | "guests" | "docs" | "payments" | "portal";

export default function EventPage() {
  return (
    <Suspense>
      <EventById />
    </Suspense>
  );
}

function EventById() {
  const id = useSearchParams().get("id") ?? "";
  const { lead, watch } = useStore();
  useEffect(() => watch(), [watch]); // עובדים יחד על הכרטיס: רענון כל 15 שניות
  const l = lead(id);
  const found = !!l;
  useEffect(() => {
    if (found) markStep("event"); // היכרות: "פתיחת דף אירוע"
  }, [found]);
  if (!l)
    return (
      <>
        <BackBar parent="/events" parentLabel="אירועים" title="אירוע לא נמצא" section="אירועים" escBack />
        <div className="empty">האירוע לא נמצא.</div>
      </>
    );
  return <EventCard l={l} />;
}

const parse = <X,>(s: string | undefined, d: X): X => {
  if (!s) return d;
  try {
    return JSON.parse(s) as X;
  } catch {
    return d;
  }
};

function EventCard({ l }: { l: Lead }) {
  const { db, save, can, updateLead, log, toast, me, refreshCard, saveTasks } = useStore();
  const applyTemplates = useApplyTemplates();
  const live = useCardLive(l.id); // מי עוד בכרטיס, מי מקליד, ונקישה כשמישהו שמר
  useAdminModeScope(); // מצב מנהל נסגר כשיוצאים מהכרטיס
  const [date, setDate] = useState("");
  // חלקים מקופלים (Fold): מה פתוח כברירת מחדל לפי השלב (eventStage), והמכשיר זוכר מה פתחת בכל אירוע בנפרד. קישור עם # (למשל #portal) פותח את החלק וגולל אליו
  const days = daysUntil(l.event_date);
  const stage = eventStage(days);
  const foldDefaults = useMemo(() => stageFolds(stage), [stage]);
  const folds = useFolds(foldDefaults, l.id);
  const wide = useNarrow(1279) === false; // מחשב: פריסת מחשב (החלקים ברוחב הגמיש)
  // פאנל הצד רק במסך רחב (1600 ומעלה). מחשב נייד (1366 / 1440 / 1536): החלקים ברוחב מלא, בלי פאנל צד (אפיון ב14)
  const roomy = useNarrow(1599) === false;
  // כספים פתוחים: הטבלה צריכה את כל הרוחב. פאנל הצד יורד, והמוכנות + "הבא" עולים לראש הכרטיס (כמו במסך צר)
  const side = wide && roomy && !(folds.ready && ((can("prices") && folds.isOpen("payments")) || (can("portal") && folds.isOpen("portal"))));
  const [current, setCurrent] = useState<Tab | undefined>();
  // smooth: נגיעה בקיצור. קישור עם # (כניסה לדף): קפיצה מיידית, ברגע שהחלק מרונדר
  // קפיצה לחלק (מיידית, בלי גלילה חלקה): החלק "נעוץ" כמודגש עד שגוללים משם (גם כשהדף לא יכול לגלול עד שהחלק בראש המסך).
  // pinY = איפה הקפיצה נחתה. כל גלילה אחרת (גלגלת, פס גלילה, מקלדת) משחררת. יישור חוזר רק אם לא גללו בינתיים:
  // חלקים שנפתחו מעליו וסיימו להיטען מזיזים אותו (אחרת הקפיצה נוחתת על החלק שלפניו)
  const pin = useRef<Tab | null>(null);
  const pinY = useRef<number | null>(null);
  const openSection = useCallback((id: Tab) => {
    folds.set(id, true);
    setCurrent(id);
    pin.current = id;
    pinY.current = null;
    history.replaceState(null, "", "#" + id);
    const el = () => document.querySelector<HTMLElement>(`[data-fold="${id}"]`);
    const go = () => {
      const e = el();
      if (!e || pin.current !== id) return;
      if (pinY.current !== null && Math.abs(window.scrollY - pinY.current) > 4) return; // גללו מכאן: לא מושכים חזרה
      const top = e.getBoundingClientRect().top;
      const want = parseFloat(getComputedStyle(e).scrollMarginTop) || 0;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      if (pinY.current === null || (Math.abs(top - want) > 8 && !(atBottom && top > want))) e.scrollIntoView({ block: "start" });
      pinY.current = window.scrollY;
    };
    requestAnimationFrame(() => requestAnimationFrame(go));
    setTimeout(go, 400);
    setTimeout(go, 1000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folds.set]);
  useEffect(() => {
    if (!folds.ready) return;
    const read = () => {
      const h = window.location.hash.slice(1) as Tab;
      if (["timeline", "suppliers", "prep", "tasks", "guests", "docs", "payments", "portal"].includes(h)) openSection(h);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folds.ready]);
  const v = planOf(db, l);
  const r = eventProgress(v, days);
  const pct = r.pct ?? 0;
  // הגרסה האחרונה של הכרטיס: שתי שמירות מהירות (למשל תאריך ואז הערה) לא דורסות זו את זו
  const latest = useRef(v.plan);
  const synced = useRef(v.plan);
  if (synced.current !== v.plan) synced.current = latest.current = v.plan;
  const savePlan = (patch: Partial<EventPlan>) => {
    latest.current = { ...latest.current, ...patch, updated_at: new Date().toISOString() };
    return save("event_plans", latest.current).then(() => undefined);
  };
  const fresh = () => planView(latest.current);

  // הטקסט לפי מפתח (tab.<id>), שגל וליאל יכולים לערוך. המעבר בין לשוניות לפי id בלבד
  const TABS: { id: Tab; show: boolean }[] = [
    { id: "timeline", show: true },
    { id: "suppliers", show: true },
    { id: "prep", show: true },
    { id: "tasks", show: l.status === "won" },
    { id: "guests", show: true },
    { id: "docs", show: true },
    { id: "payments", show: can("prices") },
    { id: "portal", show: can("portal") },
  ];

  const summaries = eventSummaries(db, l, v, { prices: can("prices"), today: todayYmd() });
  // איפה אני בכרטיס: בגלילה, הקיצור של החלק שעל המסך מסומן ונגלל לתוך שורת הקיצורים (בטלפון היא רחבה מהמסך)
  const shown = TABS.filter((t) => t.show).map((t) => t.id).join(",");
  useEffect(() => {
    if (!folds.ready) return;
    const ids = shown.split(",") as Tab[];
    let raf = 0;
    const spy = () => {
      raf = 0;
      // קו הבדיקה: מתחת לשורת הקיצורים, ולפחות ב-scroll-margin של החלקים + 8. קפיצה לחלק מביאה אותו ל-72px מלמעלה;
      // קו נמוך מזה סימן את החלק שלפניו (לו״ז כשרואים ספקים, מסמכים כשרואים כספים)
      const first = document.querySelector(`details[data-fold="${ids[0]}"]`);
      const margin = first ? parseFloat(getComputedStyle(first).scrollMarginTop) || 0 : 0;
      const line = Math.max((document.querySelector(".acc-jump")?.getBoundingClientRect().bottom ?? 0) + 16, margin + 8);
      let at: Tab | undefined;
      for (const id of ids) {
        const el = document.querySelector(`details[data-fold="${id}"]`);
        if (el && el.getBoundingClientRect().top <= line) at = id;
      }
      // סוף הדף: החלק האחרון לא מגיע לראש המסך, אבל הוא מה שרואים
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
        const last = [...ids].reverse().find((id) => (document.querySelector(`details[data-fold="${id}"]`)?.getBoundingClientRect().top ?? 1e9) < window.innerHeight);
        if (last) at = last;
      }
      // אחרי קפיצה: החלק שנבחר נשאר מודגש כל עוד הוא על המסך ולא גללו ביד
      if (pin.current && pinY.current !== null && Math.abs(window.scrollY - pinY.current) > 4) pin.current = null;
      const pinned = pin.current && document.querySelector(`details[data-fold="${pin.current}"]`)?.getBoundingClientRect();
      const end = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      // נעוץ רק כשהוא ממש מתחת לשורה, או בסוף הדף (שם הוא לא יכול לעלות לראש המסך)
      if (pinned && pinned.bottom > line && (pinned.top <= line + 24 || (end && pinned.top < window.innerHeight))) at = pin.current!;
      setCurrent((c) => (c === at ? c : at));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(spy);
    };
    spy();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  }, [folds.ready, shown]);
  const typing = live.peers.filter((p) => p.at);
  // מישהו מקליד בשורה שעוד אין אצלי (הוסיף אותה הרגע): טוענים את הכרטיס
  const unknownRow = live.peers.some((p) => p.at?.startsWith("timeline:") && !v.timeline.some((t) => p.at!.startsWith("timeline:" + t.id + ":")));
  useEffect(() => {
    if (unknownRow) refreshCard(l.id);
  }, [unknownRow, refreshCard, l.id]);
  return (
    <CardLive.Provider
      value={{
        peers: live.peers,
        setTyping: live.setTyping,
        myClaim: live.myClaim,
        by: v.plan.updated_by,
        overwrote: (_at, theirs) => {
          const who = v.plan.updated_by && v.plan.updated_by !== me?.name ? v.plan.updated_by : "מישהו";
          log(l.id, "note", `שינוי במקביל: ${me?.name ?? ""} שמר על הערך של ${who}. הערך הקודם: "${theirs}"`);
          toast(`${who} שינה את זה בזמן שכתבת. השינוי שלך נשמר, והערך שלו בהיסטוריה`);
        },
      }}
    >
      <AdminFrame>
      <BackBar parent="/events" parentLabel="אירועים" title={l.name || "אירוע"} section="אירועים" escBack />
      <div className="top ev-top">
        <div className="ev-head">
          {live.peers.length > 0 && (
            <div className="peers" aria-label="מחוברים לכרטיס">
              {live.peers.map((p) => (
                <span key={p.id} className={"peer" + (p.at ? " typing" : "")} title={p.name}>
                  {p.name.slice(0, 1)}
                </span>
              ))}
              <small className="muted">{live.peers.map((p) => p.name).join(", ")} בכרטיס עכשיו</small>
            </div>
          )}
          {typing.length > 0 && <div className="typing-line">✎ {typing.map(typingText).join(" · ")}</div>}
          <h1>
            {l.event_type}: {l.name}
            {l.status === "lost" && <span className="tag t-red" style={{ marginInlineStart: 8, fontSize: 14 }}>⛔ לא רלוונטי · הקישור של הזוג לא פעיל</span>}
          </h1>
          <div className="sub ev-meta">
            📅 {l.event_date ? shortDate(l.event_date) : "אין תאריך עדיין"}
            {days !== null && (days >= 0 ? ` · בעוד ${days} ימים` : " · האירוע עבר")}
            {l.venue ? ` · 📍 ${l.venue}` : ""}
            {l.guests ? ` · 👥 ${l.guests}` : ""}
          </div>
        </div>
        {!side && (
        <div className="ml ev-ready">
          <div className="row ev-ready-l">
            <span>{r.phase === "after" ? "אחרי האירוע" : "מוכנות"}</span>
            <span data-testid="ev-readiness">{r.phase === "empty" ? "—" : r.phase === "after" ? r.short : `${r.short} · ${r.done}/${r.total}`}</span>
          </div>
          <div className="progress" aria-hidden="true">
            <span style={{ width: `${pct}%`, background: pct === 100 ? "var(--green)" : pct >= 50 ? "var(--gold)" : "var(--orange)" }} />
          </div>
        </div>
        )}
        {/* בטלפון: הכל מאחורי "⋯" (גם "קישור ללקוח": יש לו קיצור בשורת החלקים). במחשב: בשורה */}
        <MoreActions>
          {can("portal") && (
            <button className="btn pri" onClick={() => openSection("portal")}>
              <T k="btn.client_link" />
            </button>
          )}
          <AdminModeButton />
          <Link className="btn" href={`/leads/view?id=${l.id}`}>
            <T k="btn.client_card" />
          </Link>
          <Link className="btn" href={`/events/print?id=${encodeURIComponent(l.id)}&auto=1`} title="מה שהזוג רואה, להדפסה / שמירה כ-PDF">
            📄 PDF ללקוח
          </Link>
          <Link className="btn" href={`/events/print?id=${encodeURIComponent(l.id)}&mode=staff&auto=1`} title="לו״ז עם אחראים, טלפוני ספקים, שעות הגעה והערות פנימיות. לצוות בלבד">
            🖨 דף הפקה להדפסה
          </Link>
        </MoreActions>
      </div>

      {/* יום ראשון: אירוע שנסגר בלי תיק במערכת (רובם עדיין בדרייב) */}
      {!v.exists && (
        <div className="card ev-empty" data-testid="ev-empty-banner">
          <div>
            <b>האירוע עוד ריק</b>
            <p className="muted">{l.event_file_url ? "יש לו תיק בדרייב שעוד לא יובא. אפשר לייבא ממנו, או להתחיל מתבנית." : "עוד אין לו״ז, צ׳קליסט או משימות לזוג. אפשר להתחיל מתבנית."}</p>
          </div>
          <div className="row ev-empty-a">
            {l.event_file_url && (
              <a className="btn" href={l.event_file_url} target="_blank" rel="noreferrer">
                📂 פתיחת התיק בדרייב
              </a>
            )}
            {l.event_file_url && me?.role === "admin" && (
              <Link className="btn" href="/settings#events-import">
                ⬇ ייבוא מהתיק
              </Link>
            )}
            <button
              type="button"
              className="btn pri"
              onClick={async () => {
                // תבנית: לו"ז לפי סוג האירוע + הצ'קליסט (עם תבנית הצ'קליסט של העסק) + משימות לזוג (תבנית העסק, ובלעדיה הרשימה המוכנה)
                // + המקבצים "ברירת מחדל". משימות הצוות מתבנית המשימות נוצרות בשרת (בהגדרות)
                await applyTemplates(l, v, savePlan, { couple: true, starter: true, extra: { timeline: JSON.stringify(timelineTemplate(l.event_type)), checklist: JSON.stringify({}) } });
                void log(l.id, "note", "האירוע התחיל מתבנית (לו״ז, צ׳קליסט ומשימות לזוג)");
                toast("נוצר מתבנית ✓ אפשר לערוך הכל");
              }}
            >
              ✨ להתחיל מתבנית
            </button>
          </div>
        </div>
      )}
      {!l.event_date && (
        <form
          className="banner nodate-banner row"
          style={{ gap: 10, flexWrap: "wrap", marginBottom: 14 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (date) updateLead(l, { event_date: date }).then(() => setDate(""));
          }}
        >
          <b>⏳ עדיין אין תאריך</b>
          <span>עד שיהיה תאריך האירוע לא מופיע ביומן.</span>
          <DateSuggest l={l} />
          <input type="date" lang="he-IL" aria-label="תאריך האירוע" value={date} onChange={(e) => setDate(e.target.value)} />
          <button className="btn sm pri" disabled={!date}>
            קביעת תאריך
          </button>
        </form>
      )}
      {stage === "day" && <EventDayCard l={l} v={v} days={days!} onEdit={() => openSection("timeline")} />}
      {!side && <NextUpRow l={l} onAll={() => openSection("prep")} />}
      <div className={wide ? "ev-grid" + (side ? "" : " ev-grid-full") : "ev-one"}>
      <div className="ev-main">
      <AccJump current={current} items={TABS.filter((t) => t.show).map((t) => ({ id: t.id, label: <T k={`tab.${t.id}` as LabelKey} />, on: folds.isOpen(t.id) }))} onJump={(id) => openSection(id as Tab)} />
      {folds.ready &&
        TABS.filter((t) => t.show).map((t) => (
          <Fold key={t.id} id={t.id} lazy title={<T k={`tab.${t.id}` as LabelKey} />} summary={summaries[t.id]?.startsWith("⚠") ? <span className="fold-sum-warn">{summaries[t.id]}</span> : summaries[t.id]} open={folds.isOpen(t.id)} onToggle={(o) => folds.set(t.id, o)}>
            {t.id === "timeline" && <TimelineTab l={l} v={v} fresh={fresh} onChange={(x) => savePlan({ timeline: JSON.stringify(x) })} onSent={() => !fresh().checklist.timeline && savePlan({ checklist: JSON.stringify({ ...fresh().checklist, timeline: true }) })} />}
            {t.id === "suppliers" && (
              <div className="acc-stack">
                {/* בתוך החלק: ספקי האירוע פתוחים, הקטלוג והעלויות סגורים (נזכר לכל דפדפן) */}
                <Fold id="ev-suppliers" title="🤝 ספקי האירוע" summary={`${v.suppliers.length} · ${v.suppliers.filter((x) => x.confirmed).length} סגורים`} defaultOpen>
                  <EventSuppliers v={v} fresh={fresh} savePlan={savePlan} />
                </Fold>
                <Fold id="ev-venue" title="🏛️ האולם" summary={eventVenue(l, v.suppliers, db.suppliers)?.venue.name ?? "לא נבחר"}>
                  <EventVenue l={l} v={v} prices={can("prices")} />
                </Fold>
                <Fold id="ev-catalog" title="📚 קטלוג ספקים" summary={`${suggestedIds(v.plan).length} הוצעו לזוג`}>
                  <CatalogPanel l={l} v={v} fresh={fresh} savePlan={savePlan} />
                </Fold>
                {can("prices") && (
                  <Fold id="ev-costs" title="💸 עלויות ספקים" summary="מתוך טבלת הכספים">
                    <SupplierCosts l={l} v={v} fresh={fresh} savePlan={savePlan} onOpenMoney={() => openSection("payments")} />
                  </Fold>
                )}
              </div>
            )}
            {t.id === "docs" && <FilesPanel leadId={l.id} title={<T k="section.docs" />} zipName={`מסמכים - ${l.name}`} />}
            {t.id === "guests" && <GuestsTab l={l} />}
            {t.id === "prep" && <PrepTab l={l} v={v} days={days} savePlan={savePlan} fresh={fresh} />}
            {t.id === "tasks" && <CoupleTasksTab l={l} v={v} savePlan={savePlan} />}
            {t.id === "payments" && can("prices") && <MoneyPanel l={l} />}
            {t.id === "portal" && can("portal") && <PortalTab l={l} v={v} savePlan={savePlan} fresh={fresh} onOpenTab={(id) => openSection(id as Tab)} />}
          </Fold>
        ))}
      </div>
      {side && (
        <aside className="ev-side" aria-label="תמונת מצב">
          <div className="card ev-side-c">
            <div className="ev-side-r">
              <span>{r.phase === "after" ? "אחרי האירוע" : "מוכנות"}</span>
              <b data-testid="ev-readiness">{r.phase === "empty" ? "—" : r.phase === "after" ? r.short : `${r.short} · ${r.done}/${r.total}`}</b>
            </div>
            <div className="progress" aria-hidden="true">
              <span style={{ width: `${pct}%`, background: pct === 100 ? "var(--green)" : pct >= 50 ? "var(--gold)" : "var(--orange)" }} />
            </div>
          </div>
          <NextUpRow l={l} onAll={() => openSection("prep")} />
          <div className="card ev-side-c ev-side-list">
            {(v.plan.contact_name || l.phone) && (
              <div className="ev-side-row">
                <span>
                  👤 {v.plan.contact_name || l.name}
                  <small>{v.plan.contact_name ? "איש קשר ביום האירוע" : "הלקוח"}</small>
                </span>
                <span className="evd-call">
                  <a className="ib sm" href={`tel:${v.plan.contact_phone || l.phone}`} aria-label="להתקשר">
                    📞
                  </a>
                  <a className="ib sm" href={waLink(v.plan.contact_phone || l.phone, "")} target="_blank" rel="noreferrer" aria-label="וואטסאפ">
                    💬
                  </a>
                  <CopyButton text={v.plan.contact_phone || l.phone || ""} what="הטלפון" />
                </span>
              </div>
            )}
            <button className="ev-side-row" onClick={() => openSection("suppliers")}>
              <span>🤝 ספקים</span>
              <b>
                {v.suppliers.filter((x) => x.confirmed).length}/{v.suppliers.length} סגורים
              </b>
            </button>
            {can("prices") && (
              <button className="ev-side-row" onClick={() => openSection("payments")}>
                <span>💳 כסף</span>
                <b>{summaries.payments}</b>
              </button>
            )}
            {can("portal") && (
              <button className="ev-side-row" onClick={() => openSection("portal")}>
                <span>🔗 קישור ללקוח</span>
                <b className={summaries.portal?.startsWith("⚠") ? "fold-sum-warn" : undefined}>{summaries.portal}</b>
              </button>
            )}
          </div>
        </aside>
      )}
      </div>
      </AdminFrame>
    </CardLive.Provider>
  );
}

/* ---------------- יום האירוע ---------------- */
const nowIL = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
/** 0–1 ימים לאירוע: הלו"ז לקריאה, עם "עכשיו", הספקים של כל שורה (📞/💬), שעות הגעה ואיש הקשר. "עריכה" פותח את הלו"ז המלא */
function EventDayCard({ l, v, days, onEdit }: { l: Lead; v: PlanView; days: number; onEdit(): void }) {
  const [now, setNow] = useState(nowIL);
  useEffect(() => {
    const t = setInterval(() => setNow(nowIL()), 60_000);
    return () => clearInterval(t);
  }, []);
  const { rows, now: at, arrivals } = runOfShow(v.timeline, v.suppliers, days === 0 ? now : null);
  const call = (phone?: string, name?: string) =>
    phone ? (
      <span className="evd-call">
        <a className="ib sm" href={`tel:${phone}`} aria-label={`להתקשר ל${name ?? ""}`}>
          📞
        </a>
        <a className="ib sm" href={waLink(phone, "")} target="_blank" rel="noreferrer" aria-label={`וואטסאפ ל${name ?? ""}`}>
          💬
        </a>
      </span>
    ) : null;
  return (
    <section className="card evd" data-testid="ev-day" aria-label="יום האירוע">
      <div className="evd-h">
        <h2>{days === 0 ? "🎉 היום האירוע" : "⏰ מחר האירוע"}</h2>
        <button className="btn sm" onClick={onEdit}>
          עריכה
        </button>
      </div>
      {v.plan.contact_name && (
        <div className="evd-contact">
          <span>
            איש קשר: <b>{v.plan.contact_name}</b>
          </span>
          {call(v.plan.contact_phone, v.plan.contact_name)}
        </div>
      )}
      {!rows.length ? (
        <p className="muted">
          עוד אין לו״ז.{" "}
          <button className="link" onClick={onEdit}>
            לבנות לו״ז
          </button>
        </p>
      ) : (
        <ol className="evd-rows">
          {rows.map((r, i) => (
            <li key={r.item.id} className={"evd-row" + (i === at ? " now" : i < at ? " past" : "")} aria-current={i === at ? "time" : undefined}>
              <span className="evd-time">{r.item.time}</span>
              <span className="evd-title">
                {r.item.title}
                {r.item.who && <small> · {r.item.who}</small>}
              </span>
              {r.who.slice(0, 1).map((s) => (
                <span key={s.id}>{call(s.phone, s.name)}</span>
              ))}
              {i === at && <em className="evd-now">עכשיו</em>}
            </li>
          ))}
        </ol>
      )}
      {arrivals.length > 0 && (
        <details className="evd-arr">
          <summary>🚚 הגעת ספקים ({arrivals.length})</summary>
          <ul>
            {arrivals.map((s) => (
              <li key={s.id} className="evd-row">
                <span className="evd-time">{s.arrival_time}</span>
                <span className="evd-title">
                  {s.name || s.role}
                  {s.role && s.name && <small> · {s.role}</small>}
                  {s.arrival_note && <small> · {s.arrival_note}</small>}
                </span>
                {call(s.phone, s.name)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/* ---------------- מה הלאה ---------------- */
/** בראש הכרטיס: הפעולה הבאה (המשימה הפתוחה הכי מוקדמת של הצוות, או הפולואפ), על מי, אם באיחור, ו"✓ הושלם" במקום */
function NextUpRow({ l, onAll }: { l: Lead; onAll(): void }) {
  const { db, save, toast } = useStore();
  const markDone = useTaskDone();
  const [open, setOpen] = useState<TeamTask | null>(null);
  const today = todayYmd();
  const n = nextUp(db.tasks, l, today);
  const who = (id?: string) => db.members.find((m) => m.id === id)?.name;
  // "+ מתבנית": משימות ההפקה מתבנית המשימות (הגדרות). מזהה כמו בשרת (tpl:אירוע:פריט), כך שהתבנית בשרת לא תיצור כפולות
  const fromTemplate = async () => {
    const items = parseTaskTemplate(db.settings[0]?.task_template).filter((i) => i.who !== "couple");
    for (const i of items) {
      const due = i.anchor === "close" ? addDays(today, i.days ?? 0) : l.event_date ? addDays(l.event_date, -(i.days_before ?? 0)) : undefined;
      await save("tasks", { id: `tpl:${l.id}:${i.id}`, title: i.label, assignee: i.owner || undefined, due, status: "open", lead_id: l.id, notes: i.note || undefined });
    }
    toast(`נוצרו ${items.length} משימות מהתבנית ✓`);
  };
  // אירוע שעוד לא היו לו משימות בכלל: לא "הכל הושלם 🎉"
  if (!n && !db.tasks.some((t) => t.lead_id === l.id))
    return (
      <div className="nextup none-yet" role="status" data-testid="nx-none">
        <span aria-hidden>📋</span>
        <div className="nx-t">
          <b>עוד אין משימות לאירוע</b>
        </div>
        <button className="btn sm" onClick={() => void fromTemplate()}>
          + מתבנית
        </button>
        <button className="btn sm" onClick={onAll}>
          + משימה
        </button>
      </div>
    );
  if (!n)
    return (
      <div className="nextup empty-next" role="status">
        <span aria-hidden>🎉</span>
        <div className="nx-t">
          <b>אין פעולות פתוחות לאירוע</b>
          <small>כל המשימות של הצוות הושלמו</small>
        </div>
        <button className="btn sm" onClick={onAll}>
          + משימה
        </button>
      </div>
    );
  if (n.kind === "followup")
    return (
      <div className={"nextup" + (n.late ? " late" : "")} role="status">
        <span aria-hidden>📌</span>
        <div className="nx-t">
          <b>הבא: {n.note || "פולואפ"}</b>
          <small>
            {n.late ? "⚠ באיחור · " : ""}
            {relDay(n.at)}
          </small>
        </div>
      </div>
    );
  const t = n.task;
  return (
    <div className={"nextup" + (n.late ? " late" : "")} role="status" data-next={t.id}>
      <span aria-hidden>⏭</span>
      <button className="nx-t" onClick={() => setOpen(t)}>
        <b>הבא: {t.title}</b>
        <small>
          {n.late ? lateText(n.late) : t.due ? `עד ${relDay(t.due + "T00:00:00", false)}` : "בלי תאריך"} · {who(t.assignee) ?? "ללא אחראי"}
          {n.more > 0 && ` · ועוד ${n.more}`}
        </small>
      </button>
      <button className="btn nx-done hit44" onClick={() => void markDone(t, true)}>
        ✓ הושלם
      </button>
      {n.more > 0 && (
        <button className="link nx-all" onClick={onAll}>
          לכל המשימות
        </button>
      )}
      {open && <TaskSheet task={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/* ---------------- לו״ז ---------------- */
/** onSent: שליחה בוואטסאפ של לו״ז "ספקים" מסמנת בצ'קליסט "לו״ז סופי ... נשלח לספקים" */
function TimelineTab({ l, v, fresh, onChange, onSent }: { l: Lead; v: PlanView; fresh: () => PlanView; onChange: (t: TimelineItem[]) => void; onSent(): void }) {
  const { toast } = useStore();
  const live = useLive();
  const rows = [...v.timeline].sort(byTime);
  // "📤 הוצאת לו״ז" (תוכנית שאלמוג אישר 18.12): בוחרים צוות / ספקים / זוג, ואז וואטסאפ / העתקה / הדפסה
  const [out, setOut] = useState(false);
  const [aud, setAud] = useState<TimelineAudience>("suppliers");
  const [noteOpen, setNoteOpen] = useState<string | null>(null);
  const audRows = timelineRows(v, aud);
  // כל שינוי נבנה מהגרסה האחרונה של הכרטיס (fresh), לא ממה שהיה ברינדור: שתי פעולות מהירות לא מוחקות זו את זו
  const set = (id: string, patch: Partial<TimelineItem>) => onChange(fresh().timeline.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  // 🗑: נמחקת מיד, "ביטול" בטוסט מחזיר את השורה בדיוק
  const delRow = (t: TimelineItem) => {
    const r = removeWithUndo(fresh().timeline, (x) => x.id === t.id);
    if (!r.item) return;
    onChange(r.next);
    toast(`${UNDO_MSG}${t.title ? ": " + t.title : ""}`, { ms: UNDO_MS, undo: () => onChange(restoreAt(fresh().timeline, r.item!, r.index, (a, b) => a.id === b.id)) });
  };
  return (
    <div className="card">
      <h2>
        🕒 לו״ז האירוע
        <span className="r row tl-acts" style={{ gap: 6 }}>
          {rows.length > 0 && (
            <button className={"btn sm" + (out ? " on" : "")} aria-expanded={out} data-testid="tl-out" onClick={() => setOut(!out)}>
              📤 הוצאת לו״ז
            </button>
          )}
        </span>
      </h2>
      {out && rows.length > 0 && (
        <div className="tl-out" data-testid="tl-out-panel">
          <div className="tl-out-auds" role="radiogroup" aria-label="איזה לו״ז">
            {TIMELINE_AUDIENCES.map((x) => (
              <button key={x.id} type="button" role="radio" aria-checked={aud === x.id} className={"btn sm" + (aud === x.id ? " on" : "")} title={x.hint} onClick={() => setAud(x.id)}>
                {x.label}
              </button>
            ))}
          </div>
          <small className="muted">
            {TIMELINE_AUDIENCES.find((x) => x.id === aud)!.hint} · {audRows.length} שורות
          </small>
          {audRows.length === 0 ? (
            <div className="muted" style={{ fontSize: 13 }}>אין שורות שמסומנות &quot;ללקוח&quot;. מדליקים &quot;ללקוח&quot; בשורות שהזוג צריך לראות.</div>
          ) : (
            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <a className="btn sm wa-ic" data-testid="tl-wa" href={waLink("", timelineText(l, v, aud))} target="_blank" rel="noreferrer" onClick={() => aud === "suppliers" && onSent()}>
                💬 וואטסאפ
              </a>
              <button className="btn sm" onClick={() => copyText(timelineText(l, v, aud)).then((ok) => toast(ok ? "הלו״ז הועתק" : "לא הצלחנו להעתיק. אפשר לסמן ולהעתיק ידנית"))}>
                📋 העתקה
              </button>
              <button className="btn sm" data-testid="tl-print" onClick={() => printHtml(timelinePrintHtml(l, v, aud))}>
                🖨 הדפסה / PDF
              </button>
            </div>
          )}
        </div>
      )}
      {rows.length === 0 ? (
        <div className="empty" style={{ padding: "18px 0" }}>
          עוד אין לו״ז.{" "}
          <button className="link" onClick={() => onChange(timelineTemplate(l.event_type))}>
            להתחיל מתבנית של {l.event_type}
          </button>
        </div>
      ) : (
        <div className="tl-head">
          <span>שעה</span>
          <span>מה קורה</span>
          <span>
            מי אחראי <span className="badge-int">פנימי</span>
          </span>
          <span title="להציג את השורה בקישור ללקוח">ללקוח</span>
          <span />
        </div>
      )}
      {rows.map((t) => {
        const who = live?.peers.find((p) => p.at?.startsWith("timeline:" + t.id + ":"));
        return (
        <div key={t.id} className={"tl-row tl-row5" + (who ? " tl-typing" : "")} data-typing={who ? "✎ " + who.name : undefined}>
          <CommitInput
            live={"timeline:" + t.id + ":time"}
            className="tl-time"
            aria-label="שעה"
            inputMode="numeric"
            placeholder="19:30"
            maxLength={5}
            dir="ltr"
            value={t.time}
            onCommit={(val) => {
              const n = normTime(val);
              if (n !== t.time) set(t.id, { time: n });
            }}
          />
          <CommitInput live={"timeline:" + t.id + ":title"} aria-label="מה קורה" className="tl-title" maxLength={200} value={t.title} placeholder="מה קורה" onCommit={(val) => set(t.id, { title: val })} />
          <CommitInput live={"timeline:" + t.id + ":who"} aria-label="מי אחראי" className="tl-who" maxLength={80} value={t.who ?? ""} placeholder="מי אחראי" onCommit={(val) => set(t.id, { who: val })} />
          <label className="switch" title="להציג ללקוח">
            <input type="checkbox" aria-label={`להציג ללקוח: ${t.title || t.time || "שורה"}`} checked={t.show_client === true} onChange={(e) => set(t.id, { show_client: e.target.checked })} />
            <span />
          </label>
          <span className="tl-acts2">
            <button type="button" className={"ib tl-note-b" + (t.note ? " has" : "")} aria-expanded={noteOpen === t.id} aria-label={`הערות לשורה${t.title ? ": " + t.title : ""}`} title={t.note ? "הערות (פנימי): " + t.note : "הערות לשורה (פנימי)"} onClick={() => setNoteOpen(noteOpen === t.id ? null : t.id)}>
              ✎
            </button>
            <IconButton size="sm" tone="danger" label={`הסרת השורה${t.title ? ": " + t.title : ""}`} onClick={() => delRow(t)} />
          </span>
          {(noteOpen === t.id || !!t.note) && (
            <div className="tl-note">
              {noteOpen === t.id ? (
                <CommitArea live={"timeline:" + t.id + ":note"} className="cell" rows={2} maxLength={1000} autoFocus aria-label={`הערות לשורה ${t.title}`} placeholder="הערות לצוות (לא נשלח לספקים ולא לזוג)" value={t.note ?? ""} onCommit={(val) => val.trim() !== (t.note ?? "") && set(t.id, { note: val.trim() || undefined })} />
              ) : (
                <button type="button" className="tl-note-txt" onClick={() => setNoteOpen(t.id)}>
                  ↳ {t.note}
                </button>
              )}
            </div>
          )}
        </div>
        );
      })}
      <div className="row" style={{ marginTop: 10, gap: 14, flexWrap: "wrap" }}>
        <button className="link" onClick={() => onChange([...fresh().timeline, { id: uid(), time: "", title: "", who: "" }])}>
          + שורה
        </button>
        {/* פרטיות קודם: שורה חדשה מוסתרת מהזוג. הדלקה של כל השורות בלחיצה (חוץ מהקמה / פירוק) */}
        {rows.some((t) => t.show_client !== true && t.title && !/הגעת ספקים|פירוק/.test(t.title)) && (
          <button className="link" data-testid="tl-show-all" onClick={() => onChange(fresh().timeline.map((t) => (t.title && !/הגעת ספקים|פירוק/.test(t.title) ? { ...t, show_client: true } : t)))}>
            👁 להציג לזוג את כל שורות הערב (בלי הקמה ופירוק)
          </button>
        )}
      </div>
      <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>שורה חדשה מוסתרת מהזוג עד שמדליקים "ללקוח".</div>
    </div>
  );
}

/* ---------------- ספקים ---------------- */
/* ---------------- הכנה ---------------- */
function PrepTab({ l, v, days, savePlan, fresh }: { l: Lead; v: PlanView; days: number | null; savePlan: (p: Partial<EventPlan>) => void; fresh: () => PlanView }) {
  const { db, settings } = useStore();
  const contract = v.plan.contract_status ?? "none";
  const openTasks = eventTeamTasks(db.tasks, l.id).filter((t) => t.status !== "done").length; // כמו בחלק עצמו: בלי שורות הגאנט מהתבנית
  const CONTRACT = { none: "טרם נשלח", sent: "נשלח", signed: "נחתם ✓" } as const;
  // חוק הפריסה: כל החלקים ברוחב מלא, אחד מתחת לשני. הערות פנימיות ו"ביום האירוע" בחלק מקופל בתחתית
  return (
    <Board id="ev-prep" scope={l.id}>
      {/* 15.12 (אלמוג): "📊 גאנט האירוע" נערך ברבר כמו הגיליון בשיטס (השיטס רק מוסיף ומשלים). משימות הצוות: חלק נפרד */}
      <Section id="gantt" title="📊 גאנט האירוע" width="full" summary={ganttSummary(v.plan, l)} defaultOpen>
        <GanttCard l={l} plan={v.plan} savePlan={savePlan} fresh={fresh} />
      </Section>
      <Section id="team-tasks" title="📋 משימות צוות" width="full" summary={openTasks ? `${openTasks} פתוחות` : "אין פתוחות"} defaultOpen>
        <TeamTasks leadId={l.id} />
        <BundleBar kind="team" l={l} v={v} savePlan={savePlan} current={db.tasks.filter((t) => t.lead_id === l.id).map((t) => t.title)} />
      </Section>
      <Section id="contract" title="📝 חוזה" width="full" summary={CONTRACT[contract]} defaultOpen>
        <div className="seg">
          {(
            [
              ["none", "טרם נשלח"],
              ["sent", "נשלח"],
              ["signed", "נחתם ✓"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              className={contract === k ? "on" : ""}
              onClick={() => savePlan({ contract_status: k, checklist: JSON.stringify({ ...fresh().checklist, contract: k === "signed" }) })} // חוזה ⇔ צ'קליסט, בשני הכיוונים
            >
              {label}
            </button>
          ))}
        </div>
        {(contract === "signed" || db.files.some((f) => f.lead_id === l.id && f.kind === "contract")) && <SignedContract leadId={l.id} />}
      </Section>
      {/* 14.12: תיק האירוע + קבצים נפרדים מהדרייב (אירועים ישנים). רק הצוות */}
      <Section id="drive-files" title="📁 קבצים מהדרייב" width="full" summary={driveFilesSummary(l, v.plan)}>
        <DriveFilesCard l={l} plan={v.plan} fresh={() => fresh().plan} onSave={(files) => savePlan({ drive_files: JSON.stringify(files) })} />
      </Section>
      {days !== null && days <= 0 && (
        <Section id="after" title="⭐ אחרי האירוע" width="full" summary={`${AFTER_STEPS.filter((s) => v.after[s.id]).length}/${AFTER_STEPS.length}`} defaultOpen>
          <div className="row" style={{ flexWrap: "wrap", marginBottom: 12 }}>
            <a
              className="btn wa-ic"
              href={waLink(l.phone, fillTemplate(db.templates.find((t) => t.name.includes("תודה"))?.body ?? "תודה שבחרתם בנו! נשמח להמלצה 🙏", l, settings))}
              target="_blank"
              rel="noreferrer"
              onClick={() => savePlan({ after: JSON.stringify({ ...v.after, review_asked: true }) })}
            >
              ⭐ בקשת המלצה
            </a>
            <a className="btn wa-ic" href={waLink(l.phone, `היי ${l.name}, אשמח אם תשלחו לנו כמה תמונות וסרטונים מהאירוע 📸🙏`)} target="_blank" rel="noreferrer">
              📸 בקשת צילומים
            </a>
          </div>
          <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
            {AFTER_STEPS.map((s) => (
              <button key={s.id} className={"fl" + (v.after[s.id] ? " on" : "")} onClick={() => savePlan({ after: JSON.stringify({ ...v.after, [s.id]: !v.after[s.id] }) })}>
                {v.after[s.id] ? "✓ " : ""}
                {s.label}
              </button>
            ))}
          </div>
        </Section>
      )}
      <Section id="internal" title="🔒 הערות פנימיות וביום האירוע" width="full" summary={[v.plan.internal_notes ? "יש הערות" : "", v.plan.contact_name ?? ""].filter(Boolean).join(" · ") || "ההערות פנימיות"}>
        <div className="prep-internal">
          <div>
            <h3 className="prep-h3">
              🔒 הערות פנימיות <span className="muted">· הלקוח לא רואה</span>
            </h3>
            <CommitArea
              live="plan:internal_notes"
              maxLength={5000}
              className="internal-notes"
              value={v.plan.internal_notes ?? ""}
              placeholder="מה הצוות צריך לדעת, ולא הלקוח"
              onCommit={(val) => savePlan({ internal_notes: val || undefined })}
            />
          </div>
          <div>
            <h3 className="prep-h3">📞 ביום האירוע</h3>
            <div className="form">
              <div className="f">
                <FieldLabel>איש קשר (פנימי. השם יוצג לזוג רק אם מדליקים זאת בלשונית "קישור ללקוח")</FieldLabel>
                <CommitInput live="plan:contact_name" value={v.plan.contact_name ?? ""} onCommit={(val) => savePlan({ contact_name: val || undefined })} />
              </div>
              <div className="f">
                <FieldLabel>טלפון</FieldLabel>
                <div className="row" style={{ gap: 8 }}>
                  <CommitInput live="plan:contact_phone" dir="ltr" type="tel" inputMode="tel" style={{ flex: 1, minWidth: 0 }} value={v.plan.contact_phone ?? ""} onCommit={(val) => savePlan({ contact_phone: val || undefined })} />
                  {v.plan.contact_phone && (
                    <>
                      <a className="ib" href={`tel:${v.plan.contact_phone}`} aria-label={`שיחה: ${v.plan.contact_name || "איש הקשר"}`}>
                        📞
                      </a>
                      <a className="ib wa" href={waLink(v.plan.contact_phone, `היי${v.plan.contact_name ? " " + v.plan.contact_name : ""}, `)} target="_blank" rel="noreferrer" aria-label={`וואטסאפ: ${v.plan.contact_name || "איש הקשר"}`}>
                        💬
                      </a>
                    </>
                  )}
                </div>
              </div>
              <div className="f full">
                <FieldLabel>מה שסיכמנו עם הלקוח (מוצג ללקוח בפרטי האירוע)</FieldLabel>
                <CommitArea live="plan:requests" maxLength={5000} value={v.plan.requests ?? ""} onCommit={(val) => savePlan({ requests: val || undefined })} />
              </div>
            </div>
          </div>
        </div>
      </Section>
    </Board>
  );
}

/* ---------------- משימות הזוג ---------------- */
/** רשימת המשימות של הזוג במצב צוות (הוספה, עריכה, מחיקה, סידור). גם בלשונית וגם ב"מה הלקוח רואה" */
function CoupleTaskList({ l, v }: { l: Lead; v: PlanView }) {
  const { db, saveTasks, toast } = useStore();
  const tasks = parseTasks(v.plan.client_tasks);
  const dismissed = parse<string[]>(v.plan.dismissed_suggestions, []);
  const partners = partnersOf(l, v.plan);
  const tpl = db.settings[0]?.client_task_template; // תבנית משימות הזוג (dev1)
  return (
    <>
      <TaskList variant="staff" tasks={tasks} dismissed={dismissed} partners={partners} eventType={l.event_type} eventDate={l.event_date} template={tpl} onChange={(t, d) => saveTasks(l.id, t, d)} />
      {tasks.length === 0 && (
        <button className="btn" style={{ marginTop: 10 }} onClick={() => (saveTasks(l.id, starterTasks(l.event_type, l.event_date, tpl), dismissed), toast("נטענה רשימה מוכנה ✓"))}>
          📋 טעינת רשימה מוכנה ל{l.event_type}
        </button>
      )}
    </>
  );
}

/** "➕ מקבץ" למשימות הזוג (applyCoupleBundle של dev1, ואז saveTasks) + "💾 שמירה כמקבץ / כברירת מחדל" (מנהל) */
function CoupleBundles({ l, v, savePlan }: { l: Lead; v: PlanView; savePlan: (p: Partial<EventPlan>) => void | Promise<void> }) {
  const { saveTasks } = useStore();
  const tasks = parseTasks(v.plan.client_tasks);
  const dismissed = parse<string[]>(v.plan.dismissed_suggestions, []);
  return <BundleBar kind="couple" asDefault l={l} v={v} savePlan={savePlan} current={tasks.map((t) => ({ key: "", title: t.title, owner: t.owner, category: t.category, section: t.section }))} onCouple={(t) => saveTasks(l.id, t, dismissed)} />;
}

function CoupleTasksTab({ l, v, savePlan }: { l: Lead; v: PlanView; savePlan: (p: Partial<EventPlan>) => void }) {
  const { db, saveTasks, toast } = useStore();
  const tasks = parseTasks(v.plan.client_tasks);
  const dismissed = parse<string[]>(v.plan.dismissed_suggestions, []);
  const partners = partnersOf(l, v.plan);
  const late = lateTasks(tasks, 1);
  const log = db.activities
    .filter((a) => a.lead_id === l.id && (a.text.startsWith(TASKS_LOG_PREFIX) || a.text.includes("הלקוח צפה")))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);
  return (
    <div className="eventgrid">
      <div className="card">
        <h2>
          📝 המשימות של הזוג
          <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
            רשימה פנימית · הזוג רואה רק את משימות הגאנט "ע״י הזוג"
          </span>
        </h2>
        <CoupleTaskList l={l} v={v} />
        <CoupleBundles l={l} v={v} savePlan={savePlan} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div className="card">
          <h2>👫 בני הזוג</h2>
          <div className="form">
            <div className="f">
              <FieldLabel>שם א׳</FieldLabel>
              <CommitInput live="plan:partner_a" value={v.plan.partner_a ?? ""} placeholder={partners.a} onCommit={(val) => savePlan({ partner_a: val.trim() || undefined })} />
            </div>
            <div className="f">
              <FieldLabel>שם ב׳</FieldLabel>
              <CommitInput live="plan:partner_b" value={v.plan.partner_b ?? ""} placeholder={partners.b} onCommit={(val) => savePlan({ partner_b: val.trim() || undefined })} />
            </div>
          </div>
        </div>
        <div className="card">
          <h2>🕘 מה הזוג עשה</h2>
          {log.length === 0 && <div className="muted" style={{ fontSize: 14 }}>עוד לא נכנסו לדף.</div>}
          {log.map((a) => (
            <div key={a.id} className="trow" style={{ display: "block" }}>
              <div style={{ fontSize: 14 }}>{a.text}</div>
              <div className="muted" style={{ fontSize: 12.5 }}>{relDay(a.at)}</div>
            </div>
          ))}
          {late.map((t) => (
            <div key={t.id} className="trow">
              <span style={{ fontSize: 14 }}>⚠ &quot;{t.title}&quot; באיחור</span>
              <a
                className="btn sm wa-ic ml"
                target="_blank"
                rel="noreferrer"
                href={waLink(l.phone, `היי ${l.name} 😊 ראיתי ש"${t.title}" עוד פתוח. צריכים עזרה או המלצה? אנחנו כאן.`)}
              >
                💬 להציע עזרה
              </a>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- קישור ללקוח ---------------- */
function PortalTab({ l, v, savePlan, fresh, onOpenTab }: { l: Lead; v: PlanView; savePlan: (p: Partial<EventPlan>) => void | Promise<void>; fresh: () => PlanView; onOpenTab(id: string): void }) {
  const { db, settings, toast, can, reload } = useStore();
  // תצוגה מקדימה מהנתונים שכבר כאן (לא דרך הקוד / הטוקן): הדף /e?preview=1 מבקש, והכרטיס שולח את מה שהזוג יראה
  const pvView = forStaffPreview(clientView({ lead: l, plan: v.plan, db }), can("prices"));
  const pvJson = JSON.stringify(pvView);
  const pvWins = useRef(new Set<Window>());
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== "rever-preview-ready" || !e.source) return;
      pvWins.current.add(e.source as Window);
      (e.source as Window).postMessage({ type: "rever-preview", view: JSON.parse(pvJson) }, window.location.origin);
    };
    window.addEventListener("message", on);
    // כל שינוי (מתג, שמירה): מעדכנים את כל התצוגות הפתוחות, בלי לטעון מחדש
    for (const w of pvWins.current) {
      if (w.closed) pvWins.current.delete(w);
      else w.postMessage({ type: "rever-preview", view: JSON.parse(pvJson) }, window.location.origin);
    }
    return () => window.removeEventListener("message", on);
  }, [pvJson]);
  // שינוי גישה (הפעלה / כיבוי / קוד חדש): כפתור אחד בכל פעם, ואחרי השמירה מסתנכרנים עם מה שנשמר באמת
  const [busy, setBusy] = useState(false);
  const access = async (patch: Partial<EventPlan>) => {
    setBusy(true);
    try {
      await savePlan(patch);
      await reload();
    } finally {
      setBusy(false);
    }
  };
  const [base, setBase] = useState("");
  useEffect(() => setBase(window.location.origin + window.location.pathname.split("/events")[0]), []);
  const token = v.plan.portal_token;
  const code = v.plan.portal_code;
  const ver = Number(v.plan.portal_code_ver) || 0;
  const enabled = !!v.plan.portal_enabled && !!token;
  const url = base ? base + PREVIEW_PATH : ""; // תצוגה מקדימה לצוות בלבד: בלי טוקן בכתובת, הנתונים מהכרטיס
  const clientUrl = token ? base + clientPath(token) : ""; // הקישור האישי של הזוג
  const sections = sectionsOf(v.plan.portal_sections); // רק מה שהודלק במפורש (ברירת מחדל: הכל כבוי)
  // אלמוג: כל החלקים כבויים כברירת מחדל. כל עוד לא נבחר כלום, לא שולחים לזוג קישור לדף ריק
  const nothingShown = !Object.values(sections).some(Boolean);
  // 14.12: בטלפון הגלילה החלקה לא תמיד הגיעה (הדף ארוך ומשתנה בזמן הגלילה). פותחים את החלק הסגור וגוללים מיד
  const toSections = () => {
    const el = document.getElementById("portal-sections");
    if (!el) return;
    let d = el.closest("details");
    while (d) {
      if (!d.open) d.open = true;
      d = d.parentElement?.closest("details") ?? null;
    }
    requestAnimationFrame(() => el.scrollIntoView({ block: "start", behavior: "auto" }));
  };
  // הודעה אחת: קישור + קוד, להעתקה או לשליחה בוואטסאפ (החלטת אלמוג: פשוט לזוג). אותה פונקציה בדף "🔗 לינקים לזוגות"
  const msg = coupleMessage(l.name, clientUrl, code, sections);
  const raw = rawSections(v.plan.portal_sections); // כולל "producer", כדי ששמירת מתג אחד לא תמחק אחר
  const shownNow = [
    ...PORTAL_SECTIONS.filter((s) => sections[s.id]).map((s) => s.label.replace(/^\S+\s/, "")),
    ...(producerShown(v.plan.portal_sections) ? ["המפיק/ה" + (raw.producer_phone === true ? " + טלפון אישי" : "")] : []),
    ...(sections.details && raw.day_contact === true ? ["איש קשר ביום"] : []),
    ...(sections.payments && raw.payment_plan === true ? ["תוכנית תשלומים"] : []),
    ...(sections.guests && raw.guest_notes === true ? ["הערות הצוות על מוזמנים"] : []),
  ];
  // התצוגה המקדימה נטענת מחדש אחרי שהשמירה הסתיימה (לא לפי ניחוש זמן): כל מתג מתעדכן מיד
  const [frame, setFrame] = useState(0);
  const refresh = () => setFrame((x) => x + 1);
  const saveAndShow = (p: Partial<EventPlan>) => Promise.resolve(savePlan(p)); // התצוגה מתעדכנת מעצמה (postMessage), בלי לטעון מחדש
  const [pv, setPv] = useState(false); // התצוגה המקדימה במסך מלא (בטלפון: גם נגיעה בטלפון המוקטן)
  // טלפון: התצוגה המקדימה המוקטנת מקופלת כברירת מחדל ("הצג תצוגה מקדימה"), כדי שההגדרות יקבלו את המסך
  const phoneNarrow = useNarrow(900);
  const [pvShown, setPvShown] = useState<boolean | null>(null);
  const pvVisible = pvShown ?? phoneNarrow === false;

  if (l.status !== "won") return <div className="card empty">הקישור ללקוח זמין לאירוע שנסגר.</div>;

  return (
    <div className="portalgrid">
      <div className="card">
        <h2>
          🔗 הדף של הלקוח
          <span className="r">{enabled ? <span className="tag t-green">פעיל</span> : <span className="tag t-gray">כבוי</span>}</span>
        </h2>
        {!enabled || !code ? (
          <>
            <p className="muted" style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 12 }}>
              דף אישי לאירוע, מהטלפון. הזוג מקבל קישור אישי וקוד בן 6 ספרות, ורואה רק את מה שתדליקו ב"מה הלקוח רואה" למטה. עלויות, רווח, חוזים והערות פנימיות לא מגיעים לזוג אף פעם.
            </p>
            <button
              className="btn pri"
              disabled={busy}
              onClick={() => access({ portal_token: token || newPortalToken(), portal_enabled: true, portal_code: code || newPortalCode(), portal_code_ver: ver + 1 }).then(refresh)}
            >
              🔗 הפעלת הדף והנפקת קוד
            </button>
          </>
        ) : (
          <>
            <div className="codebox">
              <div>
                <small>קישור אישי</small>
                <b dir="ltr">{clientUrl.replace(/^https?:\/\//, "")}</b>
                <CopyButton text={clientUrl} what="הקישור לזוג" />
              </div>
              <div>
                <small>קוד כניסה</small>
                <b dir="ltr" className="code">{code}</b>
              </div>
            </div>
            {nothingShown && (
              <div className="banner err portal-empty" role="alert" data-testid="portal-empty">
                ⚠ הזוג יראה דף ריק ·{" "}
                <button type="button" className="link" onClick={toSections}>
                  לבחור מה מוצג
                </button>
              </div>
            )}
            <div className="row" style={{ marginTop: 12, flexWrap: "wrap" }}>
              <button className="btn" disabled={nothingShown} title={nothingShown ? "קודם לבחור מה הזוג רואה" : undefined} onClick={() => copyText(msg).then((ok) => toast(ok ? "ההודעה הועתקה. אפשר להדביק לזוג" : "לא הצלחנו להעתיק. אפשר לסמן ולהעתיק ידנית"))}>
                📋 העתקת ההודעה לזוג
              </button>
              {nothingShown ? (
                <button type="button" className="btn wa" disabled title="קודם לבחור מה הזוג רואה">
                  💬 שליחה בוואטסאפ
                </button>
              ) : (
                <a className="btn wa" href={waLink(l.phone, msg)} target="_blank" rel="noreferrer">
                  💬 שליחה בוואטסאפ
                </a>
              )}
              <a className="btn" href={url} target="_blank" rel="opener">
                👁 לראות כמו הלקוח
              </a>
            </div>
            <div className="trow" style={{ marginTop: 8 }}>
              <span>👀 נצפה לאחרונה</span>
              <b className="ml">{v.plan.portal_seen_at ? relDay(v.plan.portal_seen_at) : "עוד לא נכנסו"}</b>
            </div>
          </>
        )}
        {token && code && (
          <>
            <div className="trow">
              <span>הדף פעיל</span>
              <label className="switch ml">
                <input type="checkbox" aria-label="הדף פעיל" checked={enabled} disabled={busy} onChange={(e) => access({ portal_enabled: e.target.checked, portal_code_ver: ver + 1 }).then(refresh)} />
                <span />
              </label>
            </div>
            <div className="trow">
              <span className="muted" style={{ fontSize: 14 }}>הקוד הגיע למישהו אחר?</span>
              <button
                className="btn sm danger ml"
                disabled={busy}
                onClick={async () =>
                  (await askConfirm({ title: "להנפיק קישור וקוד חדשים לזוג?", body: "מי שנכנס ינותק מיד, והקישור הישן יפסיק לעבוד. צריך לשלוח לזוג את החדשים.", verb: "הנפקה" })) &&
                  access({ portal_code: newPortalCode(), portal_code_ver: ver + 1, portal_token: newPortalToken() }).then(() => (toast("נוצרו קישור וקוד חדשים. צריך לשלוח אותם לזוג"), refresh()))
                }
              >
                קוד חדש
              </button>
            </div>
          </>
        )}
        {!settings.contact_phone && can("settings") && (
          <div className="banner" style={{ marginTop: 10 }}>
            כדי שללקוח יופיעו כפתורי וואטסאפ ושיחה לאיש הקשר, הגדירו "טלפון לפניות לקוחות" בהגדרות.
          </div>
        )}
      </div>

      {/* מה הלקוח רואה: מרכז שליטה. כל חלק = מתג + סיכום + עריכה במקום (אותם רכיבים ואותה שמירה כמו בלשוניות) */}
      <div className="card cc-card">
        <h2 className={nothingShown && enabled ? "portal-sec-h empty" : "portal-sec-h"}>
          מה הלקוח רואה{nothingShown && <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>עוד לא נבחר כלום</span>}
        </h2>
        <div className="banner cc-now" data-testid="portal-shown-summary">
          👁 הזוג רואה עכשיו: {shownNow.length ? shownNow.join(" · ") : "רק את שם האירוע, התאריך ופרטי הקשר של העסק"}
        </div>
        <ClientControl
          l={l}
          v={v}
          fresh={fresh}
          savePlan={saveAndShow}
          raw={raw}
          sections={sections}
          onOpenTab={onOpenTab}
          timeline={<TimelineTab l={l} v={v} fresh={fresh} onChange={(x) => saveAndShow({ timeline: JSON.stringify(x) })} onSent={() => undefined} />}
        />
      </div>

      {pv && (
        <div className="pv-sheet" role="dialog" aria-modal="true" aria-label="תצוגה מקדימה: כך הלקוח רואה את הדף">
          <div className="pv-bar">
            <b>👁 כך הלקוח רואה</b>
            <button type="button" className="btn sm" onClick={refresh}>
              ↻ רענון
            </button>
            <button type="button" className="btn sm" onClick={() => setPv(false)} aria-label="סגירת התצוגה המקדימה">
              ✕ סגירה
            </button>
          </div>
          <iframe key={frame} src={url} title="תצוגה מקדימה" />
        </div>
      )}
      {/* תצוגה מקדימה אחת: במחשב דביקה ליד ההגדרות; בטלפון מוקטנת ודביקה למעלה (נגיעה = מסך מלא). מתעדכנת כשהשמירה מסתיימת */}
      <div className={"phone-wrap" + (pvVisible ? "" : " pv-collapsed")} data-testid="pv-wrap">
        {phoneNarrow && !pvVisible && (
          <button type="button" className="btn sm pv-toggle" aria-expanded={false} data-testid="pv-toggle" onClick={() => setPvShown(true)}>
            👁 הצג תצוגה מקדימה
          </button>
        )}
        <div className="pv-side">
          {phoneNarrow && pvVisible && (
            <button type="button" className="btn sm pv-toggle" aria-expanded data-testid="pv-toggle" onClick={() => setPvShown(false)}>
              הסתרת התצוגה
            </button>
          )}
          <div className="muted" style={{ fontSize: 14, fontWeight: 600 }}>תצוגה מקדימה · כך זה נראה אצל הלקוח</div>
          {enabled && base && (
            <button type="button" className="btn pv-open" onClick={() => setPv(true)}>
              ⤢ מסך מלא
            </button>
          )}
        </div>
        {!pvVisible ? null : enabled ? (
          <div className="phone" onClick={() => window.matchMedia("(max-width: 900px)").matches && base && setPv(true)}>
            {/* רק אחרי שידוע הנתיב של האתר: בלי זה הרינדור הראשון טוען /e משורש הדומיין (404) */}
            {base && <iframe key={frame} src={url} title="תצוגה מקדימה" />}
          </div>
        ) : (
          <div className="phone phone-off">הקישור כבוי</div>
        )}
      </div>
    </div>
  );
}

/** "1930" / "19.30" / "9:5" → "19:30" / "09:05" */
function normTime(raw: string) {
  const d = raw.replace(/[^\d]/g, "");
  if (!d) return "";
  const [h, m] = raw.includes(":") || raw.includes(".") ? raw.split(/[:.]/).map((x) => x.replace(/\D/g, "")) : d.length <= 2 ? [d, "0"] : [d.slice(0, -2), d.slice(-2)];
  const hh = Math.min(23, Number(h || 0)),
    mm = Math.min(59, Number(m || 0));
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}


/** "מוזמנים": מה שהזוג העלה, וכל הצוות רואה ועורך. שמירה שורה-שורה דרך השרת */
function GuestsTab({ l }: { l: Lead }) {
  const { db, saveGuests, can, me, toast } = useStore();
  const list = (db.guests ?? []).filter((g) => g.lead_id === l.id);
  const plan = db.event_plans.find((p) => p.id === l.id);
  const [base, setBase] = useState("");
  useEffect(() => setBase(window.location.origin + window.location.pathname.split("/events")[0]), []);
  // קישור לרשימת המוזמנים = הקישור האישי של הזוג, ישר ללשונית המוזמנים (עם הקוד: מי שיש לו הרשאת "קישור ללקוח")
  // רק כשהחלק "המוזמנים שלנו" דלוק: אחרת הזוג מגיע ל"רשימת המוזמנים לא פתוחה" (מועצה 11.12)
  const linkOk = can("portal") && !!plan?.portal_enabled && !!plan?.portal_token && l.status === "won" && sectionsOf(plan?.portal_sections).guests;
  const guestUrl = linkOk ? base + clientPath(plan!.portal_token!) + "#guests" : "";
  const guestMsg = `היי ${l.name} 🥂\nכאן ממלאים את רשימת המוזמנים שלכם (אפשר גם לייבא אקסל):\n\n🔗 ${guestUrl}\n🔑 קוד כניסה: ${plan?.portal_code ?? ""}`;
  return (
    <div className="card">
      <h2 className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <T k="section.guests" />
        {linkOk ? (
          <span className="row ml" style={{ gap: 6, flexWrap: "wrap", minWidth: 0 }}>
            <button className="btn sm" onClick={() => copyText(guestMsg).then(() => toast("הקישור לרשימת המוזמנים הועתק ✓"), () => toast("לא הצלחנו להעתיק"))}>
              📋 קישור לרשימת המוזמנים
            </button>
            <a className="btn sm wa-ic" href={waLink(l.phone, guestMsg)} target="_blank" rel="noreferrer">
              💬 וואטסאפ
            </a>
          </span>
        ) : can("portal") ? (
          <small className="muted ml">קישור לזוג: מפעילים בלשונית &quot;קישור ללקוח&quot;</small>
        ) : null}
      </h2>
      <GuestList
        variant="staff"
        list={list}
        max={MAX_GUESTS}
        eventName={`${l.event_type} ${l.name}`.trim()}
        canImport
        canDelete={(g) => can("delete") || (!!me && g.added_by === me.name)} // כמו בשרת: הרשאת מחיקה או מי שהוסיף
        onSave={(input) => saveGuests(l.id, input)} // אצווה אחת; שגיאה מוצגת בטופס
      />
    </div>
  );
}
