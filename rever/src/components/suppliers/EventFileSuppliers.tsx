"use client";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { Fold } from "@/components/Fold";
import { uid } from "@/lib/format";
import { backfillSupplierId, catalogTypes, cleanSupplier, orphanEventSuppliers, typeOf, type OrphanGroup } from "@/lib/suppliersCatalog";
import type { CatalogSupplier } from "@/lib/types";

/**
 * "N ספקים מתיקי האירוע שעוד לא בקטלוג": ספקים ברשימות הספקים של האירועים (בלי supplier_id ובלי ספק תואם בקטלוג),
 * מקובצים לפי שם. הוספה לקטלוג (לכל שורה, או כל המסומנים) מחברת גם את השורות באירועים (supplier_id), באותה שמירה של כרטיס האירוע.
 * ספק שהשם שלו כבר בקטלוג (בסוג אחר): "חיבור" בלבד, בלי ליצור כפול.
 * (בהמשך: אותו פאנל יקבל גם את מה שייבוא תיקי האירוע בשרת מוצא; כרגע מ-event_plans.suppliers)
 */
export function EventFileSuppliers() {
  const { db, save, toast } = useStore();
  const groups = useMemo(() => orphanEventSuppliers(db), [db]);
  const [cat, setCat] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  if (!groups.length) return null;

  // באצווה: כמה ספקים יכולים להיות באותו אירוע. ממשיכים מהגרסה ששמרנו (לא מזו שנטענה לפני הלחיצה)
  const run = async (list: OrphanGroup[]) => {
    if (busy || !list.length) return;
    setBusy(true);
    const cur = new Map(db.event_plans.map((p) => [p.id, p]));
    const link = async (g: OrphanGroup, s: Pick<CatalogSupplier, "id" | "category">) => {
      for (const ch of backfillSupplierId([...cur.values()], g.refs, s)) {
        const plan = cur.get(ch.id)!;
        const next = { ...plan, suppliers: ch.suppliers, updated_at: new Date().toISOString() };
        await save("event_plans", next, plan);
        cur.set(ch.id, next);
      }
    };
    try {
      for (const g of list) {
        if (g.match) await link(g, g.match);
        else {
          const s = cleanSupplier({ id: "sp_" + uid(), category: cat[g.key] ?? g.category, name: g.name, phone: g.phone, active: true });
          await save("suppliers", s);
          await link(g, s);
        }
      }
      toast(list.length === 1 ? `${list[0].name} ${list[0].match ? "חובר לקטלוג" : "נוסף לקטלוג"}` : `${list.length} ספקים נוספו / חוברו לקטלוג`);
      setChecked(new Set());
    } finally {
      setBusy(false);
    }
  };
  const allOn = checked.size === groups.length;
  return (
    <Fold id="event-file-suppliers" title={<>📂 {groups.length} ספקים מתיקי האירוע שעוד לא בקטלוג</>} summary="להוסיף בלחיצה">
      <div className="efs" data-testid="event-file-suppliers">
        <label className="row efs-all">
          <span className="chk-hit">
            <input type="checkbox" checked={allOn} onChange={(e) => setChecked(e.target.checked ? new Set(groups.map((g) => g.key)) : new Set())} />
          </span>
          לסמן הכל
        </label>
        {groups.map((g) => (
          <div key={g.key} className="efs-row" data-orphan={g.name}>
            <label className="chk-hit efs-chk">
            <input
              type="checkbox"
              aria-label={`לסמן: ${g.name}`}
              checked={checked.has(g.key)}
              onChange={(e) => setChecked((c) => {
                const n = new Set(c);
                if (e.target.checked) n.add(g.key);
                else n.delete(g.key);
                return n;
              })}
            />
            </label>
            <span className="efs-nm">
              <b>{g.name}</b>
              <small className="muted">
                הופיע ב-{g.events} {g.events === 1 ? "אירוע" : "אירועים"}
                {g.phone ? <> · <span dir="ltr">{g.phone}</span></> : null}
              </small>
            </span>
            {g.match ? (
              <span className="muted efs-match">כבר בקטלוג כ{typeOf(g.match.category).label}</span>
            ) : (
              <select aria-label={`סוג: ${g.name}`} value={cat[g.key] ?? g.category} onChange={(e) => setCat({ ...cat, [g.key]: e.target.value })}>
                {catalogTypes().map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.icon} {c.label}
                  </option>
                ))}
              </select>
            )}
            <button className="btn sm" disabled={busy} onClick={() => run([g])}>
              {g.match ? `🔗 חיבור ל${g.match.name}` : "+ לקטלוג"}
            </button>
          </div>
        ))}
        <div className="row efs-foot">
          <button className="btn pri" disabled={busy || !checked.size} onClick={() => run(groups.filter((g) => checked.has(g.key)))}>
            הוספת המסומנים ({checked.size})
          </button>
          <small className="muted">השורות באירועים מתחברות לספק בקטלוג (בלי לשנות את מה שהזוג רואה)</small>
        </div>
      </div>
    </Fold>
  );
}
