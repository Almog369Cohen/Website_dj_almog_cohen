"use client";
import { useAdminMode } from "./AdminMode";
import Link from "next/link";
import { useState } from "react";
import { composing } from "@/lib/enterSubmit";
import { uid } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Modal, FieldLabel } from "./ui";
import { nis } from "@/lib/format";
import { T } from "./Labels";
import { byCategory, closeSupplier, instagramUrl, isSame, suggestedIds, toggleSuggested } from "@/lib/catalog";
import { moneyItems } from "@/lib/money";
import type { PlanView } from "@/lib/events";
import { SUPPLIER_CATEGORIES, type CatalogSupplier, type EventPlan, type Lead } from "@/lib/types";

/**
 * ספקים מהקטלוג בכרטיס האירוע: לפי קטגוריה (כולן פתוחות), מתג "להציע לזוג", וכפתור "נסגר".
 * "נסגר" מוסיף את הספק לרשימת הספקים של האירוע; אצל מנהל גם שורה בכסף של הלקוח (מחיר ועלות).
 */
export function CatalogPanel({ l, v, fresh, savePlan }: { l: Lead; v: PlanView; fresh: () => PlanView; savePlan: (p: Partial<EventPlan>) => void }) {
  const { db } = useStore();
  const amOn = useAdminMode().on; // עלות בסגירת ספק: רק במצב מנהל
  const suggested = suggestedIds(v.plan);
  const groups = byCategory(db.suppliers, suggested);
  const [closing, setClosing] = useState<CatalogSupplier | null>(null);
  const isClosed = (s: CatalogSupplier) => v.suppliers.some((x) => isSame(x, s) && x.confirmed);

  return (
    <div className="card cat-panel">
      <h2>
        <T k="section.suppliers" />
        <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
          {suggested.length ? `${suggested.length} מוצעים לזוג · ` : ""}
          <Link className="link" href="/suppliers">
            ניהול הקטלוג
          </Link>
        </span>
      </h2>
      <ManualSupplier v={v} fresh={fresh} savePlan={savePlan} />
      {!groups.length && <div className="muted">הקטלוג ריק. מוסיפים ספקים במסך "קטלוג ספקים".</div>}
      {groups.map((g) => (
        <details key={g.id} open className="cat-acc">
          <summary>
            {g.icon} {g.label} <span className="muted">· {g.items.length}</span>
            {g.items.some((s) => suggested.includes(s.id)) && <span className="tag t-gold">{g.items.filter((s) => suggested.includes(s.id)).length} מוצעים</span>}
          </summary>
          {g.items.map((s) => {
            const on = suggested.includes(s.id);
            const closed = isClosed(s);
            return (
              <div key={s.id} className="cat-row">
                <div className="cat-name">
                  <Link className="cat-link" href={`/suppliers/view?id=${encodeURIComponent(s.id)}`}>
                    <b>{s.name}</b>
                  </Link>
                  {s.instagram && (
                    <a className="muted" href={instagramUrl(s.instagram)} target="_blank" rel="noreferrer" dir="ltr">
                      @{s.instagram}
                    </a>
                  )}
                  {s.notes && <small className="muted" title="הערה פנימית">📝 {s.notes}</small>}
                </div>
                <label className="cat-sw" title="להציע את הספק לזוג בדף שלהם (שם, קטגוריה ואינסטגרם, בלי טלפון ובלי מחיר)">
                  <span>לזוג</span>
                  <span className="switch">
                    <input type="checkbox" checked={on} aria-label={`להציע לזוג: ${s.name}`} onChange={(e) => savePlan(toggleSuggested(fresh().plan, s.id, e.target.checked))} />
                    <span />
                  </span>
                </label>
                {closed ? (
                  <span className="tag t-green">✓ נסגר</span>
                ) : (
                  <button className="btn sm" onClick={() => setClosing(s)}>
                    נסגר
                  </button>
                )}
              </div>
            );
          })}
        </details>
      ))}
      {closing && <CloseModal s={closing} l={l} admin={amOn} fresh={fresh} savePlan={savePlan} onClose={() => setClosing(null)} />}
    </div>
  );
}

function CloseModal({ s, l, admin, fresh, savePlan, onClose }: { s: CatalogSupplier; l: Lead; admin: boolean; fresh: () => PlanView; savePlan: (p: Partial<EventPlan>) => void; onClose(): void }) {
  const { updateLead, log, toast } = useStore();
  const label = SUPPLIER_CATEGORIES.find((c) => c.id === s.category)?.label ?? "";
  const [service, setService] = useState(label);
  const [price, setPrice] = useState("");
  const [cost, setCost] = useState("");
  const [showClient, setShowClient] = useState(false); // הזוג לא רואה עד שמדליקים
  // מחיר ידני בלי שורות: נשמר כשורה "מחיר שסוכם", כדי שהסכום הכולל לא יתאפס לסכום של הספק החדש
  const before = moneyItems(l);
  const keep = !before.length && Number(l.price) > 0 ? [{ id: "mi_agreed", service: "מחיר שסוכם", price: Number(l.price) || 0, show_client: false }] : [];
  const oldTotal = before.length ? before.reduce((t, i) => t + (Number(i.price) || 0), 0) : Number(l.price) || 0;
  const newTotal = [...keep, ...before].reduce((t, i) => t + (Number(i.price) || 0), 0) + (Number(price) || 0);
  return (
    <Modal title={`✓ נסגר: ${s.name}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const cur = fresh();
          const r = closeSupplier(s, { service, price: Number(price), cost: Number(cost), showClient }, { suppliers: cur.suppliers, items: [...keep, ...moneyItems(l)] }, admin);
          savePlan({ suppliers: JSON.stringify(r.suppliers) });
          if (r.moneyAdded) await updateLead(l, { money_items: JSON.stringify(r.items), price: r.items.reduce((t, i) => t + (Number(i.price) || 0), 0) });
          await log(l.id, "note", `🤝 נסגר ספק: ${s.name} (${service || label})`);
          toast(r.moneyAdded ? "הספק נסגר ונוסף לכספים" : "הספק נסגר. גל או ליאל ישלימו את הסכום");
          onClose();
        }}
      >
        <div className="form">
          <div className="f full">
            <FieldLabel>שירות (כך יופיע בכרטיס)</FieldLabel>
            <input required value={service} onChange={(e) => setService(e.target.value)} />
          </div>
          {admin && (
            <>
              <div className="f">
                <FieldLabel>מחיר ללקוח</FieldLabel>
                <input type="number" inputMode="numeric" min={0} value={price} onChange={(e) => setPrice(e.target.value)} />
              </div>
              <div className="f">
                <FieldLabel>עלות לרבר (פנימי)</FieldLabel>
                <input type="number" inputMode="numeric" min={0} value={cost} onChange={(e) => setCost(e.target.value)} />
              </div>
            </>
          )}
          <label className="f full row" style={{ gap: 8 }}>
            <input type="checkbox" checked={showClient} onChange={(e) => setShowClient(e.target.checked)} /> להציג לזוג ברשימת הספקים שלהם
          </label>
        </div>
        {!admin && <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>הסכומים נכנסים אצל גל או ליאל.</p>}
        {admin && newTotal !== oldTotal && (
          <p className="banner" style={{ fontSize: 13.5, marginTop: 8 }}>
            המחיר הכולל ללקוח יתעדכן מ-{nis(oldTotal)} ל-{nis(newTotal)}.{keep.length ? ` המחיר שסוכם (${nis(Number(l.price))}) נשמר כשורה נפרדת.` : ""}
          </p>
        )}
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn pri">✓ סימון שנסגר</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** "ספק שלא ברשימה": מקלידים שם + Enter, והספק נוסף ל"ספקי האירוע" (רק לאירוע הזה; אפשר אחר כך "+ לקטלוג") */
function ManualSupplier({ fresh, savePlan }: { v: PlanView; fresh: () => PlanView; savePlan: (p: Partial<EventPlan>) => void }) {
  const { toast } = useStore();
  const [name, setName] = useState("");
  const add = () => {
    const n = name.trim();
    if (!n) return;
    savePlan({ suppliers: JSON.stringify([...fresh().suppliers, { id: uid(), role: "", name: n, confirmed: false, show_client: false }]) });
    setName("");
    toast(`${n} נוסף לספקי האירוע. את הטלפון והפירוט ממלאים ב"ספקי האירוע"`);
  };
  return (
    <div className="row" data-testid="cat-manual" style={{ gap: 8, flexWrap: "wrap", margin: "4px 0 12px" }}>
      <input
        className="cell"
        style={{ flex: "1 1 200px", minWidth: 0, height: "var(--ctl-h)" }}
        maxLength={120}
        aria-label="ספק שלא ברשימה"
        placeholder="ספק שלא ברשימה? כותבים שם ולוחצים Enter"
        enterKeyHint="done"
        data-enter-next="off"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !composing(e.nativeEvent)) (e.preventDefault(), e.stopPropagation(), !e.repeat && add());
        }}
      />
      {/* כפתור רגיל (40 / מגע 44), והשדה שלידו באותו גובה (חוק הגבהים: שדה וכפתור בשורה = אותו גובה) */}
      <button type="button" className="btn pri" disabled={!name.trim()} onClick={add}>
        + הוספה לאירוע
      </button>
    </div>
  );
}
