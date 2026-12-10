"use client";
import { useStore } from "@/lib/store";
import { planOf } from "@/lib/events";
import { moneyItems } from "@/lib/money";
import { moneyItemFromSupplier, suppliersMissingMoney } from "@/lib/supplierMoney";
import { nis, uid } from "@/lib/format";
import type { Lead } from "@/lib/types";

/** בלשונית הכספים: ספק אירוע עם מחיר ללקוח ובלי שורת כסף → "הוסף לכספים" (מקור אחד: המחיר של ספק האירוע) */
export function SupplierMoneyHint({ l }: { l: Lead }) {
  const { db, updateLead, toast, can } = useStore();
  if (!can("prices")) return null;
  const items = moneyItems(l);
  const missing = suppliersMissingMoney(planOf(db, l).suppliers, items);
  if (!missing.length) return null;
  return (
    <div className="banner" role="status" data-testid="supplier-money-hint" style={{ marginBottom: 10 }}>
      ספקים עם מחיר ללקוח בלי שורה בטבלת הכספים:
      {missing.map(({ s, price }) => (
        <span key={s.id} className="row" style={{ gap: 6, display: "inline-flex", marginInlineStart: 8 }}>
          <b>{s.name}</b> {nis(price)}
          <button
            className="btn sm"
            onClick={async () => {
              const cur = moneyItems(l);
              const next = [...cur, moneyItemFromSupplier(s, price, uid())];
              const ok = await updateLead(l, { money_items: JSON.stringify(next), price: next.reduce((t, i) => t + (Number(i.price) || 0), 0) });
              if (ok !== false) toast(`${s.name} נוסף לטבלת הכספים`, { undo: () => void updateLead({ ...l, money_items: JSON.stringify(next) }, { money_items: cur.length ? JSON.stringify(cur) : undefined, price: l.price }) });
            }}
          >
            הוסף לכספים
          </button>
        </span>
      ))}
    </div>
  );
}
