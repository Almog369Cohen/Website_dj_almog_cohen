"use client";
import { useStore } from "@/lib/store";
import type { EventPlan } from "@/lib/types";
import { DEFAULT_SUPPLIER_LAYOUT, SUPPLIER_LAYOUTS, isSupplierLayout, resolveLayout, type SupplierLayout } from "@/lib/supplierView";
import "./supplierLayout.css";

/** תמונה קטנה של כל תצוגה (בלי נתונים אמיתיים) */
function Mini({ id }: { id: SupplierLayout }) {
  const dot = (k: number, ok?: boolean) => <i key={k} className={ok ? "ok" : ""} />;
  if (id === "cards")
    return (
      <div className="slm slm-cards" aria-hidden="true">
        {[1, 1, 0, 0].map((ok, k) => (
          <span key={k}>
            <em />
            <b />
            {dot(k, !!ok)}
          </span>
        ))}
      </div>
    );
  if (id === "list")
    return (
      <div className="slm slm-list" aria-hidden="true">
        {[1, 0, 1, 0].map((ok, k) => (
          <span key={k}>
            <em />
            <b />
            {dot(k, !!ok)}
          </span>
        ))}
      </div>
    );
  if (id === "timeline")
    return (
      <div className="slm slm-tl" aria-hidden="true">
        {["14:00", "16:30", "18:00", "19:00"].map((t) => (
          <span key={t}>
            <small>{t}</small>
            <b />
          </span>
        ))}
      </div>
    );
  return (
    <div className="slm slm-dom" aria-hidden="true">
      {[100, 50, 0].map((w, k) => (
        <span key={k}>
          <b />
          <u>
            <s style={{ width: `${w}%` }} />
          </u>
        </span>
      ))}
    </div>
  );
}

function Thumbs({ value, disabled, onPick, name }: { value: SupplierLayout; disabled?: boolean; onPick(id: SupplierLayout): void; name: string }) {
  return (
    <div className="slp" role="radiogroup" aria-label="תצוגת ספקים לזוג">
      {SUPPLIER_LAYOUTS.map((l) => (
        <label key={l.id} className={`slp-opt${value === l.id ? " on" : ""}${disabled ? " off" : ""}`} title={l.hint}>
          <input type="radio" name={name} checked={value === l.id} disabled={disabled} onChange={() => onPick(l.id)} />
          <Mini id={l.id} />
          <b>{l.label}</b>
          <small>{l.hint}</small>
        </label>
      ))}
    </div>
  );
}

/** בכרטיס האירוע ← קישור ללקוח: איך הזוג רואה את הספקים. רק מנהל (גל / ליאל) משנה; השרת דוחה שינוי של עובד אחר */
export function SupplierLayoutPicker({ plan, savePlan, onSaved }: { plan: EventPlan; savePlan: (p: Partial<EventPlan>) => void | Promise<void>; onSaved?: () => void }) {
  const { me, settings, db } = useStore();
  const admin = me?.role === "admin";
  const def = resolveLayout(undefined, (db.settings[0] ?? settings)?.supplier_layout);
  const value = resolveLayout(plan.supplier_layout, def);
  const own = isSupplierLayout(plan.supplier_layout);
  const set = async (p: Partial<EventPlan>) => {
    await savePlan(p);
    onSaved?.();
  };
  return (
    <div className="slp-wrap">
      <h2 style={{ marginTop: 18 }}>🤝 תצוגת הספקים לזוג</h2>
      <Thumbs name={`slp-${plan.id}`} value={value} disabled={!admin} onPick={(id) => set({ supplier_layout: id })} />
      <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
        {own ? (
          <>
            נבחר לאירוע הזה.{" "}
            {admin && (
              <button className="link" onClick={() => set({ supplier_layout: "" })}>
                חזרה לברירת המחדל ({SUPPLIER_LAYOUTS.find((l) => l.id === def)?.label})
              </button>
            )}
          </>
        ) : (
          <>ברירת המחדל מההגדרות.</>
        )}{" "}
        {!admin && "רק מנהלים משנים את התצוגה."} הזוג רואה רק ספקים שמסומנים "הזוג רואה", בלי עלויות והערות.
      </div>
    </div>
  );
}

/** בהגדרות (מנהלים): ברירת המחדל לכל אירוע שלא נבחרה לו תצוגה */
export function SupplierLayoutDefault() {
  const { db, settings, save, toast } = useStore();
  const row = db.settings[0] ?? settings;
  const value = resolveLayout(undefined, row?.supplier_layout);
  return (
    <div className="card">
      <h2>🤝 תצוגת ספקים לזוג – ברירת מחדל</h2>
      <div className="muted" style={{ fontSize: 13.5, marginBottom: 10 }}>
        איך הזוג רואה את הספקים בדף שלו, בכל אירוע שלא נבחרה לו תצוגה אחרת (בכרטיס האירוע ← קישור ללקוח). בלי בחירה: {SUPPLIER_LAYOUTS.find((l) => l.id === DEFAULT_SUPPLIER_LAYOUT)?.label}.
      </div>
      <Thumbs
        name="slp-default"
        value={value}
        onPick={async (id) => {
          await save("settings", { ...row, supplier_layout: id }, row);
          toast("ברירת המחדל לתצוגת הספקים נשמרה");
        }}
      />
    </div>
  );
}
