"use client";
import { useEffect, useRef, useState } from "react";
import type { ClientView } from "@/lib/portal";
import { flatSuppliers, groupByArea, resolveLayout, shortDesc, timelineOrder, type FlatSupplier, type SupplierLayout } from "@/lib/supplierView";
import "./suppliers.css";

/**
 * הספקים בדף הזוג, בתצוגה שהמנהל בחר (v.supplier_layout): כרטיסים / רשימה / ציר זמן / תחומים.
 * מה שמגיע מהשרת כבר מסונן: רק ספקים שסומנו "הזוג רואה" (או הוצעו מהקטלוג), בלי עלות, רווח, טלפון והערות פנימיות.
 * וואטסאפ לספק: אין לזוג פרטי קשר של ספקים (השרת לא שולח טלפון של ספק, בכוונה), ולכן אין כפתור כזה.
 */
export function ClientSuppliers({ v, title, layout: forced }: { v: ClientView; title: string; layout?: SupplierLayout }) {
  const layout = forced ?? resolveLayout(v.supplier_layout, undefined);
  const items = flatSuppliers(v.suppliers);
  const [open, setOpen] = useState<FlatSupplier | null>(null);
  const closed = items.filter((i) => i.closed).length;
  const pick = (it: FlatSupplier) => setOpen(it);

  return (
    <section className="sec" data-layout={layout}>
      <h2 className="serif">
        <span className="ic" aria-hidden="true">🤝</span>
        {title}
        <span className="r">{closed ? `${closed} מתוך ${items.length} סגורים` : ""}</span>
      </h2>
      {layout === "cards" && <Cards items={items} onPick={pick} />}
      {layout === "list" && <List items={items} onPick={pick} />}
      {layout === "timeline" && <Timeline items={items} onPick={pick} />}
      {layout === "domains" && <Domains items={items} onPick={pick} />}
      {open && <Sheet it={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

const Chip = ({ closed }: { closed: boolean }) => <span className={`sv-chip ${closed ? "ok" : "wait"}`}>{closed ? "✓ סגור" : "בבחירה"}</span>;

function Cards({ items, onPick }: { items: FlatSupplier[]; onPick(it: FlatSupplier): void }) {
  return (
    <ul className="sv-grid">
      {items.map((it) => (
        <li key={it.cat + it.name}>
          <button className={`sv-card${it.closed ? " closed" : ""}`} onClick={() => onPick(it)} aria-haspopup="dialog">
            <span className="sv-ic big" aria-hidden="true">{it.icon}</span>
            <b>{it.name}</b>
            <span className="sv-desc">{shortDesc(it.includes) || it.catLabel}</span>
            <Chip closed={it.closed} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Row({ it, onPick, time }: { it: FlatSupplier; onPick(it: FlatSupplier): void; time?: boolean }) {
  return (
    <button className={`sv-row${it.closed ? " closed" : ""}`} onClick={() => onPick(it)} aria-haspopup="dialog">
      <span className="sv-ic" aria-hidden="true">{it.icon}</span>
      <span className="sv-main">
        <b>{it.name}</b>
        <span className="sv-desc">{time ? it.place || it.catLabel : shortDesc(it.includes) || it.catLabel}</span>
      </span>
      <Chip closed={it.closed} />
      <span className="sv-chev" aria-hidden="true">‹</span>
    </button>
  );
}

function List({ items, onPick }: { items: FlatSupplier[]; onPick(it: FlatSupplier): void }) {
  return (
    <ul className="sv-list">
      {items.map((it) => (
        <li key={it.cat + it.name}>
          <Row it={it} onPick={onPick} />
        </li>
      ))}
    </ul>
  );
}

function Timeline({ items, onPick }: { items: FlatSupplier[]; onPick(it: FlatSupplier): void }) {
  const { timed, untimed } = timelineOrder(items);
  return (
    <>
      {timed.length > 0 ? (
        <ol className="sv-tl">
          {timed.map((it) => (
            <li key={it.cat + it.name}>
              <time>{it.time}</time>
              <Row it={it} onPick={onPick} time />
            </li>
          ))}
        </ol>
      ) : (
        <p className="sv-empty">שעות ההגעה של הספקים יתעדכנו כאן לקראת האירוע.</p>
      )}
      {untimed.length > 0 && (
        <>
          <h3 className="sv-h3">בלי שעה</h3>
          <ul className="sv-list">
            {untimed.map((it) => (
              <li key={it.cat + it.name}>
                <Row it={it} onPick={onPick} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Domains({ items, onPick }: { items: FlatSupplier[]; onPick(it: FlatSupplier): void }) {
  return (
    <div className="sv-domains">
      {groupByArea(items).map((g) => (
        <div key={g.id} className="sv-dom">
          <div className="sv-domh">
            <span className="sv-ic" aria-hidden="true">{g.icon}</span>
            <span className="sv-main">
              <b>{g.label}</b>
              <span className="sv-desc">
                {g.closed} מתוך {g.total} סגורים
              </span>
            </span>
          </div>
          <div className="sv-bar" role="progressbar" aria-label={`${g.label}: ${g.closed} מתוך ${g.total} סגורים`} aria-valuemin={0} aria-valuemax={g.total} aria-valuenow={g.closed}>
            <span style={{ width: `${(g.closed / g.total) * 100}%` }} />
          </div>
          <ul className="sv-list">
            {g.items.map((it) => (
              <li key={it.cat + it.name}>
                <Row it={it} onPick={onPick} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** חלונית מלמטה: כל מה שכולל, מחיר (רק אם הוזן תג מחיר לאירוע), שעת הגעה ומיקום, אינסטגרם */
function Sheet({ it, onClose }: { it: FlatSupplier; onClose(): void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      back?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="sv-back" onClick={onClose}>
      <div className="sv-sheet" role="dialog" aria-modal="true" aria-labelledby="sv-title" onClick={(e) => e.stopPropagation()}>
        <div className="sv-grab" aria-hidden="true" />
        <div className="sv-head">
          <span className="sv-ic big" aria-hidden="true">{it.icon}</span>
          <div className="sv-main">
            <h3 id="sv-title" className="serif">{it.name}</h3>
            <span className="sv-desc">{it.catLabel}</span>
          </div>
          <button ref={closeRef} className="sv-x" onClick={onClose} aria-label="סגירה">
            ✕
          </button>
        </div>
        <Chip closed={it.closed} />
        {it.includes && (
          <div className="sv-blk">
            <small>מה כולל</small>
            <p>{it.includes}</p>
          </div>
        )}
        {(it.time || it.place) && (
          <div className="sv-blk">
            <small>ביום האירוע</small>
            <p>
              {it.time && <bdi dir="ltr">{it.time}</bdi>}
              {it.time && it.place && " · "}
              {it.place}
            </p>
          </div>
        )}
        {it.price && (
          <div className="sv-blk">
            <small>מחיר</small>
            <p className="sv-price">{it.price}</p>
          </div>
        )}
        {it.instagram && (
          <a className="sv-ig" href={`https://instagram.com/${it.instagram}`} target="_blank" rel="noopener noreferrer" aria-label={`${it.name} באינסטגרם (נפתח בחלון חדש)`}>
            <bdi dir="ltr">@{it.instagram}</bdi> ↗
          </a>
        )}
      </div>
    </div>
  );
}
