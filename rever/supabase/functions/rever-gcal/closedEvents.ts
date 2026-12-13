/**
 * "📥 ייבוא אירועים סגורים" בשרת: הגיליון של רבר בקריאה בלבד (GET, אותו טוקן spreadsheets.readonly), בלי העתק.
 * check: מיפוי עמודות + תוכנית לכל שורה (לא כותב). confirm: רק השורות שסומנו, בטרנזקציה אחת (rever_apply),
 * כל שדה שנכתב לליד קיים עם expect (לא דורסים מה שהשתנה מאז). activity לכל פעולה. undo: מחזיר את החבילה האחרונה,
 * רק מה שלא נערך מאז (ליד חדש: לנמחקו לאחרונה, אם לא נערך). מנהל בלבד; כסף רק במצב מנהל; עד 300 שורות.
 * פרטיות קודם: לא נוצר event_plans (דף הזוג כבוי). sheet_notes = הערות פנימיות, לא יוצאות לזוג.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { CE_MAP_KEY, CE_SOURCE, detectMapping, mappingToSave, planClosedEvents, valuesText, wonFields, type CeColumn, type CeRow } from "../_shared/closedEvents.ts";
import { CLOSED_SHEET_KEY, DEFAULT_CLOSED_SHEET, parseSheetLink } from "../_shared/closedDates.ts";
import { CLOSED_ERRORS, SheetErr, readSheetTab } from "./closedDates.ts";

type Row = Record<string, unknown>;
const UNDO = "closed_events_undo";
const LOCK = "gcal-sync";
export const CE_BY = "📥 ייבוא אירועים סגורים";
const CHANGED_MSG = "מישהו עדכן אירוע מהרשימה בדיוק עכשיו. לא נכתב כלום. בודקים שוב ומאשרים";
const err = (kind: keyof typeof CLOSED_ERRORS) => ({ error: CLOSED_ERRORS[kind], code: kind });
const CONVERT_COLS = ["status", "handling_status", "next_followup", "followup_note", "pending_message"] as const;
const LEAD_COLS = "id,name,phone,email,status,event_date,event_type,venue,guests,assigned_to,price,fee_value,fee_type,event_file_url,sheet_notes,deleted_at,row_rev";

export interface ClosedEventsDeps {
  db: any;
  config(): Promise<Record<string, string>>;
  setConfig(v: Record<string, string | null>): Promise<void>;
  all(table: string, cols: string, key?: string, filter?: (q: any) => any): Promise<Row[]>;
  sheetsGet(cfg: Record<string, string>, path: string): Promise<{ status: number; json: Row }>;
  now(): Date;
  uuid(): string;
  sha(s: string): string;
  ping(cfg: Record<string, string>, tables: string[]): void;
}
type Me = { id?: unknown; name?: unknown; am?: unknown };
interface UndoItem { kind: "insert" | "update"; id: string; rev: number; fields: Record<string, { before: unknown; after: unknown }> }

export function makeClosedEvents(d: ClosedEventsDeps) {
  const savedMap = (cfg: Record<string, string>): Record<string, string> => {
    try {
      const m = JSON.parse(cfg[CE_MAP_KEY] || "{}");
      return m && typeof m === "object" && !Array.isArray(m) ? m : {};
    } catch {
      return {};
    }
  };
  async function plan(cfg: Record<string, string>, link: string, me: Me, mapping?: Record<string, string>) {
    const rows = await readSheetTab(d, cfg, link);
    const m = detectMapping(rows, mapping ?? savedMap(cfg));
    if (!m.columns.some((c) => c.field === "name" || c.field === "phone")) throw new SheetErr("no_columns");
    const [leads, members] = await Promise.all([d.all("leads", LEAD_COLS), d.all("members", "id,name,active")]);
    return planClosedEvents(rows, m, leads as any, members as any, { admin: !!me.am });
  }
  async function locked<T>(fn: () => Promise<T>): Promise<T | ReturnType<typeof err>> {
    if (!(await d.db.rpc("rever_try_lock", { p_key: LOCK, p_seconds: 120 })).data) return err("busy");
    try {
      return await fn();
    } catch (e) {
      if (e instanceof SheetErr) return err(e.kind as keyof typeof CLOSED_ERRORS);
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
  const cleanMap = (raw: unknown): Record<string, string> | undefined => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Row).slice(0, 80)) if (typeof v === "string" && k.length <= 120) out[k] = v;
    return out;
  };

  return {
    status: (cfg: Record<string, string>) => ({ link: cfg[CLOSED_SHEET_KEY] || DEFAULT_CLOSED_SHEET, undo: undoInfo(cfg) }),

    /** בדיקה: המיפוי (אפשר לשלוח מיפוי חדש, נשמר) והתוכנית לכל שורה. לא כותב כלום חוץ מהקישור והמיפוי */
    check: (cfg: Record<string, string>, me: Me, link: string, mapping?: unknown) =>
      locked(async () => {
        const l = String(link || cfg[CLOSED_SHEET_KEY] || DEFAULT_CLOSED_SHEET).trim().slice(0, 500);
        if (!parseSheetLink(l)) throw new SheetErr("bad_link");
        const want = cleanMap(mapping);
        const p = await plan(cfg, l, me, want);
        const save: Record<string, string | null> = {};
        if (l !== cfg[CLOSED_SHEET_KEY]) save[CLOSED_SHEET_KEY] = l;
        if (want) save[CE_MAP_KEY] = JSON.stringify(mappingToSave(p.mapping));
        if (Object.keys(save).length) await d.setConfig(save);
        return { ok: true, dry: true, admin_mode: !!me.am, columns: p.mapping.columns.map(({ index, header, sample, field, auto }: CeColumn) => ({ index, header, sample, field, auto })), rows: p.rows, counts: p.counts, undo: undoInfo(cfg) };
      }),

    /**
     * אישור: items = [{row, lead_id?, take_date?}] מהבדיקה. התוכנית מחושבת מחדש מהגיליון; שורה שהשתנתה בינתיים (סטטוס / ליד אחר) מדולגת.
     * הכל בטרנזקציה אחת. כל שדה בליד קיים נכתב רק אם עדיין ריק / עדיין הערך שהוצג (expect)
     */
    confirm: (cfg: Record<string, string>, me: Me, items: { row: number; lead_id?: string; sig?: string; take_date?: boolean }[]) =>
      locked(async () => {
        const want = new Map(items.slice(0, 400).map((x) => [Number(x.row), x]));
        if (!want.size) return { error: "לא סומנה אף שורה" };
        const p = await plan(cfg, cfg[CLOSED_SHEET_KEY] || DEFAULT_CLOSED_SHEET, me);
        const at = d.now().toISOString(), by = String(me.name ?? "");
        const changes: Row[] = [];
        const undo: UndoItem[] = [];
        let changed = 0, created = 0, linked = 0, converted = 0;
        const cur = new Map((await d.all("leads", "id,row_rev," + CONVERT_COLS.join(","))).map((l) => [String(l.id), l]));
        const revs = new Map([...cur].map(([id, l]) => [id, Number(l.row_rev) || 0]));
        const act = (lead_id: string, text: string) => {
          const id = d.uuid();
          changes.push({ table: "activities", op: "insert", id, values: { id, lead_id, kind: "note", text, at, by } });
        };
        for (const r of p.rows as CeRow[]) {
          const w = want.get(r.row);
          if (!w || r.status === "review") continue;
          // השורה השתנתה מאז הבדיקה (ליד אחר / שדה שהתמלא / תאריך): לא כותבים כלום, בודקים שוב
          if ((w.lead_id ?? undefined) !== (r.lead_id ?? undefined) || w.sig !== r.sig) changed++;
        }
        if (changed) return { error: CHANGED_MSG, code: "conflict", changed };
        for (const r of p.rows as CeRow[]) {
          const w = want.get(r.row);
          if (!w || r.status === "review") continue;
          if (r.status === "new") {
            const id = "ce_" + d.sha(String(r.key) + "|" + r.name).slice(0, 16);
            const v = r.values;
            const won = wonFields({ date: v.event_date as string | undefined, owner: v.assigned_to as string | undefined, guests: v.guests, fee: v.fee_value ? { fee_type: "fixed", fee_value: Number(v.fee_value) } : undefined, adminOn: !!me.am });
            const values: Row = { id, name: v.name, phone: v.phone ?? "", event_type: v.event_type || "חתונה", source: CE_SOURCE, created_at: at, row_rev: 1, ...won };
            for (const k of ["email", "venue", "event_file_url", "sheet_notes"] as const) if (v[k] !== undefined) values[k] = v[k];
            if (me.am && v.price !== undefined) values.price = v.price;
            changes.push({ table: "leads", op: "insert", id, values });
            act(id, `${CE_BY}: נוצר כאירוע (${valuesText(v)})`);
            undo.push({ kind: "insert", id, rev: 1, fields: {} });
            created++;
            continue;
          }
          // קיים: רק שדות ריקים (expect = עדיין ריק); תאריך שונה רק אם סומן take_date (expect = התאריך שהוצג)
          const id = r.lead_id!;
          const values: Row = { ...r.values }, expect: Row = { ...r.before };
          if (r.date && w.take_date) (values.event_date = r.date.proposed), (expect.event_date = r.date.current);
          if (r.status === "convert") {
            const won = wonFields({ date: (values.event_date as string) ?? undefined, adminOn: !!me.am });
            // השלב, מצב הטיפול והפולואפ: נכתבים רק אם עדיין כמו עכשיו, ונשמרים לביטול
            const l = cur.get(id) ?? {};
            for (const k of CONVERT_COLS) (values[k] = won[k] ?? null), (expect[k] = l[k] ?? null);
          }
          if (!Object.keys(values).length) continue;
          const rev = (revs.get(id) ?? 0) + 1;
          changes.push({ table: "leads", op: "update", id, values: { ...values, row_rev: rev }, expect });
          const fields: UndoItem["fields"] = {};
          for (const k of Object.keys(values)) fields[k] = { before: k in expect ? expect[k] : null, after: values[k] };
          undo.push({ kind: "update", id, rev, fields });
          act(id, r.status === "convert" ? `${CE_BY}: הפך לאירוע (${valuesText(r.values)})` : `${CE_BY}: הושלמו פרטים (${valuesText(values as any) || "תאריך"})`);
          if (r.status === "convert") converted++;
          else linked++;
        }
        if (!changes.length) return { ok: true, created: 0, linked: 0, converted: 0 };
        const res = await d.db.rpc("rever_apply", { p_changes: changes, p_order: ["leads", "activities"] });
        if (res.error) {
          if (res.error.code === "RV409") return { error: CHANGED_MSG, code: "conflict" };
          throw new Error(`closed events: ${res.error.message}`);
        }
        await d.setConfig({ [UNDO]: JSON.stringify({ at, by, items: undo }) });
        d.ping(cfg, ["leads", "activities"]);
        return { ok: true, created, linked, converted };
      }),

    /** ביטול החבילה האחרונה: מחזיר רק מה שלא נערך מאז. אירוע שנוצר ולא נערך = לנמחקו לאחרונה */
    undo: (cfg: Record<string, string>, me: Me) =>
      locked(async () => {
        let u: { items?: UndoItem[] } = {};
        try {
          u = JSON.parse(cfg[UNDO] || "{}");
        } catch {
          u = {};
        }
        const items = u.items ?? [];
        if (!items.length) return { error: "אין מה לבטל" };
        const at = d.now().toISOString(), by = String(me.name ?? "");
        let restored = 0, kept = 0;
        for (const x of items) {
          const aid = d.uuid();
          const change = x.kind === "insert"
            ? { table: "leads", op: "update", id: x.id, values: { deleted_at: at, row_rev: x.rev + 1 }, expect: { row_rev: x.rev } }
            : { table: "leads", op: "update", id: x.id, values: { ...Object.fromEntries(Object.entries(x.fields).map(([k, f]) => [k, f.before])), row_rev: x.rev + 1 }, expect: { row_rev: x.rev, ...Object.fromEntries(Object.entries(x.fields).map(([k, f]) => [k, f.after])) } };
          const r = await d.db.rpc("rever_apply", {
            p_changes: [change, { table: "activities", op: "insert", id: aid, values: { id: aid, lead_id: x.id, kind: "note", text: `↺ ${CE_BY}: בוטל`, at, by } }],
            p_order: ["leads", "activities"],
          });
          if (r.error) {
            if (r.error.code === "RV409") kept++; // נערך מאז: לא נוגעים
            else throw new Error(`closed events undo: ${r.error.message}`);
          } else restored++;
        }
        await d.setConfig({ [UNDO]: null });
        if (restored) d.ping(cfg, ["leads", "activities"]);
        return { ok: true, restored, kept };
      }),
  };
}
