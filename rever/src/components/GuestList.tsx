"use client";
import { confirmLeave } from "@/lib/unsaved";
import { touchScreen } from "./ui";
import { friendlyError } from "@/lib/errors";
import { useMemo, useRef, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import type { Guest, GuestRsvp, GuestSide } from "@/lib/types";
import { buildGuests, exportName, exportRows, GUEST_SHEET, guestSummary, importMessage, pickGuestSheet, RSVP, SIDES, SUMMARY_SHEET, summaryRows, toCsv } from "@/lib/guests";
import { parseCsv } from "@/lib/sheets";
import { uid } from "@/lib/format";
import { T } from "./Labels";

/**
 * רשימת המוזמנים: אותו רכיב לזוג (/e) ולצוות (לשונית "מוזמנים" בכרטיס האירוע).
 * השמירה עצמה (והבדיקה מה מותר) בשרת: כאן רק ממשק, ייבוא מקובץ וייצוא לאקסל.
 */
export type GuestDraft = Omit<Guest, "lead_id" | "added_by" | "created_at"> & Partial<Pick<Guest, "lead_id" | "added_by" | "created_at">>;
interface Props {
  list: Guest[];
  max: number;
  eventName: string;
  readOnly?: boolean;
  /** ייבוא מקובץ (הזוג) */
  canImport?: boolean;
  /** מי רשאי למחוק את המוזמן (הצוות: הרשאת מחיקה או מי שהוסיף). בלי = מותר (הזוג, באירוע שלו) */
  canDelete?: (g: GuestDraft) => boolean;
  variant: "portal" | "staff";
  onSave(input: { upserts: GuestDraft[]; deletes: string[] }): Promise<void>;
}

const MAX_FILE = 5 * 1024 * 1024;
const empty = (): GuestDraft => ({ id: "g_" + uid(), name: "", count: 1, rsvp: "pending" });

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** ייצוא ב"פורמט מוזמנים" של רבר: לשונית הרשימה + לשונית סיכום */
export async function exportGuests(list: Guest[], eventName: string) {
  const rows = exportRows(list);
  try {
    const { writeXlsxBook } = await import("@/lib/xlsx"); // אקסל (fflate) נטען רק כשמייצאים / מייבאים
    download(exportName(eventName), writeXlsxBook([{ name: GUEST_SHEET, rows }, { name: SUMMARY_SHEET, rows: summaryRows(list) }]) as BlobPart, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  } catch {
    download(exportName(eventName).replace(/\.xlsx$/, ".csv"), toCsv(rows), "text/csv;charset=utf-8");
  }
}

/** קובץ → שורות (xlsx או csv) */
export async function readRows(file: File): Promise<string[][]> {
  if (file.size > MAX_FILE) throw new Error("הקובץ גדול מדי (עד 5MB)");
  const buf = new Uint8Array(await file.arrayBuffer());
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip) return pickGuestSheet((await import("@/lib/xlsx")).readXlsxSheets(buf)); // הלשונית של הרשימה (לא "טבלת_סיכום")
  if (/\.xls$/i.test(file.name)) throw new Error("קובץ xls ישן לא נתמך. שמרו אותו כ-xlsx או CSV ונסו שוב");
  return parseCsv(new TextDecoder("utf-8").decode(buf));
}

export function GuestList({ list, max, eventName, readOnly, canImport, canDelete, variant, onSave }: Props) {
  const [q, setQ] = useState("");
  const [side, setSide] = useState<"" | GuestSide | "none">("");
  const [group, setGroup] = useState("");
  const [rsvp, setRsvp] = useState<"" | GuestRsvp>("");
  const [edit, setEdit] = useState<GuestDraft | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof buildGuests> | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const lockedForCouple = variant === "portal" && !isNew && edit?.added_by === "staff";
  const sum = useMemo(() => guestSummary(list), [list]);
  const groups = useMemo(() => [...new Set(list.map((g) => g.group_name).filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b, "he")), [list]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return list
      .filter((g) => !t || g.name.toLowerCase().includes(t) || (g.phone ?? "").replace(/\D/g, "").includes(t.replace(/\D/g, "") || "\u0000") || (g.group_name ?? "").toLowerCase().includes(t))
      .filter((g) => !side || (side === "none" ? !g.side : g.side === side))
      .filter((g) => !group || g.group_name === group)
      .filter((g) => !rsvp || (g.rsvp ?? "pending") === rsvp)
      .sort((a, b) => a.name.localeCompare(b.name, "he"));
  }, [list, q, side, group, rsvp]);

  const run = async (input: { upserts: GuestDraft[]; deletes: string[] }, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await onSave(input);
      setMsg({ ok: true, text: ok });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: friendlyError(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const pick = async (f?: File) => {
    if (!f) return;
    setMsg(null);
    try {
      const rows = await readRows(f);
      const r = buildGuests(rows, list, () => "g_" + uid());
      if (r.missingName) return setMsg({ ok: false, text: "לא מצאנו עמודת שם. בשורה הראשונה צריכה להיות כותרת \"שם\"" });
      setPreview(r);
    } catch (e) {
      setMsg({ ok: false, text: friendlyError(e) });
    } finally {
      if (file.current) file.current.value = "";
    }
  };

  return (
    <div className={"gl gl-" + variant}>
      <div className="gl-sum" aria-label="סיכום">
        <div><b>{sum.people}</b><small>אנשים</small></div>
        <div><b>{sum.rows}</b><small>שורות</small></div>
        <div className="y"><b>{sum.yes}</b><small>מגיעים</small></div>
        <div className="n"><b>{sum.no}</b><small>לא מגיעים</small></div>
        <div><b>{sum.pending + sum.maybe}</b><small>ממתינים{sum.maybe ? ` (${sum.maybe} אולי)` : ""}</small></div>
        {sum.arrived > 0 && <div className="y"><b>{sum.arrived}</b><small>הגיעו בפועל</small></div>}
        {sum.kids > 0 && <div><b>{sum.kids}</b><small>ילדים</small></div>}
      </div>
      <div className="gl-sides">
        {(["groom", "bride", "both"] as GuestSide[]).map((s) => (
          <span key={s}>
            {SIDES[s]}: <b>{sum.bySide[s]}</b>
          </span>
        ))}
        {sum.bySide.none > 0 && (
          <span>
            בלי צד: <b>{sum.bySide.none}</b>
          </span>
        )}
      </div>

      <div className="gl-actions">
        {!readOnly && (
          <button className="gl-btn pri" disabled={busy || list.length >= max} onClick={() => (setIsNew(true), setEdit(empty()))}>
            <T k="btn.add_guest" />
          </button>
        )}
        {!readOnly && canImport && (
          <>
            <button className="gl-btn" disabled={busy} onClick={() => file.current?.click()}>
              <T k="btn.import_guests" />
            </button>
            <input ref={file} type="file" hidden accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={(e) => pick(e.target.files?.[0])} data-testid="guest-file" />
          </>
        )}
        <button className="gl-btn" disabled={!list.length} onClick={() => exportGuests(list, eventName)}>
          <T k="btn.export_guests" />
        </button>
      </div>
      {msg && (
        <div className={"gl-msg" + (msg.ok ? " ok" : " bad")} role="status">
          {msg.text}
        </div>
      )}

      {preview && (
        <div className="gl-preview">
          <b>{preview.add.length ? `נמצאו ${preview.add.length} מוזמנים חדשים בקובץ` : "אין בקובץ מוזמנים חדשים להוספה"}</b>
          {importMessage(preview) && <div className="gl-skip">{importMessage(preview)}</div>}
          {preview.add.length > 0 && (
            <ul>
              {preview.add.slice(0, 5).map((g) => (
                <li key={g.id}>
                  {g.name}
                  {g.phone ? ` · ${g.phone}` : ""}
                  {g.side ? ` · ${SIDES[g.side]}` : ""}
                  {g.count > 1 ? ` · ${g.count}` : ""}
                </li>
              ))}
              {preview.add.length > 5 && <li className="more">ועוד {preview.add.length - 5}…</li>}
            </ul>
          )}
          <div className="gl-actions">
            {preview.add.length > 0 && (
              <button
                className="gl-btn pri"
                disabled={busy}
                onClick={async () => {
                  const p = preview;
                  if (await run({ upserts: p.add, deletes: [] }, `נוספו ${p.add.length} מוזמנים${importMessage(p) ? ". " + importMessage(p) : ""}`)) setPreview(null);
                }}
              >
                הוסף {preview.add.length} מוזמנים
              </button>
            )}
            <button className="gl-btn" onClick={() => setPreview(null)}>
              ביטול
            </button>
          </div>
        </div>
      )}

      {list.length > 0 && (
        <div className="gl-filters">
          <input type="search" placeholder="🔍 חיפוש שם / טלפון / קבוצה" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש" />
          <select value={side} onChange={(e) => setSide(e.target.value as typeof side)} aria-label="צד">
            <option value="">כל הצדדים</option>
            {(Object.keys(SIDES) as GuestSide[]).map((s) => (
              <option key={s} value={s}>{SIDES[s]}</option>
            ))}
            <option value="none">בלי צד</option>
          </select>
          <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="קבוצה">
            <option value="">כל הקבוצות</option>
            {groups.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
          <select value={rsvp} onChange={(e) => setRsvp(e.target.value as typeof rsvp)} aria-label="אישור הגעה">
            <option value="">כל האישורים</option>
            {(Object.keys(RSVP) as GuestRsvp[]).map((s) => (
              <option key={s} value={s}>{RSVP[s]}</option>
            ))}
          </select>
        </div>
      )}

      {list.length === 0 && <div className="gl-empty">עוד אין מוזמנים. {readOnly ? "" : canImport ? "מוסיפים אחד-אחד, או מייבאים קובץ אקסל עם עמודת \"שם\"." : "מוסיפים אחד-אחד."}</div>}
      {list.length > 0 && shown.length === 0 && <div className="gl-empty">אין מוזמנים שמתאימים לסינון.</div>}

      <div className="gl-list" role="list">
        {shown.map((g) => (
          <button key={g.id} role="listitem" className="gl-row" disabled={readOnly} onClick={() => (setIsNew(false), setEdit({ ...g }))}>
            <span className="gl-name">
              {g.name}
              {g.count > 1 && <small> ×{g.count}</small>}
            </span>
            <span className="gl-meta">
              {[g.side && SIDES[g.side], g.group_name, g.table_no && `שולחן ${g.table_no}`, g.kids ? `${g.kids} ילדים` : "", g.arrived !== undefined ? `הגיעו ${g.arrived}` : ""].filter(Boolean).join(" · ")}
              {g.phone && <span className="gl-phone" dir="ltr">{g.phone}</span>}
            </span>
            <span className={"gl-rsvp r-" + (g.rsvp ?? "pending")}>{RSVP[g.rsvp ?? "pending"]}</span>
          </button>
        ))}
      </div>
      {list.length > 0 && (
        <div className="gl-foot">
          {shown.length !== list.length ? `מוצגים ${shown.length} מתוך ${list.length}` : `${list.length} שורות`} · עד {max} לאירוע
        </div>
      )}

      {edit && (
        <div className="gl-modal" role="dialog" aria-label={isNew ? "מוזמן חדש" : "עריכת מוזמן"} onClick={(e) => e.target === e.currentTarget && void confirmLeave(e.currentTarget).then((ok) => ok && setEdit(null))}>
          <form
            className="gl-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (lockedForCouple) return;
              if (!edit.name.trim()) return setMsg({ ok: false, text: "חסר שם" });
              // הגרסה שראינו +1: אם מישהו אחר שמר בינתיים, השרת דוחה ולא דורס
              const row = isNew ? edit : { ...edit, rev: (Number(edit.rev) || 0) + 1 };
              if (await run({ upserts: [row], deletes: [] }, isNew ? "המוזמן נוסף" : "נשמר")) setEdit(null);
            }}
          >
            <h3>{isNew ? "מוזמן חדש" : "עריכת מוזמן"}</h3>
            <label>
              שם *
              <input autoFocus={!touchScreen()} required maxLength={80} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <div className="gl-two">
              <label>
                טלפון
                <input type="tel" dir="ltr" maxLength={20} value={edit.phone ?? ""} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
              </label>
              <label>
                כמות
                <input type="number" min={1} max={30} inputMode="numeric" value={edit.count} onChange={(e) => setEdit({ ...edit, count: Number(e.target.value) || 1 })} />
              </label>
            </div>
            <div className="gl-two">
              <label>
                צד
                <select value={edit.side ?? ""} onChange={(e) => setEdit({ ...edit, side: (e.target.value || undefined) as GuestSide | undefined })}>
                  <option value="">—</option>
                  {(Object.keys(SIDES) as GuestSide[]).map((s) => (
                    <option key={s} value={s}>{SIDES[s]}</option>
                  ))}
                </select>
              </label>
              <label>
                קבוצה
                <input list="gl-groups" maxLength={40} placeholder="משפחה, עבודה…" value={edit.group_name ?? ""} onChange={(e) => setEdit({ ...edit, group_name: e.target.value })} />
              </label>
            </div>
            <datalist id="gl-groups">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
            <div className="gl-two">
              <label>
                אישור הגעה
                <select value={edit.rsvp} onChange={(e) => setEdit({ ...edit, rsvp: e.target.value as GuestRsvp })}>
                  {(Object.keys(RSVP) as GuestRsvp[]).map((s) => (
                    <option key={s} value={s}>{RSVP[s]}</option>
                  ))}
                </select>
              </label>
              <label>
                שולחן
                <input maxLength={10} value={edit.table_no ?? ""} onChange={(e) => setEdit({ ...edit, table_no: e.target.value })} />
              </label>
            </div>
            <div className="gl-two">
              <label>
                ילדים
                <input type="number" min={0} max={30} inputMode="numeric" value={edit.kids ?? ""} onChange={(e) => setEdit({ ...edit, kids: e.target.value === "" ? undefined : Number(e.target.value) })} />
              </label>
              <label>
                הגיעו בפועל
                <input type="number" min={0} max={30} inputMode="numeric" value={edit.arrived ?? ""} onChange={(e) => setEdit({ ...edit, arrived: e.target.value === "" ? undefined : Number(e.target.value) })} />
              </label>
            </div>
            <label>
              הערות{variant === "staff" && <span className="gl-vis"> · לזוג רק אם הודלק "הערות הצוות על מוזמנים"</span>}
              <input maxLength={200} value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </label>
            {variant === "staff" && edit.added_by && <small className="gl-by">נוסף ע״י {edit.added_by === "couple" ? "הזוג" : edit.added_by}</small>}
            {/* דף הזוג: מוזמן שהצוות הוסיף = לקריאה בלבד (השרת דוחה עריכה ומחיקה) */}
            {lockedForCouple && <small className="gl-by" role="note">את המוזמן הזה הוסיף הצוות. לשינוי פנו אלינו</small>}
            <div className="gl-actions">
              {!lockedForCouple && (
                <button className="gl-btn pri" type="submit" disabled={busy}>
                  {busy ? "שומר…" : "שמירה"}
                </button>
              )}
              <button className="gl-btn" type="button" onClick={() => setEdit(null)}>
                ביטול
              </button>
              {!isNew && !lockedForCouple && (!canDelete || canDelete(edit)) && (
                <button
                  className="gl-btn del"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (!(await askConfirm({ title: `למחוק את ${edit.name}?`, body: "המוזמן יימחק מרשימת המוזמנים של האירוע.", verb: "מחיקה" }))) return;
                    if (await run({ upserts: [], deletes: [edit.id] }, "נמחק")) setEdit(null);
                  }}
                >
                  מחיקה
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
