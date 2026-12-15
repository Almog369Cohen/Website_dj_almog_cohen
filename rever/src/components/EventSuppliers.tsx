"use client";
import { composing } from "@/lib/enterSubmit";
import { useEffect, useState } from "react";
import { useAdminMode } from "./AdminMode";
import { CommitInput, IconButton, Seg } from "./ui";
import Link from "next/link";
import { useStore } from "@/lib/store";
import { UNDO_MS, UNDO_MSG, removeWithUndo, restoreAt } from "@/lib/undo";
import { catalogByName, catalogFromEvent, eventSupplierRow, fillFromCatalog, findInCatalog } from "@/lib/catalog";
import { migrateSupplierCosts, moneyItems } from "@/lib/money";
import type { PlanView } from "@/lib/events";
import { nis, uid } from "@/lib/format";
import { waLink } from "@/lib/whatsapp";
import { SUPPLIER_CATEGORIES, type EventPlan, type Lead, type MoneyItem, type Supplier } from "@/lib/types";
import { safeUrl } from "./SupplierModal";
import { T } from "./Labels";
import { SupplierArrival } from "./SupplierArrival";

const VIEW_KEY = "rever-evs-view";
const LIST_ID = "evs-catalog-names";
export const catLabel = (s: { role?: string; category?: string; name: string }) => s.role || SUPPLIER_CATEGORIES.find((c) => c.id === s.category)?.label || s.name;

/**
 * ספקי האירוע (event_plans.suppliers): איש קשר, אישר, מוצג לזוג, כרטיס ספק וחוזה לאירוע.
 * בלי עלות: העלות נמצאת בשורות הכסף (money_items) בלבד, ב"עלויות ספקים" למטה.
 * שורה קצרה לכל ספק (אייקון, שם, מחיר, תגים); לחיצה פותחת את העריכה המלאה (אקורדיון). כל הצוות רואה ועורך.
 */
export function EventSuppliers({ v, fresh, savePlan }: { v: PlanView; fresh: () => PlanView; savePlan: (p: Partial<EventPlan>) => void }) {
  const { db, save, toast, can, lead } = useStore();
  const [open, setOpen] = useState<string | null>(null);
  // אפיון ב20: ברירת המחדל טבלה (כמו לשונית "ספקים" בתיק האירוע). "כרטיסים" נשמר אם נבחר
  const [mode, setMode] = useState<"cards" | "table">("table");
  useEffect(() => {
    try {
      if (localStorage.getItem(VIEW_KEY) === "cards") setMode("cards");
    } catch {
      /* */
    }
  }, []);
  const pickMode = (m: "cards" | "table") => {
    setMode(m);
    try {
      localStorage.setItem(VIEW_KEY, m);
    } catch {
      /* */
    }
  };
  const setAll = (list: Supplier[]) => savePlan({ suppliers: JSON.stringify(list) });
  const delSup = (s: Supplier) => {
    const r = removeWithUndo(fresh().suppliers, (x) => x.id === s.id);
    if (!r.item) return;
    setAll(r.next);
    toast(`${UNDO_MSG}${s.name ? ": " + s.name : ""}`, { ms: UNDO_MS, undo: () => setAll(restoreAt(fresh().suppliers, r.item!, r.index, (a, b) => a.id === b.id)) });
  };
  const set = (id: string, patch: Partial<Supplier>) => setAll(fresh().suppliers.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const confirmed = v.suppliers.filter((s) => s.confirmed).length;
  const catalog = db.suppliers.filter((c) => c.active !== false && !c.merged_into);
  /** שם הספק: בחירה מהקטלוג ממלאת קטגוריה, פירוט, לינק ומחיר ללקוח (רק מה שריק) ומקשרת; שם אחר = רק השם */
  const setName = (s: Supplier, val: string) => {
    const c = catalogByName(val, catalog);
    if (c && c.id !== s.supplier_id) {
      set(s.id, fillFromCatalog({ ...s, name: val }, c, can("prices")));
      toast(`מולא מהקטלוג: ${c.name}`);
    } else if (val !== s.name) set(s.id, { name: val });
  };
  // "+ ספק ידני": טיוטה מקומית בלבד (לא נשמרת, לא נספרת) עד שמוזן שם. יוצאים בלי שם = נעלמת
  const [draft, setDraft] = useState<string | null>(null);
  const commitDraft = (val: string) => {
    const name = val.trim();
    setDraft(null);
    if (!name) return;
    const id = uid();
    const base: Supplier = { id, role: "", name, confirmed: false, show_client: false };
    const c = catalogByName(name, catalog);
    setAll([...fresh().suppliers, c ? { ...base, ...fillFromCatalog(base, c, can("prices")) } : base]);
    if (c) toast(`מולא מהקטלוג: ${c.name}`);
    setOpen(id); // נפתח לעריכה
  };
  const setLink = (s: Supplier, val: string) => {
    const u = safeUrl(val);
    if (val.trim() && !u) return toast("קישור לא תקין (צריך להתחיל ב-https://)");
    if (u !== (s.link || undefined)) set(s.id, { link: u });
  };

  return (
    <div className="card evs">
      <h2>
        <T k="section.event_suppliers" />
        <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
          {v.suppliers.length ? `${confirmed}/${v.suppliers.length} אישרו` : ""}
        </span>
      </h2>
      {/* שם הספק: הצעות מהקטלוג (בחירה ממלאת לבד) */}
      <datalist id={LIST_ID}>
        {catalog.map((c) => (
          <option key={c.id} value={c.name}>
            {SUPPLIER_CATEGORIES.find((x) => x.id === c.category)?.label ?? ""}
          </option>
        ))}
      </datalist>
      {!!v.suppliers.length && <Seg className="evs-mode" label="תצוגת ספקים" value={mode} onChange={pickMode} options={[{ id: "cards", label: "כרטיסים" }, { id: "table", label: "טבלה" }]} />}
      {!v.suppliers.length && <div className="muted" style={{ fontSize: 14 }}>עוד אין ספקים באירוע. "נסגר" בקטלוג למעלה מוסיף ספק, או מוסיפים ידנית.</div>}
      {mode === "table" && !!v.suppliers.length && (
        <div className="evs-tablewrap">
          <table className="evs-table" data-testid="evs-table">
            <thead>
              <tr>
                <th scope="col">סוג שירות</th>
                <th scope="col">שם ספק</th>
                <th scope="col">פירוט</th>
                <th scope="col">לינק לתמונות / אתר</th>
                <th scope="col">וואטסאפ</th>
              </tr>
            </thead>
            <tbody>
              {v.suppliers.map((s) => {
                const r = eventSupplierRow(s, s.name?.trim() ? findInCatalog(s, db.suppliers) : undefined);
                return (
                <tr key={s.id}>
                  <td data-label="סוג שירות">
                    <select className="cell" aria-label={`סוג שירות: ${s.name || "ספק"}`} value={s.category ?? ""} onChange={(e) => set(s.id, { category: e.target.value || undefined, role: SUPPLIER_CATEGORIES.find((x) => x.id === e.target.value)?.label ?? s.role })}>
                      <option value="">{s.role || "—"}</option>
                      {SUPPLIER_CATEGORIES.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.icon} {x.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td data-label="שם ספק">
                    <CommitInput live={`suppliers:${s.id}:name`} className="cell" list={LIST_ID} aria-label={`שם ספק: ${s.name || "ספק"}`} placeholder="שם הספק" value={s.name} onCommit={(val) => setName(s, val)} />
                  </td>
                  <td data-label="פירוט">
                    <CommitInput live={`suppliers:${s.id}:details`} className="cell" maxLength={300} aria-label={`פירוט: ${s.name || "ספק"}`} placeholder={r.detailsHint ? `מהקטלוג: ${r.detailsHint}` : "פירוט"} value={s.details ?? ""} onCommit={(val) => val.trim() !== (s.details ?? "") && set(s.id, { details: val.trim() || undefined })} />
                  </td>
                  <td data-label="לינק לתמונות / אתר">
                    <div className="evs-linkc">
                    <CommitInput live={`suppliers:${s.id}:link`} className="cell" dir="ltr" type="url" aria-label={`לינק: ${s.name || "ספק"}`} placeholder={r.link && !s.link ? r.link.replace(/^https:\/\//, "") : "https://"} value={s.link ?? ""} onCommit={(val) => setLink(s, val)} />
                    {r.link && (
                      <a className="link" href={r.link} target="_blank" rel="noreferrer noopener" aria-label={`פתיחת הלינק של ${s.name || "הספק"}`}>
                        ↗
                      </a>
                    )}
                    </div>
                  </td>
                  <td data-label="וואטסאפ" className="evs-wa">
                    {/* קישור בלבד: פותח שיחה בוואטסאפ, לא שולח כלום */}
                    {r.wa ? (
                      <a className="btn sm" href={r.wa} target="_blank" rel="noreferrer noopener" aria-label={`וואטסאפ: ${s.name || "ספק"}`} data-testid="evs-wa">
                        💬 וואטסאפ
                      </a>
                    ) : (
                      <span className="muted" title="אין טלפון לספק">—</span>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {mode === "cards" && v.suppliers.map((s) => {
        const c = s.name?.trim() ? findInCatalog(s, db.suppliers) : undefined;
        const icon = SUPPLIER_CATEGORIES.find((x) => x.id === s.category)?.icon ?? "🧩";
        // מחיר בשורה: התג ללקוח, ואם אין, המחיר בשורת הכסף של הספק (רק למי שרואה מחירים)
        const l = lead(v.plan.id);
        const mi = can("prices") && l ? moneyItems(l).find((i) => (s.supplier_id && i.supplier_id === s.supplier_id) || (!!s.name && i.supplier === s.name)) : undefined;
        const price = s.client_price || (mi?.price ? nis(Number(mi.price)) : "");
        const isOpen = open === s.id;
        return (
          <div key={s.id} className={"evs-row" + (isOpen ? " open" : "")}>
            {/* ✕ בשורת הכותרת (לא בתוך הכרטיס): כך הקטגוריה מיושרת עם השדות שמתחתיה */}
            <div className="evs-hrow">
            <button type="button" className="evs-head" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.id)}>
              <span className="evs-ic" aria-hidden>
                {icon}
              </span>
              <span className="evs-nm">
                <b>{s.name || "ספק חדש"}</b>
                <small className="muted">{catLabel({ ...s, name: "" }) || ""}</small>
              </span>
              {price && <span className="evs-pr">{price}</span>}
              <span className="evs-chips">
                <span className={"tag " + (s.confirmed ? "t-green" : "t-gray")}>{s.confirmed ? "✓ אישר" : "ממתין"}</span>
                {s.show_client && <span className="tag t-gold">👁 הזוג רואה</span>}
                {s.contract_url && <span className="tag t-gray">📄 חוזה</span>}
              </span>
              <span className="evs-chev" aria-hidden>
                {isOpen ? "▴" : "▾"}
              </span>
            </button>
            {isOpen && (
              <IconButton size="sm" tone="danger" className="evs-x" label={`הסרה מהאירוע: ${s.name || "ספק"}`} onClick={() => delSup(s)} />
            )}
            </div>
            {isOpen && (
          <div className="evs-card">
            <div className="evs-top">
              <select
                className="cell evs-cat"
                aria-label="קטגוריה"
                value={s.category ?? ""}
                onChange={(e) => set(s.id, { category: e.target.value || undefined, role: SUPPLIER_CATEGORIES.find((x) => x.id === e.target.value)?.label ?? s.role })}
              >
                <option value="">{s.role || "קטגוריה"}</option>
                {SUPPLIER_CATEGORIES.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.icon} {x.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="evs-two">
              <CommitInput live={`suppliers:${s.id}:name`} className="cell" list={LIST_ID} aria-label="שם" placeholder="שם הספק (מהקטלוג או חדש)" value={s.name} onCommit={(val) => setName(s, val)} />
              <CommitInput live={`suppliers:${s.id}:phone`} className="cell evs-phone" aria-label="טלפון" placeholder="טלפון" dir="ltr" type="tel" value={s.phone ?? ""} onCommit={(val) => set(s.id, { phone: val })} />
            </div>
            <div className="evs-two">
              <CommitInput live={`suppliers:${s.id}:details`} className="cell" maxLength={300} aria-label={`פירוט: ${s.name}`} placeholder="פירוט (מה סוכם לאירוע)" value={s.details ?? ""} onCommit={(val) => val.trim() !== (s.details ?? "") && set(s.id, { details: val.trim() || undefined })} />
              <CommitInput live={`suppliers:${s.id}:link`} className="cell" dir="ltr" type="url" aria-label={`לינק: ${s.name}`} placeholder="🔗 לינק (https://)" value={s.link ?? ""} onCommit={(val) => setLink(s, val)} />
            </div>
            <div className="evs-sw">
              <label className="evs-l">
                <span className="switch">
                  <input type="checkbox" checked={!!s.confirmed} onChange={(e) => set(s.id, { confirmed: e.target.checked })} />
                  <span />
                </span>
                אישר
              </label>
              <label className="evs-l" title="הספק מוצג בדף הזוג: שם, עמוד לרשתות, מה כולל, שעת הגעה ותג מחיר (אם הוזן), והאם נסגר. בלי טלפון, חוזה או הערות">
                <span className="switch">
                  <input type="checkbox" checked={!!s.show_client} onChange={(e) => set(s.id, { show_client: e.target.checked })} />
                  <span />
                </span>
                הזוג רואה
              </label>
              {s.phone && (
                <a className="btn sm" href={waLink(s.phone, `היי ${s.name}, `)} target="_blank" rel="noreferrer">
                  💬 וואטסאפ
                </a>
              )}
              {s.name?.trim() &&
                (c ? (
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
                      set(s.id, { supplier_id: n.id, category: n.category });
                      toast(`${n.name} נוסף לקטלוג`);
                    }}
                  >
                    + לקטלוג
                  </button>
                ))}
            </div>
            {s.show_client && (
              <div className="evs-two" title="מה שהזוג רואה על הספק הזה">
                <CommitInput live={`suppliers:${s.id}:client_price`} className="cell" aria-label={`מחיר ללקוח (תג): ${s.name}`} maxLength={40} placeholder="🏷️ מחיר ללקוח (תג, למשל ₪8,000)" value={s.client_price ?? ""} onCommit={(val) => val.trim() !== (s.client_price ?? "") && set(s.id, { client_price: val.trim() || undefined })} />
                <CommitInput live={`suppliers:${s.id}:includes`} className="cell" aria-label={`מה השירות כולל: ${s.name}`} maxLength={300} placeholder={c?.includes ? `כולל (מהקטלוג): ${c.includes}` : "מה השירות כולל"} value={s.includes ?? ""} onCommit={(val) => val.trim() !== (s.includes ?? "") && set(s.id, { includes: val.trim() || undefined })} />
              </div>
            )}
            <SupplierArrival s={s} set={set} onBad={toast} />
            <div className="evs-two">
              <CommitInput
                live={`suppliers:${s.id}:contract_url`}
                className="cell"
                dir="ltr"
                type="url"
                aria-label={`חוזה לאירוע: ${s.name}`}
                placeholder="📄 קישור לחוזה לאירוע"
                value={s.contract_url ?? ""}
                onCommit={(val) => {
                  const u = safeUrl(val);
                  if (val.trim() && !u) return toast("קישור לא תקין (צריך להתחיל ב-https://)");
                  if (u !== (s.contract_url || undefined)) set(s.id, { contract_url: u });
                }}
              />
              <CommitInput live={`suppliers:${s.id}:contract_note`} className="cell" aria-label={`הערת חוזה: ${s.name}`} maxLength={300} placeholder="הערה לחוזה" value={s.contract_note ?? ""} onCommit={(val) => val.trim() !== (s.contract_note ?? "") && set(s.id, { contract_note: val.trim() || undefined })} />
            </div>
            {s.contract_url && (
              <a className="link" href={s.contract_url} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>
                פתיחת החוזה
              </a>
            )}
          </div>
            )}
          </div>
        );
      })}
      {draft !== null ? (
        // טיוטה מקומית: יציאה מהשורה (לא לכפתור שבתוכה) = נשמרת אם יש שם, אחרת נעלמת
        <div className="evs-draft" data-testid="evs-draft" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && commitDraft(draft)}>
          <input
            className="cell"
            autoFocus
            list={LIST_ID}
            maxLength={120}
            aria-label="שם הספק החדש"
            placeholder="שם הספק (מהקטלוג או חדש), Enter לשמירה"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !composing(e.nativeEvent)) (e.preventDefault(), !e.repeat && commitDraft(draft));
              if (e.key === "Escape") setDraft(null);
            }}
          />
          <IconButton size="sm" label="ביטול הספק החדש" onMouseDown={(e) => e.preventDefault()} onClick={() => setDraft(null)}>
            ✕
          </IconButton>
        </div>
      ) : (
        <button className="btn sm" style={{ marginTop: 8 }} title="ספק שלא נמצא בקטלוג: מקלידים שם, טלפון ופירוט. אחר כך אפשר להוסיף אותו לקטלוג" onClick={() => setDraft("")}>
          ➕ הוספת ספק חדש (לא מהקטלוג)
        </button>
      )}
    </div>
  );
}

/**
 * עלויות ספקים: מבוסס על שורות הכסף של הלקוח (money_items), מקור העלות היחיד.
 * מחירים: מי שרואה מחירים. עלות ומה שולם לספק: רק כספים. סימון תשלום לספק: בלשונית "כספים".
 */
export function SupplierCosts({ l, v, fresh, savePlan, onOpenMoney }: { l: Lead; v: PlanView; fresh: () => PlanView; savePlan: (p: Partial<EventPlan>) => void | Promise<void>; onOpenMoney(): void }) {
  const { updateLead, toast } = useStore();
  const finance = useAdminMode().on; // עלות ושולם לספק: רק במצב מנהל
  const items = moneyItems(l);
  const setItem = (id: string, patch: Partial<MoneyItem>) => updateLead(l, { money_items: JSON.stringify(items.map((i) => (i.id === id ? { ...i, ...patch } : i))) });
  const pending = finance ? migrateSupplierCosts(l, v.plan.suppliers, catLabel) : null;
  const cost = items.reduce((s, i) => s + (Number(i.cost) || 0), 0);
  const unpaid = items.filter((i) => Number(i.cost) > 0 && !i.cost_paid).reduce((s, i) => s + (Number(i.cost) || 0), 0);

  return (
    <div className="card sc">
      <h2>
        <T k="section.supplier_costs" />
        <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
          {finance && cost ? `עלות ${nis(cost)}${unpaid ? ` · לשלם ${nis(unpaid)}` : ""}` : ""}
        </span>
      </h2>
      {pending && (
        <div className="banner" role="status" style={{ marginBottom: 10 }}>
          יש עלויות שהוזנו בטבלת הספקים הישנה. מעבירים אותן לכאן (מקור אחד, בלי כפילות):
          <button
            className="btn sm pri"
            style={{ marginInlineStart: 8 }}
            onClick={async () => {
              const r = migrateSupplierCosts(l, fresh().plan.suppliers, catLabel);
              if (!r) return;
              await updateLead(l, { money_items: r.money_items });
              await savePlan({ suppliers: r.suppliers });
              toast(`הועברו ${r.moved} עלויות${r.kept ? ` · ${r.kept} כבר היו בשורת הכסף ולא נכפלו` : ""}`);
            }}
          >
            העברה
          </button>
        </div>
      )}
      {!items.length && <div className="muted" style={{ fontSize: 14 }}>עוד אין שורות כסף. "נסגר" בקטלוג (מנהל) או לשונית "כספים" מוסיפים.</div>}
      {items.map((i) => (
        <div key={i.id} className="sc-row">
          <div className="sc-name">
            <b>{i.supplier || i.service}</b>
            {i.supplier && <small className="muted"> · {i.service}</small>}
          </div>
          <label className="sc-f">
            <small>מחיר ללקוח</small>
            <CommitInput live={`money:${i.id}:price`} className="cell" type="number" inputMode="numeric" value={i.price ? String(i.price) : ""} onCommit={(val) => (Number(val) || 0) !== (Number(i.price) || 0) && setItem(i.id, { price: Number(val) || 0 })} />
          </label>
          {finance && (
            <label className="sc-f">
              <small>עלות</small>
              <CommitInput live={`money:${i.id}:cost`} className="cell" type="number" inputMode="numeric" value={i.cost ? String(i.cost) : ""} onCommit={(val) => (Number(val) || undefined) !== (i.cost || undefined) && setItem(i.id, { cost: Number(val) || undefined })} />
            </label>
          )}
          {finance && Number(i.cost) > 0 && (
            <span className={"tag " + (i.cost_paid ? "t-green" : "t-gray")}>{i.cost_paid ? `שולם ${nis(i.cost_paid.amount)}` : "לא שולם"}</span>
          )}
        </div>
      ))}
      {finance && (
        <button className="link" style={{ marginTop: 8 }} onClick={onOpenMoney}>
          סימון תשלום לספק, ושורה חדשה: בלשונית "כספים" ←
        </button>
      )}
    </div>
  );
}
