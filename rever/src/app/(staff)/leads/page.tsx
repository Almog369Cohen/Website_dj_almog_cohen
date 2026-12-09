"use client";
import { MoreActions } from "@/components/MoreActions";
import { QuickLead } from "@/components/QuickAdd";
import { RecycleBin, useArchive } from "@/components/Archive";
import { onServer } from "@/lib/repo";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useDeferredValue, useMemo, useState } from "react";
import { LeadsGrid, useGridPrefs } from "@/components/LeadsGrid";
import { matches, searchIndex } from "@/lib/leadsGrid";
import { FilterBar } from "@/components/FilterBar";
import { LeadViews } from "@/components/LeadViews";
import { activeCount, applyFilters, isActive, type FilterState } from "@/lib/filters";
import { leadFilterDefs, sanitizeLeadFilters } from "@/lib/leadFilters";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { handlingOf, leadStatuses } from "@/lib/leadSheet";
import { baseLeads, isOpenLead, isWon, sortLeads } from "@/lib/leadList";
import Link from "next/link";
import { nis, shortDate } from "@/lib/format";
import { pipeline } from "@/lib/leads";
import { LostModal, WonModal } from "@/components/forms";
import ImportSheet, { usePullSheet } from "@/components/ImportSheet";
import { FollowPlanner, UndoBar, type UndoState } from "@/components/FollowPlanner";
import { LeadBulkBar } from "@/components/LeadBulkBar";
import { dupList } from "@/lib/dupes";

export default function LeadsPage() {
  return (
    <Suspense>
      <Leads />
    </Suspense>
  );
}

function Leads() {
  const { db, me, can, archived, settings, leadsBulk } = useStore();
  const [planning, setPlanning] = useState(false);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const pipe = pipeline(db.leads);
  const router = useRouter();
  const params = useSearchParams();
  const inArchive = params.get("view") === "archive";
  const [flow, setFlow] = useState<null | { l: Lead; kind: "won" | "lost" }>(null);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [focusKey, setFocusKey] = useState<string | undefined>();
  const pull = usePullSheet();
  const [prefs, setPrefs] = useGridPrefs();
  // חיפוש מהיר (1,100+ לידים): טקסט אחד לכל ליד, מחושב מחדש רק כשהרשימה משתנה; הקלדה לא נתקעת (useDeferredValue)
  const index = useMemo(() => searchIndex(db.leads), [db.leads]);
  const dq = useDeferredValue(q);

  // סינון: שדות (src/lib/leadFilters.ts). כמה ערכים באותו שדה = או; שדות שונים = וגם. נזכר לכל עובד במכשיר
  const handlings = leadStatuses(settings);
  const statuses = useMemo(() => [...handlings, ...[...new Set(db.leads.map(handlingOf))].filter((h) => h && !handlings.includes(h))], [handlings, db.leads]);
  const isDup = useCallback((l: Lead) => dupList(l.dup_suspect).some((d) => db.leads.some((x) => x.id === d.id)), [db.leads]);
  const defs = useMemo(() => leadFilterDefs({ members: db.members, statuses, isDup }), [db.members, statuses, isDup]);
  const fkey = `rever-lead-filters:${me?.id ?? "anon"}`;
  const [filters, setFiltersState] = useState<FilterState>(() => {
    // קישור עם ?status / ?owner (מסך הבית, גרסאות קודמות) גובר על מה שנשמר
    // ?pipe = שלב בצנרת (כרטיסי מסך הבית), ?status = מצב טיפול, ?owner = מטפל. אפשר לשתף את הכתובת
    const st = params.get("status"), ow = params.get("owner"), pp = params.get("pipe");
    if (st || ow || pp)
      return sanitizeLeadFilters(st === "dup" ? { dup: true } : { ...(pp ? { pipe: pp.split(",") } : {}), ...(st && st !== "all" ? { status: st.split(",") } : {}), ...(ow ? { owner: ow.split(",") } : {}) });
    try {
      return sanitizeLeadFilters(JSON.parse(localStorage.getItem(fkey) || "{}"));
    } catch {
      return {};
    }
  });
  const setFilters = (f: FilterState) => {
    setFiltersState(f);
    try {
      localStorage.setItem(fkey, JSON.stringify(f));
    } catch {
      /* חסום */
    }
    // הכתובת משקפת את השלב / הסטאטוס / המטפל (לשיתוף). שאר הסינון נזכר במכשיר
    const u = new URLSearchParams();
    if (inArchive) u.set("view", "archive");
    for (const k of ["pipe", "status", "owner"] as const) if (Array.isArray(f[k]) && (f[k] as string[]).length) u.set(k, (f[k] as string[]).join(","));
    const next = "/leads" + (u.size ? "?" + u : "");
    if (next !== location.pathname.replace(/^.*\/leads/, "/leads") + location.search) router.replace(next);
  };

  // כותרת ורשימה מאותה פונקציה (src/lib/leadList.ts): ברירת מחדל = פתוחים בלבד.
  // חיפוש = כל הלידים (גם לא רלוונטי / נסגרו, בסוף ומסומנים), כדי שזוג שמתקשר שוב יימצא
  const active = useMemo(() => baseLeads(db.leads).length, [db.leads]);
  const wonCount = useMemo(() => db.leads.filter(isWon).length, [db.leads]);
  const picked = (Array.isArray(filters.status) && filters.status.length > 0) || (Array.isArray(filters.pipe) && filters.pipe.length > 0);
  const searching = !!dq.trim();
  const base = useMemo(() => baseLeads(db.leads, { searching, picked }), [db.leads, searching, picked]);
  const rows = useMemo(() => sortLeads(applyFilters(base, defs, filters).filter((l) => !searching || matches(index, l.id, dq))), [base, defs, filters, dq, index, searching]);
  const closedHits = searching ? rows.filter((l) => !isOpenLead(l)).length : 0;
  // הבחירה: רק מה שמוצג עכשיו (סינון שמסתיר ליד מוציא אותו מהפעולה)
  const chosen = useMemo(() => (sel.size ? rows.filter((l) => sel.has(l.id)) : []), [rows, sel]);
  const mine = Array.isArray(filters.owner) && filters.owner.length === 1 && filters.owner[0] === me?.id;
  const anything = activeCount(filters) > 0 || !!q.trim();
  const empty = anything ? (
    <>
      אין לידים שמתאימים לסינון.{" "}
      <button className="link" onClick={() => (setFilters({}), setQ(""))}>
        נקה הכל
      </button>
    </>
  ) : (
    <>
      עוד אין לידים.{" "}
      <button className="link" onClick={() => setAdding(true)}>
        + ליד חדש
      </button>
    </>
  );

  return (
    <>
      <div className="top">
        <div>
          <h1>לידים</h1>
          <div className="sub">
            {active.toLocaleString("he-IL")} לידים פתוחים
            {wonCount > 0 && (
              <>
                {" · "}
                <Link className="link" href="/events">
                  נסגרו ({wonCount}) → אירועים
                </Link>
              </>
            )}
            {can("prices") && pipe.count > 0 && (
              <span title="סכום הצעות המחיר שנשלחו ועוד לא נסגרו">
                {" "}
                · 📄 בהצעות מחיר: <b>{nis(pipe.total)}</b> ({pipe.count})
                {pipe.nearCount > 0 && <> · מתוכן לאירועים בחודשיים הקרובים: {nis(pipe.near)}</>}
              </span>
            )}
          </div>
        </div>
        {/* פעולות משניות: במחשב בשורה, בטלפון מאחורי "⋯" */}
        {!onServer() && (
          <MoreActions>
            {db.settings[0]?.sheet_url ? (
              <button className="btn ml" disabled={pulling} onClick={async () => (setPulling(true), await pull(), setPulling(false))}>
                {pulling ? "מושך…" : "🔄 משיכה מהגיליון"}
              </button>
            ) : null}
            <button className={"btn" + (db.settings[0]?.sheet_url ? "" : " ml")} onClick={() => setImporting(true)}>
              ⬇ ייבוא מגיליון גוגל
            </button>
          </MoreActions>
        )}
        {me?.role === "admin" && leadsBulk && (
          <button className={"btn" + (onServer() ? " ml" : "")} onClick={() => setPlanning(true)}>
            🗓 תכנון פולואפ
          </button>
        )}
        <button className={"btn pri dup-fab" + (onServer() && !(me?.role === "admin" && leadsBulk) ? " ml" : "")} onClick={() => setAdding(true)}>
          + ליד חדש
        </button>
      </div>
      <FilterBar
        defs={defs}
        base={db.leads}
        total={rows.length}
        state={filters}
        setState={setFilters}
        q={q}
        setQ={setQ}
        quickKey="status"
        noun="לידים"
        placeholder="🔍 חיפוש שם, טלפון, מקום…"
        open={advanced}
        setOpen={(v) => (setAdvanced(v), v || setFocusKey(undefined))}
        focusKey={focusKey}
        chips={[
          { id: "mine", label: "👤 שלי", on: mine, toggle: () => setFilters(mine ? (({ owner: _o, ...r }) => r)(filters) : { ...filters, owner: [me?.id ?? ""] }) },
          ...(base.some(isDup) ? [{ id: "dup", label: "⚠️ אולי כפול", count: base.filter(isDup).length, on: filters.dup === true, toggle: () => setFilters(filters.dup ? (({ dup: _d, ...r }) => r)(filters) : { ...filters, dup: true }), title: "ייתכן שאותה חתונה הגיעה מכמה אנשי קשר" }] : []),
        ]}
        extra={
          <>
            <LeadViews filters={filters} prefs={prefs} onApply={(v) => (setFilters(v.filters), setPrefs((p) => ({ ...p, sort: v.sort ?? null, ...(v.columns ? { order: v.columns.order, hidden: v.columns.hidden } : {}) })))} />
            {(archived.length > 0 || can("delete")) && (
              <button className={"fl" + (inArchive ? " on" : "")} onClick={() => router.replace(inArchive ? "/leads" : "/leads?view=archive")}>
                🗄️<span className="fb-lbl"> ארכיון</span>
              </button>
            )}
          </>
        }
      />
      {closedHits > 0 && !inArchive && (
        <div className="muted lg-closed-note" role="status">
          בחיפוש מוצגים גם {closedHits} לידים סגורים (לא רלוונטי / נסגרו), בסוף הרשימה
        </div>
      )}
      {inArchive ? (
        <>
          <ArchiveList q={q} />
          <RecycleBin />
        </>
      ) : (
        <LeadsGrid
          rows={rows}
          onWon={(l) => setFlow({ l, kind: "won" })}
          onLost={(l) => setFlow({ l, kind: "lost" })}
          prefs={prefs}
          setPrefs={setPrefs}
          empty={empty}
          filter={{ onFilter: (k) => (setFocusKey(k), setAdvanced(true)), active: Object.keys(filters).filter((k) => isActive(filters[k])) }}
          selection={leadsBulk ? { sel, setSel } : undefined}
        />
      )}
      {adding && <QuickLead onClose={() => setAdding(false)} />}
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
      {!inArchive && <LeadBulkBar selected={chosen} total={rows.length} onAll={() => setSel(new Set(rows.map((l) => l.id)))} onClear={() => setSel(new Set())} onDone={setUndo} />}
      {planning && <FollowPlanner onClose={() => setPlanning(false)} onDone={setUndo} />}
      <UndoBar undo={undo} onClose={() => setUndo(null)} />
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
