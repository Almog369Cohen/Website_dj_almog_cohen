"use client";
import { BackBar } from "@/components/BackBar";
import Link from "next/link";
import { askConfirm } from "@/lib/confirm";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { VaultTabs } from "@/components/VaultTabs";
import { VaultGate } from "@/components/AdminMode";
import { Modal, FieldLabel } from "@/components/ui";
import { MONTHS, nis, shortDate, todayYmd, uid } from "@/lib/format";
import { FEE_SOURCE_LABEL, VAT_NOTE, balanceOf, migrateSupplierCosts, monthlyBalance, openBalances } from "@/lib/money";
import { catLabel } from "@/components/EventSuppliers";
import { incomeKpi } from "@/lib/moneyCoverage";
import type { Expense } from "@/lib/types";
import { HELP, HelpTip } from "@/components/Onboarding";

const EXPENSE_CATS = ["שכירות", "שיווק ופרסום", "רכב ודלק", "משכורות", "ציוד", "תוכנות ומנויים", "הנהלת חשבונות", "אחר"];
const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

/**
 * מאזן (מנהלים בלבד): הכנסה לרבר לכל אירוע, סיכום חודשי, הוצאות העסק, ומה פתוח לשני הכיוונים.
 * הכנסה לרבר = שכר הפקה (נסגר, או צפוי) + רווח מספקים (מחיר פחות עלות בשורה). התקציב של הזוג הוא לא הכנסה:
 * מוצג בנפרד כ"מחזור" (src/lib/money.ts reverIncomeOf, docs/money/MONEY-MODEL.md). הוצאות העסק מהטבלה שכאן.
 */
export default function BalancePage() {
  return (
    <>
      <BackBar parent="/today" parentLabel="היום" title="מאזן" section="כספת" mobileOnly />
      <VaultGate>
        <BalancePageInner />
      </VaultGate>
    </>
  );
}

function BalancePageInner() {
  const { db, updateLead, save, toast } = useStore();
  const vat = Number(db.settings[0]?.vat_rate) || 18;
  // עלויות שעוד נמצאות בטבלת הספקים הישנה של אירועים: מעבירים לשורות הכסף (מקור עלות אחד)
  const toMigrate = db.event_plans.map((p) => ({ p, l: db.leads.find((x) => x.id === p.id) })).filter((x) => x.l && migrateSupplierCosts(x.l, x.p.suppliers, catLabel));
  const years = [...new Set([new Date().getFullYear(), ...db.leads.filter((l) => l.status === "won" && l.event_date).map((l) => Number(l.event_date!.slice(0, 4))), ...db.expenses.map((e) => Number(String(e.date).slice(0, 4)))])]
    .filter((y) => y > 2000)
    .sort();
  const [year, setYear] = useState(new Date().getFullYear());
  const [editing, setEditing] = useState<Expense | null>(null);

  const months = monthlyBalance(db.leads, db.expenses, year, vat);
  const sum = months.reduce(
    (s, m) => ({ income: s.income + m.income, expected: s.expected + m.expected, profit: s.profit + m.supplierProfit, turnover: s.turnover + m.turnover, exp: s.exp + m.expenses, net: s.net + m.net }),
    { income: 0, expected: 0, profit: 0, turnover: 0, exp: 0, net: 0 },
  );
  const events = db.leads
    .filter((l) => l.status === "won" && l.event_date?.startsWith(String(year)))
    .map((l) => ({ l, b: balanceOf(l, undefined, vat) }))
    .sort((a, b) => a.l.event_date!.localeCompare(b.l.event_date!));
  const open = openBalances(db.leads);
  const owedToUs = open.owedToUs.reduce((s, x) => s + x.amount, 0);
  const weOwe = open.weOwe.reduce((s, x) => s + x.amount, 0);
  const expenses = db.expenses.filter((e) => String(e.date).startsWith(String(year))).sort((a, b) => b.date.localeCompare(a.date));
  const missing = events.filter((x) => x.b.feeSource === "missing");
  const withIncome = events.filter((x) => x.b.feeSource !== "missing" || x.b.profitLines > 0).length;
  const ik = incomeKpi({ events: events.length, missing: missing.length, counted: withIncome }, nis(sum.income));
  const maxBar = Math.max(1, ...months.map((m) => Math.max(m.income, m.expenses)));

  return (
    <>
      <VaultTabs />
      {toMigrate.length > 0 && (
        <div className="banner" role="status" style={{ marginBottom: 12 }}>
          ב-{toMigrate.length} אירועים יש עלויות בטבלת הספקים הישנה. מעבירים אותן לשורות הכסף (בלי כפילות), כדי שהמאזן יחשב מכל העלויות:
          <button
            className="btn sm pri"
            style={{ marginInlineStart: 8 }}
            onClick={async () => {
              let moved = 0;
              for (const { p, l } of toMigrate) {
                const r = migrateSupplierCosts(l!, p.suppliers, catLabel);
                if (!r) continue;
                await updateLead(l!, { money_items: r.money_items });
                await save("event_plans", { ...p, suppliers: r.suppliers });
                moved += r.moved;
              }
              toast(`הועברו ${moved} עלויות`);
            }}
          >
            העברה
          </button>
        </div>
      )}
      <div className="top">
        <div>
          <h1>מאזן</h1><HelpTip text={HELP.balance} />
          <div className="sub">הכנסה לרבר (שכר הפקה + רווח מספקים), הוצאות העסק, ומה נשאר. התקציב של הזוג לא נספר כהכנסה. מנהלים בלבד</div>
        </div>
        <div className="seg ml" role="tablist" aria-label="שנה">
          {years.map((y) => (
            <button key={y} role="tab" aria-selected={y === year} className={y === year ? "on" : ""} onClick={() => setYear(y)}>
              {y}
            </button>
          ))}
        </div>
      </div>

      <div className="kpis kpis4" data-testid="balance-kpis">
        <div className="kpi">
          <div className="l">הכנסות רבר {year}</div>
          <div className="v">{ik.v}</div>
          <small>
            {ik.v !== "—" && sum.expected ? `מזה ${nis(sum.expected)} צפוי · ` : ""}
            {ik.note ? <b className={missing.length ? "late" : undefined}>{ik.note}</b> : `${events.length} אירועים`}
          </small>
        </div>
        <div className="kpi">
          <div className="l">מזה רווח מספקים</div>
          <div className="v">{sum.profit ? nis(sum.profit) : "—"}</div>
          <small>מחיר ללקוח פחות עלות, בשורות עם עלות</small>
        </div>
        <div className="kpi">
          <div className="l">הוצאות העסק</div>
          <div className="v">{nis(sum.exp)}</div>
          <small>{expenses.length} הוצאות</small>
        </div>
        <div className="kpi">
          <div className="l">רווח נקי</div>
          <div className="v" style={{ color: ik.v === "—" ? undefined : sum.net >= 0 ? "var(--green)" : "var(--red)" }}>{ik.v === "—" ? "—" : nis(sum.net)}</div>
          <small>הכנסות רבר פחות הוצאות העסק · {VAT_NOTE}</small>
        </div>
      </div>
      <p className="muted" style={{ fontSize: 13, margin: "8px 0 0" }} data-testid="balance-turnover">
        מחזור האירועים (כסף של הזוגות, לא הכנסה של רבר): {nis(sum.turnover)}
      </p>
      {missing.length > 0 && (
        <div className="card cov-card" data-testid="balance-missing-fee" style={{ marginTop: 12 }}>
          <h2>💼 חסר שכר הפקה ({missing.length})</h2>
          <p className="muted" style={{ fontSize: 13.5 }}>באירועים האלה לא הוזן שכר הפקה (לא נסגר ולא צפוי), ולכן ההכנסה מהם לא נספרת. ממלאים בכרטיס, ב&quot;שכר הפקה&quot; (מצב מנהל).</p>
          <ul className="cov-list">
            {missing.slice(0, 50).map(({ l }) => (
              <li key={l.id}>
                <span>
                  <b>{l.name}</b> <small className="muted">{l.event_date ? shortDate(l.event_date) : "בלי תאריך"}</small>
                </span>
                <Link className="btn sm" href={`/leads/view?id=${encodeURIComponent(l.id)}`}>
                  + שכר הפקה
                </Link>
              </li>
            ))}
          </ul>
          {missing.length > 50 && <p className="muted">ועוד {missing.length - 50}…</p>}
        </div>
      )}

      <div className="bal-grid">
        <div className="card">
          <h2>📅 סיכום חודשי</h2>
          <div className="tablewrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>חודש</th>
                  <th>הכנסות רבר</th>
                  <th>הוצאות</th>
                  <th>רווח נקי</th>
                  <th className="bal-barcol" aria-hidden></th>
                </tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m.month} className={!m.income && !m.expenses ? "muted" : ""}>
                    <td>{monthLabel(m.month)}</td>
                    <td>
                      {m.income ? nis(m.income) : "—"}
                      {m.missingFee > 0 && <small className="late"> · חסר ב-{m.missingFee}</small>}
                    </td>
                    <td>{m.expenses ? nis(m.expenses) : "—"}</td>
                    <td>
                      <b style={{ color: m.net > 0 ? "var(--green)" : m.net < 0 ? "var(--red)" : undefined }}>{m.net ? nis(m.net) : "—"}</b>
                    </td>
                    <td className="bal-barcol" aria-hidden>
                      <div className="bal-bar">
                        <i style={{ width: `${(m.income / maxBar) * 100}%` }} />
                        <i className="out" style={{ width: `${(m.expenses / maxBar) * 100}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>הכנסות רבר (שכר הפקה + רווח מספקים) לפי חודש האירוע. הוצאות העסק לפי התאריך שלהן. {VAT_NOTE}.</p>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="card">
            <h2>
              ⬇️ זוגות שעוד צריכים לשלם <span className="r">{nis(owedToUs)}</span>
            </h2>
            <p className="muted" style={{ fontSize: 12.5, margin: "0 0 6px" }}>לפי תוכנית התשלומים של הזוג (כולל כסף שמגיע לספקים). לא הכנסה של רבר.</p>
            {open.owedToUs.length === 0 && <div className="muted">אין יתרות פתוחות</div>}
            {open.owedToUs.map(({ lead, amount }) => (
              <Link key={lead.id} href={`/leads/view?id=${lead.id}`} className="trow bal-row">
                <span>
                  {lead.name} <small className="muted">· {shortDate(lead.event_date)}</small>
                </span>
                <b className="ml">{nis(amount)}</b>
              </Link>
            ))}
          </div>
          <div className="card">
            <h2>
              ⬆️ עלויות ספקים שלא שולמו <span className="r">{nis(weOwe)}</span>
            </h2>
            {open.weOwe.length === 0 && <div className="muted">כל הספקים שולמו (או שלא הוזנו עלויות)</div>}
            {open.weOwe.map(({ lead, item, amount }) => (
              <Link key={lead.id + item.id} href={`/leads/view?id=${lead.id}`} className="trow bal-row">
                <span>
                  {item.supplier || item.service} <small className="muted">· {lead.name} · {shortDate(lead.event_date)}</small>
                </span>
                <b className="ml">{nis(amount)}</b>
              </Link>
            ))}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <h2>🎉 הכנסה לרבר לכל אירוע · {year}</h2>
        <div className="tablewrap">
          <table className="tbl" data-testid="balance-events">
            <thead>
              <tr>
                <th>תאריך</th>
                <th>אירוע</th>
                <th>שכר הפקה</th>
                <th>רווח מספקים</th>
                <th>הכנסה לרבר</th>
                <th>מחזור (כסף של הזוג)</th>
              </tr>
            </thead>
            <tbody>
              {events.map(({ l, b }) => (
                <tr key={l.id}>
                  <td>{shortDate(l.event_date)}</td>
                  <td>
                    <Link className="link" href={`/leads/view?id=${l.id}`}>
                      {l.event_type}: {l.name}
                    </Link>
                  </td>
                  <td>
                    {b.feeSource === "missing" ? (
                      <span className="tag t-red">{FEE_SOURCE_LABEL.missing}</span>
                    ) : (
                      <>
                        {nis(b.fee)} {b.feeSource === "expected" && <span className="tag t-gold">{FEE_SOURCE_LABEL.expected}</span>}
                      </>
                    )}
                  </td>
                  <td>
                    {b.profitLines ? nis(b.supplierProfit) : <span className="muted">—</span>}
                    {b.costNoPrice > 0 && <small className="muted"> · {b.costNoPrice} שורות עם עלות בלי מחיר</small>}
                  </td>
                  <td>
                    {b.feeSource === "missing" && !b.profitLines ? (
                      <span className="muted">—</span>
                    ) : (
                      <b style={{ color: b.income >= 0 ? "var(--green)" : "var(--red)" }}>{nis(b.income)}</b>
                    )}
                  </td>
                  <td className="muted">{b.turnover ? nis(b.turnover) : "—"}</td>
                </tr>
              ))}
              {!events.length && (
                <tr>
                  <td colSpan={6} className="muted">
                    אין אירועים סגורים ב-{year}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
          שכר הפקה: מה שנסגר בכרטיס, ואם עוד לא נסגר, הצפוי שהוזן (מסומן &quot;צפוי&quot;). רווח מספקים: מחיר ללקוח פחות עלות לרבר, רק בשורות שהוזנה בהן עלות. {VAT_NOTE}.
        </p>
      </div>

      <div className="card" style={{ marginTop: 20 }}>
        <h2>
          🧾 הוצאות העסק · {year}
          <button className="btn sm pri r" onClick={() => setEditing({ id: uid(), date: todayYmd(), amount: 0, category: EXPENSE_CATS[0], supplier: "" })}>
            + הוצאה
          </button>
        </h2>
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>תאריך</th>
                <th>קטגוריה</th>
                <th>למי</th>
                <th>סכום</th>
                <th>הערה</th>
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id} className="clickrow" onClick={() => setEditing(e)}>
                  <td>{shortDate(e.date)}</td>
                  <td>{e.category}</td>
                  <td>{e.supplier || "—"}</td>
                  <td>
                    <b>{nis(Number(e.amount) || 0)}</b>
                  </td>
                  <td className="muted">{e.note || ""}</td>
                </tr>
              ))}
              {!expenses.length && (
                <tr>
                  <td colSpan={5} className="muted">
                    עוד לא נרשמו הוצאות ב-{year}. שכירות, שיווק, רכב, משכורות: כל מה שלא קשור לאירוע מסוים.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && <ExpenseModal exp={editing} isNew={!db.expenses.some((x) => x.id === editing.id)} onClose={() => setEditing(null)} />}
    </>
  );
}

function ExpenseModal({ exp, isNew, onClose }: { exp: Expense; isNew: boolean; onClose(): void }) {
  const { save, remove, toast } = useStore();
  const [f, setF] = useState<Expense>(exp);
  return (
    <Modal title={isNew ? "הוצאה חדשה" : "עריכת הוצאה"} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await save("expenses", { ...f, amount: Number(f.amount) || 0, supplier: f.supplier.trim(), note: f.note?.trim() || undefined }, isNew ? undefined : exp);
          toast("ההוצאה נשמרה");
          onClose();
        }}
      >
        <div className="form">
          <div className="f">
            <FieldLabel>תאריך</FieldLabel>
            <input type="date" lang="he-IL" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
          <div className="f">
            <FieldLabel>סכום</FieldLabel>
            <input type="number" inputMode="numeric" required min={1} value={f.amount || ""} onChange={(e) => setF({ ...f, amount: Number(e.target.value) || 0 })} />
          </div>
          <div className="f">
            <FieldLabel>קטגוריה</FieldLabel>
            <input list="exp-cats" required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
            <datalist id="exp-cats">
              {EXPENSE_CATS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="f">
            <FieldLabel>למי (לא חובה)</FieldLabel>
            <input value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} />
          </div>
          <div className="f full">
            <FieldLabel>הערה</FieldLabel>
            <input value={f.note ?? ""} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </div>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn pri">שמירה</button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {!isNew && (
            <button
              type="button"
              className="btn danger ml"
              onClick={async () => {
                if (!(await askConfirm({ title: "למחוק את ההוצאה?", body: "ההוצאה תירד מהמאזן.", verb: "מחיקה" }))) return;
                await remove("expenses", exp.id);
                onClose();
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
