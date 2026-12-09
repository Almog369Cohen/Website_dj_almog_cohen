"use client";
import { MoreActions } from "@/components/MoreActions";
import { friendlyError } from "@/lib/errors";
import { onServer } from "@/lib/repo";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { Modal } from "@/components/ui";
import { Fold } from "@/components/Fold";
import { SuppliersFilter } from "@/components/suppliers/SuppliersFilter";
import { AddSupplier, AddToEvent, MergeSuppliers, SupplierCard, SupplierDrawer, SuppliersTable } from "@/components/suppliers/SupplierParts";
import { buildSuppliers } from "@/lib/catalog";
import { fetchSheet, parseCsv } from "@/lib/sheets";
import { todayYmd } from "@/lib/format";
import {
  catalogTypes,
  countByType,
  DEFAULT_PREFS,
  EMPTY_FILTER,
  eventStats,
  filterSuppliers,
  groupByType,
  isMerged,
  regionsOf,
  sanitizeCatalogPrefs,
  sortSuppliers,
  statsOf,
  typeOf,
  type CatalogFilter,
  type CatalogPrefs,
} from "@/lib/suppliersCatalog";
import { SUPPLIER_CATEGORIES, type CatalogSupplier } from "@/lib/types";
import "@/components/suppliers/suppliers.css";

/**
 * קטלוג הספקים של רבר. כל הצוות מוסיף ועורך; מחיקה לפי הרשאת מחיקה; איחוד כפולים: מנהלים.
 * צ'יפים לפי סוג (עם ספירה), כרטיסים / טבלה, קיבוץ לפי סוג (Fold), סינון חכם (כולל "פנוי בתאריך"), עריכה מהירה בחלונית,
 * "הוסף לאירוע", וייבוא מקובץ. התצוגה (כרטיסים / טבלה, קיבוץ, מיון, רוחב עמודות) נזכרת לכל עובד במכשיר.
 * טלפון, הערות ומחיר פנימיים: לא מגיעים לזוג אף פעם. מחיר: רק מי שרואה מחירים (השרת לא שולח לאחרים).
 */
const PREFS_KEY = (id: string) => `rever-suppliers:${id}`;
const loadPrefs = (id: string): CatalogPrefs => {
  try {
    return sanitizeCatalogPrefs(JSON.parse(localStorage.getItem(PREFS_KEY(id)) || "null"));
  } catch {
    return { ...DEFAULT_PREFS };
  }
};
function useWide() {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const m = matchMedia("(min-width: 901px)");
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

export default function SuppliersPage() {
  const { db, can, me, supplierMerge, toast } = useStore();
  const prices = can("prices");
  const admin = me?.role === "admin";
  const wide = useWide();
  const uidKey = me?.id ?? "anon";
  const [prefs, setPrefsState] = useState<CatalogPrefs>(() => (typeof window === "undefined" ? { ...DEFAULT_PREFS } : loadPrefs(uidKey)));
  const loaded = useRef(uidKey);
  useEffect(() => {
    if (loaded.current !== uidKey) (loaded.current = uidKey), setPrefsState(loadPrefs(uidKey));
  }, [uidKey]);
  const setPrefs = useCallback(
    (fn: (p: CatalogPrefs) => CatalogPrefs) =>
      setPrefsState((p) => {
        const n = fn(p);
        try {
          localStorage.setItem(PREFS_KEY(uidKey), JSON.stringify(n));
        } catch {
          /* חסום: נשאר רק לחלון הזה */
        }
        return n;
      }),
    [uidKey],
  );
  const [f, setF] = useState<CatalogFilter>({ ...EMPTY_FILTER });
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ type?: string } | null>(null);
  const [toEvent, setToEvent] = useState<CatalogSupplier | null>(null);
  const [importing, setImporting] = useState(false);
  const [merging, setMerging] = useState(false);
  const [undo, setUndo] = useState<{ keep: CatalogSupplier; other: CatalogSupplier } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 15000);
    return () => clearTimeout(t);
  }, [undo]);

  const today = todayYmd();
  const stats = useMemo(() => eventStats(db, db.suppliers, today), [db, today]);
  const opts = useMemo(() => ({ prices }), [prices]);
  // הספירה בצ'יפים: אחרי כל הסינונים חוץ מהסוג
  const noType = useMemo(() => filterSuppliers(db.suppliers, { ...f, types: [] }, stats, opts), [db.suppliers, f, stats, opts]);
  const counts = useMemo(() => countByType(noType), [noType]);
  const rows = useMemo(() => sortSuppliers(f.types.length ? noType.filter((s) => f.types.includes(s.category)) : noType, prefs.sort, stats, opts), [noType, f.types, prefs.sort, stats, opts]);
  const chips = catalogTypes().map((t) => ({ id: t.id, label: t.label, icon: t.icon, count: counts[t.id] ?? 0 }));
  const regions = useMemo(() => regionsOf(db.suppliers), [db.suppliers]);
  const groups = prefs.group ? groupByType(rows) : [{ id: "all", label: "", icon: "", items: rows }];
  const table = wide && prefs.view === "table";
  const liveCount = db.suppliers.filter((s) => !isMerged(s)).length;
  const onlyType = f.types.length === 1 ? typeOf(f.types[0]) : null;
  const otherFilters = { ...f, types: [] } as CatalogFilter;
  const filteredOut = JSON.stringify(otherFilters) !== JSON.stringify({ ...EMPTY_FILTER });

  const body = (items: CatalogSupplier[]) =>
    table ? (
      <SuppliersTable rows={items} stats={stats} prices={prices} prefs={prefs} setPrefs={setPrefs} onEdit={(s) => setEditing(s.id)} onAddToEvent={setToEvent} />
    ) : (
      <div className="sc-grid">
        {items.map((s) => (
          <SupplierCard key={s.id} s={s} st={statsOf(stats, s.id)} prices={prices} onEdit={() => setEditing(s.id)} onAddToEvent={() => setToEvent(s)} />
        ))}
      </div>
    );

  return (
    <div className="sp-page">
      <div className="top">
        <div>
          <h1>קטלוג ספקים</h1>
          <div className="sub">
            {liveCount.toLocaleString("he-IL")} ספקים · מכאן מוסיפים ספק לאירוע ומציעים לזוג
          </div>
        </div>
        <MoreActions>
          <button className="btn ml" onClick={() => setImporting(true)}>
            ⬇️ {onServer() ? "ייבוא מקובץ" : "ייבוא מגיליון"}
          </button>
          {admin && supplierMerge && (
            <button className="btn" onClick={() => setMerging(true)}>
              🔗 איחוד ספקים
            </button>
          )}
        </MoreActions>
        <button className="btn pri sp-new" onClick={() => setAdding({ type: onlyType?.id })}>
          ＋ ספק
        </button>
      </div>

      <SuppliersFilter value={f} onChange={setF} chips={chips} regions={regions} sort={prefs.sort} onSort={(s) => setPrefs((p) => ({ ...p, sort: s, col: null }))} prices={prices} shown={rows.length} />

      <div className="sp-bar">
        <span className="muted sp-count" aria-live="polite">
          {rows.length.toLocaleString("he-IL")} ספקים
        </span>
        <label className="row sp-group">
          <input type="checkbox" checked={prefs.group} onChange={(e) => setPrefs((p) => ({ ...p, group: e.target.checked }))} /> לפי סוג
        </label>
        {wide && (
          <span className="seg" role="group" aria-label="תצוגה">
            <button className={prefs.view === "cards" ? "on" : ""} aria-pressed={prefs.view === "cards"} onClick={() => setPrefs((p) => ({ ...p, view: "cards" }))}>
              ▦ כרטיסים
            </button>
            <button className={prefs.view === "table" ? "on" : ""} aria-pressed={prefs.view === "table"} onClick={() => setPrefs((p) => ({ ...p, view: "table" }))}>
              ☰ טבלה
            </button>
          </span>
        )}
      </div>

      {undo && (
        <div className="banner sp-undo" role="status">
          🔗 {undo.other.name} אוחד לתוך {undo.keep.name}
          <button
            className="btn sm ml"
            onClick={async () => {
              const u = undo;
              setUndo(null);
              try {
                await supplierMerge?.("unmerge", { other: u.other.id });
                toast(`האיחוד בוטל: ${u.other.name} חזר לקטלוג`);
              } catch (e) {
                toast(friendlyError(e));
              }
            }}
          >
            ↩ ביטול
          </button>
        </div>
      )}

      {!rows.length ? (
        <div className="card empty sp-empty">
          {!liveCount ? (
            <>עוד אין ספקים בקטלוג. מוסיפים ידנית או מייבאים {onServer() ? "מקובץ" : "מגיליון גוגל"}.</>
          ) : onlyType && !filteredOut ? (
            <>עוד אין ספקים מסוג {onlyType.label}.</>
          ) : (
            <>אין ספקים שמתאימים לסינון.</>
          )}
          <div className="row" style={{ justifyContent: "center", gap: 8, marginTop: 12 }}>
            <button className="btn pri" onClick={() => setAdding({ type: onlyType?.id })}>
              ＋ ספק{onlyType ? ` (${onlyType.label})` : ""}
            </button>
            {(filteredOut || f.types.length > 0) && (
              <button className="btn" onClick={() => setF({ ...EMPTY_FILTER })}>
                נקה הכל
              </button>
            )}
          </div>
        </div>
      ) : prefs.group ? (
        groups.map((g) => (
          <Fold key={g.id} id={"type-" + g.id} defaultOpen title={<>{g.icon} {g.label}</>} summary={`${g.items.length}`}>
            {body(g.items)}
          </Fold>
        ))
      ) : (
        body(rows)
      )}

      <datalist id="sp-regions">
        {regions.map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      {editing && <SupplierDrawer id={editing} onClose={() => setEditing(null)} onAddToEvent={(s) => setToEvent(s)} />}
      {adding && <AddSupplier type={adding.type} onClose={() => setAdding(null)} onOpen={(id) => setEditing(id)} />}
      {toEvent && <AddToEvent s={toEvent} onClose={() => setToEvent(null)} />}
      {merging && <MergeSuppliers onClose={() => setMerging(false)} onMerged={(keep, other) => (setMerging(false), setUndo({ keep, other }))} />}
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </div>
  );
}

/** ייבוא מגיליון גוגל (קישור) או מקובץ CSV. שורה ראשונה = כותרות: שם, קטגוריה, אינסטגרם, טלפון, הערות */
function ImportModal({ onClose }: { onClose(): void }) {
  const { db, save, toast } = useStore();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [preview, setPreview] = useState<ReturnType<typeof buildSuppliers> | null>(null);
  const load = async (rows: Promise<string[][]> | string[][]) => {
    setBusy(true);
    setErr("");
    try {
      const p = buildSuppliers(await rows, db.suppliers);
      if (p.missing.length) setErr('לא מצאתי עמודת "שם". השורה הראשונה צריכה להיות כותרות: שם, קטגוריה, אינסטגרם, טלפון, הערות');
      setPreview(p);
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={onServer() ? "ייבוא ספקים מקובץ" : "ייבוא ספקים מגיליון"} onClose={onClose}>
      <p className="muted" style={{ fontSize: 14, lineHeight: 1.6 }}>
        עמודות שמזוהות לבד: <b>שם</b> (חובה), קטגוריה, אינסטגרם, טלפון, הערות. ספק שכבר קיים (אותו שם ואותה קטגוריה) לא נכנס פעמיים.
      </p>
      {!onServer() && (
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <input className="search" style={{ flex: 1, minWidth: 0 }} dir="ltr" placeholder="קישור לגיליון גוגל" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="btn" disabled={busy || !url.trim()} onClick={() => load(fetchSheet(url))}>
            {busy ? "קורא…" : "קריאה"}
          </button>
        </div>
      )}
      <label className="link" style={{ display: "inline-block", marginTop: 10, cursor: "pointer" }}>
        {onServer() ? "בחירת קובץ (CSV, שמירה מאקסל או מגוגל)" : "או קובץ CSV"}
        <input type="file" accept=".csv,text/csv" hidden onChange={async (e) => e.target.files?.[0] && load(parseCsv(await e.target.files[0].text()))} />
      </label>
      {err && <div className="banner err" style={{ marginTop: 10 }}>{err}</div>}
      {preview && !preview.missing.length && (
        <div style={{ marginTop: 12 }}>
          <b>{preview.add.length} ספקים חדשים</b>
          {preview.skipped > 0 && <span className="muted"> · {preview.skipped} דולגו (בלי שם או כבר קיימים)</span>}
          <div className="sup-preview">
            {preview.add.slice(0, 8).map((s) => (
              <div key={s.id}>
                {SUPPLIER_CATEGORIES.find((c) => c.id === s.category)?.icon} {s.name} {s.instagram && <span className="muted">@{s.instagram}</span>}
              </div>
            ))}
            {preview.add.length > 8 && <div className="muted">ועוד {preview.add.length - 8}…</div>}
          </div>
          <button
            className="btn pri"
            style={{ marginTop: 10 }}
            disabled={!preview.add.length || busy}
            onClick={async () => {
              setBusy(true);
              for (const s of preview.add) await save("suppliers", s);
              toast(`נוספו ${preview.add.length} ספקים`);
              onClose();
            }}
          >
            הוספה לקטלוג
          </button>
        </div>
      )}
    </Modal>
  );
}
