"use client";
import { RecycleBin, useArchive } from "@/components/Archive";
import { onServer } from "@/lib/repo";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { H_LOST, SHEET_FIELDS, handlingOf, leadStatuses, listOf } from "@/lib/leadSheet";
import { HandlingSelect, OwnerSelect } from "@/components/LeadSheet";
import { isOverdue, nis, relDay, shortDate } from "@/lib/format";
import { pipeline } from "@/lib/leads";
import { LeadModal, LostModal, WonModal } from "@/components/forms";
import ImportSheet, { usePullSheet } from "@/components/ImportSheet";
import { DupBadge } from "@/components/Dupes";
import { dupList } from "@/lib/dupes";

export default function LeadsPage() {
  return (
    <Suspense>
      <Leads />
    </Suspense>
  );
}

function Leads() {
  const { db, me, can, archived, settings } = useStore();
  const pipe = pipeline(db.leads);
  const [mine, setMine] = useState(false);
  const nameOf = (id?: string) => db.members.find((m) => m.id === id)?.name;
  const router = useRouter();
  const params = useSearchParams();
  // סינון לפי סטאטוס הטיפול (כמו בגיליון) ולפי "בטיפול של". ברירת מחדל: בלי "לא רלוונטי"
  const status = params.get("status") ?? "all";
  const owner = params.get("owner") ?? "";
  const handlings = leadStatuses(settings);
  const [flow, setFlow] = useState<null | { l: Lead; kind: "won" | "lost" }>(null);
  const inArchive = params.get("view") === "archive";
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pulling, setPulling] = useState(false);
  const pull = usePullSheet();

  const active = db.leads.filter((l) => !["won", "lost"].includes(l.status)).length;
  const byOwner = db.leads.filter((l) => (!mine || l.assigned_to === me?.id) && (!owner || (owner === "-" ? !l.assigned_to : l.assigned_to === owner)));
  const isDup = (l: Lead) => dupList(l.dup_suspect).some((d) => db.leads.some((x) => x.id === d.id));
  const dupCount = byOwner.filter(isDup).length;
  const rows = byOwner
    .filter((l) => (status === "dup" ? isDup(l) : status === "all" ? handlingOf(l) !== H_LOST : handlingOf(l) === (status === "-" ? "" : status)))
    .filter((l) => !q || [l.name, l.phone, l.event_type, l.venue, l.email, l.call_notes, l.notes, l.preferred_date].join(" ").includes(q.trim()))
    .sort((a, b) => {
      // קודם מי שצריך לחזור אליו, לפי זמן פולואפ
      const fa = a.next_followup && !["won", "lost"].includes(a.status) ? +new Date(a.next_followup) : Infinity;
      const fb = b.next_followup && !["won", "lost"].includes(b.status) ? +new Date(b.next_followup) : Infinity;
      if (fa !== fb) return fa - fb;
      return +new Date(b.created_at) - +new Date(a.created_at);
    });

  const go = (st: string, ow: string) => {
    const u = new URLSearchParams();
    if (st !== "all") u.set("status", st);
    if (ow) u.set("owner", ow);
    router.replace("/leads" + (u.size ? "?" + u : ""));
  };
  const setStatus = (st: string) => go(st, owner);
  const count = (h: string) => byOwner.filter((l) => handlingOf(l) === h).length;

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
          👤 שלי<i>{db.leads.filter((l) => l.assigned_to === me?.id && handlingOf(l) !== H_LOST).length}</i>
        </button>
        <select className="fl" value={owner} onChange={(e) => go(status, e.target.value)} aria-label="בטיפול של">
          <option value="">בטיפול של: כולם</option>
          <option value="-">בלי מטפל</option>
          {db.members
            .filter((m) => m.active)
            .map((m) => (
              <option key={m.id} value={m.id}>
                בטיפול של: {m.name}
              </option>
            ))}
        </select>
        <span style={{ width: 1, background: "var(--line)", margin: "0 4px" }} />
        <button className={"fl" + (!inArchive && status === "all" ? " on" : "")} onClick={() => setStatus("all")} title='הכל חוץ מ"לא רלוונטי"'>
          הכל<i>{byOwner.filter((l) => handlingOf(l) !== H_LOST).length}</i>
        </button>
        {count("") > 0 && (
          <button className={"fl" + (!inArchive && status === "-" ? " on" : "")} onClick={() => setStatus("-")}>
            חדש<i>{count("")}</i>
          </button>
        )}
        {[...handlings, ...[...new Set(byOwner.map(handlingOf))].filter((h) => h && !handlings.includes(h))].map((h) => (
          <button key={h} className={"fl" + (!inArchive && status === h ? " on" : "")} onClick={() => setStatus(h)}>
            {h}
            <i>{count(h)}</i>
          </button>
        ))}
        {dupCount > 0 && (
          <button className={"fl" + (!inArchive && status === "dup" ? " on" : "")} onClick={() => setStatus("dup")} title="ייתכן שאותה חתונה הגיעה מכמה אנשי קשר. פותחים כל אחד ומחליטים">
            ⚠️ אולי כפול<i>{dupCount}</i>
          </button>
        )}
        {(archived.length > 0 || can("delete")) && (
          <button className={"fl" + (inArchive ? " on" : "")} onClick={() => router.replace(inArchive ? "/leads" : "/leads?view=archive")}>
            🗄️ ארכיון<i>{archived.length}</i>
          </button>
        )}
      </div>
      {inArchive ? (
        <>
          <ArchiveList q={q} />
          <RecycleBin />
        </>
      ) : (
      <>
      <SheetTable rows={rows} onWon={(l) => setFlow({ l, kind: "won" })} onLost={(l) => setFlow({ l, kind: "lost" })} />
      <div className="lead-cards">
        {rows.map((l) => (
          <LeadCard key={l.id} l={l} onWon={() => setFlow({ l, kind: "won" })} onLost={() => setFlow({ l, kind: "lost" })} />
        ))}
        {rows.length === 0 && <div className="empty">אין לידים להצגה</div>}
      </div>
      </>
      )}
      {adding && <LeadModal onClose={() => setAdding(false)} onSaved={(l) => router.push(`/leads/view?id=${l.id}`)} />}
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
      {flow?.kind === "won" && <WonModal lead={flow.l} onClose={() => setFlow(null)} />}
      {flow?.kind === "lost" && <LostModal lead={flow.l} onClose={() => setFlow(null)} />}
    </>
  );
}

/** ערך תא בטבלה (תצוגה): רשימה = מופרד בנקודה, תאריך = קצר */
function cell(l: Lead, key: keyof Lead & string): string {
  const f = SHEET_FIELDS.find((x) => x.key === key);
  const v = l[key];
  if (v === undefined || v === null || v === "") return "";
  if (f?.kind === "multi") return listOf(String(v)).join(" · ");
  if (f?.kind === "date") return shortDate(String(v));
  return String(v);
}

/* ---------------- תצוגת "טבלה כמו בשיטס": העמודות בסדר של הגיליון, גלילה לרוחב, עמודת השם קבועה ---------------- */
function SheetTable({ rows, onWon, onLost }: { rows: Lead[]; onWon(l: Lead): void; onLost(l: Lead): void }) {
  const router = useRouter();
  return (
    <div className="card sheet-wrap" style={{ padding: 0 }}>
      <table className="tbl sheet-tbl">
        <thead>
          <tr>
            {SHEET_FIELDS.map((f) => (
              <th key={f.key} className={f.key === "name" ? "pin" : undefined}>
                {f.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id} className="click" onClick={() => router.push(`/leads/view?id=${l.id}`)}>
              {SHEET_FIELDS.map((f) => {
                if (f.key === "name")
                  return (
                    <td key={f.key} className="pin">
                      <b>{l.name}</b> <DupBadge l={l} />
                      {openFollowup(l)}
                    </td>
                  );
                if (f.kind === "status") return <td key={f.key}><HandlingSelect l={l} onWon={() => onWon(l)} onLost={() => onLost(l)} className="inline-select" /></td>;
                if (f.kind === "member") return <td key={f.key}><OwnerSelect l={l} className="inline-select" /></td>;
                if (f.kind === "phone")
                  return (
                    <td key={f.key} className="num" dir="ltr" style={{ textAlign: "right" }}>
                      <a href={`tel:${l.phone}`} onClick={(e) => e.stopPropagation()}>{l.phone}</a>
                    </td>
                  );
                if (f.kind === "url")
                  return <td key={f.key}>{l.event_file_url ? <a className="link" href={l.event_file_url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>🔗 תיק</a> : ""}</td>;
                const t = cell(l, f.key);
                return (
                  <td key={f.key} className={f.kind === "long" ? "clip" : undefined} title={t.length > 40 ? t : undefined} dir={f.kind === "email" ? "ltr" : undefined}>
                    {t}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <div className="empty">אין לידים להצגה</div>}
    </div>
  );
}

/** פולואפ שהגיע (בתוך עמודת השם) */
function openFollowup(l: Lead) {
  if (["won", "lost"].includes(l.status) || !l.next_followup) return null;
  const late = isOverdue(l.next_followup);
  if (!late && !relDay(l.next_followup).startsWith("היום")) return null;
  return <small className={late ? "late" : "muted"} style={{ display: "block", fontWeight: 500 }}>⏰ {relDay(l.next_followup, false)}</small>;
}

/* בטלפון: כרטיס לכל ליד */
function LeadCard({ l, onWon, onLost }: { l: Lead; onWon(): void; onLost(): void }) {
  const router = useRouter();
  const sub = [cell(l, "preferred_date") || cell(l, "event_date"), cell(l, "guests_text"), cell(l, "regions")].filter(Boolean).join(" · ");
  return (
    <div className="lead-card click" onClick={() => router.push(`/leads/view?id=${l.id}`)}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <b>
          {l.name} <DupBadge l={l} />
        </b>
        <a className="ib" href={`tel:${l.phone}`} onClick={(e) => e.stopPropagation()} title="שיחה">
          📞
        </a>
      </div>
      {sub && <div className="muted" style={{ fontSize: 13.5 }}>{sub}</div>}
      {openFollowup(l)}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }} onClick={(e) => e.stopPropagation()}>
        <HandlingSelect l={l} onWon={onWon} onLost={onLost} className="inline-select" />
        <OwnerSelect l={l} className="inline-select" />
      </div>
      {l.call_notes && <div className="clip2">{l.call_notes}</div>}
    </div>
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
                  🗑️ מחיקה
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
