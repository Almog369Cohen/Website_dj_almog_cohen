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

/** עריכת ספק בקטלוג, כולל החוזה הכללי (קישור, תוקף, הערה). כל הצוות */
export function SupplierModal({ s, isNew, canDelete, onClose, onDeleted }: { s: CatalogSupplier; isNew: boolean; canDelete: boolean; onClose(): void; onDeleted?(): void }) {
  const { save, remove, toast } = useStore();
  const [f, setF] = useState<CatalogSupplier>(s);
  const ig = instagramHandle(f.instagram);
  return (
    <Modal title={isNew ? "ספק חדש" : `עריכה: ${s.name}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await save("suppliers", {
            ...f,
            name: f.name.trim(),
            instagram: ig,
            phone: f.phone?.trim() || undefined,
            notes: f.notes?.trim() || undefined,
            includes: f.includes?.trim() || undefined,
            contract_url: safeUrl(f.contract_url),
            contract_note: f.contract_note?.trim() || undefined,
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
          <div className="f">
            <FieldLabel>קטגוריה *</FieldLabel>
            <select required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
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
            <FieldLabel>מה השירות כולל (מוצג לזוג; אפשר לשנות לכל אירוע)</FieldLabel>
            <textarea rows={2} maxLength={300} placeholder="למשל: 6 שעות צילום, אלבום, מגנטים" value={f.includes ?? ""} onChange={(e) => setF({ ...f, includes: e.target.value })} />
          </div>
          <div className="f full">
            <FieldLabel>הערות (פנימי, הזוג לא רואה)</FieldLabel>
            <textarea rows={2} maxLength={500} value={f.notes ?? ""} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </div>
          <>
            <div className="f full">
              <FieldLabel>📄 חוזה כללי (קישור ל-Drive או PDF)</FieldLabel>
              <input dir="ltr" type="url" placeholder="https://drive.google.com/…" value={f.contract_url ?? ""} onChange={(e) => setF({ ...f, contract_url: e.target.value })} />
            </div>
            <div className="f">
              <FieldLabel>בתוקף עד</FieldLabel>
              <input type="date" value={f.contract_until ?? ""} onChange={(e) => setF({ ...f, contract_until: e.target.value || undefined })} />
            </div>
            <div className="f">
              <FieldLabel>הערת חוזה</FieldLabel>
              <input maxLength={300} placeholder="למשל: 10% הנחה ללקוחות רבר" value={f.contract_note ?? ""} onChange={(e) => setF({ ...f, contract_note: e.target.value })} />
            </div>
          </>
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

