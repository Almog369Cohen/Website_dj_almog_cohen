"use client";
import { useStore } from "@/lib/store";
import { Board, Section } from "./Board";
import { Checklist } from "./Checklist";
import { MoneyPanel } from "./MoneyPanel";
import { EventSuppliers } from "./EventSuppliers";
import { SupplierLayoutPicker } from "./SupplierLayoutPicker";
import { CommitArea, CommitInput, FieldLabel } from "./ui";
import { CHECKS, isDone, type PlanView } from "@/lib/events";
import { CLIENT_STEP_LABELS, DEFAULT_CLIENT_STEPS, clientReadiness } from "@/lib/portal";
import { parseCheckTemplate } from "@/lib/eventTemplates";
import { isVisibleItem, moneyItems } from "@/lib/money";
import { parseTasks } from "@/lib/tasks";
import { PORTAL_SECTIONS, type EventPlan, type Lead, type PortalSection } from "@/lib/types";

/**
 * "מה הלקוח רואה" כמרכז שליטה (אלמוג 12.12: "לערוך פה כל דבר בקליק, בצורה נוחה").
 * כל חלק הוא Section: מימין המתג (portal_sections), שורת סיכום ("5 מתוך 8 שורות לו״ז מוצגות"), ובקליק עריכה מלאה במקום.
 * אותם רכיבים ואותה שמירה כמו בלשוניות (savePlan / updateLead): אין מקור נתונים שני. הפרטיות לא משתנה: הכל === true.
 * timeline / tasks: רכיבים של כרטיס האירוע (מגיעים מבחוץ). tasksExtra: מקום לכפתורי "➕ מקבץ" / "שמור כמקבץ" (dev3).
 */
type Parse = <X>(s: string | undefined, d: X) => X;
const parse: Parse = (s, d) => {
  try {
    return s ? JSON.parse(s) : d;
  } catch {
    return d;
  }
};

type Flag = (k: string, on: boolean) => void;
/** המתג של החלק (מימין לכותרת). ברמת המודול: לא נבנה מחדש בכל רינדור (הפוקוס נשאר אחרי לחיצה) */
function Sw({ k, name, on, flag }: { k: string; name: string; on: boolean; flag: Flag }) {
  return (
    <label className="switch" title={on ? "מוצג לזוג" : "מוסתר מהזוג"}>
      <input type="checkbox" aria-label={`הלקוח רואה: ${name}`} checked={on} onChange={(e) => flag(k, e.target.checked)} />
      <span />
    </label>
  );
}
/** מתג משנה בתוך חלק ("גם הטלפון האישי", "תוכנית תשלומים") */
function Sub({ k, name, hint, enabled, raw, flag }: { k: string; name: string; hint: string; enabled: boolean; raw: Record<string, unknown>; flag: Flag }) {
  return (
    <div className={"trow cc-sub" + (enabled ? "" : " muted")}>
      <span>
        {name} <span className="muted" style={{ fontSize: 13 }}>({hint})</span>
      </span>
      <label className="switch ml">
        <input type="checkbox" aria-label={`הלקוח רואה: ${name}`} disabled={!enabled} checked={raw[k] === true} onChange={(e) => flag(k, e.target.checked)} />
        <span />
      </label>
    </div>
  );
}

export function ClientControl({
  l,
  v,
  fresh,
  savePlan,
  raw,
  sections,
  timeline,
  tasks,
  tasksExtra,
  onOpenTab,
}: {
  l: Lead;
  v: PlanView;
  fresh: () => PlanView;
  savePlan: (p: Partial<EventPlan>) => void | Promise<void>;
  raw: Record<string, unknown>;
  sections: Record<PortalSection, boolean>;
  timeline: React.ReactNode;
  tasks: React.ReactNode;
  tasksExtra?: React.ReactNode;
  onOpenTab(id: string): void;
}) {
  const { db, can, updateLead } = useStore();
  const save = (p: Partial<EventPlan>) => void savePlan(p);
  const flag = (k: string, on: boolean) => save({ portal_sections: JSON.stringify({ ...raw, ...sections, [k]: on }) });
  const label = (id: PortalSection) => PORTAL_SECTIONS.find((s) => s.id === id)!.label;
  const off = (on: boolean, s: string) => (on ? s : `מוסתר · ${s}`);

  // סיכומים
  const steps = parse<string[]>(v.plan.client_steps, DEFAULT_CLIENT_STEPS);
  const r = clientReadiness(v, v.plan.client_steps); // מה שהזוג רואה בפועל (כמו clientView), לא המוכנות של הצוות
  // פריט שהוסתר בתבנית הצ'קליסט לא מוצע. אם כבר נבחר הוא נשאר ברשימה, כדי שאפשר יהיה לכבות אותו (הזוג עדיין רואה אותו)
  const tplHidden = new Set(parseCheckTemplate(db.settings[0]?.check_template).items.filter((i) => i.hidden).map((i) => i.id));
  const stepChoices = CHECKS.filter((c) => !tplHidden.has(c.id) || steps.includes(c.id));
  const ctasks = parseTasks(v.plan.client_tasks);
  const guests = (db.guests ?? []).filter((g) => g.lead_id === l.id);
  const heads = guests.reduce((s, g) => s + (Number(g.count) || 1), 0);
  const yes = guests.filter((g) => g.rsvp === "yes").reduce((s, g) => s + (Number(g.count) || 1), 0);
  const tl = v.timeline;
  const tlShown = tl.filter((t) => t.show_client === true && t.title).length; // כמו clientView: רק שורה שסומנה "ללקוח"
  const items = moneyItems(l);
  const itemsShown = items.filter(isVisibleItem).length;
  const sup = v.suppliers;
  const supShown = sup.filter((s) => s.show_client).length;
  const producer = db.members.find((m) => m.id === l.assigned_to);

  return (
    <div className="cc" id="portal-sections" data-testid="client-control">
      <Board id="client-control" scope={l.id}>
        <Section
          id="status"
          title={label("status")}
          width="full"
          lazy
          start={<Sw k="status" name={label("status")} on={sections.status} flag={flag} />}
          summary={off(sections.status, r.ids.length ? `${r.ids.length} שלבים מוצגים · הזוג רואה ${r.pct}%` : "לא נבחרו שלבים")}
        >
          <h3 className="cc-h3">השלבים שהזוג רואה</h3>
          {stepChoices.map((c) => (
            <div key={c.id} className="trow">
              <span className={steps.includes(c.id) ? "" : "muted"}>
                {isDone(v, c.id) ? "✓" : "⏳"} {CLIENT_STEP_LABELS[c.id] ?? c.label}
              </span>
              <label className="switch ml">
                <input
                  type="checkbox"
                  aria-label={`שלב ללקוח: ${CLIENT_STEP_LABELS[c.id] ?? c.label}`}
                  checked={steps.includes(c.id)}
                  onChange={(e) => save({ client_steps: JSON.stringify(e.target.checked ? [...steps, c.id] : steps.filter((x) => x !== c.id)) })}
                />
                <span />
              </label>
            </div>
          ))}
          <h3 className="cc-h3">הצ&apos;קליסט (מה שמסומן ✓ כאן מסומן גם לזוג)</h3>
          <Checklist v={v} fresh={fresh} savePlan={save} head={false} />
        </Section>

        <Section id="tasks" title={label("tasks")} width="full" lazy start={<Sw k="tasks" name={label("tasks")} on={sections.tasks} flag={flag} />} summary={off(sections.tasks, `${ctasks.length} משימות · ${ctasks.filter((t) => !t.done).length} פתוחות`)}>
          {/* מקום לכפתורי המקבצים של dev3 ("➕ מקבץ", "שמור כמקבץ / כברירת מחדל") */}
          <div className="cc-slot" data-slot="couple-task-packs">
            {tasksExtra}
          </div>
          {tasks}
        </Section>

        <Section id="guests" title={label("guests")} width="full" lazy start={<Sw k="guests" name={label("guests")} on={sections.guests} flag={flag} />} summary={off(sections.guests, guests.length ? `${heads} מוזמנים · ${yes} אישרו הגעה` : "עוד אין מוזמנים")}>
          <div className="cc-kpis">
            <div>
              <small>מוזמנים</small>
              <b>{guests.length ? heads : "—"}</b>
            </div>
            <div>
              <small>אישרו הגעה</small>
              <b>{guests.length ? yes : "—"}</b>
            </div>
            <div>
              <small>לא יגיעו</small>
              <b>{guests.length ? guests.filter((g) => g.rsvp === "no").reduce((s, g) => s + (Number(g.count) || 1), 0) : "—"}</b>
            </div>
          </div>
          <Sub k="guest_notes" name="📝 הערות הצוות על מוזמנים" hint="הערות שהזוג עצמו כתב תמיד גלויות לו" enabled={sections.guests} raw={raw} flag={flag} />
          <button type="button" className="btn sm" onClick={() => onOpenTab("guests")}>
            לרשימת המוזמנים ←
          </button>
        </Section>

        <Section
          id="timeline"
          title={label("timeline")}
          width="full"
          lazy
          start={<Sw k="timeline" name={label("timeline")} on={sections.timeline} flag={flag} />}
          summary={off(sections.timeline, tl.length ? `${tlShown} מתוך ${tl.length} שורות לו״ז מוצגות` : "עוד אין לו״ז")}
        >
          {/* "להציג לזוג את כל שורות הערב" כבר בתוך הלו״ז (tl-show-all) */}
          {timeline}
        </Section>

        {can("prices") && (
          <Section
            id="payments"
            title={label("payments")}
            width="full"
            lazy
            start={<Sw k="payments" name={label("payments")} on={sections.payments} flag={flag} />}
            summary={off(sections.payments, items.length ? `${itemsShown} מתוך ${items.length} שורות מוצגות${raw.payment_plan === true ? " · עם תוכנית תשלומים" : ""}` : "עוד אין שורות")}
          >
            <Sub k="payment_plan" name="🧾 תוכנית התשלומים" hint="סכומים ותאריכים, כמה שולם וכמה נותר" enabled={sections.payments} raw={raw} flag={flag} />
            <MoneyPanel l={l} compact />
          </Section>
        )}

        <Section id="suppliers" title={label("suppliers")} width="full" lazy start={<Sw k="suppliers" name={label("suppliers")} on={sections.suppliers} flag={flag} />} summary={off(sections.suppliers, sup.length ? `${supShown} מתוך ${sup.length} ספקים מוצגים` : "עוד אין ספקים")}>
          <EventSuppliers v={v} fresh={fresh} savePlan={save} />
          <SupplierLayoutPicker plan={v.plan} savePlan={savePlan} />
        </Section>

        <Section id="details" title={label("details")} width="full" lazy start={<Sw k="details" name={label("details")} on={sections.details} flag={flag} />} summary={off(sections.details, [l.venue, l.guests ? `${l.guests} מוזמנים` : ""].filter(Boolean).join(" · ") || "עוד לא מולא")}>
          <div className="form">
            <div className="f">
              <FieldLabel>מקום האירוע</FieldLabel>
              <CommitInput live="lead:venue" value={l.venue ?? ""} onCommit={(val) => updateLead(l, { venue: val.trim() || undefined })} />
            </div>
            <div className="f">
              <FieldLabel>כמה מוזמנים</FieldLabel>
              <CommitInput live="lead:guests" inputMode="numeric" value={l.guests ? String(l.guests) : ""} onCommit={(val) => updateLead(l, { guests: Number(val.replace(/\D/g, "")) || undefined })} />
            </div>
            <div className="f full">
              <FieldLabel>מה שסיכמנו עם הלקוח</FieldLabel>
              <CommitArea live="plan:requests" maxLength={5000} value={v.plan.requests ?? ""} onCommit={(val) => save({ requests: val || undefined })} />
            </div>
            <div className="f">
              <FieldLabel>איש קשר ביום האירוע</FieldLabel>
              <CommitInput live="plan:contact_name" value={v.plan.contact_name ?? ""} onCommit={(val) => save({ contact_name: val || undefined })} />
            </div>
          </div>
          <Sub k="day_contact" name="📞 שם איש הקשר ביום האירוע" hint="רק השם, בתוך פרטי האירוע. הטלפון לא נחשף" enabled={sections.details} raw={raw} flag={flag} />
        </Section>

        <Section id="producer" title="👤 המפיק/ה שלכם" width="full" lazy start={<Sw k="producer" name="👤 המפיק/ה שלכם" on={raw.producer === true} flag={flag} />} summary={off(raw.producer === true, producer?.name ? `${producer.name}${raw.producer_phone === true ? " · עם הטלפון האישי" : ""}` : "אין מטפל בליד")}>
          <div className="form">
            <div className="f">
              <FieldLabel>מי מטפל/ת באירוע</FieldLabel>
              <select value={l.assigned_to ?? ""} onChange={(e) => updateLead(l, { assigned_to: e.target.value || undefined })}>
                <option value="">אין מטפל</option>
                {db.members.filter((m) => m.active || m.id === l.assigned_to).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.title ? ` · ${m.title}` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Sub k="producer_phone" name="📱 גם הטלפון האישי של המפיק/ה" hint={producer?.phone ? "בלי זה הזוג מקבל את טלפון העסק" : "אין טלפון שמור"} enabled={raw.producer === true} raw={raw} flag={flag} />
        </Section>
      </Board>
    </div>
  );
}
