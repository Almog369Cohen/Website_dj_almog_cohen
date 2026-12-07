"use client";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { DEFAULT_REVER_PCT, FEE_TYPES, closedFee, expectedFee } from "@/lib/money";
import { nis } from "@/lib/format";
import { AdminModeButton, useAdminMode } from "./AdminMode";
import { CommitInput } from "./ui";

/** הבחירה של שכר הפקה (סוג, ערך, מע"מ): בחלון "אירוע נסגר" ובכרטיס */
export function FeeFields({ value, onChange, price, vat }: { value: Pick<Lead, "fee_type" | "fee_value" | "fee_vat">; onChange(v: Pick<Lead, "fee_type" | "fee_value" | "fee_vat">): void; price?: number; vat: number }) {
  const r = closedFee({ ...value, price }, vat);
  return (
    <div className="fee-fields">
      <div className="seg" role="radiogroup" aria-label="סוג שכר ההפקה">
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
          aria-label={value.fee_type === "fixed" ? "סכום שכר ההפקה" : "אחוז שכר ההפקה"}
          placeholder={value.fee_type === "fixed" ? "סכום ₪" : "אחוז %"}
          value={value.fee_value ?? ""}
          onChange={(e) => onChange({ ...value, fee_value: e.target.value === "" ? undefined : Number(e.target.value) })}
          style={{ width: 130 }}
        />
        <div className="seg" role="radiogroup" aria-label='מע"מ'>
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

/** בכרטיס הליד: אחוז רבר, שכר הפקה צפוי וסגור. רק במצב מנהל (בלי: כפתור לפתיחה) */
export function ProductionFee({ l }: { l: Lead }) {
  const { updateLead, settings } = useStore();
  const am = useAdminMode();
  if (!am.allowed) return null;
  return (
    <div className={"fee-card" + (am.on ? " am-frame" : "")} style={{ marginTop: 16 }}>
      <h2 className="row" style={{ justifyContent: "space-between" }}>
        💼 שכר הפקה
        <AdminModeButton />
      </h2>
      {!am.on ? (
        <p className="muted" style={{ fontSize: 13.5 }}>אחוז רבר ושכר ההפקה מוצגים רק במצב מנהל.</p>
      ) : (
        <>
          <div className="field">
            <span>אחוז רבר</span>
            <span className="row" style={{ gap: 4 }}>
              <CommitInput live={`lead:${l.id}:rever_pct`} type="number" inputMode="decimal" style={{ width: 70 }} value={String(l.rever_pct ?? DEFAULT_REVER_PCT)} onCommit={(v) => updateLead(l, { rever_pct: v === "" ? undefined : Number(v) })} aria-label="אחוז רבר" />%
            </span>
          </div>
          <div className="field">
            <span>שכר הפקה צפוי</span>
            <b>{l.price ? nis(expectedFee(l)) : "— (אין סכום מוערך)"}</b>
          </div>
          <div style={{ padding: "10px 0" }}>
            <div className="muted" style={{ fontSize: 14, marginBottom: 6 }}>שכר הפקה שנסגר</div>
            <FeeFields value={l} price={l.price} vat={Number(settings.vat_rate) || 18} onChange={(v) => updateLead(l, v)} />
          </div>
        </>
      )}
    </div>
  );
}
