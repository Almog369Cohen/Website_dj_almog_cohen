"use client";
import { CopyButton } from "@/components/CopyButton";
import { useState } from "react";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";
import { toneStyle } from "@/lib/handlingColors";
import { DEFAULT_LEAD_STATUSES, FB_FIELDS, H_LOST, H_WON, SHEET_FIELDS, handlingOf, leadStatuses, listOf, normHandling, statusFromHandling, type SheetField } from "@/lib/leadSheet";
import { ageDays } from "@/lib/followPlan";
import { CommitArea, CommitInput } from "@/components/ui";
import { STATUSES } from "@/lib/types";
import { WATCH_DAYS, isWatchHandling } from "@/lib/leads";

/**
 * שינוי מצב טיפול במקום (רשת הלידים / גיליון הבחירה בטלפון): שומר, רושם ביומן, ומציג טוסט
 * "הסטטוס עודכן ל-X · ביטול". כשהשינוי מסמן ⭐ חשוב אוטומטית (פולואפ / לא זמין), הטוסט אומר למה.
 * "ביטול" מחזיר רק את מצב הטיפול והשלב (על גבי הגרסה העדכנית של הליד).
 */
export function useHandlingChange() {
  const { save, log, toast } = useStore();
  return async (l: Lead, h: string) => {
    const patch = { handling_status: h || undefined, status: statusFromHandling(h) };
    const prev = { handling_status: l.handling_status, status: l.status };
    await save("leads", { ...l, ...patch });
    await log(l.id, "status", h ? `מצב טיפול: "${h}"` : "מצב הטיפול נוקה");
    const star = isWatchHandling(h) && !isWatchHandling(l.handling_status);
    toast(`הסטטוס עודכן ל-${h || "ללא סטטוס"}${star ? ` · ⭐ סומן חשוב אוטומטית (${h} = מעקב ${WATCH_DAYS} יום)` : ""}`, {
      ms: star ? 8000 : 6000,
      undo: () =>
        void save("leads", { ...l, ...prev }, { ...l, ...patch }).then(() => log(l.id, "status", prev.handling_status ? `מצב טיפול: "${prev.handling_status}" (ביטול)` : "מצב הטיפול נוקה (ביטול)")),
    });
  };
}

/**
 * מצב טיפול (כמו בגיליון). "אירוע נסגר" / "לא רלוונטי" פותחים את החלון הקיים (תאריך + מטפל / סיבה);
 * השאר נשמרים מיד, יחד עם הסטאטוס הפנימי (statusFromHandling)
 */
export function HandlingSelect({ l, onWon, onLost, className, style, emptyLabel }: { l: Lead; onWon(): void; onLost(): void; className?: string; style?: React.CSSProperties; /** מה רואים כשאין מצב טיפול (ברירת מחדל: שם השלב הראשון) */ emptyLabel?: string }) {
  const { settings } = useStore();
  const change = useHandlingChange();
  const cur = handlingOf(l);
  const list = leadStatuses(settings);
  // ריק: "חדש" רק בחודש הראשון (ואם "חדש" כבר ברשימה: לא פעמיים "חדש" באותה רשימה)
  const want = emptyLabel ?? (ageDays(l) <= 30 ? "חדש" : "ללא סטטוס");
  const empty = list.includes(want) ? "ללא סטטוס" : want;
  return (
    <select
      className={(className ? className + " " : "") + "hs-chip"}
      style={{ ...style, ...toneStyle(cur) }}
      value={cur}
      data-tone={cur || "new"}
      aria-label="מצב טיפול"
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => {
        const h = normHandling(e.target.value);
        if (h === H_WON && l.status !== "won") return onWon();
        if (h === H_LOST && l.status !== "lost") return onLost();
        await change(l, h);
      }}
    >
      {/* ריק: "חדש" רק בחודש הראשון, אחר כך "ללא סטטוס" (תצוגה בלבד) */}
      <option value="">{empty}</option>
      {[...list, ...(cur && !list.includes(cur) ? [cur] : [])].map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );
}

/** בטיפול של (= assigned_to) */
export function OwnerSelect({ l, className }: { l: Lead; className?: string }) {
  const { db, updateLead, log } = useStore();
  return (
    <select
      className={className}
      value={l.assigned_to ?? ""}
      aria-label="בטיפול של"
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => {
        const to = e.target.value || undefined;
        await updateLead(l, { assigned_to: to });
        await log(l.id, "note", to ? `שויך ל${db.members.find((m) => m.id === to)?.name}` : "השיוך הוסר");
      }}
    >
      <option value="">—</option>
      {db.members
        .filter((m) => m.active || m.id === l.assigned_to)
        .map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
    </select>
  );
}

/** שדה אחד מהגיליון, לעריכה במקום. טקסט = חי (מקליד / נעילה / "שינה ל-"). בחירה / תאריך = מתעדכן במקום */
function SheetInput({ l, f, onWon, onLost }: { l: Lead; f: SheetField; onWon(): void; onLost(): void }) {
  const { updateLead, toast } = useStore();
  const v = (l[f.key] ?? "") as string | number;
  const val = String(v ?? "");
  const live = `lead:${l.id}:${f.key}`;
  const set = (x: string) => {
    if ((f.key === "name" || f.key === "phone") && !x.trim()) return toast(`${f.label}: שדה חובה`);
    return updateLead(l, { [f.key]: x.trim() ? x : undefined } as Partial<Lead>);
  };
  switch (f.kind) {
    case "status":
      return <HandlingSelect l={l} onWon={onWon} onLost={onLost} className="inline-select" />;
    case "member":
      return <OwnerSelect l={l} className="inline-select" />;
    case "long":
      return <CommitArea live={live} rows={2} maxLength={5000} value={val} placeholder="—" onCommit={set} aria-label={f.label} />;
    case "date":
      return <input type="date" lang="he-IL" className="inline-date" value={val.slice(0, 10)} onChange={(e) => set(e.target.value)} aria-label={f.label} />;
    case "multi": {
      const cur = listOf(val);
      const all = [...(f.options ?? []), ...cur.filter((x) => !f.options?.includes(x))];
      return (
        <div className="chips" role="group" aria-label={f.label}>
          {all.map((o) => {
            const on = cur.includes(o);
            return (
              <button
                key={o}
                type="button"
                className={"chip" + (on ? " on" : "")}
                aria-pressed={on}
                onClick={() => {
                  const next = on ? cur.filter((x) => x !== o) : [...cur, o];
                  updateLead(l, { [f.key]: next.length ? JSON.stringify(next) : undefined } as Partial<Lead>);
                }}
              >
                {o}
              </button>
            );
          })}
        </div>
      );
    }
    case "choice":
      if (!f.free)
        return (
          <select className="inline-select" value={val} onChange={(e) => set(e.target.value)} aria-label={f.label}>
            <option value="">—</option>
            {[...(f.options ?? []), ...(val && !f.options?.includes(val) ? [val] : [])].map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        );
      return (
        <>
          <CommitInput live={live} list={`dl-${f.key}`} maxLength={200} value={val} placeholder="—" onCommit={set} aria-label={f.label} />
          <datalist id={`dl-${f.key}`}>
            {f.options?.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </>
      );
    default:
      return (
        <span className="row" style={{ gap: 6, flex: 1 }}>
          <CommitInput
            live={live}
            dir={f.kind === "phone" || f.kind === "email" || f.kind === "url" ? "ltr" : undefined}
            type={f.kind === "phone" ? "tel" : f.kind === "email" ? "email" : f.kind === "url" ? "url" : "text"}
            inputMode={f.kind === "phone" ? "tel" : f.kind === "email" ? "email" : undefined}
            autoComplete={f.kind === "phone" ? "tel" : f.kind === "email" ? "email" : f.key === "name" ? "name" : undefined}
            maxLength={f.kind === "url" ? 1000 : 300}
            value={val}
            placeholder="—"
            onCommit={set}
            aria-label={f.label}
          />
          {f.kind === "url" && /^https?:\/\//i.test(val) && (
            <a className="ib" href={val} target="_blank" rel="noopener noreferrer" title="פתיחה">
              ↗
            </a>
          )}
          {f.kind === "phone" && val && (
            <a className="ib" href={`tel:${val}`} title="שיחה">
              📞
            </a>
          )}
          {(f.kind === "phone" || f.kind === "email") && val && <CopyButton text={val} what={f.kind === "phone" ? "הטלפון" : "המייל"} big />}
        </span>
      );
  }
}

/** כל 20 השדות של הגיליון, בסדר של הגיליון, ועוד שדות "טופס מיידי פייסבוק" כשהליד הגיע משם */
export function LeadSheetFields({ l, onWon, onLost }: { l: Lead; onWon(): void; onLost(): void }) {
  const fb = l.source === "פייסבוק" || !!(l.fb_status || l.questionnaire_status || l.khalif_notes);
  return (
    <div className="sheetfields">
      {SHEET_FIELDS.map((f) => (
        <div key={f.key} className={"sf" + (f.kind === "long" || f.kind === "multi" ? " wide" : "")} data-field={f.key}>
          <span className="sf-l">{f.label}</span>
          <SheetInput l={l} f={f} onWon={onWon} onLost={onLost} />
        </div>
      ))}
      {fb && <h3 className="sf-sub">📣 טופס מיידי פייסבוק</h3>}
      {(fb ? FB_FIELDS : FB_FIELDS.slice(0, 1)).map((f) => (
        <div key={f.key} className={"sf" + (f.kind === "long" ? " wide" : "")} data-field={f.key}>
          <span className="sf-l">{f.label}</span>
          <SheetInput l={l} f={f} onWon={onWon} onLost={onLost} />
        </div>
      ))}
    </div>
  );
}

/** הגדרות: רשימת "מצב טיפול" (שורה לכל מצב). "אירוע נסגר" ו"לא רלוונטי" תמיד ברשימה */
export function LeadStatusesSettings() {
  const { db, settings, save, toast } = useStore();
  const cur = leadStatuses(settings);
  const [text, setText] = useState(cur.join("\n"));
  const list = [...new Set(text.split("\n").map((s) => s.trim()).filter(Boolean))];
  const missing = [H_WON, H_LOST].filter((x) => !list.includes(x));
  return (
    <div className="card" style={{ marginBottom: 20 }} data-enter-scope>
      <h2>מצב טיפול (לידים)</h2>
      <p className="muted" style={{ fontSize: 13.5 }}>
        שורה לכל מצב, כמו בגיליון. &quot;{H_WON}&quot; פותח כרטיס אירוע, ו&quot;{H_LOST}&quot; מוריד את הליד מהרשימה.
      </p>
      <textarea rows={Math.min(14, list.length + 2)} data-enter="newline" title="Ctrl/⌘+Enter לשמירה" value={text} onChange={(e) => setText(e.target.value)} aria-label="מצבי טיפול" style={{ width: "100%" }} />
      {missing.length > 0 && <div className="banner err" role="alert">חסר ברשימה: {missing.join(", ")}</div>}
      <div className="row" style={{ marginTop: 8 }}>
        <button
          className="btn pri"
          data-enter-primary
          disabled={missing.length > 0 || list.join("\n") === cur.join("\n")}
          onClick={async () => {
            const row = db.settings[0] ?? settings;
            await save("settings", { ...row, lead_statuses: JSON.stringify(list) }, row);
            toast("רשימת מצבי הטיפול נשמרה");
          }}
        >
          שמירה
        </button>
        <button className="btn" disabled={text === DEFAULT_LEAD_STATUSES.join("\n")} title={text === DEFAULT_LEAD_STATUSES.join("\n") ? "הרשימה כבר ברירת המחדל" : undefined} onClick={() => setText(DEFAULT_LEAD_STATUSES.join("\n"))}>
          ברירת המחדל
        </button>
      </div>
    </div>
  );
}
