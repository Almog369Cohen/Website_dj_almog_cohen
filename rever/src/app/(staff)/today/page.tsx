"use client";
import { useDocTitle } from "@/components/BackBar";
import { useWide } from "@/components/LeadsGrid";
import { onServer } from "@/lib/repo";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { applyOrder, moveBy, moveTo, orderKey, readOrder, writeOrder } from "@/lib/boardOrder";
import { useDragOrder } from "@/components/useDragOrder";
import { useStore } from "@/lib/store";
import { STATUSES, statusLabel } from "@/lib/types";
import type { Lead } from "@/lib/types";
import { DAYS, MONTHS, endOfDay, initials, isDueToday, isOverdue, relDay, shortDate, startOfDay, time, todayYmd } from "@/lib/format";
import { Avatar, Button, Owner, Seg, StatusTag } from "@/components/ui";
import { Fold, useFolds } from "@/components/Fold";
import { MoreActions } from "@/components/MoreActions";
import { fillTemplate, waLink } from "@/lib/whatsapp";
import { FollowupModal, LeadModal } from "@/components/forms";
import { stuckLeads } from "@/lib/leads";
import { ImportantBadge } from "@/components/Important";
import { usePullSheet } from "@/components/ImportSheet";
import { MEETING_SHORT, agendaItems, calendarCats, catOf, countMeetings } from "@/lib/agenda";
import { daysUntil, eventTodos } from "@/lib/events";
import { DemoGuide } from "@/components/DemoGuide";
import { TeamTasks } from "@/components/TeamTasks";
import { H_LOST, INTAKE_BY, handlingOf, stageOf } from "@/lib/leadSheet";
import { FirstSteps, HELP, HelpTip } from "@/components/Onboarding";

export default function TodayPage() {
  const { db, settings, me, can } = useStore();
  // תזכורת תשלום כוללת סכום ונשענת על התשלומים: רק למי שרואה מחירים וגם כספים
  const todos = eventTodos(db).filter((t) => t.kind !== "payment" || can("prices"));
  const [scope, setScope] = useState<"mine" | "all">(me?.role === "team" ? "mine" : "all");
  const nameOf = (id?: string) => db.members.find((m) => m.id === id)?.name;
  // "משימות פתוחות שלי": רק להיום ובאיחור (לא מאות משימות תבנית לאירועים רחוקים)
  const ymd = todayYmd();
  const myOpenTasks = db.tasks.filter((t) => t.status !== "done" && t.assignee === me?.id && t.who !== "couple" && !!t.due && t.due <= ymd).length;
  const router = useRouter();
  useDocTitle("היום");
  const [adding, setAdding] = useState(false);
  const [pulling, setPulling] = useState(false);
  const pull = usePullSheet();
  const now = new Date();

  const open = db.leads.filter((l) => !["won", "lost"].includes(l.status));
  const due = open
    .filter((l) => scope === "all" || l.assigned_to === me?.id)
    .filter((l) => isDueToday(l.next_followup))
    .sort((a, b) => +new Date(a.next_followup!) - +new Date(b.next_followup!));

  // נקלטו אוטומטית מהגיליון ועוד אף אחד לא נגע בהם: "חדש"
  const fromSheet = db.leads.filter((l) => l.updated_by === INTAKE_BY && !["won", "lost"].includes(l.status)).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
  const stuck = stuckLeads(db).filter((s) => scope === "all" || s.lead.assigned_to === me?.id);
  const [scheduling, setScheduling] = useState<Lead | null>(null);
  const cardsKey = orderKey(me?.id ?? "", "/today", "cards");
  const [saved, setSaved] = useState<string[] | null>(null);
  useEffect(() => setSaved(readOrder(typeof localStorage === "undefined" ? undefined : localStorage, cardsKey)), [cardsKey]);
  const [arranging, setArranging] = useState(false);
  const orderRef = useMemo(() => ({ cur: [] as string[], commit: (_: string[]) => {} }), []);
  const dragDrop = useCallback((id: string, target: string) => orderRef.commit(moveTo(orderRef.cur, id, target)), [orderRef]);
  const dnd = useDragOrder(dragDrop);

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of STATUSES) c[s.id] = 0;
    // אותו מספר כמו ברשימה שנפתחת בלחיצה (/leads?pipe=…): כל הלידים בשלב, לפי הסטאטוס הפנימי
    for (const l of db.leads) {
      const st = stageOf(l);
      if (st in c) c[st]++;
    }
    return c;
  }, [db.leads, monthStart]);

  const tomorrowEnd = endOfDay(new Date(now.getTime() + 86400000));
  // משימות הצוות מופיעות למטה ברשימה משלהן: לא פעמיים
  const agenda = agendaItems(db).filter((a) => !a.task_id && new Date(a.start) >= startOfDay() && new Date(a.start) <= tomorrowEnd);
  // "X פגישות" (אפיון ב1): לקוח חדש + לקוח קיים / סבב לוקיישנים (calCats.COUNTED_MEETING_CATS). לא לקוח & ספק, משימות, פולואפ וימי אירוע
  const meetBreak = countMeetings(agenda.filter((a) => new Date(a.start) <= endOfDay()));
  const meetingsToday = meetBreak.total;
  const meetCats = calendarCats(settings);
  const noDate = db.leads.filter((l) => l.status === "won" && !l.event_date).length;
  const myOpen = myOpenTasks;
  const weekAgo = now.getTime() - 7 * 86400000;
  const newThisWeek = db.leads.filter((l) => +new Date(l.created_at) >= weekAgo).length;
  const lateCount = due.filter((l) => isOverdue(l.next_followup)).length;
  const todayAgenda = agenda.filter((a) => new Date(a.start) <= endOfDay());
  const todayIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const myTasksDue = db.tasks.filter((t) => t.status !== "done" && t.who !== "couple" && t.due && t.due <= todayIso && (scope === "all" || t.assignee === me?.id));
  // "הבא בתור" (טלפון): פגישות, משימות ופולואפים של היום ברשימה אחת לפי שעה. באיחור קודם; בלי שעה בסוף
  const nextUp = [
    ...due.map((l) => ({ key: "f" + l.id, at: isOverdue(l.next_followup) ? -1 : +new Date(l.next_followup!), icon: "👤", title: l.name, sub: (isOverdue(l.next_followup) ? "באיחור · " : "לחזור · ") + (l.followup_note || "לחזור ללקוח"), late: isOverdue(l.next_followup), href: `/leads/view?id=${l.id}`, tel: l.phone, lead: l as Lead | undefined })),
    ...todayAgenda.filter((a) => !(a.kind === "followup" && a.lead_id && due.some((l) => l.id === a.lead_id))).map((a) => ({ key: "a" + a.key, at: a.allDay ? 0 : +new Date(a.start), icon: a.kind === "event" ? "💍" : a.kind === "meeting" ? "📅" : "⏰", title: a.title, sub: (a.allDay ? "כל היום" : time(a.start)) + (a.sub ? " · " + a.sub : ""), late: false, href: a.lead_id ? (a.kind === "event" ? `/events/view?id=${a.lead_id}` : `/leads/view?id=${a.lead_id}`) : "/calendar", tel: undefined as string | undefined, lead: undefined })),
    ...myTasksDue.map((t) => ({ key: "t" + t.id, at: t.due! < todayIso ? -1 : Infinity, icon: "✅", title: t.title, sub: (t.due! < todayIso ? "באיחור · " : "היום · ") + (nameOf(t.assignee) ?? "בלי אחראי"), late: t.due! < todayIso, href: "/tasks", tel: undefined, lead: undefined })),
  ].sort((a, b) => a.at - b.at);
  const wide = useWide(); // "הבא בתור" רק בטלפון (במחשב: שתי העמודות)
  const hour = now.getHours();
  const hello = hour < 12 ? "בוקר טוב" : hour < 17 ? "צהריים טובים" : "ערב טוב";
  // אקורדיון: מצב פתוח / סגור נזכר לכל עובד במכשיר (כמו בכרטיס האירוע)
  const folds = useFolds({ callbacks: true, stuck: true, todos: true, sheet: true, team: true, agenda: true, "agenda-tomorrow": false });
  const openCard = (id: string) => {
    folds.set(id, true);
    requestAnimationFrame(() => document.getElementById("card-" + id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const agendaToday = agenda.filter((a) => new Date(a.start) <= endOfDay());
  const agendaTomorrow = agenda.filter((a) => new Date(a.start) > endOfDay());
  const scopeSeg = (
    <Seg<"mine" | "all">
      label="של מי"
      value={scope}
      onChange={setScope}
      options={[
        { id: "mine", label: "שלי" },
        { id: "all", label: "כולם" },
      ]}
    />
  );

  // הכרטיסים של העמודה הרחבה (פעולות). ריקים יורדים לסוף, בשורה אחת
  const actionCards: { id: string; label: string; count: number; node: React.ReactNode }[] = [
    {
      id: "callbacks",
      label: "📞 לחזור היום",
      count: due.length,
      node: (
        <TodayCard
          id="callbacks"
          folds={folds}
          icon="📞"
          title="לחזור היום"
          count={due.length}
          tone={lateCount ? "late" : undefined}
          summary={lateCount ? `${lateCount} באיחור` : undefined}
          empty={
            <>
              אין היום 🎉 · <Link className="link" href="/leads">ללידים ←</Link>
            </>
          }
          extra={scopeSeg}
        >
          <More items={due} render={(l) => <FollowupRow key={l.id} l={l} owner={nameOf(l.assigned_to)} mine={l.assigned_to === me?.id} onOpen={() => router.push(`/leads/view?id=${l.id}`)} onDate={() => setScheduling(l)} />} />
        </TodayCard>
      ),
    },
    {
      id: "stuck",
      label: "⚠ נופלים בין הכיסאות",
      count: stuck.length,
      node: (
        <TodayCard
          id="stuck"
          folds={folds}
          icon="⚠"
          title={"נופלים בין הכיסאות" + (stuck.some((x) => x.reason === "watch") ? ` (${stuck.filter((x) => x.reason === "watch").length} חשובים)` : "")}
          count={stuck.length}
          tone="late"
          summary="לידים פתוחים בלי פולואפ"
          empty="כל הלידים הפתוחים עם פולואפ 🎉"
        >
          <More
            items={stuck}
            render={({ lead: l, reason, text }) => (
              <div key={l.id} className={"ag stuck" + (reason === "watch" ? " imp" : "")} data-imp={reason === "watch" ? "1" : undefined}>
                <div className="tm" aria-hidden="true">{reason === "watch" ? "⭐" : reason === "new_untouched" ? "🆕" : reason === "quote_silent" ? "📄" : "⏸"}</div>
                <div className="bar" style={{ background: reason === "no_followup" ? "var(--orange)" : "var(--red)" }} />
                <button className="stuck-body" onClick={() => router.push(`/leads/view?id=${l.id}`)}>
                  <b>{l.name}</b>
                  {reason === "watch" && <span className="imp-row"><ImportantBadge l={l} left /></span>}
                  <span>
                    {text}
                    {nameOf(l.assigned_to) ? ` · ${nameOf(l.assigned_to)}` : " · לא משויך"}
                  </span>
                  <LeadInfo l={l} />
                </button>
                <LeadActions l={l} onDate={() => setScheduling(l)} />
              </div>
            )}
          />
        </TodayCard>
      ),
    },
    {
      id: "todos",
      label: "⚠ אירועים שצריכים טיפול",
      count: todos.length,
      node: (
        <TodayCard
          id="todos"
          folds={folds}
          icon="⚠"
          title="אירועים שצריכים טיפול"
          count={todos.length}
          empty={
            <>
              אין כרגע · <Link className="link" href="/events">לאירועים ←</Link>
            </>
          }
          extra={
            <Link href="/events" className="r link">
              לכל האירועים ←
            </Link>
          }
        >
          <More
            items={todos}
            render={(t, i) => (
              <button key={t.kind + t.lead.id + i} className="ag" style={{ width: "100%", textAlign: "right" }} onClick={() => router.push(`/events/view?id=${t.lead.id}${t.kind === "couple_task" ? "#tasks" : t.kind === "check_late" ? "#prep" : ""}`)}>
                <div className="tm" aria-hidden="true">{t.kind === "review" ? "⭐" : t.kind === "payment" ? "💳" : t.kind === "couple_task" ? "📝" : t.kind === "check_late" ? "⏰" : "🗓️"}</div>
                <div className="bar" style={{ background: t.kind === "review" ? "var(--gold)" : t.kind === "payment" ? "var(--red)" : "var(--orange)" }} />
                <div>
                  <b>{t.text}</b>
                  <span>{t.sub}</span>
                </div>
              </button>
            )}
          />
        </TodayCard>
      ),
    },
    {
      id: "sheet",
      label: "📥 חדשים מהגיליון",
      count: fromSheet.length,
      node: (
        <TodayCard id="sheet" folds={folds} icon="📥" title="חדשים מהגיליון" count={fromSheet.length} empty="אין לידים חדשים שלא טופלו">
          <More
            items={fromSheet}
            render={(l) => (
              <div key={l.id} className="row click today-row" onClick={() => router.push(`/leads/view?id=${l.id}`)}>
                <span>
                  <span className="tag s-new" style={{ marginInlineEnd: 6 }}>חדש</span>
                  <b>{l.name}</b> <small className="muted">· {l.source} · {relDay(l.created_at)}</small>
                </span>
              </div>
            )}
          />
        </TodayCard>
      ),
    },
    {
      id: "team",
      label: "✅ משימות צוות",
      count: 1, // תמיד עם תוכן (הוספת משימה)
      node: (
        <div id="card-team" key="team">
          <Fold id="team" title={<>✅ משימות צוות <span className="tag t-gray">{myOpen}</span></>} summary="שלי פתוחות" open={folds.isOpen("team")} onToggle={(o) => folds.set("team", o)}>
            <TeamTasks home />
          </Fold>
        </div>
      ),
    },
  ];
  // בטלפון "לחזור היום" כבר ב"הבא בתור"
  const shown = wide ? actionCards : actionCards.filter((c) => c.id !== "callbacks");
  // סדר החלקים (אלמוג 16.12): כל עובד גורר לסדר שלו, נשמר במכשיר שלו בלבד. בלי סדר משלו: כמו היום (ריקים בסוף)
  const codeIds = shown.map((c) => c.id);
  const order = saved ? applyOrder(codeIds, saved) : [...shown].sort((a, b) => Number(a.count === 0) - Number(b.count === 0)).map((c) => c.id);
  const cards = order.map((id) => shown.find((c) => c.id === id)!).filter(Boolean);
  orderRef.cur = order;
  orderRef.commit = (next: string[]) => commitOrder(next);
  const commitOrder = (next: string[]) => {
    setSaved(next);
    writeOrder(typeof localStorage === "undefined" ? undefined : localStorage, cardsKey, next);
  };

  const agendaRow = (a: (typeof agenda)[number]) => (
    <div
      className="ag"
      key={a.key}
      style={{ cursor: a.lead_id ? "pointer" : undefined }}
      onClick={() => a.lead_id && router.push(a.kind === "event" ? `/events/view?id=${a.lead_id}` : `/leads/view?id=${a.lead_id}`)}
    >
      <div className="tm">{a.allDay ? "—" : <bdi dir="ltr">{time(a.start)}</bdi>}</div>
      <div className="bar" style={{ background: a.kind === "event" ? "var(--green)" : a.kind === "meeting" ? "var(--violet)" : "var(--orange)" }} />
      <div>
        <b style={a.status === "cancelled" ? { textDecoration: "line-through", opacity: 0.6 } : undefined}>
          {a.status === "done" ? "✓ " : a.status === "cancelled" ? "✕ " : ""}
          {a.title}
        </b>
        <span>
          {a.status ? (a.status === "done" ? "בוצע · " : "בוטל · ") : ""}
          {a.sub}
        </span>
      </div>
    </div>
  );

  return (
    <>
      <div className="top">
        <div>
          <h1>
            {hello}
            {settings.owner_name ? `, ${settings.owner_name}` : ""}
          </h1>
          <HelpTip text={HELP.today} />
          <div className="sub">
            יום {DAYS[now.getDay()]}, {now.getDate()} ב{MONTHS[now.getMonth()]} ·{" "}
            {meetingsToday === 0 ? "אין פגישות" : meetingsToday === 1 ? "פגישה אחת" : (
              <>
                <span className="tnum">{meetingsToday}</span> פגישות
              </>
            )}
            {meetBreak.by.length > 0 && (
              <span className="meet-break" data-testid="meet-break">
                {meetBreak.by.map((x) => (
                  <span key={x.id} className={"tag meet-chip c-" + catOf(meetCats, x.id).color} title={catOf(meetCats, x.id).label}>
                    <i aria-hidden="true" />
                    {x.n} {MEETING_SHORT[x.id]}
                  </span>
                ))}
              </span>
            )}
          </div>
        </div>
        {db.settings[0]?.sheet_url && !onServer() && (
          <button className="btn ml" disabled={pulling} onClick={async () => (setPulling(true), await pull(), setPulling(false))}>
            {pulling ? "מושך…" : "🔄 משיכת לידים מהגיליון"}
          </button>
        )}
        <button className={"btn pri dup-fab" + (db.settings[0]?.sheet_url && !onServer() ? "" : " ml")} onClick={() => setAdding(true)}>
          + ליד חדש
        </button>
      </div>

      <FirstSteps />
      <div id="callbacks" />
      {/* טלפון: הכל ברשימה אחת לפי שעה */}
      {!wide && (
        <div className="card next-up">
          <h2>
            ⏭️ הבא בתור <span className="tag s-new">{nextUp.length}</span>
            {scopeSeg}
          </h2>
          {nextUp.length === 0 && (
            <div className="empty">
              היום פנוי 🎉 · <Link className="link" href="/leads">ללידים ←</Link>
            </div>
          )}
          <More
            items={nextUp}
            render={(x) => (
              <div key={x.key} className={"nu" + (x.late ? " late" : "")}>
                <button className="nu-b" onClick={() => router.push(x.href)}>
                  <span className="e" aria-hidden="true">{x.icon}</span>
                  <span className="nu-t">
                    <b title={x.title}>{x.title}</b>
                    <small title={x.sub}>{x.sub}</small>
                  </span>
                </button>
                {/* פולואפ: אותן פעולות כמו במחשב (📞 💬 ו"⋯": מחר / 3 ימים / שבוע / תאריך / לא רלוונטי / מטפל) */}
                {x.lead ? (
                  <LeadActions l={x.lead} onDate={() => setScheduling(x.lead!)} />
                ) : (
                  x.tel && (
                    <a className="ib" href={`tel:${x.tel}`} aria-label={`שיחה: ${x.title}`}>
                      📞
                    </a>
                  )
                )}
              </div>
            )}
          />
        </div>
      )}
      {/* כל מדד פותח את הכרטיס שלו (ובטלפון גולל אליו) */}
      <div className="today-kpis" role="list">
        <button type="button" role="listitem" className={"tk" + (lateCount ? " late" : "")} onClick={() => (wide ? openCard("callbacks") : document.querySelector(".next-up")?.scrollIntoView({ behavior: "smooth" }))}>
          <b>{due.length}</b>
          <span>לחזור היום{lateCount ? ` · ${lateCount} באיחור` : ""}</span>
        </button>
        <button type="button" role="listitem" className="tk" onClick={() => (wide ? openCard("agenda") : router.push("/calendar"))}>
          <b>{meetingsToday}</b>
          <span>{meetingsToday === 1 ? "פגישה היום" : "פגישות היום"}</span>
        </button>
        <button type="button" role="listitem" className="tk" onClick={() => openCard("team")}>
          <b>{myOpen}</b>
          <span>משימות פתוחות שלי</span>
        </button>
        <Link href="/leads" role="listitem" className="tk">
          <b>{newThisWeek}</b>
          <span>לידים חדשים השבוע</span>
        </Link>
      </div>
      {noDate > 0 && (
        <Link href="/events" className="banner nodate-alert" role="status">
          ⏳ <b>{noDate === 1 ? "אירוע אחד בלי תאריך" : `${noDate} אירועים בלי תאריך`}</b> · לקביעת תאריך ←
        </Link>
      )}

      {folds.ready && (
        <div className={wide ? "today-grid" : "today-stack"}>
          <div className="today-main">
            <div className="today-arr-bar">
              {arranging && saved && (
                <button type="button" className="link" onClick={() => (setSaved(null), writeOrder(localStorage, cardsKey, null))}>
                  איפוס לסדר הרגיל
                </button>
              )}
              <button type="button" className={"btn sm " + (arranging ? "pri" : "ghost")} aria-pressed={arranging} data-testid="today-arrange" onClick={() => setArranging(!arranging)} title="לשנות את סדר החלקים. משפיע רק עליך">
                {arranging ? "✓ סיום" : "⇅ סידור"}
              </button>
            </div>
            {arranging ? (
              <div className="card today-arr" ref={(el) => void (dnd.container.current = el)} data-testid="today-arr-list">
                <p className="muted">גוררים בידית ⠿ או בחצים. הסדר נשמר רק אצלך.</p>
                {order.map((id, i) => {
                  const c = shown.find((x) => x.id === id);
                  if (!c) return null;
                  return (
                    <div key={id} data-drag={id} className={"today-arr-row" + (dnd.dragId === id ? " dragging" : "") + (dnd.overId === id && dnd.dragId !== id ? " over" : "")}>
                      <span className="today-arr-grip" aria-hidden="true" {...dnd.grip(id)}>
                        ⠿
                      </span>
                      <b>{c.label}</b>
                      <span className="ml" />
                      <button type="button" className="btn sm ghost" disabled={i === 0} aria-label={`להעלות: ${c.label}`} onClick={() => commitOrder(moveBy(order, id, -1))}>
                        ↑
                      </button>
                      <button type="button" className="btn sm ghost" disabled={i === order.length - 1} aria-label={`להוריד: ${c.label}`} onClick={() => commitOrder(moveBy(order, id, 1))}>
                        ↓
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              cards.map((c) => <Fragment key={c.id}>{c.node}</Fragment>)
            )}
          </div>
          {/* "ביומן" (היום + מחר, "ליומן ←"): גם בטלפון, מתחת לכרטיסים */}
          {(
            <div className="today-side">
              {agenda.length === 0 ? (
                <div className="card today-empty" id="card-agenda">
                  📅 ביומן · ריק היום ומחר · <Link className="link" href="/calendar">לקבוע פגישה ←</Link>
                </div>
              ) : (
                <div id="card-agenda">
                  <Fold
                    id="agenda"
                    title={<>📅 ביומן <span className="tag t-gray">{agendaToday.length}</span></>}
                    summary={`היום ${agendaToday.length} · מחר ${agendaTomorrow.length}`}
                    open={folds.isOpen("agenda")}
                    onToggle={(o) => folds.set("agenda", o)}
                  >
                    <div className="today-group-h">
                      היום <Link href="/calendar" className="link r">ליומן ←</Link>
                    </div>
                    {agendaToday.length ? <More items={agendaToday} render={agendaRow} /> : <div className="muted">אין כלום היום</div>}
                    {agendaTomorrow.length > 0 && (
                      <Fold sub id="agenda-tomorrow" title={<>מחר <span className="tag t-gray">{agendaTomorrow.length}</span></>} open={folds.isOpen("agenda-tomorrow")} onToggle={(o) => folds.set("agenda-tomorrow", o)}>
                        <More items={agendaTomorrow} render={agendaRow} />
                      </Fold>
                    )}
                  </Fold>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {scheduling && <FollowupModal lead={scheduling} onClose={() => setScheduling(null)} />}
      <DemoGuide />

      <div className="statuses">
        {STATUSES.map((s) => (
          <Link key={s.id} href={`/leads?pipe=${s.id}`} className="st" data-pipe={s.id} style={{ borderTopColor: s.color }}>
            <div className="l">{s.label}</div>
            <div className="n">{counts[s.id]}</div>
            <small>{s.hint}</small>
          </Link>
        ))}
      </div>
      {adding && <LeadModal onClose={() => setAdding(false)} onSaved={(l) => router.push(`/leads/view?id=${l.id}`)} />}
    </>
  );
}

const LIMIT = 6;
/** רשימה ארוכה: 6 הראשונים ו"עוד N" */
function More<T>({ items, render, limit = LIMIT }: { items: T[]; render(x: T, i: number): React.ReactNode; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <>
      {shown.map(render)}
      {items.length > limit && (
        <button type="button" className="btn ghost sm today-more" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "פחות" : `עוד ${items.length - limit}`}
        </button>
      )}
    </>
  );
}

/** כרטיס במסך הבית: אקורדיון עם מספר בכותרת. ריק = שורה אחת (לא קופסה גדולה וריקה) */
function TodayCard(p: {
  id: string;
  folds: ReturnType<typeof useFolds>;
  icon: string;
  title: string;
  count: number;
  tone?: "late";
  summary?: string;
  empty: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!p.count)
    return (
      <div className="card today-empty" id={"card-" + p.id} data-card={p.id}>
        <span aria-hidden="true">{p.icon}</span> <b>{p.title}</b> · {p.empty}
      </div>
    );
  return (
    <div id={"card-" + p.id} data-card={p.id}>
      <Fold
        id={p.id}
        title={
          <>
            <span aria-hidden="true">{p.icon}</span> {p.title} <span className={"tag " + (p.tone === "late" ? "s-lost" : "t-gray")}>{p.count}</span>
          </>
        }
        summary={p.summary}
        open={p.folds.isOpen(p.id)}
        onToggle={(o) => p.folds.set(p.id, o)}
      >
        {p.extra && <div className="today-extra">{p.extra}</div>}
        {p.children}
      </Fold>
    </div>
  );
}

const DAY_MS = 86400000;
const daysAgo = (iso?: string) => (iso && !Number.isNaN(+new Date(iso)) ? Math.max(0, Math.floor((Date.now() - +new Date(iso)) / DAY_MS)) : null);

/** פרטים קצרים על הליד, במקום הפנוי בשורה: מצב טיפול, ימים מהפנייה / מהקשר האחרון, תאריך, מוזמנים, מקור */
function LeadInfo({ l }: { l: Lead }) {
  const asked = daysAgo(l.created_at);
  const touched = daysAgo(l.last_contact);
  const chips = [
    handlingOf(l) || statusLabel(stageOf(l)),
    touched !== null ? `קשר אחרון לפני ${touched} ימים` : asked !== null ? `פנו לפני ${asked} ימים` : "",
    l.preferred_date || (l.event_date ? shortDate(l.event_date) : ""),
    l.guests_text || (l.guests ? `${l.guests} איש` : ""),
    l.source || "",
  ].filter(Boolean);
  return (
    <span className="lead-info">
      {chips.map((c) => (
        <span key={c} className="tag t-gray">
          {c}
        </span>
      ))}
    </span>
  );
}

/** פעולות על ליד ישר מהבית: 📞 💬 תמיד; פולואפ בלחיצה (מחר / 3 ימים / שבוע / תאריך), "לא רלוונטי", מטפל. בטלפון השאר מאחורי ⋯. ביטול בהודעה */
function LeadActions({ l, onDate }: { l: Lead; onDate(): void }) {
  const { db, settings, me, updateLead, log, toast } = useStore();
  const tpl = [...db.templates].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))[0];
  const wa = waLink(l.phone, tpl ? fillTemplate(tpl.body, l, settings) : "");
  const followIn = async (days: number, label: string) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(10, 0, 0, 0);
    const prev = { next_followup: l.next_followup, followup_note: l.followup_note };
    await updateLead(l, { next_followup: d.toISOString() });
    await log(l.id, "note", `פולואפ נקבע ל${label} (מהבית)`);
    toast(`פולואפ ל${l.name}: ${label} ✓`, { undo: () => void updateLead({ ...l, next_followup: d.toISOString() }, prev) });
  };
  const notRelevant = async () => {
    const prev = { status: l.status, handling_status: l.handling_status };
    await updateLead(l, { status: "lost", handling_status: H_LOST });
    await log(l.id, "status", `שלב שונה ל"${statusLabel("lost")}" (מהבית)`);
    toast(`${l.name}: לא רלוונטי`, { undo: () => void updateLead({ ...l, status: "lost", handling_status: H_LOST }, prev) });
  };
  const canAssign = !l.assigned_to || me?.role === "admin";
  return (
    <div className="lead-acts">
      <a className="ib" href={`tel:${l.phone}`} aria-label={`שיחה: ${l.name}`} title="שיחה">
        📞
      </a>
      <a className="ib wa" href={wa} target="_blank" rel="noreferrer" aria-label={`וואטסאפ: ${l.name}`} title="וואטסאפ עם הודעת פתיחה">
        💬
      </a>
      <MoreActions label={`עוד פעולות: ${l.name}`}>
        <Button size="sm" onClick={() => followIn(1, "מחר")}>
          מחר
        </Button>
        <Button size="sm" onClick={() => followIn(3, "עוד 3 ימים")}>
          עוד 3 ימים
        </Button>
        <Button size="sm" onClick={() => followIn(7, "עוד שבוע")}>
          שבוע
        </Button>
        <Button size="sm" onClick={onDate}>
          📅 תאריך…
        </Button>
        <Button size="sm" variant="ghost" className="danger-ish" onClick={notRelevant}>
          לא רלוונטי
        </Button>
        {/* בתוך "⋯" בטלפון: לחיצה על הבחירה לא סוגרת את התפריט */}
        {canAssign && (
          <span className="lead-assign" onClick={(e) => e.stopPropagation()}>
        <select className="sm" aria-label={`מטפל: ${l.name}`} value={l.assigned_to ?? ""} onChange={(e) => updateLead(l, { assigned_to: e.target.value || undefined })}>
          <option value="">מטפל…</option>
          {db.members
            .filter((m) => m.active)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
          </span>
        )}
      </MoreActions>
    </div>
  );
}

function FollowupRow({ l, owner, mine, onOpen, onDate }: { l: Lead; owner?: string; mine?: boolean; onOpen: () => void; onDate(): void }) {
  const late = isOverdue(l.next_followup);
  return (
    <div className="fu">
      <button onClick={onOpen} className="row" style={{ textAlign: "right" }}>
        <Avatar text={initials(l.name)} s={l.status} late={late} />
        <div className="who">
          <b>{l.name}</b>
          <span>
            {l.event_type}
            {l.event_date ? " · " + shortDate(l.event_date) : l.guests ? ` · ${l.guests} איש` : ""}
          </span>
        </div>
      </button>
      <div className="why">
        {late && <span className="late">באיחור ({relDay(l.next_followup, false)}) · </span>}
        {l.followup_note || "לחזור ללקוח"}
        {l.pending_message && <span className="tag t-gold" style={{ marginRight: 6 }}>הודעה מוכנה</span>}
        <small>
          {!late && "פולואפ: " + relDay(l.next_followup) + " · "}
          קשר אחרון: {l.last_contact ? relDay(l.last_contact, false) : "עוד לא"}
        </small>
      </div>
      <div className="col-tags">
        <StatusTag s={l.status} />
        <Owner name={owner} mine={mine} />
      </div>
      <LeadActions l={l} onDate={onDate} />
    </div>
  );
}
