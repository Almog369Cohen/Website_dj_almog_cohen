"use client";
import Link from "next/link";
import { askConfirm } from "@/lib/confirm";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { uid } from "@/lib/format";
import { EVENT_TYPES, type Lead } from "@/lib/types";
import { wonPatch } from "@/lib/leads";
import { UnlockModal, useAdminMode } from "./AdminMode";
import { FeeFields } from "./ProductionFee";
import { GUEST_RANGES, REGIONS, handlingOf } from "@/lib/leadSheet";
import { parsePreferred, preferredLabel } from "@/lib/preferredDate";
import { ageDays } from "@/lib/followPlan";
import { isLost } from "@/lib/leadList";
import { useReopen } from "./LeadActions";
import { Field, Modal } from "./ui";
import { useEnterBlocked } from "@/lib/enterSubmit";

/** מקור: חובה לבחור (בלי ברירת מחדל, כדי שהסטטיסטיקה של המקורות תהיה אמיתית) */
export const NEW_LEAD_SOURCES = ["שאלון", "פייסבוק", "אינסטגרם", "המלצה", "ידני", "אחר"];
/** "➕ אירוע חדש" (בלי קמפיין): המקור כברירת מחדל */
export const MANUAL_SOURCE = "ידני";
export const MANUAL_EVENT_LOG = "📋 נוצר כאירוע ידני";
/** טלפון להשוואה: 9 הספרות האחרונות (05x / 9725x / עם מקפים = אותו מספר) */
export const phoneKey = (p?: string) => String(p ?? "").replace(/\D/g, "").slice(-9);
const ago = (days: number) => (days < 31 ? `לפני ${days} ימים` : days < 365 ? `לפני ${Math.round(days / 30)} חודשים` : `לפני ${(days / 365).toFixed(1)} שנים`);

/** כל הלידים עם אותו טלפון, כולל לא רלוונטי / נסגרו / בארכיון */
export function samePhone(leads: Lead[], phone: string): Lead[] {
  const k = phoneKey(phone);
  if (k.length < 9) return [];
  return leads.filter((l) => phoneKey(l.phone) === k || String(l.contacts ?? "").replace(/\D/g, "").includes(k));
}

/**
 * asEvent = "➕ אירוע חדש" (עמוד האירועים / ＋ בטלפון): אותו טופס, נשמר ישר כלקוח סגור (wonPatch, כמו WonModal).
 * חובה: שם, טלפון, סוג אירוע. רשות: תאריך, מקום, מוזמנים, מטפל/ת, מקור ("ידני"), שכר הפקה רק במצב מנהל.
 * כפילות לפי טלפון: "להפוך אותו לאירוע" (onMakeEvent → WonModal על הליד הקיים) או "ליצור בכל זאת".
 * דף הזוג לא נפתח ולא נשלח כלום: אין event_plan עד שהצוות פותח את הכרטיס.
 *
 * טופס "ליד חדש" אחד (כפתור ＋ הצף וגם "+ ליד חדש" ברשימה): שם וטלפון חובה, תאריך מועדף (טקסט חופשי או לוח שנה),
 * מוזמנים / אזורים בצ'יפים, מקור בלי ברירת מחדל, מטפל = אני, הערות שיחה. בדיקת כפילות חיה לפי טלפון בכל הלידים.
 */
export function NewLeadForm({ onClose, onSaved, asEvent = false, onMakeEvent }: { onClose(): void; onSaved?(l: Lead): void; asEvent?: boolean; onMakeEvent?(l: Lead): void }) {
  const { db, archived, save, log, me, toast, settings } = useStore();
  const am = useAdminMode();
  const [askPin, setAskPin] = useState(false);
  const [eventType, setEventType] = useState("");
  const [date, setDate] = useState("");
  const [venue, setVenue] = useState("");
  const [guestsN, setGuestsN] = useState("");
  const [fee, setFee] = useState<Pick<Lead, "fee_type" | "fee_value" | "fee_vat">>({});
  const [dupOk, setDupOk] = useState(""); // "ליצור בכל זאת": לטלפון הזה
  const reopen = useReopen();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pref, setPref] = useState("");
  const [guests, setGuests] = useState("");
  const [regions, setRegions] = useState<string[]>([]);
  const [source, setSource] = useState(asEvent ? MANUAL_SOURCE : "");
  const [owner, setOwner] = useState(me?.id ?? "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const all = useMemo(() => [...db.leads, ...archived], [db.leads, archived]);
  const dups = useMemo(() => samePhone(all, phone), [all, phone]);
  const p = parsePreferred(pref, new Date().toISOString().slice(0, 10));
  const dupBlock = asEvent && dups.length > 0 && dupOk !== phoneKey(phone);
  const ok = !!name.trim() && phoneKey(phone).length >= 9 && !!source && (!asEvent || !!eventType) && !dupBlock;
  // Enter כשהכפתור מושבת: אותה הודעה, עם מה שחסר (לפני כן: רק "צריך לבחור מקור" / "סוג אירוע" אחרי שם)
  const [tried, setTried] = useState(false);
  const formRef = useEnterBlocked<HTMLFormElement>(() => setTried(true));
  const why = !name.trim() ? "צריך למלא שם" : phoneKey(phone).length < 9 ? "צריך טלפון מלא" : asEvent && !eventType ? "צריך לבחור סוג אירוע" : !source ? "צריך לבחור מקור" : dupBlock ? "יש כבר ליד עם הטלפון הזה (למעלה)" : "";
  const hint = tried ? why : asEvent ? (name.trim() && !eventType ? "צריך לבחור סוג אירוע" : "") : !source && name.trim() ? "צריך לבחור מקור" : "";
  const submit = async () => {
    if (!ok || busy) return;
    if (asEvent) return submitEvent();
    if (dups.length && !(await askConfirm({ title: "ליצור ליד נוסף עם אותו טלפון?", body: `כבר קיים: ${dups[0].name}.`, verb: "יצירה בכל זאת", danger: false, enterConfirms: true }))) return;
    setBusy(true);
    setErr("");
    const now = new Date();
    const l: Lead = {
      id: uid(),
      name: name.trim(),
      phone: phone.trim(),
      event_type: "חתונה",
      source,
      status: "new",
      created_at: now.toISOString(),
      inquiry_at: now.toISOString().slice(0, 10),
      next_followup: now.toISOString(),
      followup_note: "לשלוח הודעת היכרות",
      assigned_to: owner || undefined,
      ...(pref.trim() ? { preferred_date: pref.trim() } : {}),
      ...(guests ? { guests_text: guests } : {}),
      ...(regions.length ? { regions: JSON.stringify(regions) } : {}),
      ...(notes.trim() ? { call_notes: notes.trim() } : {}),
    };
    const saved = await save("leads", l);
    setBusy(false);
    if (saved === false) return setErr("הליד לא נשמר. בדקו את החיבור ונסו שוב");
    await log(l.id, "created", `ליד חדש נוסף (${source})`);
    toast("✓ נשמר");
    onSaved?.(l);
    onClose();
  };
  /** שמירה אחת: ליד שנולד כאירוע (status won) + שורה בהיסטוריה. הטריגר בשרת (023) יוצר את משימות הצוות מהתבנית */
  const submitEvent = async () => {
    setBusy(true);
    setErr("");
    const now = new Date();
    const l: Lead = {
      id: uid(),
      name: name.trim(),
      phone: phone.trim(),
      event_type: eventType,
      source,
      created_at: now.toISOString(),
      inquiry_at: now.toISOString().slice(0, 10),
      ...(venue.trim() ? { venue: venue.trim() } : {}),
      ...(notes.trim() ? { call_notes: notes.trim() } : {}),
      ...(wonPatch({ date, owner, guests: guestsN, fee, adminOn: am.on }) as Pick<Lead, "status">),
    };
    for (const k of Object.keys(l) as (keyof Lead)[]) if (l[k] === undefined) delete l[k];
    const saved = await save("leads", l);
    setBusy(false);
    if (saved === false) return setErr("האירוע לא נשמר. בדקו את החיבור ונסו שוב");
    await log(l.id, "created", MANUAL_EVENT_LOG);
    toast("✓ נפתח כרטיס אירוע");
    onSaved?.(l);
    onClose();
  };
  if (asEvent)
    return (
      <Modal title="📋 אירוע חדש" onClose={onClose}>
        <form
          ref={formRef}
          className="form nlf"
          data-testid="new-event-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label="שם הזוג / הלקוח *" full>
            <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: דנה כהן ויובל לוי" maxLength={120} autoComplete="name" enterKeyHint="done" />
          </Field>
          <Field label="טלפון *">
            <input required type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="050-0000000" />
          </Field>
          <Field label="סוג אירוע *">
            <select required value={eventType} onChange={(e) => setEventType(e.target.value)}>
              <option value="">— לבחור</option>
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          {dups.length > 0 && (
            <div className="banner warn full nlf-dup" role="alert" data-testid="new-event-dup">
              {dups.slice(0, 3).map((d) => (
                <div key={d.id}>
                  יש כבר ליד: <b>{d.name}</b> · {d.status === "won" ? "כבר אירוע" : d.archived_at ? "בארכיון" : handlingOf(d) || "חדש"} · פנו {ago(ageDays(d))}{" "}
                  {d.status === "won" ? (
                    <Link className="link" href={`/events/view?id=${encodeURIComponent(d.id)}`} onClick={onClose}>
                      לכרטיס האירוע
                    </Link>
                  ) : (
                    onMakeEvent &&
                    !d.archived_at && (
                      <button type="button" className="btn sm" onClick={() => onMakeEvent(d)}>
                        להפוך אותו לאירוע
                      </button>
                    )
                  )}
                </div>
              ))}
              {dupBlock && (
                <button type="button" className="link" onClick={() => setDupOk(phoneKey(phone))}>
                  ליצור בכל זאת
                </button>
              )}
            </div>
          )}
          <Field label="תאריך האירוע (אפשר לקבוע אחר כך)">
            <input type="date" lang="he-IL" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="מקום">
            <input value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="אולם / גן / מקום" maxLength={120} />
          </Field>
          <Field label="כמות מוזמנים">
            <input type="number" min={0} inputMode="numeric" value={guestsN} onChange={(e) => setGuestsN(e.target.value)} />
          </Field>
          <Field label="מי מטפל">
            <select value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">— לא משויך</option>
              {db.members
                .filter((m) => m.active)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </Field>
          <fieldset className="full nlf-chips">
            <legend>מקור</legend>
            {NEW_LEAD_SOURCES.map((s) => (
              <button type="button" key={s} className={"chip" + (source === s ? " on" : "")} aria-pressed={source === s} onClick={() => setSource(s)}>
                {s}
              </button>
            ))}
          </fieldset>
          {am.allowed && (
            <div className="full">
              {am.on ? (
                <FeeFields value={fee} vat={Number(settings.vat_rate) || 18} onChange={setFee} />
              ) : (
                <button type="button" className="btn" onClick={() => setAskPin(true)}>
                  🔒 מצב מנהל להזנת שכר ההפקה
                </button>
              )}
            </div>
          )}
          <Field label="הערות" full>
            <textarea rows={2} maxLength={5000} enterKeyHint="done" placeholder="Enter לשמירה · Shift+Enter לשורה חדשה" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {err && <div className="banner err full" role="alert">{err}</div>}
          <div className="mfoot full">
            <button className="btn pri" disabled={!ok || busy}>
              {busy ? "שומר…" : "יצירת אירוע"}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              ביטול
            </button>
            {hint && <small className="muted" role="status" data-testid="nlf-why">{hint}</small>}
          </div>
        </form>
        {askPin && <UnlockModal onClose={() => setAskPin(false)} />}
      </Modal>
    );
  return (
    <Modal title="👥 ליד חדש" onClose={onClose}>
      <form
        ref={formRef}
        className="form nlf"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="full">
          שם הזוג *
          <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: דנה כהן ויובל לוי" maxLength={120} autoComplete="name" enterKeyHint="done" />
        </label>
        <label className="full">
          טלפון *
          <input required type="tel" inputMode="tel" autoComplete="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="050-0000000" />
        </label>
        {dups.length > 0 && (
          <div className="banner warn full nlf-dup" role="alert" data-testid="new-lead-dup">
            {dups.slice(0, 3).map((d) => (
              <div key={d.id}>
                כבר קיים: <b>{d.name}</b> · {d.archived_at ? "בארכיון" : handlingOf(d) || "חדש"} · פנו {ago(ageDays(d))}{" "}
                <Link className="link" href={`/leads/view?id=${d.id}`} onClick={onClose}>
                  לפתוח
                </Link>
                {isLost(d) && !d.archived_at && (
                  <>
                    {" · "}
                    <button
                      type="button"
                      className="link"
                      onClick={async () => {
                        if (await reopen(d)) onClose();
                      }}
                    >
                      להחזיר לטיפול
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        <label className="full">
          תאריך מועדף
          <span className="row" style={{ gap: 6 }}>
            <input style={{ flex: 1, minWidth: 0 }} value={pref} onChange={(e) => setPref(e.target.value)} placeholder='למשל: "אוגוסט 27", "קיץ", "12/9/27"' maxLength={120} />
            <input
              type="date" lang="he-IL"
              aria-label="בחירה מלוח שנה"
              style={{ width: 44, flex: "none" }}
              onChange={(e) => {
                const [y, m, d] = e.target.value.split("-");
                if (y) setPref(`${+d}/${+m}/${y.slice(2)}`);
              }}
            />
          </span>
          {pref.trim() && <small className="muted">{p.precision === "unknown" ? "נשמר כמו שנכתב" : `📅 ${preferredLabel(p)}${p.precision !== "day" ? " (משוער)" : ""}`}</small>}
        </label>
        <fieldset className="full nlf-chips">
          <legend>כמות מוזמנים</legend>
          {GUEST_RANGES.map((g) => (
            <button type="button" key={g} className={"chip" + (guests === g ? " on" : "")} aria-pressed={guests === g} onClick={() => setGuests(guests === g ? "" : g)}>
              <bdi>{g}</bdi>
            </button>
          ))}
        </fieldset>
        <fieldset className="full nlf-chips">
          <legend>אזורים</legend>
          {REGIONS.map((r) => (
            <button type="button" key={r} className={"chip" + (regions.includes(r) ? " on" : "")} aria-pressed={regions.includes(r)} onClick={() => setRegions(regions.includes(r) ? regions.filter((x) => x !== r) : [...regions, r])}>
              <bdi>{r}</bdi>
            </button>
          ))}
        </fieldset>
        <fieldset className="full nlf-chips">
          <legend>מקור *</legend>
          {NEW_LEAD_SOURCES.map((s) => (
            <button type="button" key={s} className={"chip" + (source === s ? " on" : "")} aria-pressed={source === s} onClick={() => setSource(s)}>
              {s}
            </button>
          ))}
        </fieldset>
        <label>
          מי מטפל
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">— לא משויך</option>
            {db.members
              .filter((m) => m.active)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </label>
        <label className="full">
          הערות שיחה
          <textarea rows={3} maxLength={5000} enterKeyHint="done" placeholder="Enter לשמירה · Shift+Enter לשורה חדשה" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {err && <div className="banner err full" role="alert">{err}</div>}
        <div className="mfoot full">
          <button className="btn pri" disabled={!ok || busy}>
            {busy ? "שומר…" : "שמירה ופתיחה"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {hint && <small className="muted" role="status" data-testid="nlf-why">{hint}</small>}
        </div>
      </form>
    </Modal>
  );
}
