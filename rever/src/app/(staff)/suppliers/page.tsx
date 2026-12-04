"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { Modal } from "@/components/ui";
import { buildSuppliers, byCategory, instagramHandle, instagramUrl } from "@/lib/catalog";
import { fetchSheet, parseCsv } from "@/lib/sheets";
import { uid } from "@/lib/format";
import { SUPPLIER_CATEGORIES, type CatalogSupplier } from "@/lib/types";

/**
 * קטלוג הספקים של רבר. כל הצוות מוסיף ועורך; מחיקה לפי הרשאת מחיקה.
 * טלפון והערות פנימיים: לא מוצגים לזוג אף פעם.
 */
export default function SuppliersPage() {
  const { db, can } = useStore();
  const [q, setQ] = useState("");
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<CatalogSupplier | null>(null);
  const [importing, setImporting] = useState(false);
  const list = db.suppliers.filter((s) => (showOff || s.active) && (!q || `${s.name} ${s.instagram ?? ""} ${s.notes ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const groups = byCategory(list, showOff ? list.map((s) => s.id) : []);
  const off = db.suppliers.filter((s) => !s.active).length;

  return (
    <>
      <div className="top">
        <div>
          <h1>קטלוג ספקים</h1>
          <div className="sub">הספקים שרבר עובדים איתם. מכאן מציעים ספקים לזוג בכרטיס האירוע</div>
        </div>
        <button className="btn ml" onClick={() => setImporting(true)}>
          ⬇️ ייבוא מגיליון
        </button>
        <button className="btn pri" onClick={() => setEditing({ id: "sp_" + uid(), category: "photo", name: "", active: true })}>
          + ספק
        </button>
      </div>
      <div className="row" style={{ marginBottom: 14, gap: 12, flexWrap: "wrap" }}>
        <input className="search" style={{ flex: 1, minWidth: 200 }} placeholder="חיפוש לפי שם, אינסטגרם או הערה" value={q} onChange={(e) => setQ(e.target.value)} />
        {off > 0 && (
          <label className="row" style={{ gap: 6, fontSize: 14 }}>
            <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> להציג גם לא פעילים ({off})
          </label>
        )}
      </div>
      {!db.suppliers.length && <div className="card empty">עוד אין ספקים בקטלוג. מוסיפים ידנית או מייבאים מגוגל שיטס.</div>}
      <div className="sup-grid">
        {groups.map((g) => (
          <div key={g.id} className="card">
            <h2>
              {g.icon} {g.label} <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>{g.items.length}</span>
            </h2>
            {g.items.map((s) => (
              <button key={s.id} className={"sup-row" + (s.active ? "" : " off")} onClick={() => setEditing(s)}>
                <b>{s.name}</b>
                {s.instagram && <span className="muted">@{s.instagram}</span>}
                {s.phone && <span className="muted" dir="ltr">{s.phone}</span>}
                {!s.active && <span className="tag t-gray">לא פעיל</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
      {editing && <SupplierModal s={editing} isNew={!db.suppliers.some((x) => x.id === editing.id)} canDelete={can("delete")} onClose={() => setEditing(null)} />}
      {importing && <ImportModal onClose={() => setImporting(false)} />}
    </>
  );
}

function SupplierModal({ s, isNew, canDelete, onClose }: { s: CatalogSupplier; isNew: boolean; canDelete: boolean; onClose(): void }) {
  const { save, remove, toast } = useStore();
  const [f, setF] = useState<CatalogSupplier>(s);
  const ig = instagramHandle(f.instagram);
  return (
    <Modal title={isNew ? "ספק חדש" : `עריכה: ${s.name}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await save("suppliers", { ...f, name: f.name.trim(), instagram: ig, phone: f.phone?.trim() || undefined, notes: f.notes?.trim() || undefined });
          toast("הספק נשמר");
          onClose();
        }}
      >
        <div className="form">
          <div className="f">
            <label>שם *</label>
            <input required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          <div className="f">
            <label>קטגוריה</label>
            <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {SUPPLIER_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon} {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <label>אינסטגרם (מוצג לזוג)</label>
            <input dir="ltr" placeholder="@name או קישור" value={f.instagram ?? ""} onChange={(e) => setF({ ...f, instagram: e.target.value })} />
            {f.instagram && !ig && <small style={{ color: "var(--red)" }}>לא נראה כמו שם משתמש באינסטגרם</small>}
            {ig && (
              <a className="link" style={{ fontSize: 13 }} href={instagramUrl(ig)} target="_blank" rel="noreferrer">
                instagram.com/{ig}
              </a>
            )}
          </div>
          <div className="f">
            <label>טלפון (פנימי)</label>
            <input dir="ltr" inputMode="tel" value={f.phone ?? ""} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          </div>
          <div className="f full">
            <label>הערות (פנימי, הזוג לא רואה)</label>
            <textarea rows={2} maxLength={500} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
          <label className="f full row" style={{ gap: 8 }}>
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> פעיל (מופיע בכרטיסי האירוע)
          </label>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn pri">שמירה</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {!isNew && canDelete && (
            <button
              type="button"
              className="btn danger ml"
              onClick={async () => {
                if (!confirm(`למחוק את ${s.name} מהקטלוג? (עדיף "לא פעיל" אם עבדתם איתו)`)) return;
                await remove("suppliers", s.id);
                onClose();
              }}
            >
              מחיקה
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** ייבוא מגוגל שיטס (קישור) או מקובץ CSV. שורה ראשונה = כותרות: שם, קטגוריה, אינסטגרם, טלפון, הערות */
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
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="ייבוא ספקים מגיליון" onClose={onClose}>
      <p className="muted" style={{ fontSize: 14, lineHeight: 1.6 }}>
        עמודות שמזוהות לבד: <b>שם</b> (חובה), קטגוריה, אינסטגרם, טלפון, הערות. ספק שכבר קיים (אותו שם ואותה קטגוריה) לא נכנס פעמיים.
      </p>
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <input className="search" style={{ flex: 1 }} dir="ltr" placeholder="קישור לגוגל שיטס" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn" disabled={busy || !url.trim()} onClick={() => load(fetchSheet(url))}>
          {busy ? "קורא…" : "קריאה"}
        </button>
      </div>
      <label className="link" style={{ display: "inline-block", marginTop: 10, cursor: "pointer" }}>
        או קובץ CSV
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
