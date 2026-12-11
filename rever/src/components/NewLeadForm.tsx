"use client";
import Link from "next/link";
import { askConfirm } from "@/lib/confirm";
import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { uid } from "@/lib/format";
import type { Lead } from "@/lib/types";
import { GUEST_RANGES, REGIONS, handlingOf } from "@/lib/leadSheet";
import { parsePreferred, preferredLabel } from "@/lib/preferredDate";
import { ageDays } from "@/lib/followPlan";
import { isLost } from "@/lib/leadList";
import { useReopen } from "./LeadActions";
import { Modal } from "./ui";

/** מקור: חובה לבחור (בלי ברירת מחדל, כדי שהסטטיסטיקה של המקורות תהיה אמיתית) */
export const NEW_LEAD_SOURCES = ["שאלון", "פייסבוק", "אינסטגרם", "המלצה", "אחר"];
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
 * טופס "ליד חדש" אחד (כפתור ＋ הצף וגם "+ ליד חדש" ברשימה): שם וטלפון חובה, תאריך מועדף (טקסט חופשי או לוח שנה),
 * מוזמנים / אזורים בצ'יפים, מקור בלי ברירת מחדל, מטפל = אני, הערות שיחה. בדיקת כפילות חיה לפי טלפון בכל הלידים.
 */
export function NewLeadForm({ onClose, onSaved }: { onClose(): void; onSaved?(l: Lead): void }) {
  const { db, archived, save, log, me, toast } = useStore();
  const reopen = useReopen();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pref, setPref] = useState("");
  const [guests, setGuests] = useState("");
  const [regions, setRegions] = useState<string[]>([]);
  const [source, setSource] = useState("");
  const [owner, setOwner] = useState(me?.id ?? "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const all = useMemo(() => [...db.leads, ...archived], [db.leads, archived]);
  const dups = useMemo(() => samePhone(all, phone), [all, phone]);
  const p = parsePreferred(pref, new Date().toISOString().slice(0, 10));
  const ok = !!name.trim() && phoneKey(phone).length >= 9 && !!source;
  const submit = async () => {
    if (!ok || busy) return;
    if (dups.length && !(await askConfirm({ title: "ליצור ליד נוסף עם אותו טלפון?", body: `כבר קיים: ${dups[0].name}.`, verb: "יצירה בכל זאת", danger: false }))) return;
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
  return (
    <Modal title="👥 ליד חדש" onClose={onClose}>
      <form
        className="form nlf"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="full">
          שם הזוג *
          <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="למשל: דנה כהן ויובל לוי" maxLength={120} autoComplete="name" />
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
          <textarea rows={3} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {err && <div className="banner err full" role="alert">{err}</div>}
        <div className="mfoot full">
          <button className="btn pri" disabled={!ok || busy}>
            {busy ? "שומר…" : "שמירה ופתיחה"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            ביטול
          </button>
          {!source && name.trim() && <small className="muted">צריך לבחור מקור</small>}
        </div>
      </form>
    </Modal>
  );
}
