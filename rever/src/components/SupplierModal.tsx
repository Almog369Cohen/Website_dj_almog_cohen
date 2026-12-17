"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { Modal, FieldLabel } from "./ui";
import { instagramHandle, instagramUrl } from "@/lib/catalog";
import { SUPPLIER_CATEGORIES, type CatalogSupplier } from "@/lib/types";

/** קישור לחוזה: רק http/https (לא javascript: וכדומה) */
export const safeUrl = (u?: string) => {
  const t = (u ?? "").trim();
  return /^https?:\/\/\S+$/i.test(t) ? t : undefined;
};

/** "₪8,000" / "8000" → 8000; ריק / לא מספר = undefined */
const money = (v: string) => {
  const n = Number(String(v).replace(/[₪,\s]/g, ""));
  return v.trim() && Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
};

/**
 * עריכת ספק בקטלוג: כרטיס קומפקטי. בראש: שם, מחיר ללקוח, מה השירות כולל, עמוד לרשתות.
 * כל השאר (קטגוריה, אינסטגרם, טלפון, הערות, חוזה כללי, פעיל) תחת "עוד פרטים" מקופל. כל הצוות; מחיר רק למי שרואה מחירים
 */
export function SupplierModal({ s, isNew, canDelete, onClose, onDeleted }: { s: CatalogSupplier; isNew: boolean; canDelete: boolean; onClose(): void; onDeleted?(): void }) {
  const { save, remove, toast, can } = useStore();
  const [f, setF] = useState<CatalogSupplier>(s);
  const [priceTxt, setPriceTxt] = useState(s.price_min != null ? String(s.price_min) : "");
  // ספק חדש בלי קטגוריה: "עוד פרטים" פתוח (הקטגוריה חובה)
  const [more, setMore] = useState(isNew && !s.category);
  const ig = instagramHandle(f.instagram);
  const social = safeUrl(f.social_url);
  const prices = can("prices");
  return (
    <Modal title={isNew ? "ספק חדש" : `עריכה: ${s.name}`} onClose={onClose}>
      <form
        className="sup-modal"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!f.category) {
            setMore(true);
            return toast("צריך לבחור קטגוריה (ב\"עוד פרטים\")");
          }
          if (f.social_url?.trim() && !social) return toast("עמוד לרשתות: קישור שמתחיל ב-https://");
          const pm = prices ? money(priceTxt) : undefined;
          await save("suppliers", {
            ...f,
            name: f.name.trim(),
            instagram: ig,
            social_url: social,
            phone: f.phone?.trim() || undefined,
            notes: f.notes?.trim() || undefined,
            includes: f.includes?.trim() || undefined,
            contract_url: safeUrl(f.contract_url),
            contract_note: f.contract_note?.trim() || undefined,
            ...(prices ? { price_min: pm, price_max: f.price_max != null && pm != null && f.price_max < pm ? undefined : f.price_max } : {}),
          }, isNew ? undefined : s); // עריכה: רק מה ששיניתי בחלון
          toast("הספק נשמר");
          onClose();
        }}
      >
        <div className="form">
          <div className="f">
            <FieldLabel>שם *</FieldLabel>
            <input required maxLength={80} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          {prices && (
            <div className="f">
              <FieldLabel>מחיר ללקוח (₪)</FieldLabel>
              <input inputMode="numeric" dir="ltr" placeholder="למשל 8000" value={priceTxt} onChange={(e) => setPriceTxt(e.target.value)} aria-label="מחיר ללקוח" />
            </div>
          )}
          <div className="f full">
            <FieldLabel>מה השירות כולל (מוצג לזוג; אפשר לשנות לכל אירוע)</FieldLabel>
            <textarea rows={2} maxLength={300} placeholder="למשל: 6 שעות צילום, אלבום, מגנטים" value={f.includes ?? ""} onChange={(e) => setF({ ...f, includes: e.target.value })} />
          </div>
          <div className="f full">
            <FieldLabel>עמוד לרשתות / אתר</FieldLabel>
            <input dir="ltr" type="url" placeholder="https://…" value={f.social_url ?? ""} onChange={(e) => setF({ ...f, social_url: e.target.value })} aria-label="עמוד לרשתות" />
            {f.social_url?.trim() && !social && <small style={{ color: "var(--red)" }}>צריך קישור שמתחיל ב-https://</small>}
          </div>
        </div>
        <details className="sup-more" open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)}>
          <summary>עוד פרטים</summary>
          <div className="form" style={{ marginTop: 8 }}>
            <div className="f">
              <FieldLabel>קטגוריה *</FieldLabel>
              <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="קטגוריה">
                <option value="" disabled>
                  — לבחור קטגוריה
                </option>
                {SUPPLIER_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.icon} {c.label}
                  </option>
                ))}
              </select>
            </div>
            {prices && (
              <div className="f">
                <FieldLabel>מחיר עד (₪, לא חובה)</FieldLabel>
                <input inputMode="numeric" dir="ltr" value={f.price_max != null ? String(f.price_max) : ""} onChange={(e) => setF({ ...f, price_max: money(e.target.value) })} />
              </div>
            )}
            <div className="f">
              <FieldLabel>אינסטגרם (מוצג לזוג)</FieldLabel>
              <input dir="ltr" placeholder="@name או קישור" value={f.instagram ?? ""} onChange={(e) => setF({ ...f, instagram: e.target.value })} />
              {f.instagram && !ig && <small style={{ color: "var(--red)" }}>לא נראה כמו שם משתמש באינסטגרם</small>}
              {ig && (
                <a className="link" style={{ fontSize: 13 }} href={instagramUrl(ig)} target="_blank" rel="noreferrer">
                  instagram.com/{ig}
                </a>
              )}
            </div>
            <div className="f">
              <FieldLabel>טלפון (פנימי)</FieldLabel>
              <input dir="ltr" type="tel" inputMode="tel" autoComplete="tel" value={f.phone ?? ""} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </div>
            <div className="f full">
              <FieldLabel>הערות (פנימי, הזוג לא רואה)</FieldLabel>
              <textarea rows={2} maxLength={500} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            </div>
            <div className="f full">
              <FieldLabel>📄 חוזה כללי (קישור ל-Drive או PDF)</FieldLabel>
              <input dir="ltr" type="url" placeholder="קישור לחוזה: דרייב, דרופבוקס או כל אתר" value={f.contract_url ?? ""} onChange={(e) => setF({ ...f, contract_url: e.target.value })} />
            </div>
            <div className="f">
              <FieldLabel>בתוקף עד</FieldLabel>
              <input type="date" lang="he-IL" value={f.contract_until ?? ""} onChange={(e) => setF({ ...f, contract_until: e.target.value || undefined })} />
            </div>
            <div className="f">
              <FieldLabel>הערת חוזה</FieldLabel>
              <input maxLength={300} placeholder="למשל: 10% הנחה ללקוחות רבר" value={f.contract_note ?? ""} onChange={(e) => setF({ ...f, contract_note: e.target.value })} />
            </div>
            <label className="f full row" style={{ gap: 8 }}>
              <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> פעיל (מופיע בכרטיסי האירוע)
            </label>
          </div>
        </details>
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
                onDeleted?.();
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
