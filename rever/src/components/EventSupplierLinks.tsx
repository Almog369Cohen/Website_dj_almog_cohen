"use client";
import Link from "next/link";
import { useStore } from "@/lib/store";
import { catalogFromEvent, findInCatalog } from "@/lib/catalog";
import type { PlanView } from "@/lib/events";
import type { EventPlan, Supplier } from "@/lib/types";
import { safeUrl } from "./SupplierModal";

/**
 * מתחת לטבלת הספקים של האירוע: מעבר לכרטיס הספק (או "הוספה לקטלוג" לספק שנוסף ידנית),
 * וחוזה לאירוע הזה (קישור + הערה). כל הצוות רואה ועורך; הזוג לא מקבל חוזים.
 */
export function EventSupplierLinks({ v, fresh, savePlan }: { v: PlanView; fresh: () => PlanView; savePlan: (p: Partial<EventPlan>) => void }) {
  const { db, save, toast } = useStore();
  const list = v.suppliers.filter((s) => s.name?.trim());
  if (!list.length) return null;
  const setRow = (id: string, patch: Partial<Supplier>) => savePlan({ suppliers: JSON.stringify(fresh().suppliers.map((x) => (x.id === id ? { ...x, ...patch } : x))) });

  return (
    <div className="card ev-links">
      <h2>
        🔗 כרטיסי ספק וחוזים
      </h2>
      {list.map((s) => {
        const c = findInCatalog(s, db.suppliers);
        return (
          <div key={s.id} className="evl-row">
            <div className="evl-name">
              <b>{s.name}</b> <small className="muted">{s.role}</small>
            </div>
            {c ? (
              <Link className="btn sm" href={`/suppliers/view?id=${encodeURIComponent(c.id)}`}>
                כרטיס ספק
              </Link>
            ) : (
              <button
                className="btn sm"
                title="הספק נוסף רק לאירוע הזה. הוספה לקטלוג תחבר אותו לכרטיס ולהיסטוריה"
                onClick={async () => {
                  const n = catalogFromEvent(s);
                  await save("suppliers", n);
                  setRow(s.id, { supplier_id: n.id, category: n.category });
                  toast(`${n.name} נוסף לקטלוג`);
                }}
              >
                + לקטלוג
              </button>
            )}
            <div className="evl-contract">
              <input
                dir="ltr"
                type="url"
                aria-label={`חוזה לאירוע: ${s.name}`}
                placeholder="📄 קישור לחוזה לאירוע (Drive / PDF)"
                defaultValue={s.contract_url ?? ""}
                onBlur={(e) => {
                  const u = safeUrl(e.target.value);
                  if (e.target.value.trim() && !u) return toast("קישור לא תקין (צריך להתחיל ב-https://)");
                  if (u !== (s.contract_url || undefined)) setRow(s.id, { contract_url: u });
                }}
              />
              {s.contract_url && (
                <a className="link" href={s.contract_url} target="_blank" rel="noreferrer">
                  פתיחה
                </a>
              )}
              <input aria-label={`הערת חוזה: ${s.name}`} maxLength={300} placeholder="הערה לחוזה" defaultValue={s.contract_note ?? ""} onBlur={(e) => e.target.value.trim() !== (s.contract_note ?? "") && setRow(s.id, { contract_note: e.target.value.trim() || undefined })} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
