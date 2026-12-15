"use client";
/**
 * "📁 קבצים מהדרייב" בטאב "הכנה" (14.12): תיק האירוע + קבצים נפרדים של אירועים ישנים
 * ("גנט משימות…", "טבלת הוצאות…", "רשימת מוזמנים…", "טבלת ספקים…", "השוואת אולמות…").
 * נשמר ב-event_plans.drive_files (JSON, מיגרציה 045). הצוות מוסיף ומסיר. לא מוצג לזוג.
 * גאנט: נקרא לגאנט האירוע כשאין לשונית "גאנט" בתיק. הוצאות / מוזמנים / ספקים: נכנסים בייבוא היומי (ממלא רק ריק).
 */
import { useState } from "react";
import { useStore } from "@/lib/store";
import { UNDO_MS, removeWithUndo, restoreAt } from "@/lib/undo";
import { IconButton } from "@/components/ui";
import { DRIVE_FILES_MAX, DRIVE_KINDS, DRIVE_KIND_LABEL, driveUrlOk, parseDriveFiles, type DriveFile, type DriveKind } from "../../supabase/functions/_shared/driveFiles";
import type { EventPlan, Lead } from "@/lib/types";

const HINT: Partial<Record<DriveKind, string>> = {
  gantt: "נקרא לגאנט כשאין לשונית גאנט בתיק",
  expenses: "נכנס לכספים (רק אם ריק)",
  guests: "נכנס למוזמנים (רק אם ריק)",
  suppliers: "נכנס לספקים (רק אם ריק)",
};

/** כותרת החלק: "תיק אירוע + 3 קבצים" */
export function driveFilesSummary(l: Pick<Lead, "event_file_url">, plan?: Pick<EventPlan, "drive_files">) {
  const n = parseDriveFiles(plan?.drive_files).length;
  const parts = [l.event_file_url ? "תיק אירוע" : "", n ? `${n} ${n === 1 ? "קובץ" : "קבצים"}` : ""].filter(Boolean);
  return parts.length ? parts.join(" + ") : "אין קבצים מקושרים";
}

export function DriveFilesCard({ l, plan, onSave, fresh }: { l: Lead; plan?: EventPlan; onSave(files: DriveFile[]): void; fresh(): EventPlan | undefined }) {
  const { toast } = useStore();
  const [kind, setKind] = useState<DriveKind>("gantt");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const files = parseDriveFiles(plan?.drive_files);
  const ok = driveUrlOk(url);

  const add = () => {
    const cur = parseDriveFiles(fresh()?.drive_files);
    const u = url.trim();
    if (!driveUrlOk(u)) return toast("קישור לא תקין: צריך להתחיל ב-https://");
    if (cur.some((f) => f.url === u) || l.event_file_url === u) return toast("הקובץ הזה כבר מקושר");
    if (cur.length >= DRIVE_FILES_MAX) return toast(`אפשר לקשר עד ${DRIVE_FILES_MAX} קבצים`);
    onSave([...cur, { kind, url: u, ...(title.trim() ? { title: title.trim().slice(0, 200) } : {}) }]);
    setUrl("");
    setTitle("");
    toast(`נוסף: ${DRIVE_KIND_LABEL[kind]}`);
  };
  const same = (a: DriveFile, b: DriveFile) => a.url === b.url && a.kind === b.kind;
  const remove = (f: DriveFile) => {
    const r = removeWithUndo(parseDriveFiles(fresh()?.drive_files), (x) => same(x, f));
    onSave(r.next);
    toast("הקישור הוסר (הקובץ עצמו לא נמחק)", { ms: UNDO_MS, undo: () => r.item && onSave(restoreAt(parseDriveFiles(fresh()?.drive_files), r.item, r.index, same)) });
  };

  return (
    <div className="dfiles" data-testid="drive-files">
      <ul className="dfiles-list">
        {l.event_file_url && (
          <li className="dfiles-row" data-testid="drive-file-main">
            <span className="tag t-gray dfiles-kind">📁 תיק האירוע</span>
            <span className="dfiles-name">תיק האירוע (גיליון גוגל)</span>
            <a className="btn sm" href={l.event_file_url} target="_blank" rel="noopener noreferrer" aria-label="פתח את תיק האירוע">
              פתח ↗
            </a>
          </li>
        )}
        {files.map((f, i) => (
          <li key={i} className="dfiles-row" data-testid="drive-file-row" data-kind={f.kind}>
            <span className="tag t-gray dfiles-kind">{DRIVE_KIND_LABEL[f.kind]}</span>
            <span className="dfiles-name">
              {f.title || DRIVE_KIND_LABEL[f.kind]}
              {HINT[f.kind] && <small className="muted dfiles-hint">{HINT[f.kind]}</small>}
            </span>
            <a className="btn sm" href={f.url} target="_blank" rel="noopener noreferrer" aria-label={`פתח: ${f.title || DRIVE_KIND_LABEL[f.kind]}`}>
              פתח ↗
            </a>
            <IconButton tone="danger" label={`הסרת הקישור: ${f.title || DRIVE_KIND_LABEL[f.kind]}`} onClick={() => remove(f)} />
          </li>
        ))}
        {!l.event_file_url && !files.length && (
          <li className="muted dfiles-empty" data-testid="drive-files-empty">
            אין קבצים מקושרים. לאירוע ישן עם גיליון נפרד לכל דבר (גנט, הוצאות, מוזמנים, ספקים): מוסיפים כאן קישור לכל קובץ.
          </li>
        )}
      </ul>
      <div className="dfiles-add" role="group" aria-label="הוספת קובץ מהדרייב">
        <select aria-label="סוג הקובץ" value={kind} onChange={(e) => setKind(e.target.value as DriveKind)} data-testid="drive-file-kind">
          {DRIVE_KINDS.map((k) => (
            <option key={k} value={k}>
              {DRIVE_KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <input className="search dfiles-url" dir="ltr" placeholder="https://docs.google.com/spreadsheets/d/…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="קישור לקובץ" data-testid="drive-file-url" onKeyDown={(e) => e.key === "Enter" && ok && add()} />
        <input className="search dfiles-title" placeholder="שם (לא חובה)" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} aria-label="שם הקובץ (לא חובה)" />
        <button type="button" className="btn pri" disabled={!ok} onClick={add} data-testid="drive-file-add">
          הוספה
        </button>
      </div>
      <p className="muted dfiles-note">🔒 רק הצוות רואה. הקבצים עצמם נשארים בדרייב; כאן רק הקישור.</p>
    </div>
  );
}
