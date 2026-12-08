"use client";
import { useEffect, useState } from "react";
import { activeFilterCount, EMPTY_FILTER, SORTS, type CatalogFilter, type CatalogSort } from "@/lib/suppliersCatalog";

/**
 * שורת סינון מקומית לקטלוג הספקים: חיפוש + צ'יפים לפי סוג (עם ספירה) + חלונית סינון (בטלפון מלמטה) + מיון.
 * API פשוט בכוונה, כדי להחליף ב-src/components/FilterBar (השיחה claude/rever-suppliers-view) כשיהיה:
 *   value / onChange (כל הסינון באובייקט אחד), chips (סוגים), regions, sort / onSort, prices (להציג טווח מחיר).
 */
export interface FilterChip { id: string; label: string; icon?: string; count: number }

export function SuppliersFilter({
  value,
  onChange,
  chips,
  regions,
  sort,
  onSort,
  prices,
  shown,
}: {
  value: CatalogFilter;
  onChange(f: CatalogFilter): void;
  chips: FilterChip[];
  regions: string[];
  sort: CatalogSort;
  onSort(s: CatalogSort): void;
  prices: boolean;
  /** כמה ספקים מוצגים אחרי הסינון */
  shown: number;
}) {
  const [open, setOpen] = useState(false);
  const n = activeFilterCount(value);
  const set = (p: Partial<CatalogFilter>) => onChange({ ...value, ...p });
  const total = chips.reduce((t, c) => t + c.count, 0);
  const toggleType = (id: string) => set({ types: value.types.includes(id) ? value.types.filter((x) => x !== id) : [...value.types, id] });
  return (
    <div className="sf" data-testid="suppliers-filter">
      <div className="sf-row">
        <input
          className="search sf-q"
          type="search"
          aria-label="חיפוש ספק"
          placeholder="חיפוש: שם, טלפון, אינסטגרם, הערות"
          value={value.q}
          onChange={(e) => set({ q: e.target.value })}
        />
        <button className={"btn sf-open" + (n ? " on" : "")} onClick={() => setOpen(true)} aria-haspopup="dialog">
          ⚙️ סינון{n ? ` (${n})` : ""}
        </button>
        <label className="sf-sort">
          <span className="sr">מיון</span>
          <select aria-label="מיון" value={sort} onChange={(e) => onSort(e.target.value as CatalogSort)}>
            {SORTS.filter((s) => prices || s.id !== "price").map((s) => (
              <option key={s.id} value={s.id}>
                ↕ {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="sf-chips" role="group" aria-label="סוג ספק">
        <button className={"fl" + (value.types.length ? "" : " on")} aria-pressed={!value.types.length} onClick={() => set({ types: [] })}>
          הכל <i>{total}</i>
        </button>
        {chips.map((c) => (
          <button key={c.id} className={"fl" + (value.types.includes(c.id) ? " on" : "")} aria-pressed={value.types.includes(c.id)} data-type={c.id} onClick={() => toggleType(c.id)}>
            {c.icon} {c.label} <i>{c.count}</i>
          </button>
        ))}
      </div>
      {n > 0 && (
        <div className="sf-active">
          <span className="muted" aria-live="polite">
            {shown.toLocaleString("he-IL")} ספקים · {n} סינונים פעילים
          </span>
          {value.date && <span className="tag t-gold">📅 פנוי ב-{value.date.split("-").reverse().join(".")}</span>}
          {value.thisYear && <span className="tag t-gold">עבדנו השנה</span>}
          <button className="link sf-clear" onClick={() => onChange({ ...EMPTY_FILTER })}>
            נקה הכל
          </button>
        </div>
      )}
      {open && <FilterSheet value={value} onChange={onChange} regions={regions} prices={prices} sort={sort} onSort={onSort} shown={shown} onClose={() => setOpen(false)} />}
    </div>
  );
}

function FilterSheet({ value, onChange, regions, prices, sort, onSort, shown, onClose }: { value: CatalogFilter; onChange(f: CatalogFilter): void; regions: string[]; prices: boolean; sort: CatalogSort; onSort(s: CatalogSort): void; shown: number; onClose(): void }) {
  const set = (p: Partial<CatalogFilter>) => onChange({ ...value, ...p });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Math.max(0, Number(v)));
  return (
    <div className="sf-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sf-sheet" role="dialog" aria-label="סינון ספקים">
        <div className="row">
          <h3>סינון ספקים</h3>
          <button className="ib ml" onClick={onClose} aria-label="סגירה">
            ✕
          </button>
        </div>
        <div className="sf-sec">
          <b>📅 פנוי בתאריך</b>
          <small className="muted">ספקים שלא משובצים לאירוע באותו יום</small>
          <div className="row" style={{ gap: 8 }}>
            <input type="date" aria-label="פנוי בתאריך" value={value.date ?? ""} onChange={(e) => set({ date: e.target.value || undefined })} />
            {value.date && (
              <button className="link" onClick={() => set({ date: undefined })}>
                בלי תאריך
              </button>
            )}
          </div>
        </div>
        {regions.length > 0 && (
          <div className="sf-sec">
            <b>📍 אזור</b>
            <div className="sf-wrap">
              {regions.map((r) => (
                <button key={r} className={"fl" + (value.regions.includes(r) ? " on" : "")} aria-pressed={value.regions.includes(r)} onClick={() => set({ regions: value.regions.includes(r) ? value.regions.filter((x) => x !== r) : [...value.regions, r] })}>
                  {r}
                </button>
              ))}
            </div>
          </div>
        )}
        {prices && (
          <div className="sf-sec">
            <b>💰 טווח מחיר (₪)</b>
            <div className="sf-price">
              <input type="number" inputMode="numeric" min={0} aria-label="מחיר מ" placeholder="מ" value={value.priceFrom ?? ""} onChange={(e) => set({ priceFrom: num(e.target.value) })} />
              <span>–</span>
              <input type="number" inputMode="numeric" min={0} aria-label="מחיר עד" placeholder="עד" value={value.priceTo ?? ""} onChange={(e) => set({ priceTo: num(e.target.value) })} />
            </div>
          </div>
        )}
        <div className="sf-sec">
          <label className="row sf-check">
            <input type="checkbox" checked={value.thisYear} onChange={(e) => set({ thisYear: e.target.checked })} /> עבדנו איתו השנה
          </label>
          <label className="row sf-check">
            <input type="checkbox" checked={value.showOff} onChange={(e) => set({ showOff: e.target.checked })} /> להציג גם ספקים שלא עובדים איתם
          </label>
        </div>
        <div className="sf-sec">
          <b>↕ מיון</b>
          <div className="sf-wrap">
            {SORTS.filter((s) => prices || s.id !== "price").map((s) => (
              <button key={s.id} className={"fl" + (sort === s.id ? " on" : "")} aria-pressed={sort === s.id} onClick={() => onSort(s.id)}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="row sf-foot">
          <button className="btn pri" onClick={onClose}>
            הצגת {shown.toLocaleString("he-IL")} ספקים
          </button>
          <button className="btn" onClick={() => onChange({ ...EMPTY_FILTER })}>
            נקה הכל
          </button>
        </div>
      </div>
    </div>
  );
}
