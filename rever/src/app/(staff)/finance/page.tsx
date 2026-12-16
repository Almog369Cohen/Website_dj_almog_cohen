"use client";
import { matchEvent } from "@/lib/eventList";
import { useState } from "react";
import { BackBar } from "@/components/BackBar";
import { Fold } from "@/components/Fold";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { VaultTabs } from "@/components/VaultTabs";
import { VaultGate } from "@/components/AdminMode";
import { MONTHS, nis, shortDate } from "@/lib/format";
import { FEE_SOURCE_LABEL, byMonth, duePays, moneyOf, reverIncomeOf, reverIncomeSummary } from "@/lib/money";
import { pipeline } from "@/lib/leads";
import { incomeKpi, kpiValue, moneyCoverage } from "@/lib/moneyCoverage";
import { waLink } from "@/lib/whatsapp";
import { HELP, HelpTip } from "@/components/Onboarding";

/**
 * כספים: תמונה מסכמת של כרטיסי הלקוחות. בלי הנהלת חשבונות, בלי הוצאות של העסק.
 * "הכנסות רבר" = שכר הפקה + רווח מספקים (reverIncomeSummary). כל השאר (סה"כ / שולם / נותר) הוא מחזור האירועים:
 * הכסף של הזוגות לפי הסכומים ותוכנית התשלומים שבכרטיס, לא הכנסה של רבר.
 */
export default function FinancePage() {
  return (
    <>
      <BackBar parent="/today" parentLabel="היום" title="כספים" section="כספת" mobileOnly />
      <VaultGate>
        <FinancePageInner />
      </VaultGate>
    </>
  );
}

function FinancePageInner() {
  const [fq, setFq] = useState("");
  const { db } = useStore();
  const router = useRouter();
  const vat = Number(db.settings[0]?.vat_rate) || 18;
  const won = db.leads.filter((l) => l.status === "won");
  const inc = reverIncomeSummary(won, vat);
  // "—" ולא ₪0 / סכום חלקי קטן כשרוב האירועים בלי שכר הפקה
  const ik = incomeKpi({ events: inc.events, missing: inc.missingFee.length, counted: inc.rows.filter((x) => x.r.feeSource !== "missing" || x.r.profitLines > 0).length }, nis(inc.income));
  const rows = won
    .map((l) => ({ l, m: moneyOf(l), r: reverIncomeOf(l, vat) }))
    .sort((a, b) => (a.l.event_date ?? "9").localeCompare(b.l.event_date ?? "9"));
  const total = rows.reduce((s, r) => s + r.m.total, 0);
  const paid = rows.reduce((s, r) => s + r.m.paid, 0);
  const due = duePays(won, 14);
  const dueSum = due.reduce((s, d) => s + (Number(d.pay.amount) || 0), 0);
  const months = byMonth(db.leads);
  const maxMonth = Math.max(1, ...months.map((m) => m.total));
  const pipe = pipeline(db.leads);
  const quotes = db.leads.filter((l) => l.status === "quote").sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
  // כיסוי: כמה אירועים סגורים באמת עם סכום. ₪0 שנובע מחוסר בנתונים לא מוצג כעובדה
  const cov = moneyCoverage(won);
  const k = (value: number) => kpiValue(cov, nis(value));
  const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

  return (
    <>
      <VaultTabs />
      <div className="top">
        <div>
          <h1>כספים</h1><HelpTip text={HELP.finance} />
          <div className="sub">הכנסות רבר (שכר הפקה + רווח מספקים), ומחזור האירועים: כמה הזוגות משלמים, מה שולם ומה מגיע</div>
        </div>
      </div>

      {cov.low && (
        <div className="card cov-card" data-testid="money-coverage">
          <h2>📉 רוב האירועים עוד בלי סכום</h2>
          <p>
            <b>{cov.won}</b> אירועים סגורים · <b>{cov.withTotal}</b> עם סכום · <b>{cov.withPlan}</b> עם תוכנית תשלומים
          </p>
          <p className="muted" style={{ fontSize: 13.5 }}>
            לכן הסכומים למעלה מסומנים &quot;—&quot; ולא ₪0. אפשר למלא אותם מתיקי האירוע (ייבוא), או ידנית לכל אירוע.{" "}
            <Link className="link" href="/settings#connections">
              לייבוא תיקי האירוע ←
            </Link>
          </p>
          <h3 style={{ marginTop: 10 }}>אירועים בלי סכום ({cov.missing.length})</h3>
          <ul className="cov-list">
            {cov.missing.slice(0, 50).map((l) => (
              <li key={l.id}>
                <span>
                  <b>{l.name}</b> <small className="muted">{l.event_date ? shortDate(l.event_date) : "בלי תאריך"}</small>
                </span>
                <Link className="btn sm" href={`/events/view?id=${encodeURIComponent(l.id)}#payments`}>
                  + סכום
                </Link>
              </li>
            ))}
          </ul>
          {cov.missing.length > 50 && <p className="muted">ועוד {cov.missing.length - 50}…</p>}
        </div>
      )}
      <div className="kpis">
        <div className="kpi" data-testid="kpi-rever-income">
          <div className="l">הכנסות רבר</div>
          <div className="v">{ik.v}</div>
          <small>
            {ik.v !== "—" && inc.feeExpected ? `מזה ${nis(inc.feeExpected)} צפוי · ` : ""}
            {ik.note ?? `${inc.events} אירועים`}
          </small>
        </div>
        <div className="kpi">
          <div className="l">מחזור האירועים (כסף של הזוג)</div>
          <div className="v">{k(total).v}</div>
          <small>
            {won.length} אירועים{k(total).note ? ` · ${k(total).note}` : ""}
          </small>
        </div>
        <div className="kpi">
          <div className="l">הזוגות שילמו</div>
          <div className="v" style={{ color: k(paid).v === "—" ? undefined : "var(--green)" }}>{k(paid).v}</div>
          <small>{k(paid).v === "—" ? k(paid).note : `${total ? Math.round((paid / total) * 100) : 0}% מהסכום`}</small>
        </div>
        <div className="kpi">
          <div className="l">נותר לזוגות לשלם</div>
          <div className="v">{k(Math.max(0, total - paid)).v}</div>
          <small>{k(total).v === "—" ? k(total).note : `${rows.filter((r) => r.m.remaining > 0).length} לקוחות עם יתרה`}</small>
        </div>
        <div className="kpi">
          <div className="l">מגיע בשבועיים</div>
          <div className="v" style={{ color: due.some((d) => d.late) ? "var(--red)" : undefined }}>{nis(dueSum)}</div>
          <small>{due.filter((d) => d.late).length ? `${due.filter((d) => d.late).length} באיחור` : `${due.length} תשלומים`}</small>
        </div>
      </div>

      <div className="grid2" style={{ alignItems: "start" }}>
        <div className="card" style={{ padding: 0 }}>
          <h2 style={{ padding: "18px 20px 0" }}>👥 לקוחות וסכומים</h2>
          {rows.length > 5 && (
            <div style={{ padding: "8px 20px 0" }}>
              <input className="search" type="search" style={{ width: "100%" }} placeholder="🔍 חיפוש זוג: שם, מקום, טלפון" value={fq} onChange={(e) => setFq(e.target.value)} aria-label="חיפוש לקוח" />
            </div>
          )}
          <div className="tablewrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>לקוח</th>
                  <th>אירוע</th>
                  <th>לרבר</th>
                  <th>מחזור (הזוג)</th>
                  <th>שולם</th>
                  <th>נותר</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted">
                      עוד אין אירועים סגורים.
                    </td>
                  </tr>
                )}
                {fq.trim() && !rows.some(({ l }) => matchEvent(l, fq)) && (
                  <tr>
                    <td colSpan={7} className="muted">
                      לא נמצא לקוח
                    </td>
                  </tr>
                )}
                {rows.filter(({ l }) => !fq.trim() || matchEvent(l, fq)).map(({ l, m, r }) => (
                  <tr key={l.id} className="click" onClick={() => router.push(`/events/view?id=${l.id}#payments`)}>
                    <td>
                      <b>{l.name}</b>
                      <div className="muted" style={{ fontSize: 13 }}>{l.event_type}</div>
                    </td>
                    <td className="num">{shortDate(l.event_date)}</td>
                    <td className="num">
                      {r.feeSource === "missing" && !r.profitLines ? (
                        <span className="tag t-red" title="לא הוזן שכר הפקה">{FEE_SOURCE_LABEL.missing}</span>
                      ) : (
                        <>
                          {nis(r.income)}
                          {r.feeSource === "expected" && <div className="muted" style={{ fontSize: 12 }}>{FEE_SOURCE_LABEL.expected}</div>}
                        </>
                      )}
                    </td>
                    <td className="num">{m.total > 0 ? nis(m.total) : <span className="muted" title="עוד לא הוזן סכום">— + סכום</span>}</td>
                    <td className="num" style={{ color: "var(--green)" }}>{m.total > 0 || m.paid > 0 ? nis(m.paid) : "—"}</td>
                    <td className="num">
                      <b className={m.remaining > 0 ? "late" : ""}>{m.total > 0 ? nis(m.remaining) : "—"}</b>
                      {m.late > 0 && <div className="late" style={{ fontSize: 12 }}>{m.late} באיחור</div>}
                    </td>
                    <td style={{ minWidth: 90 }}>
                      <div className="progress">
                        <span style={{ width: `${m.total ? Math.min(100, (m.paid / m.total) * 100) : 0}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <Fold id="fin-due" title="💳 תשלומים שמגיעים" summary={due.length ? `${due.length} בשבועיים הקרובים ובאיחור` : "אין"} defaultOpen>
          <div className="card">
            <h2>
              💳 תשלומים שמגיעים
              <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
                שבועיים קרובים ובאיחור
              </span>
            </h2>
            {due.length === 0 && (
              <div className="muted" style={{ fontSize: 14 }}>
                אין תשלומים שמגיעים בשבועיים הקרובים. <Link className="link" href="/events">לבדוק תוכניות תשלום באירועים ←</Link>
              </div>
            )}
            {due.map(({ lead, pay, days, late }) => (
              <div key={lead.id + pay.id} className="trow">
                <span>
                  <Link className="link" href={`/events/view?id=${lead.id}#payments`}>
                    {lead.name}
                  </Link>{" "}
                  · {pay.name || "תשלום"}
                  {pay.to ? <span className="muted"> · ל{pay.to}</span> : null}
                </span>
                <span className="ml">{late ? <span className="tag t-red">באיחור {-days} ימים</span> : <span className="tag t-gold">{days === 0 ? "היום" : `עד ${shortDate(pay.due)}`}</span>}</span>
                <b className="num">{nis(pay.amount)}</b>
                <a
                  className="ib wa"
                  target="_blank"
                  rel="noreferrer"
                  title="תזכורת בוואטסאפ"
                  aria-label={`תזכורת בוואטסאפ: ${lead.name}`}
                  href={waLink(lead.phone, `היי ${lead.name}, תזכורת קטנה: ${pay.name || "התשלום"} על סך ${nis(pay.amount)} ${late ? "היה אמור להשתלם" : "צריך להשתלם"} עד ${shortDate(pay.due)}. תודה! 🙏`)}
                >
                  💬
                </a>
              </div>
            ))}
          </div>
          </Fold>

          <Fold id="fin-months" title="📅 מחזור לפי חודש האירוע">
          <div className="card">
            <h2>📅 מחזור לפי חודש האירוע</h2>
            <p className="muted" style={{ fontSize: 12.5, margin: "0 0 6px" }}>כסף של הזוגות (לא הכנסה של רבר). ההכנסות לפי חודש: במאזן.</p>
            {months.length === 0 && <div className="muted" style={{ fontSize: 14 }}>אין אירועים עם תאריך.</div>}
            {months.map((m) => (
              <div key={m.month} className="month-row">
                <span className="mm">{monthLabel(m.month)}</span>
                <div className="mbar" title={`שולם ${nis(m.paid)} מתוך ${nis(m.total)}`}>
                  <span className="t" style={{ width: `${(m.total / maxMonth) * 100}%` }}>
                    <span className="p" style={{ width: `${m.total ? (m.paid / m.total) * 100 : 0}%` }} />
                  </span>
                </div>
                <span className="mv">
                  <b>{nis(m.total)}</b>
                  <small>
                    {m.events} אירועים · שולם {nis(m.paid)}
                  </small>
                </span>
              </div>
            ))}
          </div>
          </Fold>

          <Fold id="fin-quotes" title="📄 הצעות מחיר פתוחות" summary={`${pipe.count} · ${nis(pipe.total)}`}>
          <div className="card">
            <h2>
              📄 הצעות מחיר פתוחות
              <span className="r muted" style={{ fontSize: 13, fontWeight: 500 }}>
                מחזור {nis(pipe.total)} · {pipe.count}
              </span>
            </h2>
            {quotes.length === 0 && (
              <div className="muted" style={{ fontSize: 14 }}>
                אין הצעות מחיר פתוחות. <Link className="link" href="/leads?pipe=meeting">ללידים אחרי פגישה ←</Link>
              </div>
            )}
            {quotes.map((l) => (
              <div key={l.id} className="trow">
                <Link className="link" href={`/leads/view?id=${l.id}`}>
                  {l.name}
                </Link>
                <span className="muted" style={{ fontSize: 13 }}>
                  {l.event_type}
                  {l.event_date ? ` · ${shortDate(l.event_date)}` : ""}
                </span>
                <b className="ml num">{l.price ? nis(l.price) : "—"}</b>
              </div>
            ))}
          </div>
          </Fold>
        </div>
      </div>
    </>
  );
}
