"use client";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { FEE_TYPES, enteredExpected, expectedChoice, feeOf, toExpected } from "@/lib/money";
import { nis } from "@/lib/format";
import { AdminModeButton, useAdminMode } from "./AdminMode";

/** הבחירה של שכר הפקה (סוג, ערך, מע"מ): בחלון "אירוע נסגר" ובכרטיס */
export function FeeFields({ value, onChange, price, vat, label = "שכר ההפקה" }: { value: Pick<Lead, "fee_type" | "fee_value" | "fee_vat">; onChange(v: Pick<Lead, "fee_type" | "fee_value" | "fee_vat">): void; price?: number; vat: number; label?: string }) {
  const r = feeOf(value, price, vat);
  return (
    <div className="fee-fields">
      <div className="seg" role="radiogroup" aria-label={`סוג ${label}`}>
        {(Object.keys(FEE_TYPES) as NonNullable<Lead["fee_type"]>[]).map((k) => (
          <button type="button" key={k} role="radio" aria-checked={value.fee_type === k} className={value.fee_type === k ? "on" : ""} onClick={() => onChange({ ...value, fee_type: k })}>
            {FEE_TYPES[k]}
          </button>
        ))}
      </div>
      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <input
          type="number"
          inputMode="decimal"
          aria-label={value.fee_type === "fixed" ? `סכום ${label}` : `אחוז ${label}`}
          placeholder={value.fee_type === "fixed" ? "סכום ₪" : "אחוז %"}
          value={value.fee_value ?? ""}
          onChange={(e) => onChange({ ...value, fee_value: e.target.value === "" ? undefined : Number(e.target.value) })}
          style={{ width: 130 }}
        />
        <div className="seg" role="radiogroup" aria-label={`מע"מ ${label}`}>
          <button type="button" role="radio" aria-checked={value.fee_vat !== "excl"} className={value.fee_vat !== "excl" ? "on" : ""} onClick={() => onChange({ ...value, fee_vat: "incl" })}>
            כולל מע&quot;מ
          </button>
          <button type="button" role="radio" aria-checked={value.fee_vat === "excl"} className={value.fee_vat === "excl" ? "on" : ""} onClick={() => onChange({ ...value, fee_vat: "excl" })}>
            לפני מע&quot;מ
          </button>
        </div>
      </div>
      {r && (
        <div className="muted" style={{ fontSize: 13.5, marginTop: 6 }}>
          = <b>{nis(r.amount)}</b> {value.fee_vat === "excl" ? "לפני מע״מ" : `(${nis(r.beforeVat)} לפני מע״מ)`}
          {r.onTop ? " · בנוסף לעסקה" : ""}
        </div>
      )}
    </div>
  );
}

/** בכרטיס הליד: שכר הפקה צפוי (שלוש אפשרויות) ושנסגר. רק במצב מנהל (בלי: כפתור לפתיחה) */
export function ProductionFee({ l }: { l: Lead }) {
  const { updateLead, settings } = useStore();
  const am = useAdminMode();
  const vat = Number(settings.vat_rate) || 18;
  if (!am.allowed) return null;
  return (
    <div className={"fee-card" + (am.on ? " am-frame" : "")} style={{ marginTop: 16 }}>
      <h2 className="row" style={{ justifyContent: "space-between" }}>
        💼 שכר הפקה
        <AdminModeButton />
      </h2>
      {!am.on ? (
        <p className="muted" style={{ fontSize: 13.5 }}>שכר ההפקה (צפוי ושנסגר) מוצג רק במצב מנהל.</p>
      ) : (
        <>
          <div style={{ padding: "4px 0 10px" }}>
            <div className="muted" style={{ fontSize: 14, marginBottom: 6 }}>שכר הפקה צפוי {l.price ? "" : "(אין סכום מוערך: % יחושב כשיוזן)"}</div>
            <FeeFields label="שכר ההפקה הצפוי" value={expectedChoice(l)} price={l.price} vat={vat} onChange={(v) => updateLead(l, toExpected(v))} />
            {!l.fee_type && !enteredExpected(l) && (
              <div className="muted" data-testid="fee-not-entered" style={{ fontSize: 13, marginTop: 6 }}>
                ⚠️ עוד לא הוזן (מוצעת ברירת מחדל). עד שבוחרים, במאזן ובכספים האירוע מסומן &quot;חסר שכר הפקה&quot; ולא נספר כהכנסה.
              </div>
            )}
          </div>
          {(l.status === "won" || l.fee_type) && (
            <div style={{ padding: "10px 0" }}>
              <div className="muted" style={{ fontSize: 14, marginBottom: 6 }}>שכר הפקה שנסגר</div>
              <FeeFields value={l} price={l.price} vat={vat} onChange={(v) => updateLead(l, v)} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
