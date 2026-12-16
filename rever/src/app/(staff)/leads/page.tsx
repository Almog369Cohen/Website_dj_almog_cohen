"use client";
import { MoreActions } from "@/components/MoreActions";
import { RecycleBin, useArchive } from "@/components/Archive";
import { onServer } from "@/lib/repo";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { GridSortSelect, LeadsGrid, useGridPrefs } from "@/components/LeadsGrid";
import { matches, searchIndex } from "@/lib/leadsGrid";
import { FilterBar } from "@/components/FilterBar";
import { LeadViews } from "@/components/LeadViews";
import { activeCount, applyFilters, isActive, type FilterState } from "@/lib/filters";
import { leadFilterDefs, sanitizeLeadFilters } from "@/lib/leadFilters";
import { useWatch } from "@/components/Important";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { STATUSES } from "@/lib/types";
import { H_LOST, handlingOf, leadStatuses } from "@/lib/leadSheet";
import { baseLeads, isOpenLead, isWon, sortLeads } from "@/lib/leadList";
import Link from "next/link";
import { nis, shortDate } from "@/lib/format";
import { pipeline } from "@/lib/leads";
import { LeadModal, LostModal, WonModal } from "@/components/forms";
import ImportSheet, { usePullSheet } from "@/components/ImportSheet";
import { FollowPlanner, UndoBar, type UndoState } from "@/components/FollowPlanner";
import { LeadBulkBar } from "@/components/LeadBulkBar";
import { BULK_ALL_MAX } from "@/lib/leadBulk";
import { SourceStats } from "@/components/SourceStats";
import { dupList } from "@/lib/dupes";
import { BackBar, useDocTitle } from "@/components/BackBar";
import { useListRestore, useUrlWriter } from "@/lib/nav";
import { HELP, HelpTip } from "@/components/Onboarding";

export default function LeadsPage() {
  return (
    <Suspense>
      <Leads />
    </Suspense>
  );
}

function Leads() {
  const { db, me, can, archived, settings, leadsBulk, ready } = useStore();
  const [planning, setPlanning] = useState(false);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const pipe = pipeline(db.leads);
  const router = useRouter();
  const params = useSearchParams();
  const inArchive = params.get("view") === "archive";
  const [flow, setFlow] = useState<null | { l: Lead; kind: "won" | "lost" }>(null);
  const [q, setQ] = useState(() => params.get("q") ?? ""); // מ-⌘K: "הצגת כל N בלידים"
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [focusKey, setFocusKey] = useState<string | undefined>();
  const pull = usePullSheet();
  // מקלדת: "/" = חיפוש, "n" = ליד חדש (לא כשמקלידים בשדה)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || !t || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || document.querySelector(".modal, .fb-panel")) return;
      if (e.key === "/") (e.preventDefault(), document.querySelector<HTMLInputElement>(".fb-search")?.focus());
      else if (e.key === "n" || e.key === "N" || e.key === "מ") (e.preventDefault(), setAdding(true));
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, []);
  const [prefs, setPrefs] = useGridPrefs();
  // מצב הרשימה בכתובת (חיפוש, צ'יפים / סינון, מיון): "אחורה" מכרטיס מחזיר בדיוק לאותה רשימה. חיפוש: אחרי 300ms
  const replaceUrl = useCallback((h: string) => router.replace(h, { scroll: false }), [router]);
  const writeUrl = useUrlWriter(replaceUrl);
  const writeQ = useUrlWriter(replaceUrl, 300);
  useEffect(() => writeQ({ q: q.trim() || null }), [q, writeQ]);
  const urlSort = useRef(params.get("sort"));
  useEffect(() => {
    // ?sort=key:dir מהכתובת גובר פעם אחת על מה שנזכר במכשיר
    const v = urlSort.current;
    urlSort.current = null;
    if (v) {
      const [key, d] = v.split(":");
      if (key && (d === "1" || d === "-1")) setPrefs((p) => ({ ...p, sort: { key, dir: Number(d) as 1 | -1 } }));
      return;
    }
    writeUrl({ sort: prefs.sort ? `${prefs.sort.key}:${prefs.sort.dir}` : null });
  }, [prefs.sort, setPrefs, writeUrl]);
  useListRestore("/leads", ready && !inArchive);
  useDocTitle(inArchive ? "ארכיון · לידים" : "לידים");
  // חיפוש מהיר (1,100+ לידים): טקסט אחד לכל ליד, מחושב מחדש רק כשהרשימה משתנה; הקלדה לא נתקעת (useDeferredValue)
  const index = useMemo(() => searchIndex(db.leads), [db.leads]);
  const dq = useDeferredValue(q);

  // סינון: שדות (src/lib/leadFilters.ts). כמה ערכים באותו שדה = או; שדות שונים = וגם. נזכר לכל עובד במכשיר
  const handlings = leadStatuses(settings);
  const statuses = useMemo(() => [...handlings, ...[...new Set(db.leads.map(handlingOf))].filter((h) => h && !handlings.includes(h))], [handlings, db.leads]);
  const isDup = useCallback((l: Lead) => dupList(l.dup_suspect).some((d) => db.leads.some((x) => x.id === d.id)), [db.leads]);
  const watch = useWatch();
  const isImportant = useCallback((l: Lead) => watch.has(l.id), [watch]);
  const defs = useMemo(() => leadFilterDefs({ members: db.members, statuses, isDup, isImportant }), [db.members, statuses, isDup, isImportant]);
  const fkey = `rever-lead-filters:${me?.id ?? "anon"}`;
  const [filters, setFiltersState] = useState<FilterState>(() => {
    // קישור עם ?status / ?owner (מסך הבית, גרסאות קודמות) גובר על מה שנשמר
    // ?pipe = שלב בצנרת (כרטיסי מסך הבית), ?status = מצב טיפול, ?owner = מטפל. אפשר לשתף את הכתובת
    const st = params.get("status"), ow = params.get("owner"), pp = params.get("pipe"), more = params.get("f");
    let extra: FilterState = {};
    try {
      extra = more ? JSON.parse(more) : {};
    } catch {
      /* כתובת פגומה */
    }
    if (st || ow || pp || more)
      return sanitizeLeadFilters(st === "dup" ? { dup: true } : { ...extra, ...(pp ? { pipe: pp.split(",") } : {}), ...(st && st !== "all" ? { status: st.split(",") } : {}), ...(ow ? { owner: ow.split(",") } : {}) });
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
    // הכתובת משקפת את כל הסינון: שלב / סטאטוס / מטפל קריאים (לשיתוף), ושאר השדות ב-f (JSON)
    const patch: Record<string, string | null> = {};
    for (const k of ["pipe", "status", "owner"] as const) patch[k] = Array.isArray(f[k]) && (f[k] as string[]).length ? (f[k] as string[]).join(",") : null;
    const rest = Object.fromEntries(Object.entries(f).filter(([k, v]) => !["pipe", "status", "owner"].includes(k) && isActive(v)));
    patch.f = Object.keys(rest).length ? JSON.stringify(rest) : null;
    writeUrl(patch);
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
  // צ'יפים מהירים: עד 6, לפי סדר העבודה. רשימת הסטאטוסים המלאה: בסינון המתקדם
  const chipCount = (next: FilterState) => {
    const pk = (Array.isArray(next.status) && next.status.length > 0) || (Array.isArray(next.pipe) && next.pipe.length > 0);
    return applyFilters(baseLeads(db.leads, { picked: pk }), defs, next).length;
  };
  const only = (key: string, v: FilterState[string]) => {
    const on = JSON.stringify(filters[key]) === JSON.stringify(v);
    const { [key]: _x, ...rest } = filters;
    return { on, next: on ? rest : { ...rest, [key]: v }, count: chipCount({ ...rest, [key]: v }) };
  };
  const chipDefs: [string, string, string, FilterState[string], string?][] = [
    ["need", "צריך פולואפ", "followup", ["need"], "פתוחים בלי פולואפ (בלי הרדומים)"],
    // ⭐ חשובים (פולו אפ / לא זמין, 14 יום) במקום "חדשים ≤30 יום" (נשאר בסינון המתקדם)
    ["imp", "⭐ חשובים", "imp", true, "מצב טיפול פולואפ / לא זמין, ב-14 הימים האחרונים, או ⭐ שסומן ידנית"],
    ["meet", "פגישות שלא נסגרו", "pipe", ["meeting"]],
    ...(db.leads.some(isDup) ? ([["dup", "⚠️ אולי כפול", "dup", true, "ייתכן שאותה חתונה הגיעה מכמה אנשי קשר"]] as [string, string, string, FilterState[string], string][]) : []),
    ["lost", "לא רלוונטי", "status", [H_LOST]],
    // כל הלידים (ספיר 16.12): פתוחים, לא רלוונטי ונסגרו. הפתוחים קודם (sortLeads)
    ["all", "📋 כל הלידים", "pipe", STATUSES.map((s) => s.id), "כל הלידים: פתוחים קודם, ואחריהם לא רלוונטי ונסגרו"],
  ];
  const mineX = only("owner", [me?.id ?? ""]);
  const chips = [
    { id: "mine", label: "👤 שלי", covers: "owner", on: mineX.on, count: mineX.count, toggle: () => setFilters(mineX.next) },
    ...chipDefs.map(([id, label, key, v, title]) => {
      const x = only(key, v);
      return { id, label, title, covers: key, on: x.on, count: x.count, toggle: () => setFilters(x.next) };
    }),
  ];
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
      {inArchive && <BackBar parent="/leads" parentLabel="לידים" title="ארכיון" section="לידים" replaceOnly />}
      <div className="top leads-top">
        <div>
          <h1>לידים</h1><HelpTip text={HELP.leads} />
          <div className="sub">
            {active.toLocaleString("he-IL")} לידים פתוחים
            {searching && <b className="lead-hits">{` · נמצאו ${rows.length.toLocaleString("he-IL")}`}</b>}
            {wonCount > 0 && (
              <>
                {" · "}
                <Link className="link" href="/events">
                  נסגרו ({wonCount}) → אירועים
                </Link>
              </>
            )}
            {can("prices") && pipe.count > 0 && (
              <span title="סכום הצעות המחיר שנשלחו ועוד לא נסגרו: התקציב של הזוגות, לא הכנסה של רבר">
                {" "}
                · 📄 בהצעות מחיר (מחזור הזוגות): <b>{nis(pipe.total)}</b> ({pipe.count})
                {pipe.nearCount > 0 && <> · מתוכן לאירועים בחודשיים הקרובים: {nis(pipe.near)}</>}
              </span>
            )}
          </div>
        </div>
        {/* ייבוא / משיכה / תכנון: בטלפון מתחת ל-⋯ (MoreActions), בדסקטופ בשורה */}
        <span className="ml" />
        <MoreActions label="עוד פעולות ללידים">
          {db.settings[0]?.sheet_url && !onServer() ? (
            <button className="btn" disabled={pulling} onClick={async () => (setPulling(true), await pull(), setPulling(false))}>
              {pulling ? "מושך…" : "🔄 משיכה מהגיליון"}
            </button>
          ) : null}
          {!onServer() && (
            <button className="btn" onClick={() => setImporting(true)}>
              ⬇ ייבוא מגיליון גוגל
            </button>
          )}
          {me?.role === "admin" && leadsBulk && (
            <button className="btn" onClick={() => setPlanning(true)}>
              🗓 תכנון פולואפ
            </button>
          )}
          {/* בטלפון: מיון, מקורות וארכיון כאן (בדסקטופ: כותרות העמודות, וליד החיפוש) */}
          <span className="show-narrow-flex">
            <GridSortSelect prefs={prefs} setPrefs={setPrefs} />
          </span>
          <span className="show-narrow-flex">
            <SourceStats />
          </span>
          {(archived.length > 0 || can("delete")) && (
            <button className="btn show-narrow-flex" onClick={() => router.replace(inArchive ? "/leads" : "/leads?view=archive")}>
              🗄️ ארכיון ({archived.length})
            </button>
          )}
        </MoreActions>
        <button className="btn pri dup-fab" onClick={() => setAdding(true)}>
          + ליד חדש
        </button>
      </div>
      {inArchive ? (
        // ארכיון: "→ חזרה" (תמיד לרשימת הלידים) + חיפוש
        <div className="fb">
          <div className="fb-row">
            <input className="search fb-search" type="search" enterKeyHint="search" placeholder="🔍 חיפוש בארכיון" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש בארכיון" />
          </div>
        </div>
      ) : (
      <FilterBar
        defs={defs}
        base={db.leads}
        total={rows.length}
        state={filters}
        setState={setFilters}
        q={q}
        setQ={setQ}
        noun="לידים"
        placeholder="🔍 חיפוש שם, טלפון, מקום…"
        open={advanced}
        setOpen={(v) => (setAdvanced(v), v || setFocusKey(undefined))}
        focusKey={focusKey}
        chips={chips}
        extra={
          <>
            <span className="hide-narrow-flex">
              <SourceStats />
            </span>
            <LeadViews filters={filters} prefs={prefs} onApply={(v) => (setFilters(v.filters), setPrefs((p) => ({ ...p, sort: v.sort ?? null, ...(v.columns ? { order: v.columns.order, hidden: v.columns.hidden } : {}) })))} />
            {(archived.length > 0 || can("delete")) && (
              <button className={"fl hide-narrow-flex" + (inArchive ? " on" : "")} onClick={() => router.replace(inArchive ? "/leads" : "/leads?view=archive")}>
                🗄️ ארכיון<i>{archived.length}</i>
              </button>
            )}
          </>
        }
      />
      )}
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
      {adding && <LeadModal onClose={() => setAdding(false)} onSaved={(l) => router.push(`/leads/view?id=${l.id}`)} />}
      {importing && <ImportSheet onClose={() => setImporting(false)} />}
      {!inArchive && <LeadBulkBar selected={chosen} total={rows.length} onAll={() => setSel(new Set(rows.slice(0, BULK_ALL_MAX).map((l) => l.id)))} onClear={() => setSel(new Set())} onDone={setUndo} />}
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
