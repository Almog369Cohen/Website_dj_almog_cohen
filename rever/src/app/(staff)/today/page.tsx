"use client";
import { onServer } from "@/lib/repo";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { STATUSES } from "@/lib/types";
import type { Lead } from "@/lib/types";
import { DAYS, MONTHS, endOfDay, initials, isDueToday, isOverdue, relDay, shortDate, startOfDay, time } from "@/lib/format";
import { Avatar, Owner, StatusTag } from "@/components/ui";
import { FollowupModal, LeadModal } from "@/components/forms";
import { stuckLeads } from "@/lib/leads";
import { usePullSheet } from "@/components/ImportSheet";
import { agendaItems } from "@/lib/agenda";
import { daysUntil, eventTodos } from "@/lib/events";
import { DemoGuide } from "@/components/DemoGuide";
import { TeamTasks } from "@/components/TeamTasks";
import { INTAKE_BY } from "@/lib/leadSheet";

export default function TodayPage() {
  const { db, settings, me, can } = useStore();
  // תזכורת תשלום כוללת סכום ונשענת על התשלומים: רק למי שרואה מחירים וגם כספים
  const todos = eventTodos(db).filter((t) => t.kind !== "payment" || can("prices"));
  const [scope, setScope] = useState<"mine" | "all">(me?.role === "team" ? "mine" : "all");
  const nameOf = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const myOpenTasks = db.tasks.filter((t) => t.status !== "done" && t.assignee === me?.id && t.who !== "couple").length;
  const router = useRouter();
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

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const s of STATUSES) c[s.id] = 0;
    for (const l of db.leads) {
      // נסגר / לא רלוונטי: רק מהחודש
      if (["won", "lost"].includes(l.status) && new Date(l.last_contact ?? l.created_at) < monthStart) continue;
      c[l.status]++;
    }
    return c;
  }, [db.leads, monthStart]);

  const tomorrowEnd = endOfDay(new Date(now.getTime() + 86400000));
  // משימות הצוות מופיעות למטה ברשימה משלהן: לא פעמיים
  const agenda = agendaItems(db).filter((a) => !a.task_id && new Date(a.start) >= startOfDay() && new Date(a.start) <= tomorrowEnd);
  const meetingsToday = agenda.filter((a) => a.kind === "meeting" && new Date(a.start) <= endOfDay()).length;
  const upcoming = db.leads.filter((l) => {
    const d = l.status === "won" ? daysUntil(l.event_date) : null;
    return d !== null && d >= 0 && d <= 30;
  }).length;
  const noDate = db.leads.filter((l) => l.status === "won" && !l.event_date).length;
  const myOpen = db.tasks.filter((t) => t.status !== "done" && t.assignee === me?.id).length;
  const weekAgo = now.getTime() - 7 * 86400000;
  const newThisWeek = db.leads.filter((l) => +new Date(l.created_at) >= weekAgo).length;
  const lateCount = due.filter((l) => isOverdue(l.next_followup)).length;
  const todayAgenda = agenda.filter((a) => new Date(a.start) <= endOfDay());
  const todayIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const myTasksDue = db.tasks.filter((t) => t.status !== "done" && t.who !== "couple" && t.due && t.due <= todayIso && (scope === "all" || t.assignee === me?.id));
  // "הבא בתור" (טלפון): פגישות, משימות ופולואפים של היום ברשימה אחת לפי שעה. באיחור קודם; בלי שעה בסוף
  const nextUp = [
    ...due.map((l) => ({ key: "f" + l.id, at: isOverdue(l.next_followup) ? -1 : +new Date(l.next_followup!), icon: "📞", title: l.name, sub: (isOverdue(l.next_followup) ? "באיחור · " : "לחזור · ") + (l.followup_note || "לחזור ללקוח"), late: isOverdue(l.next_followup), href: `/leads/view?id=${l.id}`, tel: l.phone })),
    ...todayAgenda.filter((a) => !(a.kind === "followup" && a.lead_id && due.some((l) => l.id === a.lead_id))).map((a) => ({ key: "a" + a.key, at: a.allDay ? 0 : +new Date(a.start), icon: a.kind === "event" ? "💍" : a.kind === "meeting" ? "📅" : "⏰", title: a.title, sub: (a.allDay ? "כל היום" : time(a.start)) + (a.sub ? " · " + a.sub : ""), late: false, href: a.lead_id ? (a.kind === "event" ? `/events/view?id=${a.lead_id}` : `/leads/view?id=${a.lead_id}`) : "/calendar", tel: undefined as string | undefined })),
    ...myTasksDue.map((t) => ({ key: "t" + t.id, at: t.due! < todayIso ? -1 : Infinity, icon: "✅", title: t.title, sub: (t.due! < todayIso ? "באיחור · " : "היום · ") + (nameOf(t.assignee) ?? "בלי אחראי"), late: t.due! < todayIso, href: "/tasks", tel: undefined })),
  ].sort((a, b) => a.at - b.at);
  const hour = now.getHours();
  const hello = hour < 12 ? "בוקר טוב" : hour < 17 ? "צהריים טובים" : "ערב טוב";

  return (
    <>
      <div className="top">
        <div>
          <h1>
            {hello}
            {settings.owner_name ? `, ${settings.owner_name}` : ""}
          </h1>
          <div className="sub">
            יום {DAYS[now.getDay()]}, {now.getDate()} ב{MONTHS[now.getMonth()]} · {due.length} פולואפים להיום · {meetingsToday} פגישות
          </div>
        </div>
        {db.settings[0]?.sheet_url && !onServer() && (
          <button className="btn ml" disabled={pulling} onClick={async () => (setPulling(true), await pull(), setPulling(false))}>
            {pulling ? "מושך…" : "🔄 משוך לידים מהגיליון"}
          </button>
        )}
        <button className={"btn pri" + (db.settings[0]?.sheet_url && !onServer() ? "" : " ml")} onClick={() => setAdding(true)}>
          + ליד חדש
        </button>
      </div>

      <div className="today-kpis" role="list">
        <a href="#callbacks" role="listitem" className={"tk" + (lateCount ? " late" : "")}>
          <b>{due.length}</b>
          <span>לחזור היום{lateCount ? ` · ${lateCount} באיחור` : ""}</span>
        </a>
        <Link href="/calendar" role="listitem" className="tk">
          <b>{meetingsToday}</b>
          <span>פגישות היום</span>
        </Link>
        <Link href="/tasks" role="listitem" className="tk">
          <b>{myOpen}</b>
          <span>משימות פתוחות שלי</span>
        </Link>
        <Link href="/leads" role="listitem" className="tk">
          <b>{newThisWeek}</b>
          <span>לידים חדשים השבוע</span>
        </Link>
      </div>

      <div id="callbacks" />
      {/* טלפון: הכל ברשימה אחת לפי שעה */}
      <div className="card next-up">
        <h2>
          ⏭️ הבא בתור <span className="tag s-new">{nextUp.length}</span>
          <span className="seg">
            <button className={scope === "mine" ? "on" : ""} onClick={() => setScope("mine")}>
              שלי
            </button>
            <button className={scope === "all" ? "on" : ""} onClick={() => setScope("all")}>
              כולם
            </button>
          </span>
        </h2>
        {nextUp.length === 0 && (
          <div className="empty">
            היום פנוי 🎉 <Link className="link" href="/leads">לעבור על הלידים ←</Link>
          </div>
        )}
        {nextUp.map((x) => (
          <div key={x.key} className={"nu" + (x.late ? " late" : "")}>
            <button className="nu-b" onClick={() => router.push(x.href)}>
              <span className="e" aria-hidden="true">{x.icon}</span>
              <span className="nu-t">
                <b>{x.title}</b>
                <small>{x.sub}</small>
              </span>
            </button>
            {x.tel && (
              <a className="ib" href={`tel:${x.tel}`} aria-label={`שיחה: ${x.title}`}>
                📞
              </a>
            )}
          </div>
        ))}
      </div>
      <div className="grid2 today-cols">
        <div className="card">
          <h2>
            📞 לחזור היום <span className="tag s-lost">{due.length}</span>
            <span className="seg">
              <button className={scope === "mine" ? "on" : ""} onClick={() => setScope("mine")}>
                שלי
              </button>
              <button className={scope === "all" ? "on" : ""} onClick={() => setScope("all")}>
                כולם
              </button>
            </span>
            <Link href="/leads" className="r link">
              לכל הלידים ←
            </Link>
          </h2>
          {due.length === 0 && (
            <div className="empty">
              אין למי לחזור היום 🎉 <Link className="link" href="/leads">ללידים ←</Link>
            </div>
          )}
          {due.map((l) => (
            <FollowupRow key={l.id} l={l} owner={nameOf(l.assigned_to)} mine={l.assigned_to === me?.id} onOpen={() => router.push(`/leads/view?id=${l.id}`)} />
          ))}
        </div>
        <div className="card">
          <h2>
            📅 היום ביומן
            <Link href="/calendar" className="r link">
              ליומן ←
            </Link>
          </h2>
          {agenda.length === 0 && (
            <div className="empty">
              אין כלום ביומן להיום ומחר · <Link className="link" href="/calendar">לקבוע פגישה ←</Link>
            </div>
          )}
          {agenda.map((a) => (
            <div
              className="ag"
              key={a.key}
              style={{ cursor: a.lead_id ? "pointer" : undefined }}
              onClick={() => a.lead_id && router.push(a.kind === "event" ? `/events/view?id=${a.lead_id}` : `/leads/view?id=${a.lead_id}`)}
            >
              <div className="tm">
                {a.allDay ? "—" : time(a.start)}
                <small>{new Date(a.start) <= endOfDay() ? "היום" : "מחר"}</small>
              </div>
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
          ))}
        </div>
      </div>
      {noDate > 0 && (
        <Link href="/events" className="banner nodate-alert" role="status">
          ⏳ <b>{noDate === 1 ? "אירוע אחד בלי תאריך" : `${noDate} אירועים בלי תאריך`}</b> · לקביעת תאריך ←
        </Link>
      )}
      <nav className="hub" aria-label="קיצורים">
        <Link href="/leads">
          <span className="e">👥</span>
          <b>{open.length}</b>
          <small>לידים פתוחים · {due.length} לטפל היום</small>
        </Link>
        <Link href="/calendar">
          <span className="e">📅</span>
          <b>{agenda.filter((a) => new Date(a.start) <= endOfDay()).length}</b>
          <small>ביומן היום</small>
        </Link>
        <Link href="/events">
          <span className="e">📋</span>
          <b>{upcoming}</b>
          <small>אירועים ב-30 הימים הקרובים</small>
        </Link>
        <a href="#team-tasks">
          <span className="e">✅</span>
          <b>{myOpen}</b>
          <small>משימות פתוחות שלי</small>
        </a>
        <Link href="/suppliers">
          <span className="e">🤝</span>
          <b>{db.suppliers.filter((x) => x.active).length}</b>
          <small>ספקים בקטלוג</small>
        </Link>
      </nav>
      <div id="team-tasks" style={{ marginBottom: 20 }}>
        <TeamTasks home />
      </div>
      <DemoGuide />

      <div className="statuses">
        {STATUSES.map((s) => (
          <Link key={s.id} href={`/leads?status=${s.id}`} className="st" style={{ borderTopColor: s.color }}>
            <div className="l">{s.label}</div>
            <div className="n">{counts[s.id]}</div>
            <small>{["won", "lost"].includes(s.id) ? "החודש" : s.hint}</small>
          </Link>
        ))}
      </div>

      {fromSheet.length > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>
            📥 חדשים מהגיליון <span className="tag s-new">{fromSheet.length}</span>
          </h2>
          {fromSheet.slice(0, 8).map((l) => (
            <div key={l.id} className="row click" style={{ justifyContent: "space-between", padding: "6px 0", borderTop: "1px solid var(--line2)", gap: 8 }} onClick={() => router.push(`/leads/view?id=${l.id}`)}>
              <span>
                <span className="tag s-new" style={{ marginInlineEnd: 6 }}>חדש</span>
                <b>{l.name}</b> <small className="muted">· {l.source} · {relDay(l.created_at)}</small>
              </span>
            </div>
          ))}
          {fromSheet.length > 8 && <small className="muted">ועוד {fromSheet.length - 8} ברשימת הלידים</small>}
        </div>
      )}
      {stuck.length > 0 && (
        <div className="card">
          <h2>
            ⚠ נופלים בין הכיסאות <span className="tag s-lost">{stuck.length}</span>
            <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
              לידים פתוחים בלי פולואפ
            </span>
          </h2>
          {stuck.map(({ lead: l, reason, text }) => (
            <div key={l.id} className="ag stuck">
              <div className="tm" style={{ fontSize: 20 }}>{reason === "new_untouched" ? "🆕" : reason === "quote_silent" ? "📄" : "⏸"}</div>
              <div className="bar" style={{ background: reason === "no_followup" ? "var(--orange)" : "var(--red)" }} />
              <button className="stuck-body" onClick={() => router.push(`/leads/view?id=${l.id}`)}>
                <b>{l.name}</b>
                <span>
                  {text}
                  {nameOf(l.assigned_to) ? ` · ${nameOf(l.assigned_to)}` : " · לא משויך"}
                </span>
              </button>
              <button className="btn sm ml" onClick={() => setScheduling(l)}>
                📌 לקבוע פולואפ
              </button>
            </div>
          ))}
        </div>
      )}
      {scheduling && <FollowupModal lead={scheduling} onClose={() => setScheduling(null)} />}
      {(
        <div className="card">
          <h2>
            <Link href="/tasks" style={{ color: "inherit" }}>
              ✅ משימות שוטפות
            </Link>
            <Link href="/tasks" className="r link">
              לכל המשימות ←
            </Link>
          </h2>
          {!todos.length && (
            <Link href="/tasks" className="muted" style={{ fontSize: 14 }}>
              אין כרגע אירועים שדורשים טיפול · {myOpenTasks} משימות פתוחות שלך
            </Link>
          )}
          {todos.map((t, i) => (
            <button key={t.kind + t.lead.id + i} className="ag" style={{ width: "100%", textAlign: "right" }} onClick={() => router.push(`/events/view?id=${t.lead.id}${t.kind === "couple_task" ? "#tasks" : t.kind === "check_late" ? "#prep" : ""}`)}>
              <div className="tm" style={{ fontSize: 20 }}>{t.kind === "review" ? "⭐" : t.kind === "payment" ? "💳" : t.kind === "couple_task" ? "📝" : t.kind === "check_late" ? "⏰" : "🗓️"}</div>
              <div className="bar" style={{ background: t.kind === "review" ? "var(--gold)" : t.kind === "payment" ? "var(--red)" : "var(--orange)" }} />
              <div>
                <b>{t.text}</b>
                <span>{t.sub}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {adding && <LeadModal onClose={() => setAdding(false)} onSaved={(l) => router.push(`/leads/view?id=${l.id}`)} />}
    </>
  );
}

function FollowupRow({ l, owner, mine, onOpen }: { l: Lead; owner?: string; mine?: boolean; onOpen: () => void }) {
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
      <div className="acts">
        <a className="ib" href={`tel:${l.phone}`} title="שיחה">
          📞
        </a>
        <Link className="ib wa" href={`/leads/view?id=${l.id}#wa`} title="וואטסאפ">
          💬
        </Link>
      </div>
    </div>
  );
}
