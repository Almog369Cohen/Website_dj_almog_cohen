"use client";
import { RecycleBin, useArchive } from "@/components/Archive";
import { onServer } from "@/lib/repo";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useDeferredValue, useMemo, useState } from "react";
import { LeadsGrid } from "@/components/LeadsGrid";
import { matches, searchIndex } from "@/lib/leadsGrid";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { H_LOST, handlingOf, leadStatuses } from "@/lib/leadSheet";
import { nis, shortDate } from "@/lib/format";
import { pipeline } from "@/lib/leads";
import { LeadModal, LostModal, WonModal } from "@/components/forms";
import ImportSheet, { usePullSheet } from "@/components/ImportSheet";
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
  // חיפוש מהיר (1,100+ לידים): טקסט אחד לכל ליד, מחושב מחדש רק כשהרשימה משתנה; הקלדה לא נתקעת (useDeferredValue)
  const index = useMemo(() => searchIndex(db.leads), [db.leads]);
  const dq = useDeferredValue(q);

  const active = db.leads.filter((l) => !["won", "lost"].includes(l.status)).length;
  const byOwner = db.leads.filter((l) => (!mine || l.assigned_to === me?.id) && (!owner || (owner === "-" ? !l.assigned_to : l.assigned_to === owner)));
  const isDup = (l: Lead) => dupList(l.dup_suspect).some((d) => db.leads.some((x) => x.id === d.id));
  const dupCount = byOwner.filter(isDup).length;
  const rows = byOwner
    .filter((l) => (status === "dup" ? isDup(l) : status === "all" ? handlingOf(l) !== H_LOST : handlingOf(l) === (status === "-" ? "" : status)))
    .filter((l) => !dq.trim() || matches(index, l.id, dq))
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
      <LeadsGrid
        rows={rows}
        onWon={(l) => setFlow({ l, kind: "won" })}
        onLost={(l) => setFlow({ l, kind: "lost" })}
        filters={{ status, owner, statuses: handlings, onStatus: setStatus, onOwner: (ow) => go(status, ow) }}
      />
      </>
      )}
      {adding && <LeadModal onClose={() => setAdding(false)} onSaved={(l) => router.push(`/leads/view?id=${l.id}`)} />}
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
      {flow?.kind === "won" && <WonModal lead={flow.l} onClose={() => setFlow(null)} />}
      {flow?.kind === "lost" && <LostModal lead={flow.l} onClose={() => setFlow(null)} />}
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
