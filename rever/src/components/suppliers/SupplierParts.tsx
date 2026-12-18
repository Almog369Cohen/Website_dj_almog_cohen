"use client";
import { onEnter } from "@/lib/enterSubmit";
import { friendlyError } from "@/lib/errors";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { CommitArea, CommitInput, FieldLabel, Modal } from "@/components/ui";
import { instagramHandle, instagramUrl, isSame } from "@/lib/catalog";
import { cleanPhone, nis, shortDate, todayYmd, uid } from "@/lib/format";
import {
  addToEventSuppliers,
  catalogTypes,
  cleanSupplier,
  duplicatePairs,
  findDuplicates,
  priceText,
  profitText,
  parseVenueInfo,
  sanitizeVenueInfo,
  VENUE_INFO_FIELDS,
  VENUE_TYPES,
  sortByColumn,
  statsOf,
  typeOf,
  type CatalogPrefs,
  type SupplierStats,
} from "@/lib/suppliersCatalog";
import type { CatalogSupplier, EventPlan, Lead, Supplier } from "@/lib/types";
import "../leadsGrid.css";

/* ───── כרטיס ספק ───── */

const telHref = (p?: string) => (p ? `tel:${p.replace(/[^\d+]/g, "")}` : undefined);
const waHref = (p?: string) => (p ? `https://wa.me/${cleanPhone(p)}` : undefined);

export function SupplierCard({ s, st, prices, onEdit, onAddToEvent }: { s: CatalogSupplier; st: SupplierStats; prices: boolean; onEdit(): void; onAddToEvent(): void }) {
  const t = typeOf(s.category);
  const price = prices ? priceText(s) : "";
  return (
    <article className={"sc" + (s.active ? "" : " off")} data-supplier={s.id} data-row-id={s.id}>
      <button className="sc-main" onClick={onEdit} aria-label={`עריכה מהירה: ${s.name}`}>
        <span className="sc-ic" aria-hidden="true">
          {t.icon}
        </span>
        <span className="sc-id">
          <b className="sc-name">{s.name}</b>
          <small>
            {s.category === "venue" && s.location_type ? s.location_type : t.label}
            {s.region ? ` · ${s.region}` : ""}
            {s.category === "venue" && s.capacity ? ` · 👥 ${s.capacity}` : ""}
          </small>
        </span>
        <span className={"tag " + (s.active ? "t-green" : "t-gray")}>{s.active ? "פעיל" : "לא עובדים איתו"}</span>
      </button>
      <div className="sc-info">
        {(s.contact_name || s.phone) && (
          <span>
            👤 {s.contact_name}
            {s.contact_name && s.phone ? " · " : ""}
            {s.phone && <span dir="ltr">{s.phone}</span>}
          </span>
        )}
        {s.instagram && (
          <a className="sc-ig" href={instagramUrl(s.instagram)} target="_blank" rel="noopener noreferrer" dir="ltr">
            @{s.instagram}
          </a>
        )}
        {price && <span className="sc-price">💰 <bdi dir="ltr">{price}</bdi></span>}
        <span className="sc-ev">
          📅 {st.season ? `${st.season} אירועים העונה` : "אין אירועים העונה"}
          {st.total > st.season ? <small className="muted"> · {st.total} בסך הכל</small> : null}
        </span>
        {s.notes && <span className="sc-notes" title={s.notes}>📝 {s.notes}</span>}
      </div>
      <div className={"sc-act" + (s.phone ? "" : " nophone")}>
        {s.phone && (
          <a className="ib" href={telHref(s.phone)} aria-label={`התקשרות ל${s.name}`}>
            📞
          </a>
        )}
        {s.phone && (
          <a className="ib wa" href={waHref(s.phone)} target="_blank" rel="noopener noreferrer" aria-label={`וואטסאפ ל${s.name}`}>
            💬
          </a>
        )}
        <button className="btn sm sc-add" onClick={onAddToEvent}>
          ＋ לאירוע
        </button>
        <Link className="btn sm" href={`/suppliers/view?id=${encodeURIComponent(s.id)}`}>
          כרטיס ספק
        </Link>
      </div>
    </article>
  );
}

/* ───── טבלה (כמו טבלת הלידים: גרירת קצה = רוחב, לחיצה על כותרת = מיון) ───── */

// ליאל 15.12: "סוג, שם, פירוט, לינק, טלפון, מחיר, אירועים"; "לא צריך גם איש קשר וגם שם" (איש הקשר נשאר בכרטיס הספק)
const COLS: { key: string; label: string; w: number; price?: boolean; tip?: string }[] = [
  { key: "category", label: "סוג", w: 130 },
  { key: "name", label: "שם", w: 190 },
  { key: "includes", label: "פירוט", w: 240 },
  { key: "link", label: "לינק", w: 150 },
  { key: "phone", label: "טלפון", w: 130 },
  { key: "price", label: "מחיר", w: 130, price: true },
  { key: "rever_price", label: "מחירון REVER", w: 120, price: true, tip: "כמה הספק עולה לרבר" },
  { key: "profit", label: "רווח", w: 110, price: true, tip: "מחיר ללקוח (הנמוך) פחות מחירון REVER" },
  { key: "events", label: "אירועים", w: 100, tip: "באירועים של העונה" },
  { key: "region", label: "אזור", w: 100 },
  { key: "status", label: "מוצע?", w: 100, tip: "מוצע = מופיע ברשימה וכשמוסיפים ספק לאירוע. לא מוצע = מוסתר מההצעות, ונשאר באירועים שכבר שובץ בהם" },
  { key: "notes", label: "הערות", w: 220 },
];
const clampW = (w: number) => Math.round(Math.min(600, Math.max(70, w)));

export function SuppliersTable({ rows, stats, prices, prefs, setPrefs, onEdit, onAddToEvent }: { rows: CatalogSupplier[]; stats: Map<string, SupplierStats>; prices: boolean; prefs: CatalogPrefs; setPrefs(fn: (p: CatalogPrefs) => CatalogPrefs): void; onEdit(s: CatalogSupplier): void; onAddToEvent(s: CatalogSupplier): void }) {
  const cols = COLS.filter((c) => prices || !c.price);
  const [live, setLive] = useState<Record<string, number>>({});
  const w = (c: (typeof COLS)[number]) => live[c.key] ?? prefs.widths[c.key] ?? c.w;
  const sorted = useMemo(() => (prefs.col ? sortByColumn(rows, prefs.col.key, prefs.col.dir, stats) : rows), [rows, prefs.col, stats]);
  const template = cols.map((c) => w(c) + "px").join(" ") + " 150px";
  const total = cols.reduce((t, c) => t + w(c), 150);
  const sortBy = (key: string) => setPrefs((p) => ({ ...p, col: p.col?.key !== key ? { key, dir: 1 } : p.col.dir === 1 ? { key, dir: -1 } : null }));
  const startResize = (c: (typeof COLS)[number], e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX, w0 = w(c);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    // ימין-לשמאל: הקצה השמאלי שמאלה = רחב יותר
    const move = (ev: PointerEvent) => setLive({ [c.key]: clampW(w0 + (x0 - ev.clientX)) });
    const up = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      setLive({});
      setPrefs((p) => ({ ...p, widths: { ...p.widths, [c.key]: clampW(w0 + (x0 - ev.clientX)) } }));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  const cell = (s: CatalogSupplier, key: string) => {
    const st = statsOf(stats, s.id);
    switch (key) {
      case "name": return <b>{s.name}</b>;
      case "category": return <>{typeOf(s.category).icon} {typeOf(s.category).label}</>;
      case "includes": return <span title={s.includes}>{s.includes ?? ""}</span>;
      case "link": {
        const url = s.social_url || (s.instagram ? instagramUrl(s.instagram) : "");
        return url ? <a className="link" href={url} target="_blank" rel="noopener noreferrer" dir="ltr" onClick={(e) => e.stopPropagation()}>{s.instagram && !s.social_url ? "@" + s.instagram : url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 28)}</a> : "";
      }
      case "phone": return s.phone ? <a href={telHref(s.phone)} dir="ltr" onClick={(e) => e.stopPropagation()}>{s.phone}</a> : "";
      case "region": return s.region ?? "";
      case "price": return <bdi dir="ltr">{priceText(s)}</bdi>;
      case "rever_price": return s.rever_price ? <bdi dir="ltr">{nis(Number(s.rever_price))}</bdi> : "";
      case "profit": return <bdi dir="ltr">{profitText(s)}</bdi>;
      case "events": return st.season ? String(st.season) : "—";
      case "status": return <span className={"tag " + (s.active ? "t-green" : "t-gray")}>{s.active ? "מוצע" : "לא מוצע"}</span>;
      case "notes": return <span title={s.notes}>{s.notes ?? ""}</span>;
    }
    return "";
  };
  return (
    <div className="card lg-wrap sp-table" role="grid" aria-rowcount={sorted.length + 1} style={{ ["--lg-cols" as string]: template, ["--lg-w" as string]: total + "px", ["--lg-h" as string]: "48px" }}>
      <div className="lg-row lg-head" role="row">
        {cols.map((c) => (
          <div key={c.key} role="columnheader" className={"lg-th" + (c.key === "name" ? " pin" : "")} data-key={c.key} aria-sort={prefs.col?.key === c.key ? (prefs.col.dir === 1 ? "ascending" : "descending") : "none"}>
            <button className="lg-sort" onClick={() => sortBy(c.key)} title="לחיצה: מיון">
              <span className="lg-label" title={c.tip}>{c.label}{c.tip ? " ⓘ" : ""}</span>
              {prefs.col?.key === c.key && <span aria-hidden="true">{prefs.col.dir === 1 ? " ▲" : " ▼"}</span>}
            </button>
            <span className="lg-resize" role="separator" aria-label={`שינוי רוחב: ${c.label}`} onPointerDown={(e) => startResize(c, e)} onClick={(e) => e.stopPropagation()} />
          </div>
        ))}
        <div className="lg-th" role="columnheader">
          <span className="lg-label">פעולות</span>
        </div>
      </div>
      {sorted.map((s) => (
        <div key={s.id} className={"lg-row lg-tr" + (s.active ? "" : " off")} role="row" data-supplier={s.id} data-row-id={s.id} onClick={() => onEdit(s)}>
          {cols.map((c) => (
            <div key={c.key} role="gridcell" className={"lg-td" + (c.key === "name" ? " pin" : "")}>
              {cell(s, c.key)}
            </div>
          ))}
          <div className="lg-td" role="gridcell" onClick={(e) => e.stopPropagation()}>
            <button className="btn sm" onClick={() => onAddToEvent(s)}>
              ＋ לאירוע
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ───── עריכה מהירה (חלונית בצד / מלמטה בטלפון): כל שדה נשמר כשיוצאים ממנו, "✓ נשמר" ───── */

export function SupplierDrawer({ id, onClose, onAddToEvent }: { id: string; onClose(): void; onAddToEvent(s: CatalogSupplier): void }) {
  const { db, save, can, remove } = useStore();
  const s = db.suppliers.find((x) => x.id === id);
  const prices = can("prices");
  const [state, setState] = useState<"" | "saving" | "saved" | "error">("");
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  if (!s) return null;
  const dups = findDuplicates(s, db.suppliers);
  // שמירה של שדה אחד, על גבי השורה העדכנית (רק מה ששונה; שדה שמישהו אחר שינה לא נדרס)
  const put = async (patch: Partial<CatalogSupplier>) => {
    const cur = db.suppliers.find((x) => x.id === id) ?? s;
    const next = cleanSupplier({ ...cur, ...patch });
    if (!next.name) return;
    setState("saving");
    const r = await save("suppliers", next, cur);
    setState(r === false ? "error" : "saved");
  };
  const live = (k: string) => `suppliers:${id}:${k}`;
  return (
    <div className="sd-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="sd" role="dialog" aria-label={`עריכה: ${s.name}`}>
        <div className="row sd-head">
          <span className="sc-ic" aria-hidden="true">
            {typeOf(s.category).icon}
          </span>
          <h3>{s.name}</h3>
          <span className={"sd-state " + state} aria-live="polite">
            {state === "saving" ? "שומר…" : state === "saved" ? "✓ נשמר" : state === "error" ? "לא נשמר" : ""}
          </span>
          <button className="ib ml" onClick={onClose} aria-label="סגירה">
            ✕
          </button>
        </div>
        {dups.length > 0 && (
          <div className="banner">
            קיים כבר: {dups.map((d) => `${d.s.name} (${d.by === "phone" ? "אותו טלפון" : "אותו אינסטגרם"})`).join(", ")}
          </div>
        )}
        <div className="form sd-form">
          <div className="f">
            <FieldLabel>סוג</FieldLabel>
            <select value={s.category} onChange={(e) => put({ category: e.target.value })}>
              {catalogTypes().map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon} {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <FieldLabel>שם *</FieldLabel>
            <CommitInput live={live("name")} maxLength={80} value={s.name} onCommit={(v) => v.trim() && put({ name: v })} />
          </div>
          <div className="f">
            <FieldLabel>טלפון</FieldLabel>
            <CommitInput live={live("phone")} dir="ltr" type="tel" inputMode="tel" value={s.phone ?? ""} onCommit={(v) => put({ phone: v })} />
          </div>
          <div className="f">
            <FieldLabel>איש קשר</FieldLabel>
            <CommitInput live={live("contact_name")} maxLength={80} value={s.contact_name ?? ""} onCommit={(v) => put({ contact_name: v })} />
          </div>
          <div className="f">
            <FieldLabel>אינסטגרם</FieldLabel>
            <CommitInput live={live("instagram")} dir="ltr" placeholder="@name או קישור" value={s.instagram ?? ""} onCommit={(v) => put({ instagram: v })} />
          </div>
          <div className="f">
            <FieldLabel>אזור</FieldLabel>
            <CommitInput live={live("region")} maxLength={60} list="sp-regions" value={s.region ?? ""} onCommit={(v) => put({ region: v })} />
          </div>
          {prices && (
            <div className="f">
              <FieldLabel>מחיר (₪, פנימי)</FieldLabel>
              <div className="sf-price">
                <CommitInput live={live("price_min")} type="number" inputMode="numeric" min={0} aria-label="מחיר מ" placeholder="מ" value={s.price_min === undefined ? "" : String(s.price_min)} onCommit={(v) => put({ price_min: v as unknown as number })} />
                <span>–</span>
                <CommitInput live={live("price_max")} type="number" inputMode="numeric" min={0} aria-label="מחיר עד" placeholder="עד" value={s.price_max === undefined ? "" : String(s.price_max)} onCommit={(v) => put({ price_max: v as unknown as number })} />
              </div>
            </div>
          )}
          {prices && (
            <div className="f">
              <FieldLabel>מחירון REVER (₪, כמה הספק עולה לנו)</FieldLabel>
              <CommitInput live={live("rever_price")} type="number" inputMode="numeric" min={0} aria-label="מחירון REVER" value={s.rever_price === undefined || s.rever_price === null ? "" : String(s.rever_price)} onCommit={(v) => put({ rever_price: v as unknown as number })} />
              {profitText(s) && <small className="muted">רווח: {profitText(s)}</small>}
            </div>
          )}
          {s.category === "venue" && (
            <>
              {/* אולמות (סעיף 56): העמודות של לשונית "אולמות" בגיליון של רבר */}
              <div className="f">
                <FieldLabel>מיקום</FieldLabel>
                <CommitInput live={live("location")} maxLength={120} value={s.location ?? ""} onCommit={(v) => put({ location: v })} />
              </div>
              <div className="f">
                <FieldLabel>סוג לוקיישן</FieldLabel>
                <select value={s.location_type ?? ""} onChange={(e) => put({ location_type: e.target.value || undefined })} aria-label="סוג לוקיישן">
                  <option value="">—</option>
                  {[...new Set([...VENUE_TYPES, ...(s.location_type ? [s.location_type] : [])])].map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </div>
              <div className="f">
                <FieldLabel>כמויות אנשים</FieldLabel>
                <CommitInput live={live("capacity")} maxLength={60} placeholder="למשל: 200–600" value={s.capacity ?? ""} onCommit={(v) => put({ capacity: v })} />
              </div>
              {VENUE_INFO_FIELDS.map(({ k, label }) => (
                <div key={k} className={"f" + (k === "extras" || k === "free_dates" ? " full" : "")}>
                  <FieldLabel>{label}</FieldLabel>
                  <CommitInput
                    live={live("venue_info")}
                    maxLength={300}
                    dir={k === "sales_link" ? "ltr" : undefined}
                    value={parseVenueInfo(s.venue_info)[k] ?? ""}
                    onCommit={(v) => put({ venue_info: JSON.stringify(sanitizeVenueInfo({ ...parseVenueInfo(s.venue_info), [k]: v })) })}
                  />
                </div>
              ))}
              {prices && (
                <>
                  <div className="f">
                    <FieldLabel>מחיר לראש (₪, פנימי)</FieldLabel>
                    <CommitInput live={live("price_per_head")} type="number" inputMode="numeric" min={0} value={s.price_per_head === undefined || s.price_per_head === null ? "" : String(s.price_per_head)} onCommit={(v) => put({ price_per_head: v as unknown as number })} />
                  </div>
                  <div className="f">
                    <FieldLabel>עמלה (פנימי)</FieldLabel>
                    <CommitInput live={live("commission")} maxLength={120} value={s.commission ?? ""} onCommit={(v) => put({ commission: v })} />
                  </div>
                  <div className="f">
                    <FieldLabel>מפיק בקליק (פנימי)</FieldLabel>
                    <CommitInput live={live("click_producer")} maxLength={120} value={s.click_producer ?? ""} onCommit={(v) => put({ click_producer: v })} />
                  </div>
                </>
              )}
            </>
          )}
          <label className="f row sd-active">
            <input type="checkbox" checked={s.active} onChange={(e) => put({ active: e.target.checked })} /> פעיל (עובדים איתו)
          </label>
          <div className="f full">
            <FieldLabel>הערות (פנימי)</FieldLabel>
            <CommitArea live={live("notes")} rows={2} maxLength={500} value={s.notes ?? ""} onCommit={(v) => put({ notes: v })} />
          </div>
          <div className="f full">
            <FieldLabel>מה השירות כולל (מוצג לזוג)</FieldLabel>
            <CommitArea live={live("includes")} rows={2} maxLength={300} value={s.includes ?? ""} onCommit={(v) => put({ includes: v })} />
          </div>
        </div>
        <div className="row sd-foot">
          <button className="btn pri" onClick={() => onAddToEvent(s)}>
            ＋ הוספה לאירוע
          </button>
          <Link className="btn" href={`/suppliers/view?id=${encodeURIComponent(s.id)}`}>
            כרטיס ספק מלא
          </Link>
          {can("delete") && (
            <button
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
      </aside>
    </div>
  );
}

/* ───── "＋ ספק": סוג קודם, אחר כך שם וטלפון. השאר לא חובה, באקורדיון ───── */

export function AddSupplier({ type, onClose, onOpen }: { type?: string; onClose(): void; onOpen(id: string): void }) {
  const { db, save, can, toast } = useStore();
  const prices = can("prices");
  const [f, setF] = useState<CatalogSupplier>(() => ({ id: "sp_" + uid(), category: type ?? "", name: "", active: true }));
  const [busy, setBusy] = useState(false);
  const dups = findDuplicates(f, db.suppliers);
  const ig = instagramHandle(f.instagram);
  const nameRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (f.category) nameRef.current?.focus();
  }, [f.category]);
  const set = (p: Partial<CatalogSupplier>) => setF((x) => ({ ...x, ...p }));
  return (
    <Modal title="ספק חדש" onClose={onClose}>
      <form
        className="as"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!f.category || !f.name.trim() || busy) return;
          setBusy(true);
          await save("suppliers", cleanSupplier(f));
          toast(`${f.name.trim()} נוסף לקטלוג`);
          onClose();
        }}
      >
        <div className="as-step">
          <b>1. סוג</b>
          <div className="as-types" role="radiogroup" aria-label="סוג ספק">
            {catalogTypes().map((c) => (
              <button type="button" key={c.id} role="radio" aria-checked={f.category === c.id} className={"as-type" + (f.category === c.id ? " on" : "")} data-type={c.id} onClick={() => set({ category: c.id })}>
                <span aria-hidden="true">{c.icon}</span> {c.label}
              </button>
            ))}
          </div>
        </div>
        {f.category && (
          <>
            <div className="as-step form">
              <div className="f">
                <label htmlFor="as-name">2. שם *</label>
                <input id="as-name" ref={nameRef} required maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} />
              </div>
              <div className="f">
                <label htmlFor="as-phone">טלפון</label>
                <input id="as-phone" dir="ltr" type="tel" inputMode="tel" value={f.phone ?? ""} onChange={(e) => set({ phone: e.target.value })} />
              </div>
            </div>
            {dups.length > 0 && (
              <div className="banner as-dup" role="status">
                קיים כבר:{" "}
                {dups.map((d, i) => (
                  <span key={d.s.id}>
                    {i > 0 && ", "}
                    <button type="button" className="link" onClick={() => (onClose(), onOpen(d.s.id))}>
                      {d.s.name}
                    </button>{" "}
                    ({d.by === "phone" ? "אותו טלפון" : "אותו אינסטגרם"})
                  </span>
                ))}
              </div>
            )}
            <details className="as-more">
              <summary>פרטים נוספים (לא חובה)</summary>
              <div className="form">
                <div className="f">
                  <FieldLabel>אינסטגרם</FieldLabel>
                  <input dir="ltr" placeholder="@name או קישור" value={f.instagram ?? ""} onChange={(e) => set({ instagram: e.target.value })} />
                  {f.instagram && !ig && <small style={{ color: "var(--red)" }}>לא נראה כמו שם משתמש באינסטגרם</small>}
                </div>
                <div className="f">
                  <FieldLabel>איש קשר</FieldLabel>
                  <input maxLength={80} value={f.contact_name ?? ""} onChange={(e) => set({ contact_name: e.target.value })} />
                </div>
                <div className="f">
                  <FieldLabel>אזור</FieldLabel>
                  <input maxLength={60} list="sp-regions" value={f.region ?? ""} onChange={(e) => set({ region: e.target.value })} />
                </div>
                {prices && (
                  <div className="f">
                    <FieldLabel>מחיר (₪, פנימי)</FieldLabel>
                    <div className="sf-price">
                      <input type="number" inputMode="numeric" min={0} placeholder="מ" aria-label="מחיר מ" value={f.price_min ?? ""} onChange={(e) => set({ price_min: (e.target.value || undefined) as unknown as number })} />
                      <span>–</span>
                      <input type="number" inputMode="numeric" min={0} placeholder="עד" aria-label="מחיר עד" value={f.price_max ?? ""} onChange={(e) => set({ price_max: (e.target.value || undefined) as unknown as number })} />
                    </div>
                  </div>
                )}
                <div className="f full">
                  <FieldLabel>הערות (פנימי)</FieldLabel>
                  <textarea rows={2} maxLength={500} value={f.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} />
                </div>
              </div>
            </details>
          </>
        )}
        <div className="row mfoot">
          <button className="btn pri" disabled={!f.category || !f.name.trim() || busy}>
            הוספה
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ───── "הוסף לאירוע": בחירת אירוע (חיפוש) → הספק נכנס לספקי האירוע, "הזוג רואה" כבוי ───── */

const parseList = <X,>(s?: string): X[] => {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

export function AddToEvent({ s, onClose }: { s: CatalogSupplier; onClose(): void }) {
  const { db, save, toast } = useStore();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const today = todayYmd();
  const events = useMemo(() => {
    const all = db.leads.filter((l) => l.status === "won");
    // הקרובים קודם, אחר כך בלי תאריך, ובסוף אלה שעברו
    const rank = (l: Lead) => (!l.event_date ? 1 : l.event_date >= today ? 0 : 2);
    return all.sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? (b.event_date ?? "").localeCompare(a.event_date ?? "") : (a.event_date ?? "").localeCompare(b.event_date ?? "")));
  }, [db.leads, today]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = events.filter((l) => words.every((w) => `${l.name} ${l.venue ?? ""} ${shortDate(l.event_date)} ${l.event_date ?? ""}`.toLowerCase().includes(w))).slice(0, 40);
  const inEvent = (l: Lead) => parseList<Supplier>(db.event_plans.find((p) => p.id === l.id)?.suppliers).some((x) => x && isSame(x, s));
  const pick = async (l: Lead) => {
    if (busy) return;
    setBusy(true);
    const plan: EventPlan = db.event_plans.find((p) => p.id === l.id) ?? { id: l.id };
    const r = addToEventSuppliers(parseList<Supplier>(plan.suppliers), s, uid());
    if (!r.added) {
      toast(`${s.name} כבר בספקי האירוע של ${l.name}`);
      return onClose();
    }
    // אותה שמירה כמו בכרטיס האירוע (save על event_plans עם הבסיס): רשימת הספקים ממוזגת לפי פריט בשרת
    await save("event_plans", { ...plan, suppliers: JSON.stringify(r.list), updated_at: new Date().toISOString() }, plan);
    toast(`${s.name} נוסף לספקי האירוע של ${l.name} (הזוג לא רואה)`);
    onClose();
  };
  return (
    <Modal title={`הוספה לאירוע: ${s.name}`} onClose={onClose}>
      <input
        className="search"
        type="search"
        aria-label="חיפוש אירוע"
        placeholder="חיפוש: שם הזוג, תאריך, מקום"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
        // Enter כשנשאר אירוע אחד = בחירה בו (כמו לחיצה על השורה)
        onKeyDown={onEnter(() => shown.length === 1 && !busy && pick(shown[0]))}
      />
      <div className="ae-list" role="list">
        {shown.map((l) => {
          const has = inEvent(l);
          return (
            <button key={l.id} role="listitem" className="ae-row" disabled={busy} onClick={() => pick(l)} data-event={l.id}>
              <span className="ae-date">{l.event_date ? shortDate(l.event_date) : "בלי תאריך"}</span>
              <b>{l.name}</b>
              {l.venue && <small className="muted">{l.venue}</small>}
              {has && <span className="tag t-green ml">כבר באירוע</span>}
            </button>
          );
        })}
        {!shown.length && <div className="empty">{events.length ? "אין אירוע שמתאים לחיפוש" : "עוד אין אירועים סגורים"}</div>}
      </div>
      <small className="muted">הספק נכנס לרשימת הספקים של האירוע, כש&quot;הזוג רואה&quot; כבוי. אפשר לסמן &quot;נסגר&quot; ומחיר בכרטיס האירוע.</small>
    </Modal>
  );
}

/* ───── "איחוד ספקים" (מנהלים): זוגות כפולים, בחירת מי נשאר, אישור, וביטול ───── */

export function MergeSuppliers({ onClose, onMerged }: { onClose(): void; onMerged(keep: CatalogSupplier, other: CatalogSupplier): void }) {
  const { db, supplierMerge, toast } = useStore();
  const live = db.suppliers.filter((s) => !s.merged_into);
  const pairs = duplicatePairs(db.suppliers);
  const merged = db.suppliers.filter((s) => s.merged_into);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [busy, setBusy] = useState(false);
  const name = (id?: string) => db.suppliers.find((s) => s.id === id)?.name ?? "";
  const go = async (keep: CatalogSupplier, other: CatalogSupplier) => {
    if (!supplierMerge || busy) return;
    if (!confirm(`לאחד את "${other.name}" לתוך "${keep.name}"?\nכל האירועים, ההצעות לזוג והמסמכים של "${other.name}" יעברו ל"${keep.name}". אפשר לבטל.`)) return;
    setBusy(true);
    try {
      await supplierMerge("merge", { keep: keep.id, other: other.id });
      onMerged(keep, other);
    } catch (e) {
      toast(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  const label = (s: CatalogSupplier) => `${typeOf(s.category).icon} ${s.name}${s.phone ? " · " + s.phone : ""}`;
  return (
    <Modal title="איחוד ספקים" onClose={onClose}>
      <p className="muted" style={{ fontSize: 14 }}>
        ספק כפול נבלע בספק שנשאר: האירועים, ההצעות לזוג, שורות הכסף והמסמכים עוברים אליו, ושדות ריקים מתמלאים. אפשר לבטל.
      </p>
      {pairs.length > 0 ? (
        <div className="mg-list">
          <b>נראים כפולים ({pairs.length})</b>
          {pairs.map(([x, y, by]) => (
            <div key={x.id + y.id} className="mg-pair" data-pair={`${x.id}|${y.id}`}>
              <span>
                {label(x)} <span className="muted">↔</span> {label(y)} <small className="muted">({by === "phone" ? "אותו טלפון" : "אותו אינסטגרם"})</small>
              </span>
              <span className="row" style={{ gap: 6 }}>
                <button className="btn sm" disabled={busy} onClick={() => go(x, y)}>
                  להשאיר את {x.name}
                </button>
                <button className="btn sm" disabled={busy} onClick={() => go(y, x)}>
                  להשאיר את {y.name}
                </button>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="muted">לא נמצאו ספקים עם אותו טלפון או אינסטגרם.</div>
      )}
      <div className="mg-manual">
        <b>איחוד ידני</b>
        <div className="form">
          <div className="f">
            <FieldLabel>הספק שנשאר</FieldLabel>
            <select value={a} onChange={(e) => setA(e.target.value)} aria-label="הספק שנשאר">
              <option value="">— לבחור</option>
              {live.map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s)}
                </option>
              ))}
            </select>
          </div>
          <div className="f">
            <FieldLabel>הספק שמתאחד לתוכו</FieldLabel>
            <select value={b} onChange={(e) => setB(e.target.value)} aria-label="הספק שמתאחד">
              <option value="">— לבחור</option>
              {live.filter((s) => s.id !== a).map((s) => (
                <option key={s.id} value={s.id}>
                  {label(s)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button className="btn pri" disabled={!a || !b || a === b || busy} onClick={() => go(live.find((s) => s.id === a)!, live.find((s) => s.id === b)!)}>
          🔗 איחוד
        </button>
      </div>
      {merged.length > 0 && (
        <div className="mg-list">
          <b>אוחדו ({merged.length})</b>
          {merged.map((s) => (
            <div key={s.id} className="mg-pair">
              <span>
                {s.name} <span className="muted">← אוחד לתוך</span> {name(s.merged_into)}
              </span>
              <button
                className="btn sm"
                disabled={busy}
                onClick={async () => {
                  if (!supplierMerge) return;
                  setBusy(true);
                  try {
                    await supplierMerge("unmerge", { other: s.id });
                    toast(`האיחוד בוטל: ${s.name} חזר לקטלוג`);
                  } catch (e) {
                    toast(friendlyError(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                ↩ ביטול איחוד
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
