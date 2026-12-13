/**
 * "📅 תאריכים מאירועים סגורים" בשרת: גיליון של רבר דרך Sheets API בקריאה בלבד (אותו טוקן spreadsheets.readonly).
 * לשונית לפי gid (metadata: sheets.properties), ואז values. שום דבר מהגיליון לא נשמר: רק הקישור (app_config.closed_events_sheet)
 * והביטול של העדכון האחרון (מזהים ותאריכים, בלי שמות).
 *
 * check (ברירת מחדל): הצעות בלבד, לא כותב. confirm: רק הלידים שנבחרו, ורק אם event_date לא השתנה מאז ההצעה
 * (התאריך המוצע מחושב מחדש מהגיליון, והנוכחי נבדק בכתיבה עצמה: rever_apply עם expect). undo: מחזיר רק מה שלא נערך מאז.
 * הכל במנעול של הסנכרון ("gcal-sync").
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { CLOSED_SHEET_KEY, DEFAULT_CLOSED_SHEET, parseSheetLink, planClosedDates, type ClosedPlan } from "../_shared/closedDates.ts";

type Row = Record<string, unknown>;
const UNDO = "closed_dates_undo";
const LOCK = "gcal-sync";
export const CLOSED_BY = "📅 תאריכים מאירועים סגורים";
export const CLOSED_ERRORS: Record<string, string> = {
  bad_link: "הקישור לא נראה כמו גיליון של Google. מדביקים את כתובת הגיליון",
  no_access: "אין גישה לגיליון: צריך לשתף אותו עם חשבון הגוגל שמחובר ליומן",
  not_found: "הגיליון לא נמצא. בדקו את הקישור",
  no_tab: "הלשונית מהקישור לא נמצאה בגיליון",
  no_columns: "לא נמצאה עמודת תאריך בגיליון",
  other: "הקריאה מהגיליון נכשלה. נסו שוב בעוד כמה דקות",
  busy: "ריצה אחרת פעילה. נסו שוב בעוד דקה",
};

export interface ClosedDatesDeps {
  db: any;
  config(): Promise<Record<string, string>>;
  setConfig(v: Record<string, string | null>): Promise<void>;
  all(table: string, cols: string, key?: string, filter?: (q: any) => any): Promise<Row[]>;
  sheetsGet(cfg: Record<string, string>, path: string): Promise<{ status: number; json: Row }>;
  now(): Date;
  log(e: unknown): void;
  uuid(): string;
  ping(cfg: Record<string, string>, tables: string[]): void;
}
export class SheetErr extends Error {
  constructor(public kind: keyof typeof CLOSED_ERRORS) {
    super(kind);
  }
}
const err = (kind: keyof typeof CLOSED_ERRORS) => ({ error: CLOSED_ERRORS[kind], code: kind });

/** הלשונית (לפי gid; בלי gid: הראשונה) → שורות. קריאה בלבד (GET). משותף גם ל"ייבוא אירועים סגורים" (closedEvents.ts) */
export async function readSheetTab(d: Pick<ClosedDatesDeps, "sheetsGet">, cfg: Record<string, string>, link: string): Promise<string[][]> {
    const p = parseSheetLink(link);
    if (!p) throw new SheetErr("bad_link");
    const meta = await d.sheetsGet(cfg, `/spreadsheets/${encodeURIComponent(p.id)}?fields=${encodeURIComponent("sheets.properties(sheetId,title)")}`);
    if (meta.status === 403 || meta.status === 401) throw new SheetErr("no_access");
    if (meta.status === 404) throw new SheetErr("not_found");
    if (meta.status >= 300) throw new SheetErr("other");
    const tabs = ((meta.json.sheets as Row[]) ?? []).map((s) => s.properties as Row);
    const tab = p.gid === null ? tabs[0] : tabs.find((t) => Number(t.sheetId) === p.gid);
    if (!tab?.title) throw new SheetErr("no_tab");
    const q = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING" });
    const r = await d.sheetsGet(cfg, `/spreadsheets/${encodeURIComponent(p.id)}/values/${encodeURIComponent(`'${String(tab.title).replace(/'/g, "''")}'`)}?${q}`);
    if (r.status === 403 || r.status === 401) throw new SheetErr("no_access");
    if (r.status === 404) throw new SheetErr("not_found");
    if (r.status >= 300) throw new SheetErr("other");
    return ((r.json.values as unknown[][]) ?? []).map((row) => row.map((c) => String(c ?? "")));
  }

export function makeClosedDates(d: ClosedDatesDeps) {
  const readRows = (cfg: Record<string, string>, link: string) => readSheetTab(d, cfg, link);
  const leads = () => d.all("leads", "id,name,phone,status,event_date,archived_at,deleted_at,row_rev");

  async function plan(cfg: Record<string, string>, link: string): Promise<ClosedPlan> {
    const p = planClosedDates(await readRows(cfg, link), (await leads()) as any);
    if (!p.columns) throw new SheetErr("no_columns");
    return p;
  }
  async function locked<T>(fn: () => Promise<T>): Promise<T | ReturnType<typeof err>> {
    if (!(await d.db.rpc("rever_try_lock", { p_key: LOCK, p_seconds: 120 })).data) return err("busy");
    try {
      return await fn();
    } catch (e) {
      if (e instanceof SheetErr) return err(e.kind);
      throw e;
    } finally {
      await d.db.rpc("rever_unlock", { p_key: LOCK });
    }
  }
  const undoInfo = (cfg: Record<string, string>) => {
    try {
      const u = JSON.parse(cfg[UNDO] || "null");
      return u?.items?.length ? { at: String(u.at ?? ""), by: String(u.by ?? ""), n: u.items.length as number } : null;
    } catch {
      return null;
    }
  };

  return {
    status: (cfg: Record<string, string>) => ({ link: cfg[CLOSED_SHEET_KEY] || DEFAULT_CLOSED_SHEET, undo: undoInfo(cfg) }),

    /** בדיקה: הצעות בלבד. הקישור נשמר (רק הקישור) */
    check: (cfg: Record<string, string>, link: string) =>
      locked(async () => {
        const l = String(link || cfg[CLOSED_SHEET_KEY] || DEFAULT_CLOSED_SHEET).trim().slice(0, 500);
        if (!parseSheetLink(l)) throw new SheetErr("bad_link");
        const p = await plan(cfg, l);
        if (l !== cfg[CLOSED_SHEET_KEY]) await d.setConfig({ [CLOSED_SHEET_KEY]: l });
        const c = p.columns!;
        return {
          ok: true,
          dry: true,
          columns: { date: c.labels.date || `עמודה ${c.date + 1}`, phone: c.phone === null ? null : c.labels.phone || `עמודה ${c.phone + 1}`, name: c.name === null ? null : c.labels.name || `עמודה ${c.name + 1}` },
          rows: p.rows,
          proposals: p.proposals.map(({ lead_id, name, current, proposed }) => ({ lead_id, name, current, proposed })),
          same: p.same,
          unmatched_count: p.unmatched_count,
          ambiguous_count: p.ambiguous_count,
          bad_date: p.bad_date,
          review: p.review.slice(0, 200),
          undo: undoInfo(cfg),
        };
      }),

    /** אישור: items = [{lead_id, current}] מההצעה. התאריך המוצע מחושב מחדש; נכתב רק אם event_date עדיין current */
    confirm: (cfg: Record<string, string>, items: { lead_id: string; current: string | null }[], by: string) =>
      locked(async () => {
        const want = new Map(items.slice(0, 2000).map((x) => [String(x.lead_id), x.current ? String(x.current).slice(0, 10) : null]));
        if (!want.size) return { error: "לא סומן אף אירוע" };
        const p = await plan(cfg, cfg[CLOSED_SHEET_KEY] || DEFAULT_CLOSED_SHEET);
        const rev = new Map((await leads()).map((l) => [String(l.id), Number(l.row_rev) || 0]));
        const at = d.now().toISOString();
        const done: { id: string; before: string | null; after: string }[] = [];
        let changed = 0, gone = 0;
        for (const pr of p.proposals) {
          if (!want.has(pr.lead_id)) continue;
          if (want.get(pr.lead_id) !== pr.current) {
            changed++; // התאריך השתנה מאז ההצעה: לא דורסים
            continue;
          }
          const aid = d.uuid();
          const r = await d.db.rpc("rever_apply", {
            p_changes: [
              { table: "leads", op: "update", id: pr.lead_id, values: { event_date: pr.proposed, row_rev: (rev.get(pr.lead_id) ?? 0) + 1 }, expect: { event_date: pr.current } },
              { table: "activities", op: "insert", id: aid, values: { id: aid, lead_id: pr.lead_id, kind: "note", text: `📅 תאריך האירוע עודכן מהגיליון של האירועים הסגורים: ${pr.current ?? "ריק"} → ${pr.proposed}`, at, by } },
            ],
            p_order: ["leads", "activities"],
          });
          if (r.error) {
            if (r.error.code === "RV409") changed++;
            else throw new Error(`closed dates: ${r.error.message}`);
            continue;
          }
          done.push({ id: pr.lead_id, before: pr.current, after: pr.proposed });
        }
        for (const id of want.keys()) if (!p.proposals.some((x) => x.lead_id === id)) gone++;
        // ביטול: רק העדכון האחרון (מזהים ותאריכים בלבד)
        if (done.length) await d.setConfig({ [UNDO]: JSON.stringify({ at, by, items: done }) });
        if (done.length) d.ping(cfg, ["leads", "activities"]);
        return { ok: true, updated: done.length, skipped_changed: changed, skipped_gone: gone };
      }),

    /** ביטול העדכון האחרון: מחזיר את הקודם רק לליד שלא נערך מאז */
    undo: (cfg: Record<string, string>, by: string) =>
      locked(async () => {
        let u: { items?: { id: string; before: string | null; after: string }[] } = {};
        try {
          u = JSON.parse(cfg[UNDO] || "{}");
        } catch {
          u = {};
        }
        const items = u.items ?? [];
        if (!items.length) return { error: "אין מה לבטל" };
        const at = d.now().toISOString();
        const rev = new Map((await leads()).map((l) => [String(l.id), Number(l.row_rev) || 0]));
        let restored = 0, kept = 0;
        for (const x of items) {
          const aid = d.uuid();
          const r = await d.db.rpc("rever_apply", {
            p_changes: [
              { table: "leads", op: "update", id: x.id, values: { event_date: x.before, row_rev: (rev.get(x.id) ?? 0) + 1 }, expect: { event_date: x.after } },
              { table: "activities", op: "insert", id: aid, values: { id: aid, lead_id: x.id, kind: "note", text: `↺ ביטול עדכון תאריך מהגיליון: ${x.after} → ${x.before ?? "ריק"}`, at, by } },
            ],
            p_order: ["leads", "activities"],
          });
          if (r.error) {
            if (r.error.code === "RV409") kept++; // נערך מאז: לא נוגעים
            else throw new Error(`closed dates undo: ${r.error.message}`);
          } else restored++;
        }
        await d.setConfig({ [UNDO]: null });
        if (restored) d.ping(cfg, ["leads", "activities"]);
        return { ok: true, restored, kept };
      }),
  };
}
