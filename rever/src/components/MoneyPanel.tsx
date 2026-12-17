"use client";
import { suggestPlan } from "@/lib/paymentPlan";
import { Fold } from "./Fold";
import { askConfirm } from "@/lib/confirm";
import { CommitArea, CommitInput, FieldLabel, IconButton } from "./ui";
import { useCardLabels } from "./cardTable";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MONEY_ORDER_DEFAULT, MONEY_VIEW_DEFAULT, moneyColsFor, moneyViewKey, moveMoneyCol, sanitizeMoneyView, type MoneyCol, type MoneyOrd, type MoneyView } from "@/lib/moneyView";
import { useDragOrder } from "./useDragOrder";
import { moveTo } from "@/lib/boardOrder";
import { UNDO_MS, UNDO_MSG, restoreAt } from "@/lib/undo";
import { useAdminMode } from "./AdminMode";
import { useStore } from "@/lib/store";
import { Modal } from "@/components/ui";
import { SupplierMoneyHint } from "./SupplierMoneyHint";
import { FEE_ITEM_LABEL, FEE_SOURCE_LABEL, VAT_NOTE, feeItem, moneyItems, moneyOf, moneyPlan, planRevealsHidden, reverIncomeOf, todayIL } from "@/lib/money";
import { nis, shortDate, uid } from "@/lib/format";
import { PAY_METHODS, type Lead, type MoneyItem, type MoneyPaid, type MoneyPay, type PayMethod } from "@/lib/types";

/**
 * הכסף של לקוח אחד: הסכומים שרבר מציגים לו + תוכנית תשלומים עם רישום "מה שולם, מתי, כמה ואיך".
 * רישום בלבד (בלי סליקה ובלי הנהלת חשבונות). מסך "כספים" מסכם את כל הכרטיסים.
 */
/** compact: רק טבלת השורות (עם "ללקוח" / "להראות ללקוח"), בלי הכרטיסים, ההתראות ותוכנית התשלומים. ל"מה הלקוח רואה" */
export function MoneyPanel({ l, compact = false }: { l: Lead; compact?: boolean }) {
  const { updateLead, log, can, toast, db, me } = useStore();
  const vat = Number(db.settings[0]?.vat_rate) || 18;
  const m = moneyOf(l, undefined, vat);
  // השורות שעורכים (שורת שכר ההפקה מחושבת מהליד, לא נשמרת בשורות)
  const own = moneyItems(l);
  // מסמכים ששויכו לשורה (אסמכתא / שירות…): רק הצוות, הזוג לא מקבל קבצים
  const docsOf = (id: string, t: "m" | "p" = "m") => db.files.filter((f) => f.lead_id === l.id && (f.links ?? "").split(",").includes(`${t}:${id}`)).length;
  const fee = feeItem(l, vat);
  const cards = useCardLabels<HTMLDivElement>();
  const [paying, setPaying] = useState<MoneyPay | null>(null);
  const [payingCost, setPayingCost] = useState<MoneyItem | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null); // טלפון: שורה = שורת סיכום אחת, נגיעה פותחת את כל השדות
  const [adminRow, setAdminRow] = useState<string | null>(null); // מצב מנהל: עלות / שולם לספק / רווח בשורה מקופלת מתחת לשורה (בלי עמודות נוספות)
  const totalCost = own.reduce((s, i) => s + (Number(i.cost) || 0), 0);
  const today = todayIL();
  const canMark = can("prices"); // מקדמה, נותר, מועד, שיטה ותוכנית התשלומים: עם "מחירים"
  const am = useAdminMode(); // עלות, שולם לספק ורווח: רק במצב מנהל פתוח
  const showCost = am.on;
  const deposits = own.reduce((s, i) => s + (Number(i.deposit) || 0), 0);
  const hasDeposits = own.some((i) => Number(i.deposit) > 0); // מקדמות שהוזנו בשורות (מושג אחר מ"שולם" בתוכנית)
  const tracked = m.plan.length > 0; // יש תוכנית תשלומים: "שולם" / "נותר" הם עובדה
  // סיכום תוכנית התשלומים: סה״כ, שולם (מה שנרשם בפועל), ולפי מקבל (רבר / ספק)
  const paidOf = (p: MoneyPay) => (p.paid ? Number(p.paid.amount ?? p.amount) || 0 : 0);
  const planSum = (ps: MoneyPay[]) => ps.reduce((t, p) => t + (Number(p.amount) || 0), 0);
  const paidSum = (ps: MoneyPay[]) => ps.reduce((t, p) => t + paidOf(p), 0);
  const byPayee = [...new Set(m.plan.map((p) => p.to ?? ""))].map((to) => {
    const ps = m.plan.filter((p) => (p.to ?? "") === to);
    return { to, n: ps.length, sum: planSum(ps), paid: paidSum(ps) };
  });
  const money = (v: string) => (v && Number(v) ? nis(Number(v)) : v); // ₪9,000 כשלא עורכים
  const num = (v: string) => Number(String(v).replace(/[^\d.]/g, "")) || 0;
  // מחיר לראש: מחיר ÷ מוזמנים, רק כשיש מספר מוזמנים (אפיון ב19)
  // מחיר לראש לפי "התחייבות לכמות אנשים" (סקיצה 16.12: 96,000 ÷ 320 = 300), ואם אין התחייבות לפי מספר המוזמנים
  const commit = Number(l.guests_commit) || 0;
  const guests = commit || Number(l.guests) || 0;
  const perHead = guests > 0;
  const head = (price: number) => (price ? nis(Math.round(price / guests)) : "—");
  // תצוגה לכל עובד (סקיצה 16.12): "טבלה" / "טבלה צרה" + ⚙️ עמודות. במסך צר תמיד טבלה צרה, בטלפון כרטיסים
  const mvKey = moneyViewKey(me?.id ?? "anon");
  const [mv, setMvState] = useState<MoneyView>(MONEY_VIEW_DEFAULT);
  useEffect(() => {
    try {
      setMvState(sanitizeMoneyView(JSON.parse(localStorage.getItem(mvKey) || "null")));
    } catch {
      setMvState(MONEY_VIEW_DEFAULT);
    }
  }, [mvKey]);
  const setMv = (n: MoneyView) => {
    setMvState(n);
    try {
      localStorage.setItem(mvKey, JSON.stringify(n));
    } catch {}
  };
  const [colsMenu, setColsMenu] = useState(false);
  // רוחב החלק (לא המסך): מעל 980 יש מקום לטבלה המלאה. מתחת: הטבלה הצרה (CSS container query), בלי בורר
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = cards.current?.parentElement;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWide(el.clientWidth > 980 && window.innerWidth > 720));
    ro.observe(el);
    return () => ro.disconnect();
  }, [cards]);
  const hideOn = wide && mv.mode === "table" && !compact;
  const vis = (c: MoneyCol) => !(hideOn && mv.hide.includes(c));
  // עמודה קיימת בטבלה הזו: לראש רק עם מוזמנים, תשלומים רק עם "מחירים"
  const exists = (c: MoneyOrd) => (c === "head" ? perHead : c === "paid" || c === "left" || c === "method" || c === "due" ? canMark : true);
  // הסדר והעמודות המוסתרות חלים רק ב"טבלה" רחבה. בטבלה הצרה ובטלפון הסדר הרגיל וכל השדות (כללי ה-CSS שם לפי מקום)
  const shown = (hideOn ? mv.order : MONEY_ORDER_DEFAULT).filter((c) => exists(c) && (c === "price" || vis(c)));
  const cols = 3 + shown.length; // כל העמודות בטבלה (לשורת "פרטי מנהל"): סיכום, שירות, ..., פעולות

  const lRef = useRef(l);
  lRef.current = l;
  const saveItemsOf = (lead: Lead, items: MoneyItem[]) => {
    const total = items.reduce((s, i) => s + (Number(i.price) || 0), 0);
    return updateLead(lead, { money_items: items.length ? JSON.stringify(items) : undefined, price: items.length ? total : lead.price });
  };
  const saveItems = (items: MoneyItem[]) => saveItemsOf(l, items);
  // 🗑 בשורה: נמחקת מיד, ובטוסט "ביטול" (8 שניות) מחזיר אותה בדיוק למקומה, והסכום חוזר
  const delItem = (i: MoneyItem) => {
    const index = own.findIndex((x) => x.id === i.id);
    void saveItems(own.filter((x) => x.id !== i.id));
    toast(`${UNDO_MSG}${i.service ? ": " + i.service : ""}`, {
      ms: UNDO_MS,
      undo: () => {
        const cur = lRef.current;
        void saveItemsOf(cur, restoreAt(moneyItems(cur), i, index, (a, b) => a.id === b.id));
      },
    });
  };
  const savePlan = (plan: MoneyPay[]) => updateLead(l, { money_plan: plan.length ? JSON.stringify(plan) : undefined });
  const delPay = (p: MoneyPay) => {
    const index = m.plan.findIndex((x) => x.id === p.id);
    void savePlan(m.plan.filter((x) => x.id !== p.id));
    toast(`${UNDO_MSG}${p.name ? ": " + p.name : ""}`, {
      ms: UNDO_MS,
      undo: () => {
        const cur = lRef.current;
        const plan = restoreAt(moneyPlan(cur), p, index, (a, b) => a.id === b.id);
        void updateLead(cur, { money_plan: JSON.stringify(plan) });
      },
    });
  };
  const setItem = (id: string, p: Partial<MoneyItem>) => saveItems(own.map((i) => (i.id === id ? { ...i, ...p } : i)));
  const setPay = (id: string, p: Partial<MoneyPay>) => savePlan(m.plan.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const suppliers = [...new Set(own.map((i) => i.supplier).filter(Boolean))] as string[];
  // סימון שורות = סכום (ספיר 16.12: "3 מקדמות לגבריאל": מסמנים ורואים כמה). לא נשמר, רק על המסך
  const [sel, setSel] = useState<Set<string>>(new Set());
  const pick = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const picked = own.filter((i) => sel.has(i.id));
  const sumOf = (rows: MoneyItem[]) => {
    const price = rows.reduce((t, i) => t + (Number(i.price) || 0), 0);
    const paid = rows.reduce((t, i) => t + (Number(i.deposit) || 0), 0);
    return { price, paid, left: Math.max(0, price - paid) };
  };
  // לפי ספק (אלמוג 16.12): כמה עלה כל ספק באירוע, גם כשיש לו כמה שורות
  const bySupplier = suppliers
    .map((name) => ({ name, rows: own.filter((i) => (i.supplier ?? "").trim() === name.trim()) }))
    .map((g) => ({ ...g, ...sumOf(g.rows) }))
    .sort((a, b) => b.price - a.price);
  // גרירה לשינוי סדר השורות (אלמוג 16.12): הסדר נשמר באירוע, לכולם
  const ownRef = useRef(own);
  ownRef.current = own;
  const dropRow = useCallback((id: string, target: string) => {
    const cur = ownRef.current;
    const ids = moveTo(cur.map((i) => i.id), id, target);
    void saveItems(ids.map((x) => cur.find((i) => i.id === x)!));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const rowsDnd = useDragOrder(dropRow);

  return (
    <div className={"money-panel" + (wide && mv.mode === "narrow" && !compact ? " mv-narrow" : "")} ref={cards}>
      {!compact && (
      <div className="money3">
        <div>
          <small>סה״כ ללקוח</small>
          <b>{nis(m.total)}</b>
          <small className="muted">{VAT_NOTE}</small>
        </div>
        {canMark && (
          <>
            {/* "שולם" = מה שנרשם בתוכנית התשלומים. אין תוכנית = אין נתון: "—", לא ₪0 */}
            <div data-testid="money-paid">
              <small>שולם</small>
              <b style={{ color: tracked ? "var(--green)" : undefined }}>{tracked ? nis(m.paid) : "—"}</b>
              <small className="muted">{tracked ? "לפי תוכנית התשלומים" : "עוד אין תשלומים רשומים"}</small>
            </div>
            <div data-testid="money-left">
              <small>נותר לתשלום</small>
              <b className={tracked && m.remaining > 0 ? "late" : ""}>{tracked ? nis(m.remaining) : "—"}</b>
            </div>
          </>
        )}
      </div>

      )}
      {!compact && <SupplierMoneyHint l={l} />}
      <FoldIf on={!compact} id="money-table" title="🧾 טבלת הכספים" summary={`${own.length} שורות · ${nis(m.total)}`} defaultOpen>
      <div className="card">
        <h2>
          🧾 טבלת הכספים
          <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
            להראות ללקוח: &quot;שורה&quot; = שירות, ספק ומחיר. &quot;תשלום&quot; = גם שולם, נותר, שיטה ומועד. פירוט נשאר פנימי
          </span>
        </h2>
        {!compact && (
          <div className="m-commit" data-testid="money-commit">
            <label>
              <span>התחייבות לכמות אנשים</span>
              <CommitInput
                live={`money:${l.id}:guests_commit`}
                className="cell num"
                inputMode="numeric"
                aria-label="התחייבות לכמות אנשים"
                placeholder={Number(l.guests) ? `מוזמנים: ${l.guests}` : "—"}
                value={commit ? String(commit) : ""}
                onCommit={(v) => {
                  const n = Math.round(Number(String(v).replace(/[^\d]/g, ""))) || 0;
                  if (n !== commit) void updateLead(l, { guests_commit: n || undefined });
                }}
              />
            </label>
            <small className="muted">{perHead ? `מחיר לראש לפי ${guests} ${commit ? "(ההתחייבות)" : "מוזמנים"}` : "ממלאים כדי לראות מחיר לראש"}</small>
          </div>
        )}
        {wide && !compact && (
          <div className="m-viewbar" data-testid="money-viewbar">
            <div className="m-views" role="group" aria-label="תצוגת הטבלה">
              <button type="button" className={"btn sm" + (mv.mode === "table" ? " on" : "")} aria-pressed={mv.mode === "table"} onClick={() => setMv({ ...mv, mode: "table" })}>
                ▦ טבלה
              </button>
              <button type="button" className={"btn sm" + (mv.mode === "narrow" ? " on" : "")} aria-pressed={mv.mode === "narrow"} onClick={() => (setMv({ ...mv, mode: "narrow" }), setColsMenu(false))}>
                ☰ טבלה צרה
              </button>
            </div>
            {mv.mode === "table" && (
              <button type="button" className={"btn sm" + (colsMenu ? " on" : "")} aria-expanded={colsMenu} data-testid="money-cols-b" onClick={() => setColsMenu(!colsMenu)}>
                ⚙️ עמודות{mv.hide.length ? ` · ${mv.hide.length} מוסתרות` : ""}
              </button>
            )}
            {mv.mode === "table" && colsMenu && (
              <div className="m-colsmenu" data-testid="money-cols-menu">
                <small className="muted">סימון = מוצגת. החצים משנים את הסדר (שירות תמיד ראשונה). נשמר אצלך במכשיר הזה</small>
                {(() => {
                  const live = mv.order.filter(exists);
                  const label = (c: MoneyOrd) => (c === "price" ? "מחיר" : moneyColsFor({ perHead, canMark }).find((x) => x.id === c)?.label ?? c);
                  return live.map((c, n) => (
                    <div key={c} className="m-colrow" data-col={c}>
                      <label>
                        {c === "price" ? (
                          <input type="checkbox" checked disabled title="מחיר תמיד מוצג" />
                        ) : (
                          <input type="checkbox" checked={!mv.hide.includes(c)} onChange={(e) => setMv({ ...mv, hide: e.target.checked ? mv.hide.filter((x) => x !== c) : [...mv.hide, c] })} />
                        )}
                        {label(c)}
                      </label>
                      <span className="m-colmove">
                        <button type="button" className="btn sm" disabled={n === 0} aria-label={`להזיז את "${label(c)}" ימינה (מוקדם יותר)`} onClick={() => setMv({ ...mv, order: moveMoneyCol(mv.order, c, -1, exists) })}>
                          →
                        </button>
                        <button type="button" className="btn sm" disabled={n === live.length - 1} aria-label={`להזיז את "${label(c)}" שמאלה (מאוחר יותר)`} onClick={() => setMv({ ...mv, order: moveMoneyCol(mv.order, c, 1, exists) })}>
                          ←
                        </button>
                      </span>
                    </div>
                  ));
                })()}
                {(mv.hide.length > 0 || mv.order.join() !== MONEY_ORDER_DEFAULT.join()) && (
                  <button type="button" className="btn sm" onClick={() => setMv({ ...mv, hide: [], order: MONEY_ORDER_DEFAULT })}>
                    איפוס לסדר הרגיל
                  </button>
                )}
              </div>
            )}
          </div>
        )}
        <div className={"m-nhead" + (canMark ? "" : " m-nhead-3")} aria-hidden="true">
          <span>שירות · ספק</span>
          <span>מחיר</span>
          {canMark && <span>שולם</span>}
          {canMark && <span>נותר</span>}
          <span />
        </div>
        <div className="tablewrap">
          <table className="tbl tbl-cards money-tbl" ref={(el) => void (rowsDnd.container.current = el)}>
            <thead>
              <tr>
                <th className="m-sum" aria-hidden="true"></th>
                <th>שירות</th>
                {shown.map((c) => (
                  <Fragment key={c}>
                    {
                      {
                        supplier: <th>שם ספק</th>,
                        detail: <th>פירוט</th>,
                        price: <th>מחיר</th>,
                        head: <th title={`מחיר ÷ ${guests} ${commit ? "(התחייבות)" : "מוזמנים"}`}>מחיר לראש</th>,
                        paid: <th>שולם</th>,
                        left: <th>נותר לתשלום</th>,
                        method: <th>שיטת תשלום</th>,
                        due: <th>מועד תשלום</th>,
                        show: (
                          <th title="שורה: הזוג רואה שירות, ספק ומחיר. תשלום: גם שולם, נותר, שיטה ומועד" data-card="להראות ללקוח">
                            <span className="m-th-show">להראות ללקוח</span>
                          </th>
                        ),
                      }[c]
                    }
                  </Fragment>
                ))}
                <th>
                  <span className="sr-only">פעולות</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {own.map((i) => {
                const remaining = Math.max(0, (Number(i.price) || 0) - (Number(i.deposit) || 0));
                const adm = adminRow === i.id;
                const C: Record<MoneyOrd, ReactNode> = {
                  supplier: (
                    <td>
                      <CommitInput live={`money:${i.id}:supplier`} className="cell" value={i.supplier ?? ""} placeholder="שם הספק" aria-label={`שם ספק ${i.service}`} onCommit={(val) => setItem(i.id, { supplier: val || undefined })} />
                    </td>
                  ),
                  detail: (
                    <td className="m-detail">
                      {/* פירוט: פנימי לצוות (note), לא נשלח לזוג גם כשהשורה מוצגת */}
                      <CommitArea live={`money:${i.id}:note`} className="cell m-note" rows={1} maxLength={500} aria-label={`פירוט ${i.service}`} placeholder="פירוט" value={i.note ?? ""} onCommit={(val) => val.trim() !== (i.note ?? "") && setItem(i.id, { note: val.trim() || undefined })} />
                    </td>
                  ),
                  price: (
                    <td>
                      <CommitInput live={`money:${i.id}:price`} className="cell num" inputMode="numeric" aria-label={`מחיר ${i.service}`} display={money} value={i.price ? String(i.price) : ""} onCommit={(val) => num(val) !== i.price && setItem(i.id, { price: num(val) })} />
                    </td>
                  ),
                  head: (
                    <td className="num m-head" data-testid="m-head">
                        {Number(i.price) ? head(Number(i.price)) : <span className="muted">—</span>}
                      </td>
                  ),
                  paid: (
                    <td>
                        <CommitInput
                          live={`money:${i.id}:deposit`}
                          className="cell num"
                          inputMode="numeric"
                          aria-label={`שולם ${i.service}`}
                          placeholder="—"
                          display={money}
                          value={i.deposit ? String(i.deposit) : ""}
                          onCommit={(val) => (num(val) || undefined) !== (i.deposit || undefined) && setItem(i.id, { deposit: num(val) || undefined })}
                        />
                      </td>
                  ),
                  left: (
                    <td className="num m-left" data-testid="m-left">
                        {/* אין תשלום בשורה = אין נתון לשורה: "—" (לא המחיר המלא כ"נותר") */}
                        {Number(i.deposit) > 0 ? <b className={remaining > 0 && i.due && i.due < today ? "late" : ""}>{nis(remaining)}</b> : <span className="muted">—</span>}
                      </td>
                  ),
                  method: (
                    <td>
                        <select className="cell" aria-label={`שיטת תשלום ${i.service}`} value={i.method ?? ""} onChange={(e) => setItem(i.id, { method: (e.target.value || undefined) as PayMethod | undefined })}>
                          <option value="">—</option>
                          {(Object.keys(PAY_METHODS) as PayMethod[]).map((k) => (
                            <option key={k} value={k}>
                              {PAY_METHODS[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                  ),
                  due: (
                    <td className="m-due">
                        <input className="cell" type="date" lang="he-IL" aria-label={`מועד תשלום ${i.service}`} value={i.due ?? ""} onChange={(e) => e.target.value !== (i.due ?? "") && setItem(i.id, { due: e.target.value || undefined })} />
                      </td>
                  ),
                  show: (
                    <td className="m-show">
                      {/* ברירת מחדל: כבוי. הזוג רואה רק מה שסומן במפורש (=== true) */}
                      <label className="m-sw" title="להציג את השורה לזוג (שירות, ספק, מחיר)">
                        <span className="switch">
                          <input type="checkbox" aria-label={`להציג ללקוח: ${i.service}`} checked={i.show_client === true} onChange={(e) => setItem(i.id, { show_client: e.target.checked })} />
                          <span />
                        </span>
                        <small>שורה</small>
                      </label>
                      {canMark && (
                        <label className="m-sw" title="להראות ללקוח גם שולם, נותר, שיטה ומועד (יחד)">
                          <span className="switch">
                            <input type="checkbox" aria-label={`להראות ללקוח את פרטי התשלום: ${i.service}`} checked={i.show_pay === true} onChange={(e) => setItem(i.id, { show_pay: e.target.checked || undefined })} />
                            <span />
                          </span>
                          <small>תשלום</small>
                        </label>
                      )}
                    </td>
                  ),
                };
                return (
                  <Fragment key={i.id}>
                  <tr data-drag={i.id} className={"mrow" + (openRow === i.id || !i.service ? " open" : "") + (sel.has(i.id) ? " picked" : "") + (rowsDnd.dragId === i.id ? " dragging" : "") + (rowsDnd.overId === i.id && rowsDnd.dragId !== i.id ? " over" : "")}>
                    <td className="m-sum">
                      {!compact && (
                        <span className="m-row-tools m-sum-tools">
                          <span className="m-grip" role="button" aria-label={`גרירה לשינוי מקום: ${i.service || "שורה"}`} title="גוררים כדי לשנות את מקום השורה" {...rowsDnd.grip(i.id)}>
                            ⠿
                          </span>
                          <input type="checkbox" className="m-pick" checked={sel.has(i.id)} onChange={() => pick(i.id)} aria-label={`סימון לסכום: ${i.service || "שורה"}`} title="סימון שורות: הסכום שלהן מופיע למטה" />
                        </span>
                      )}
                      <button type="button" className="m-sum-b" aria-expanded={openRow === i.id || !i.service} onClick={() => setOpenRow(openRow === i.id ? null : i.id)}>
                        <span className="m-sum-t">
                          <b>{i.service || "שורה חדשה"}</b>
                          {i.supplier && <small> · {i.supplier}</small>}
                          {!compact && docsOf(i.id) > 0 && <small title="מסמכים ששויכו לשורה הזו (בלשונית מסמכים)"> · 📎 {docsOf(i.id)}</small>}
                        </span>
                        <span className="m-sum-n">
                          {nis(Number(i.price) || 0)}
                          {canMark && remaining > 0 && Number(i.deposit) > 0 && <small> · נותר {nis(remaining)}</small>}
                          {i.show_client !== true && <small> · מוסתר</small>}
                        </span>
                        {/* טבלה צרה (סקיצה 16.12, 721–980): שירות · ספק, ומתחת לראש · שיטה · מועד; ואז מחיר | שולם | נותר */}
                        <span className="m-ns" aria-hidden="true">
                          <span className="m-ns-name">
                            <b>{i.service || "שורה חדשה"}</b>
                            {i.supplier && <> · {i.supplier}</>}
                            <small className="m-ns-sub">
                              {[
                                perHead && Number(i.price) ? `${head(Number(i.price))} לראש` : "",
                                canMark && i.method ? PAY_METHODS[i.method] : "",
                                canMark && i.due ? `עד ${shortDate(i.due)}` : "",
                                !compact && docsOf(i.id) > 0 ? `📎 ${docsOf(i.id)}` : "",
                                i.show_client !== true ? "מוסתר מהזוג" : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </small>
                          </span>
                          <span className="m-ns-num">{nis(Number(i.price) || 0)}</span>
                          {canMark && <span className="m-ns-num m-ns-paid">{Number(i.deposit) > 0 ? nis(Number(i.deposit)) : "—"}</span>}
                          {canMark && <span className={"m-ns-num m-ns-left" + (remaining > 0 && i.due && i.due < today ? " late" : "")}>{Number(i.deposit) > 0 ? nis(remaining) : "—"}</span>}
                        </span>
                        <span className="fold-chev" aria-hidden="true">⌄</span>
                      </button>
                    </td>
                    <td className="m-svc">
                      {!compact && (
                        <span className="m-row-tools">
                          <span className="m-grip" role="button" aria-label={`גרירה לשינוי מקום: ${i.service || "שורה"}`} title="גוררים כדי לשנות את מקום השורה" {...rowsDnd.grip(i.id)}>
                            ⠿
                          </span>
                          <input type="checkbox" className="m-pick" checked={sel.has(i.id)} onChange={() => pick(i.id)} aria-label={`סימון לסכום: ${i.service || "שורה"}`} title="סימון שורות: הסכום שלהן מופיע למטה" />
                        </span>
                      )}
                      <CommitInput live={`money:${i.id}:service`} className="cell" value={i.service} placeholder="למשל: צילום" aria-label={`שירות ${i.service}`} onCommit={(val) => setItem(i.id, { service: val })} />
                      {!compact && docsOf(i.id) > 0 && <small className="muted" title="מסמכים ששויכו לשורה הזו (בלשונית מסמכים)">📎 {docsOf(i.id)}</small>}
                    </td>
                    {shown.map((c) => <Fragment key={c}>{C[c]}</Fragment>)}
                    <td className="m-acts">
                      {showCost && (
                        <button type="button" className={"btn sm m-adm-b" + (adm ? " on" : "")} aria-expanded={adm} aria-label={`פרטי מנהל: ${i.service || "שורה"}`} onClick={() => setAdminRow(adm ? null : i.id)}>
                          🔒 <span className="m-adm-t">פרטי מנהל</span>
                        </button>
                      )}
                      <IconButton size="sm" tone="danger" label={`הסרת ${i.service}`} onClick={() => delItem(i)} />
                    </td>
                  </tr>
                  {showCost && adm && (
                    <tr className="m-admin">
                      <td colSpan={cols}>
                        <div className="m-admin-in">
                          <label className="m-admin-f">
                            <span>עלות לרבר <small className="muted">(פנימי)</small></span>
                            <CommitInput
                              live={`money:${i.id}:cost`}
                              className="cell"
                              type="number"
                              inputMode="numeric"
                              aria-label={`עלות ${i.service}`}
                              value={i.cost ? String(i.cost) : ""}
                              onCommit={(val) => (Number(val) || undefined) !== (i.cost || undefined) && setItem(i.id, { cost: Number(val) || undefined })}
                            />
                          </label>
                          <div className="m-admin-f">
                            <span>שולם לספק</span>
                            <div>
                              {i.cost_paid ? (
                                <button className="tag t-green" title={`${PAY_METHODS[i.cost_paid.method]} · ${shortDate(i.cost_paid.date)}`} onClick={async () => (await askConfirm({ title: "לבטל את הסימון ששולם לספק?", body: "התשלום לספק יחזור להיות פתוח.", verb: "ביטול הסימון" })) && setItem(i.id, { cost_paid: undefined })}>
                                  ✓ {nis(i.cost_paid.amount)}
                                </button>
                              ) : i.cost ? (
                                <button className="btn sm" onClick={() => setPayingCost(i)}>
                                  סימון ששולם
                                </button>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </div>
                          </div>
                          <div className="m-admin-f">
                            <span>רווח</span>
                            <b>{i.cost ? <span style={{ color: (Number(i.price) || 0) - i.cost >= 0 ? "var(--green)" : "var(--red)" }}>{nis((Number(i.price) || 0) - i.cost)}</span> : "—"}</b>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
              {fee && (
                <tr className="fee-row">
                  <td>
                    <b>{FEE_ITEM_LABEL}</b>
                    <small className="muted fee-note">% בנוסף לעסקה (מכרטיס שכר ההפקה)</small>
                  </td>
                  {shown.map((c) =>
                    c === "price" ? (
                      <td key={c} className="num">
                        {nis(fee.price)}
                      </td>
                    ) : c === "head" ? (
                      <td key={c} className="num">
                        {head(fee.price)}
                      </td>
                    ) : c === "show" ? (
                      <td key={c}>
                        <label className="switch" title={am.on ? "להציג את שורת שכר ההפקה לזוג" : "משנים במצב מנהל"}>
                          <input type="checkbox" aria-label="להציג ללקוח: שכר הפקה" checked={fee.show_client === true} disabled={!am.on} onChange={(e) => updateLead(l, { fee_show_client: e.target.checked })} />
                          <span />
                        </label>
                      </td>
                    ) : (
                      <td key={c}></td>
                    ),
                  )}
                  <td></td>
                </tr>
              )}
            </tbody>
            {(own.length > 0 || fee) && (
              <tfoot>
                <tr className="m-total">
                  <td>
                    <b>סה״כ</b> <small className="muted">{VAT_NOTE}</small>
                  </td>
                  {shown.map((c) =>
                    c === "price" ? (
                      <td key={c} data-testid="money-total">
                        <b>{nis(m.total)}</b>
                        <small className="m-foot-l">סה״כ הוצאות</small>
                      </td>
                    ) : c === "head" ? (
                      <td key={c}>
                        <b>{head(m.total)}</b>
                        <small className="m-foot-l">לראש</small>
                      </td>
                    ) : c === "paid" ? (
                      <td key={c} data-testid="money-dep-total">
                        {hasDeposits ? <b>{nis(deposits)}</b> : <span className="muted">—</span>}
                        <small className="m-foot-l">סה״כ שולם</small>
                      </td>
                    ) : c === "left" ? (
                      <td key={c} data-testid="money-left-total">
                        {hasDeposits ? <b>{nis(Math.max(0, m.total - deposits))}</b> : <span className="muted">—</span>}
                        <small className="m-foot-l">סה״כ נותר</small>
                      </td>
                    ) : (
                      <td key={c}></td>
                    ),
                  )}
                  <td></td>
                </tr>
                {showCost && (
                  <tr className="m-admin m-admin-total">
                    <td colSpan={cols}>
                      {(() => {
                        // הכנסה לרבר = שכר הפקה + רווח מספקים (מחיר פחות עלות בשורות עם עלות). הסה"כ למעלה הוא הכסף של הזוג, לא הכנסה
                        const r = reverIncomeOf(l, vat);
                        return (
                          <span data-testid="money-rever-income">
                            🔒 <b>פרטי מנהל:</b> עלות לרבר {nis(totalCost)} · רווח מספקים {r.profitLines ? nis(r.supplierProfit) : "—"} · שכר הפקה{" "}
                            {r.feeSource === "missing" ? <span className="tag t-red">{FEE_SOURCE_LABEL.missing}</span> : <>{nis(r.fee)}{r.feeSource === "expected" ? ` (${FEE_SOURCE_LABEL.expected})` : ""}</>} · הכנסה לרבר{" "}
                            <b style={{ color: r.income >= 0 ? "var(--green)" : "var(--red)" }}>{r.feeSource === "missing" && !r.profitLines ? "—" : nis(r.income)}</b>
                          </span>
                        );
                      })()}
                    </td>
                  </tr>
                )}
              </tfoot>
            )}
          </table>
        </div>
        {!compact && picked.length > 0 && (() => {
          const t = sumOf(picked);
          return (
            <div className="m-picksum" role="status" data-testid="money-picksum">
              <b>{picked.length === 1 ? "נבחרה שורה אחת" : `נבחרו ${picked.length} שורות`}:</b> מחיר {nis(t.price)}
              {canMark && (
                <>
                  {" "}· שולם {nis(t.paid)} · נותר {nis(t.left)}
                </>
              )}
              <button type="button" className="link" onClick={() => setSel(new Set())}>
                ניקוי
              </button>
            </div>
          );
        })()}
        {!compact && bySupplier.length > 0 && (
          <details className="m-bysup" data-testid="money-by-supplier">
            <summary>
              👥 לפי ספק <small className="muted">· כמה עלה כל ספק ({bySupplier.length})</small>
            </summary>
            <table className="tbl m-bysup-t">
              <thead>
                <tr>
                  <th>ספק</th>
                  <th>שורות</th>
                  <th>מחיר</th>
                  {canMark && <th>שולם</th>}
                  {canMark && <th>נותר</th>}
                  <th>
                    <span className="sr-only">סימון</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bySupplier.map((g) => (
                  <tr key={g.name}>
                    <td>
                      <b>{g.name}</b>
                    </td>
                    <td className="num">{g.rows.length}</td>
                    <td className="num">{nis(g.price)}</td>
                    {canMark && <td className="num">{g.paid ? nis(g.paid) : "—"}</td>}
                    {canMark && <td className="num">{g.paid ? nis(g.left) : "—"}</td>}
                    <td>
                      <button type="button" className="link" onClick={() => setSel(new Set(g.rows.map((i) => i.id)))} title="מסמן את כל השורות של הספק בטבלה">
                        סימון בטבלה
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        )}
        {canMark && hasDeposits && Math.abs(deposits - m.paid) > 0.5 && (
          <p className="muted m-dep-note" data-testid="money-dep-note">
            ℹ️ ה&quot;שולם&quot; שהוזן בשורות ({nis(deposits)}) {tracked ? `שונות ממה שנרשם כשולם בתוכנית התשלומים (${nis(m.paid)})` : "עוד לא נרשמו כתשלום"}. &quot;שולם&quot; למעלה נספר רק מתוכנית התשלומים.
          </p>
        )}
        <button className="link" style={{ marginTop: 10 }} onClick={() => saveItems([...own, { id: uid(), service: "", price: 0, show_client: false }])}>
          + שורה
        </button>
        {own.length === 0 && l.price ? <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>כרגע הסכום הוא מחיר הליד ({nis(l.price)}). אפשר לפרט אותו כאן לשורות.</div> : null}
      </div>
      </FoldIf>

      {canMark && !compact && (
        <>
      {planRevealsHidden(l, vat) && (
        <div className="banner err" role="alert" style={{ marginBottom: 12 }}>
          ⚠️ התוכנית לא תואמת לסכום שהזוג רואה (יש שורה מוסתרת). עד שתתאימו אותה, הזוג רואה רק את שמות התשלומים והתאריכים, עם "פרטי התשלום יעודכנו".
        </div>
      )}
      <Fold id="money-plan" title="💳 תוכנית תשלומים ומה שולם" summary={m.plan.length ? `${m.plan.filter((p) => p.paid).length} מתוך ${m.plan.length} שולמו · נותר ${nis(m.remaining)}` : "עוד אין תוכנית"}>
      <div className="card">
        <h2>
          💳 תוכנית תשלומים ומה שולם
          <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
            {m.planned !== m.total && m.plan.length > 0 ? <span className="late">התוכנית: {nis(m.planned)} · הסכום: {nis(m.total)}</span> : "רישום בלבד, בלי סליקה"}
          </span>
        </h2>
        <div className="tablewrap">
          <table className="tbl tbl-cards">
            <thead>
              <tr>
                <th>מה</th>
                <th>למי</th>
                <th>סכום</th>
                <th>עד</th>
                <th>מצב</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {m.plan.map((p) => (
                <tr key={p.id}>
                  <td>
                    <CommitInput live={`pay:${p.id}:name`} className="cell" value={p.name} placeholder="מקדמה / פעימה / סופי" onCommit={(val) => setPay(p.id, { name: val })} />
                    {docsOf(p.id, "p") > 0 && <small className="muted" title="מסמכים ששויכו לתשלום הזה (בלשונית מסמכים)">📎 {docsOf(p.id, "p")}</small>}
                  </td>
                  <td>
                    <select className="cell" value={p.to ?? ""} onChange={(e) => setPay(p.id, { to: e.target.value || undefined })}>
                      <option value="">רבר</option>
                      {suppliers.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <CommitInput live={`pay:${p.id}:amount`} className="cell" type="number" inputMode="numeric" value={p.amount ? String(p.amount) : ""} onCommit={(val) => Number(val || 0) !== p.amount && setPay(p.id, { amount: Number(val) || 0 })} />
                  </td>
                  <td>
                    <input className="cell" type="date" lang="he-IL" value={p.due ?? ""} onChange={(e) => e.target.value !== (p.due ?? "") && setPay(p.id, { due: e.target.value || undefined })} />
                  </td>
                  <td>
                    {p.paid ? (
                      <span className="tag t-green" title={p.paid.note}>
                        שולם {shortDate(p.paid.date)} · {PAY_METHODS[p.paid.method]}
                        {Number(p.paid.amount) !== Number(p.amount) ? ` · ${nis(p.paid.amount)}` : ""}
                      </span>
                    ) : p.due && p.due < today ? (
                      <span className="tag t-red">באיחור</span>
                    ) : (
                      <span className="tag t-gold">ממתין</span>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      {canMark && !p.paid && (
                        <button className="btn sm" onClick={() => setPaying(p)}>
                          ✓ סימון כשולם
                        </button>
                      )}
                      {canMark && p.paid && (
                        <button className="link" onClick={() => setPaying(p)}>
                          עריכה
                        </button>
                      )}
                      <IconButton size="sm" tone="danger" label={`הסרת ${p.name}`} onClick={async () => (!p.paid || (await askConfirm({ title: `למחוק את "${p.name}"?`, body: "השורה מסומנת כשולמה. היא תימחק מתוכנית התשלומים.", verb: "מחיקה" }))) && delPay(p)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            {/* אלמוג 16.12: "תוכנית תשלומים ומה שולם לעשות גם שורה של סה״כ" */}
            {m.plan.length > 1 && (
              <tfoot>
                <tr className="m-total" data-testid="plan-total">
                  <td colSpan={2}>
                    <b>סה״כ</b> <small className="muted">{m.plan.length} תשלומים</small>
                  </td>
                  <td>
                    <b>{nis(planSum(m.plan))}</b>
                  </td>
                  <td colSpan={3}>
                    <span className="tag t-green">שולם {nis(paidSum(m.plan))}</span>{" "}
                    <span className={"tag " + (planSum(m.plan) - paidSum(m.plan) > 0 ? "t-gold" : "t-green")}>נותר {nis(Math.max(0, planSum(m.plan) - paidSum(m.plan)))}</span>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {/* "3 מקדמות לגבריאל": כמה לכל מקבל (רבר / ספק), כמה שולם וכמה נותר. מוצג כשיש יותר ממקבל אחד או כמה תשלומים לאותו ספק */}
        {byPayee.length > 1 || byPayee.some((x) => x.to && x.n > 1) ? (
          <div className="plan-payees" data-testid="plan-payees">
            {byPayee.map((x) => (
              <span key={x.to || "rever"} className="plan-payee">
                <b>{x.to || "רבר"}</b> · {x.n === 1 ? "תשלום אחד" : `${x.n} תשלומים`} · {nis(x.sum)} · שולם {nis(x.paid)}
                {x.sum - x.paid > 0 ? <> · נותר <b>{nis(x.sum - x.paid)}</b></> : " · ✓"}
              </span>
            ))}
          </div>
        ) : null}
        <div className="row" style={{ marginTop: 10, gap: 14, flexWrap: "wrap" }}>
          <button className="link" onClick={() => savePlan([...m.plan, { id: uid(), name: "", amount: 0 }])}>
            + שלב תשלום
          </button>
        </div>
        {/* תוכנית ריקה וסכום > 0: הצעה (30/40/30), רק בלחיצה על "להחיל" */}
        {m.plan.length === 0 && m.total > 0 && (
          <div className="pay-sugg" data-testid="pay-sugg">
            <span>
              💡 הצעה:{" "}
              {suggestPlan(m.total, today, l.event_date)
                .map((x) => `${x.name} ${nis(x.amount)}${x.due ? ` (${shortDate(x.due)})` : ""}`)
                .join(" · ")}
            </span>
            <button className="btn sm" onClick={() => savePlan(suggestPlan(m.total, today, l.event_date).map((x) => ({ ...x, id: uid() })))}>
              להחיל
            </button>
          </div>
        )}
      </div>
      </Fold>

        </>
      )}
      {paying && (
        <PaidModal
          pay={paying}
          onClose={() => setPaying(null)}
          onSave={async (paid) => {
            await setPay(paying.id, { paid: paid ?? undefined });
            if (paid) await log(l.id, "payment", `💳 נרשם תשלום: ${paying.name || "תשלום"} ${nis(paid.amount)} (${PAY_METHODS[paid.method]})`);
            toast(paid ? "התשלום נרשם ✓" : "הסימון בוטל");
            setPaying(null);
          }}
        />
      )}
      {payingCost && (
        <PaidModal
          pay={{ id: payingCost.id, name: `תשלום לספק: ${payingCost.supplier || payingCost.service}`, amount: Number(payingCost.cost) || 0, paid: payingCost.cost_paid }}
          onClose={() => setPayingCost(null)}
          onSave={async (paid) => {
            await setItem(payingCost.id, { cost_paid: paid ?? undefined });
            toast(paid ? "נרשם ששולם לספק ✓" : "הסימון בוטל");
            setPayingCost(null);
          }}
        />
      )}
    </div>
  );
}

/** היום בשעון ישראל (לא UTC: אחרי חצות בישראל זה כבר מחר) */
const israelToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());

function PaidModal({ pay, onClose, onSave }: { pay: MoneyPay; onClose(): void; onSave(paid: MoneyPaid | null): void }) {
  const [f, setF] = useState<MoneyPaid>(pay.paid ?? { date: israelToday(), amount: Number(pay.amount) || 0, method: "transfer" });
  return (
    <Modal title={`✓ ${pay.paid ? "עריכת תשלום" : "סימון כשולם"}: ${pay.name || "תשלום"}`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ ...f, note: f.note?.trim() || undefined });
        }}
      >
        <div className="form">
          <div className="f">
            <FieldLabel>מתי שולם</FieldLabel>
            <input type="date" lang="he-IL" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
          <div className="f">
            <FieldLabel>כמה</FieldLabel>
            <input type="number" inputMode="numeric" required value={f.amount || ""} onChange={(e) => setF({ ...f, amount: Number(e.target.value) || 0 })} />
          </div>
          <div className="f full">
            <FieldLabel>איך</FieldLabel>
            <div className="seg" style={{ flexWrap: "wrap" }}>
              {(Object.keys(PAY_METHODS) as PayMethod[]).map((k) => (
                <button type="button" key={k} className={f.method === k ? "on" : ""} onClick={() => setF({ ...f, method: k })}>
                  {PAY_METHODS[k]}
                </button>
              ))}
            </div>
          </div>
          <div className="f full">
            <FieldLabel>הערה (לא מוצג ללקוח)</FieldLabel>
            <input value={f.note ?? ""} placeholder="למשל: אסמכתא, מי העביר" onChange={(e) => setF({ ...f, note: e.target.value })} />
          </div>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn pri">שמירה</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {pay.paid && (
            <button type="button" className="btn danger ml" onClick={() => onSave(null)}>
              ביטול הסימון
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** עטיפה ב-Fold רק כשצריך (במצב קומפקטי הטבלה בלי אקורדיון משלה) */
function FoldIf({ on, children, ...p }: { on: boolean; id: string; title: string; summary: string; defaultOpen?: boolean; children: React.ReactNode }) {
  return on ? <Fold {...p}>{children}</Fold> : <>{children}</>;
}
