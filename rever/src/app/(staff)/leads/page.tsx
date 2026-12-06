"use client";
import { useArchive } from "@/components/Archive";
import { onServer } from "@/lib/repo";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useStore } from "@/lib/store";
import { STATUSES } from "@/lib/types";
import type { LeadStatus } from "@/lib/types";
import { isOverdue, nis, relDay, shortDate } from "@/lib/format";
import { pipeline } from "@/lib/leads";
import { Owner, StatusTag } from "@/components/ui";
import { LeadModal } from "@/components/forms";
import ImportSheet, { usePullSheet } from "@/components/ImportSheet";

export default function LeadsPage() {
  return (
    <Suspense>
      <Leads />
    </Suspense>
  );
}

function Leads() {
  const { db, me, can, archived } = useStore();
  const pipe = pipeline(db.leads);
  const [mine, setMine] = useState(false);
  const nameOf = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const router = useRouter();
  const params = useSearchParams();
  const status = (params.get("status") as LeadStatus | null) ?? "all";
  const inArchive = params.get("view") === "archive";
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pulling, setPulling] = useState(false);
  const pull = usePullSheet();

  const active = db.leads.filter((l) => !["won", "lost"].includes(l.status)).length;
  const rows = db.leads
    .filter((l) => (status === "all" ? l.status !== "lost" : l.status === status))
    .filter((l) => !mine || l.assigned_to === me?.id)
    .filter((l) => !q || (l.name + l.phone + (l.event_type ?? "") + (l.venue ?? "")).includes(q.trim()))
    .sort((a, b) => {
      // קודם מי שצריך לחזור אליו, לפי זמן פולואפ
      const fa = a.next_followup && !["won", "lost"].includes(a.status) ? +new Date(a.next_followup) : Infinity;
      const fb = b.next_followup && !["won", "lost"].includes(b.status) ? +new Date(b.next_followup) : Infinity;
      if (fa !== fb) return fa - fb;
      return +new Date(b.created_at) - +new Date(a.created_at);
    });

  const setStatus = (s: string) => router.replace(s === "all" ? "/leads" : `/leads?status=${s}`);

  return (
    <>
      <div className="top">
        <div>
          <h1>לידים</h1>
          <div className="sub">
            {active} לידים פעילים
            {can("prices") && pipe.count > 0 && (
              <span title="סכום הצעות המחיר שנשלחו ועוד לא נסגרו">
                {" "}
                · 📄 בהצעות מחיר: <b>{nis(pipe.total)}</b> ({pipe.count})
                {pipe.nearCount > 0 && <> · מתוכן לאירועים בחודשיים הקרובים: {nis(pipe.near)}</>}
              </span>
            )}
          </div>
        </div>
        <input className="search ml" placeholder="🔍 חיפוש שם, טלפון, מקום…" value={q} onChange={(e) => setQ(e.target.value)} />
        {db.settings[0]?.sheet_url && !onServer() ? (
          <button className="btn" disabled={pulling} onClick={async () => (setPulling(true), await pull(), setPulling(false))}>
            {pulling ? "מושך…" : "🔄 משוך מהגיליון"}
          </button>
        ) : null}
        {!onServer() && (
          <button className="btn" onClick={() => setImporting(true)}>
            ⬇ ייבוא מגוגל שיטס
          </button>
        )}
        <button className="btn pri" onClick={() => setAdding(true)}>
          + ליד חדש
        </button>
      </div>
      <div className="filters">
        <button className={"fl" + (mine ? " on" : "")} onClick={() => setMine(!mine)}>
          👤 שלי<i>{db.leads.filter((l) => l.assigned_to === me?.id && l.status !== "lost").length}</i>
        </button>
        <span style={{ width: 1, background: "var(--line)", margin: "0 4px" }} />
        <button className={"fl" + (!inArchive && status === "all" ? " on" : "")} onClick={() => setStatus("all")}>
          הכל<i>{db.leads.filter((l) => l.status !== "lost").length}</i>
        </button>
        {STATUSES.map((s) => (
          <button key={s.id} className={"fl" + (!inArchive && status === s.id ? " on" : "")} onClick={() => setStatus(s.id)}>
            {s.label}
            <i>{db.leads.filter((l) => l.status === s.id).length}</i>
          </button>
        ))}
        {(archived.length > 0 || can("delete")) && (
          <button className={"fl" + (inArchive ? " on" : "")} onClick={() => router.replace(inArchive ? "/leads" : "/leads?view=archive")}>
            🗄️ ארכיון<i>{archived.length}</i>
          </button>
        )}
      </div>
      {inArchive ? (
        <ArchiveList q={q} />
      ) : (
      <>
      <div className="card tablewrap" style={{ padding: 0 }}>
        <table className="tbl">
          <thead>
            <tr>
              <th>שם</th>
              <th>סוג אירוע</th>
              <th>תאריך אירוע</th>
              <th>טלפון</th>
              <th>סטטוס</th>
              <th>מטפל</th>
              <th>פולואפ הבא</th>
              <th>קשר אחרון</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const openLead = !["won", "lost"].includes(l.status);
              return (
                <tr key={l.id} className="click" onClick={() => router.push(`/leads/view?id=${l.id}`)}>
                  <td>
                    <b>{l.name}</b>
                  </td>
                  <td>
                    {l.event_type}
                    {l.guests ? ` · ${l.guests}` : ""}
                  </td>
                  <td className="num">{shortDate(l.event_date)}</td>
                  <td className="num" dir="ltr" style={{ textAlign: "right" }}>
                    {l.phone}
                  </td>
                  <td>
                    <StatusTag s={l.status} />
                  </td>
                  <td>
                    <Owner name={nameOf(l.assigned_to)} mine={l.assigned_to === me?.id} />
                  </td>
                  <td>
                    {openLead && l.next_followup ? (
                      isOverdue(l.next_followup) ? (
                        <span className="late">{relDay(l.next_followup, false)} ⚠</span>
                      ) : (
                        <b style={{ fontWeight: relDay(l.next_followup).startsWith("היום") ? 700 : 400 }}>{relDay(l.next_followup)}</b>
                      )
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>{l.last_contact ? relDay(l.last_contact, false) : "—"}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="row" style={{ gap: 6 }}>
                      <a className="ib" href={`tel:${l.phone}`} title="שיחה">
                        📞
                      </a>
                      <Link className="ib wa" href={`/leads/view?id=${l.id}#wa`} title="וואטסאפ">
                        💬
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <div className="empty">אין לידים להצגה</div>}
      </div>
      </>
      )}
      {adding && <LeadModal onClose={() => setAdding(false)} onSaved={(l) => router.push(`/leads/view?id=${l.id}`)} />}
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
    </>
  );
}

/* ---------------- ארכיון: לידים שהוסתרו. שחזור (הרשאת מחיקה), מחיקה סופית (מנהל) ---------------- */
function ArchiveList({ q }: { q: string }) {
  const { archived, allDb } = useStore();
  const router = useRouter();
  const { canArchive, isAdmin, restore, deleteForever } = useArchive();
  const rows = archived
    .filter((l) => !q || (l.name + l.phone + (l.event_type ?? "")).includes(q.trim()))
    .sort((a, b) => +new Date(b.archived_at!) - +new Date(a.archived_at!));
  const by = (id: string) => allDb.activities.find((a) => a.lead_id === id && a.text === "הועבר לארכיון");
  return (
    <div className="card">
      <h2>🗄️ ארכיון</h2>
      <p className="muted" style={{ fontSize: 13.5, marginBottom: 8 }}>
        לידים שהועברו לארכיון לא מופיעים באף רשימה, והקישור של הזוג לא פעיל. שום דבר לא נמחק עד שמנהל מוחק סופית.
      </p>
      {rows.map((l) => (
        <div key={l.id} className="row" style={{ justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid var(--line2)", flexWrap: "wrap", gap: 8 }}>
          <span>
            <b className="click" onClick={() => router.push(`/leads/view?id=${l.id}`)}>{l.name}</b>
            <small className="muted">
              {" "}
              · {l.event_type ?? ""} · בארכיון מ-{shortDate(l.archived_at!.slice(0, 10))}
              {by(l.id)?.by ? ` · ${allDb.members.find((m) => m.id === by(l.id)!.by)?.name ?? ""}` : ""}
            </small>
          </span>
          {canArchive && (
            <span className="row" style={{ gap: 6 }}>
              <button className="btn sm pri" onClick={() => restore(l)}>
                ↩️ שחזור
              </button>
              {isAdmin && (
                <button className="btn sm danger" onClick={() => deleteForever(l)}>
                  מחיקה סופית
                </button>
              )}
            </span>
          )}
        </div>
      ))}
      {rows.length === 0 && <div className="empty">הארכיון ריק</div>}
    </div>
  );
}
