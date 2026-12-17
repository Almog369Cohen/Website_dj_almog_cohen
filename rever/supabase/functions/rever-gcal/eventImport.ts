/**
 * ייבוא "תיק אירוע" בשרת: קבצי Google Sheets בחשבון של רבר, דרך Sheets API בקריאה בלבד (אותו חיבור והרשאה כמו הקליטה מהגיליון).
 * בלי עותקים מקומיים: כל קובץ נקרא, מתורגם לתוכנית ונכתב, ושום דבר מהקובץ לא נשמר מחוץ לכרטיס.
 *
 * מאיפה הקבצים: הקישורים ב"לינק לתיק אירוע" (עמודה F בשאלון) של הלידים במערכת + השורות בגיליון הלידים (אותה קריאה כמו הקליטה).
 * קריאה ותוכנית: _shared/eventFiles.ts, אותו קוד בדיוק כמו scripts/import-event-files.mjs (אותם מזהים, אותם כללים).
 * כתיבה: rever_event_import (מיגרציה 027), טרנזקציה לכל חבילה: ממלא רק ריק, מזהים קבועים, כל שורה מסומנת import_batch.
 *
 * מצב ניסיון (ברירת מחדל): רק ספירות, בלי שמות. כתיבה רק עם confirm.
 * חבילות: עד CHUNK קבצים בקריאה (ובתוך זמן קצוב), הסמן ב-app_config, וה-cron ממשיך עד הסוף.
 * הקצב של Sheets API: 429 / 5xx = המתנה שגדלה ונסיון חוזר; אם עדיין נחסם, הקובץ נשאר לחבילה הבאה.
 * ביטול: rever_event_import_undo(batch) מחזיר את מה שעודכן (אם לא נערך מאז) ומוחק את מה שנוצר.
 * קבצים נפרדים מהדרייב (event_plans.drive_files, מיגרציה 045; אירועים ישנים): kind expenses / guests / suppliers נקראים,
 * הלשונית שלהם מקבלת את השם הקנוני (driveKindSheets), והתוכנית נכתבת לליד של אותו אירוע (לפי drive_files, לא לפי event_file_url).
 * אותם כללים: ממלא רק ריק, מפתח לפי קובץ ב-import_files, הרצה חוזרת = אפס שינויים, show_client false, ביטול לפי חבילה.
 * gantt / venues / other: לא מיובאים (רק קישור; הגאנט נקרא ב-ganttSync.ts).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { IMPORT_BY, driveId, driveKindSheets, parseSheets, planImport, type Sheet } from "../_shared/eventFiles.ts";
import { DRIVE_IMPORT_TAB, parseDriveFiles, type DriveKind } from "../_shared/driveFiles.ts";
import { parseTabs } from "../_shared/leadIntake.ts";

type Row = Record<string, unknown>;
export const CHUNK = 10;
export const TIME_BUDGET_MS = 35_000;
export const MAX_FILES = 1000;
const RETRIES = 4;
const STATE = "events_import_state", LAST = "events_import_last", BATCH = "events_import_batch";
export const ERROR_TYPES = ["no_access", "not_found", "rate_limited", "parse", "other"] as const;

export interface EventImportDeps {
  db: any;
  config(): Promise<Record<string, string>>;
  setConfig(v: Record<string, string | null>): Promise<void>;
  all(table: string, cols: string, key?: string, filter?: (q: any) => any): Promise<Row[]>;
  sheetsGet(cfg: Record<string, string>, path: string): Promise<{ status: number; json: Row }>;
  tabsOf(cfg: Record<string, string>): string[];
  now(): Date;
  log(e: unknown): void;
  sleep?(ms: number): Promise<void>;
  ping(cfg: Record<string, string>, tables: string[]): void;
  /** מזהה חבילה (לבדיקות) */
  batchId?(): string;
}

interface State {
  mode: "dry" | "write";
  /** "suppliers" = השלמת ספקים (17.12, סעיף 49): קוראים שוב רק תיקים שכבר יובאו, וכותבים רק ספקים לאירוע שרשימת הספקים שלו ריקה */
  refill?: "suppliers";
  batch: string | null;
  ids: string[];
  pos: number;
  started: string;
  totals: Row;
}

class RateLimited extends Error {}
class FileError extends Error {
  constructor(public kind: (typeof ERROR_TYPES)[number]) {
    super(kind);
  }
}

const zero = () => ({
  files_total: 0, read: 0, matched: 0, created: 0, past: 0, partial: 0, already: 0,
  errors: Object.fromEntries(ERROR_TYPES.map((k) => [k, 0])) as Record<string, number>,
  exception_types: {} as Record<string, number>,
  money: 0, suppliers: 0, tasks: 0, tasks_template: 0, guests: 0, contacts: 0, suspects: 0,
  skipped: { money: 0, suppliers: 0, checklist: 0, guests: 0, pastTasks: 0, contacts: 0 } as Record<string, number>,
  written: null as Row | null,
});
/** סוג חריג בלי פרטים (בלי מספרים / ערכים מהקובץ): לדוח בלבד */
const exceptionType = (what: string) => String(what).replace(/\([^)]*\)/g, "").replace(/"[^"]*"/g, '""').replace(/\d+/g, "#").replace(/\s+/g, " ").trim().slice(0, 80);

export function makeEventImport(d: EventImportDeps) {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  /** קריאה ל-Sheets API עם המתנה שגדלה ב-429 / 5xx */
  async function get(cfg: Record<string, string>, path: string) {
    for (let attempt = 0; ; attempt++) {
      const r = await d.sheetsGet(cfg, path);
      if (r.status !== 429 && r.status < 500) return r;
      if (attempt >= RETRIES) throw new RateLimited(`sheets ${r.status}`);
      await sleep(Math.min(8000, 500 * 2 ** attempt));
    }
  }

  /** קובץ אחד: שמות הלשוניות והכותרת, ואז כל הערכים (קריאה בלבד) */
  async function readFile(cfg: Record<string, string>, id: string): Promise<{ title: string; sheets: Sheet[] }> {
    const meta = await get(cfg, `/spreadsheets/${encodeURIComponent(id)}?fields=${encodeURIComponent("properties.title,sheets.properties.title")}`);
    if (meta.status === 403) throw new FileError("no_access");
    if (meta.status === 404) throw new FileError("not_found");
    if (meta.status >= 300) throw new FileError("other");
    const title = String((meta.json.properties as Row)?.title ?? "");
    const names = ((meta.json.sheets as Row[]) ?? []).map((s) => String((s.properties as Row)?.title ?? "")).filter(Boolean).slice(0, 40);
    if (!names.length) return { title, sheets: [] };
    const q = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING" });
    for (const n of names) q.append("ranges", `'${n.replace(/'/g, "''")}'`);
    const r = await get(cfg, `/spreadsheets/${encodeURIComponent(id)}/values:batchGet?${q}`);
    if (r.status === 403) throw new FileError("no_access");
    if (r.status === 404) throw new FileError("not_found");
    if (r.status >= 300) throw new FileError("other");
    const ranges = (r.json.valueRanges as Row[]) ?? [];
    return { title, sheets: names.map((name, i) => ({ name, rows: ((ranges[i]?.values as unknown[][]) ?? []).map((row) => row.map((c) => String(c ?? ""))) })) };
  }

  /**
   * קבצים נפרדים מהדרייב שמיובאים (expenses / guests / suppliers): מזהה קובץ → הליד והסוג. ליד שנמחק: לא.
   * קובץ שהוא גם תיק אירוע של ליד כלשהו: נשאר תיק אירוע (לא נכנס כאן)
   */
  async function driveFileMap(leads?: Row[], onlyWon = false) {
    const all = leads ?? (await d.all("leads", "id,event_file_url,deleted_at,status"));
    const ok = new Map(all.filter((l) => !l.deleted_at && (!onlyWon || l.status === "won")).map((l) => [String(l.id), l]));
    const main = new Set(all.map((l) => driveId(l.event_file_url)).filter(Boolean) as string[]);
    const out = new Map<string, { lead: string; kind: DriveKind }>();
    let plans: Row[] = [];
    try {
      plans = await d.all("event_plans", "id,drive_files");
    } catch (e) {
      d.log(e); // מיגרציה 045 עוד לא הורצה: בלי קבצים נפרדים, השאר ממשיך
    }
    for (const p of plans) {
      if (!ok.has(String(p.id))) continue;
      for (const f of parseDriveFiles(p.drive_files)) {
        const id = DRIVE_IMPORT_TAB[f.kind] && driveId(f.url);
        if (id && !main.has(id) && !out.has(id)) out.set(id, { lead: String(p.id), kind: f.kind });
      }
    }
    return out;
  }

  /** כל מזהי הקבצים: מהלידים במערכת (תיק האירוע + קבצים נפרדים מהדרייב) + מעמודה F בגיליון הלידים */
  async function fileIds(cfg: Record<string, string>, onlyWon = false) {
    const ids = new Set<string>();
    const leads = await d.all("leads", "id,event_file_url,deleted_at,status");
    for (const l of leads) {
      const id = !l.deleted_at && (!onlyWon || l.status === "won") && driveId(l.event_file_url);
      if (id) ids.add(id);
    }
    // קבצים נפרדים מהדרייב (הוצאות / מוזמנים / ספקים). בסנכרון היומי: רק של אירועים סגורים
    for (const id of (await driveFileMap(leads, onlyWon)).keys()) ids.add(id);
    // סנכרון יומי: רק תיקים של אירועים סגורים (בלי רשימות נוספות ובלי גיליון הלידים)
    if (onlyWon) return [...ids].sort().slice(0, MAX_FILES);
    // 14.12 (אלמוג: "תכניס את כל תיקי האירוע"): תיקים מהדרייב שאין להם ליד (רשימת מזהים ב-app_config)
    try {
      for (const x of JSON.parse(cfg.events_import_extra || "[]") as unknown[]) if (typeof x === "string" && /^[\w-]{20,80}$/.test(x)) ids.add(x);
    } catch {
      /* רשימה פגומה: מתעלמים */
    }
    if (cfg.intake_sheet_id) {
      const tabs = d.tabsOf(cfg);
      const q = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE" });
      for (const t of tabs) q.append("ranges", `'${t.replace(/'/g, "''")}'`);
      try {
        const r = await get(cfg, `/spreadsheets/${encodeURIComponent(cfg.intake_sheet_id)}/values:batchGet?${q}`);
        if (r.status < 300) {
          const ranges = (r.json.valueRanges as Row[]) ?? [];
          const parsed = parseTabs(tabs.map((name, i) => ({ name, rows: ((ranges[i]?.values as unknown[][]) ?? []) })));
          for (const row of parsed.rows) {
            const id = driveId((row.data as Row).event_file_url);
            if (id) ids.add(id);
          }
        }
      } catch (e) {
        if (!(e instanceof RateLimited)) throw e; // הגיליון עמוס: ממשיכים עם מה שבמערכת
      }
    }
    return [...ids].sort().slice(0, MAX_FILES);
  }

  /** מה שכבר במערכת (כמו EXPORT_SQL בסקריפט). נטען מחדש בכל חבילה, כך שחבילה רואה את מה שהקודמת כתבה */
  async function existing() {
    const [leads, plans, guests, catalog, members, settings] = await Promise.all([
      d.all("leads", "id,name,phone,event_file_url,status,event_date,money_items,contacts,dup_suspect,dup_ok,deleted_at"),
      d.all("event_plans", "id,suppliers,checklist,extra_checks"),
      d.all("guests", "id,lead_id"),
      d.all("suppliers", "id,name,category"),
      d.all("members", "id,name"),
      d.all("settings", "id,task_template"),
    ]);
    const gcount: Record<string, number> = {};
    for (const g of guests) gcount[String(g.lead_id)] = (gcount[String(g.lead_id)] ?? 0) + 1;
    return { leads: leads.filter((l) => !l.deleted_at), plans, guests: gcount, catalog, members, task_template: (settings[0]?.task_template as string) ?? null };
  }

  const readState = (cfg: Record<string, string>): State | null => {
    try {
      const s = JSON.parse(cfg[STATE] || "null");
      return s && Array.isArray(s.ids) ? s : null;
    } catch {
      return null;
    }
  };
  const newBatch = () => d.batchId?.() ?? "imp_" + d.now().toISOString().replace(/\D/g, "").slice(0, 14) + "_" + Math.random().toString(36).slice(2, 8);

  /**
   * צעד אחד. trigger "cron": רק ממשיך ריצה פתוחה. אחרת: dry (ברירת מחדל) או כתיבה עם confirm; restart מתחיל מחדש; cancel עוצר
   */
  async function step(trigger: string, o: { dry?: boolean; confirm?: boolean; restart?: boolean; cancel?: boolean; onlyWon?: boolean; refill?: "suppliers" } = {}) {
    if (!(await d.db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: 120 })).data) return { busy: true };
    const t0 = Date.now();
    try {
      const cfg = await d.config();
      let st = readState(cfg);
      if (o.cancel) {
        await d.setConfig({ [STATE]: null });
        return { ok: true, cancelled: !!st };
      }
      const want: State["mode"] = o.dry === false && o.confirm === true ? "write" : "dry";
      if (trigger === "cron") {
        if (!st) return { ok: true, idle: true };
      } else if (st && st.mode === "write" && want === "dry") {
        return { error: "ייבוא אמיתי באמצע. אפשר להמשיך אותו או לעצור (cancel)", progress: progress(st) };
      } else if (!st || o.restart || st.mode !== want) {
        // המשך (בלי restart) שומר את סוג הריצה שהתחילה (גם "השלמת ספקים"). סוג חדש מתחיל רק עם restart
        const all = await fileIds(cfg, o.onlyWon === true || o.refill === "suppliers");
        // השלמת ספקים: רק תיקים שכבר יובאו (תיק חדש נכנס בייבוא הרגיל)
        const done = o.refill === "suppliers" ? new Set((await d.all("import_files", "file_id", "file_id")).map((r) => String(r.file_id))) : null;
        const ids = done ? all.filter((id) => done.has(id)) : all;
        st = { mode: want, ...(o.refill ? { refill: o.refill } : {}), batch: want === "write" ? newBatch() : null, ids, pos: 0, started: d.now().toISOString(), totals: { ...zero(), files_total: ids.length } };
      }
      const T = st.totals as ReturnType<typeof zero>;
      const imported = new Set((await d.all("import_files", "file_id", "file_id")).map((r) => String(r.file_id)));
      const files: { fileId: string; parsed: Row }[] = [];
      const names: Record<string, string> = {};
      const drive = await driveFileMap();
      const fileLead: Record<string, string> = {};
      let n = 0;
      while (st.pos + n < st.ids.length && files.length < CHUNK && Date.now() - t0 < TIME_BUDGET_MS) {
        const id = st.ids[st.pos + n];
        if (imported.has(id) && !st.refill) {
          T.already++; // מפתח לפי קובץ: קובץ שיובא לא נקרא ולא נכתב שוב
          n++;
          continue;
        }
        try {
          const f = await readFile(cfg, id);
          names[id] = f.title;
          const df = drive.get(id);
          if (df) fileLead[id] = df.lead; // קובץ נפרד: הליד לפי drive_files, והלשונית בשם הקנוני
          files.push({ fileId: id, parsed: df ? parseSheets(driveKindSheets(f.sheets, df.kind), id, { kind: df.kind }) : parseSheets(f.sheets, id) });
          T.read++;
        } catch (e) {
          if (e instanceof RateLimited) break; // נשאר לחבילה הבאה (ה-cron ימשיך)
          const kind = e instanceof FileError ? e.kind : "parse";
          if (!(e instanceof FileError)) d.log(e);
          T.errors[kind] = (T.errors[kind] ?? 0) + 1;
        }
        n++;
      }
      if (files.length) {
        const plan = planImport(files, await existing(), { names, fileLead, today: d.now().toISOString().slice(0, 10) });
        const s = plan.stats;
        T.matched += s.linked;
        T.created += s.created;
        T.past += s.pastEvents;
        T.partial += s.templateB;
        T.money += s.money;
        T.suppliers += s.suppliers;
        T.tasks += s.tasks;
        T.tasks_template += s.tasksTpl;
        T.guests += s.guests;
        T.contacts += s.contacts;
        T.suspects += s.suspects;
        for (const [k, v] of Object.entries(s.skipped as Record<string, number>)) T.skipped[k] = (T.skipped[k] ?? 0) + v;
        for (const x of plan.exceptions as Row[]) {
          const k = exceptionType(String(x.what));
          T.exception_types[k] = (T.exception_types[k] ?? 0) + 1;
        }
        if (st.refill === "suppliers") {
          // רק ספקים (planImport כבר ממלא רק אירוע שרשימת הספקים שלו ריקה). שום דבר אחר לא נכתב
          const supIds = new Set((plan.ops.suppliers as Row[]).map((x) => String(x.id)));
          for (const k of Object.keys(plan.ops)) if (k !== "suppliers" && k !== "ensurePlans" && Array.isArray(plan.ops[k])) plan.ops[k] = [];
          plan.ops.ensurePlans = new Set([...plan.ops.ensurePlans].filter((x: unknown) => supIds.has(String(x))));
          for (const k of Object.keys(T)) if (!["files_total", "read", "suppliers", "errors", "skipped", "exception_types", "written"].includes(k) && typeof T[k as keyof typeof T] === "number") (T as Row)[k] = 0;
        }
        if (st.mode === "write") {
          const ops = { ...plan.ops, ensurePlans: [...plan.ops.ensurePlans], catalog: [] };
          const { data, error } = await d.db.rpc("rever_event_import", { p_batch: st.batch, p_by: IMPORT_BY, p_ops: ops });
          if (error) throw new Error(`rever_event_import: ${error.message}`);
          const w = (T.written ?? {}) as Record<string, number>;
          for (const [k, v] of Object.entries((data ?? {}) as Record<string, number>)) w[k] = (w[k] ?? 0) + (Number(v) || 0);
          T.written = w;
          d.ping(cfg, ["leads", "tasks", "event_plans", "guests"]);
        }
      }
      st.pos += n;
      const done = st.pos >= st.ids.length;
      const out = { trigger, at: d.now().toISOString(), ...progress(st), done };
      // ריצה אמיתית שכתבה משהו = "הייבוא האחרון" (לביטול). הרצה חוזרת שלא כתבה כלום לא מחליפה אותו
      const wrote = st.mode === "write" && Object.values((T.written ?? {}) as Record<string, number>).some((v) => Number(v) > 0);
      if (done) await d.setConfig({ [STATE]: null, [LAST]: JSON.stringify(out), ...(wrote ? { [BATCH]: st.batch } : {}) });
      else await d.setConfig({ [STATE]: JSON.stringify(st) });
      return { ok: true, ...out };
    } catch (e) {
      d.log(e);
      return { error: "ייבוא תיקי האירוע נכשל בחבילה הזו. אפשר להמשיך שוב (נמשיך מאותו מקום)" };
    } finally {
      await d.db.rpc("rever_unlock", { p_key: "gcal-sync" });
    }
  }
  const progress = (st: State) => ({ mode: st.mode, ...(st.refill ? { refill: st.refill } : {}), batch: st.batch, pos: Math.min(st.pos, st.ids.length), total: st.ids.length, totals: st.totals });

  /** ביטול ייבוא שלם (ברירת מחדל: האחרון שהסתיים) */
  async function undo(batch?: string) {
    if (!(await d.db.rpc("rever_try_lock", { p_key: "gcal-sync", p_seconds: 120 })).data) return { busy: true };
    try {
      const cfg = await d.config();
      const st = readState(cfg);
      const b = batch || cfg[BATCH] || (st?.mode === "write" ? st.batch : null);
      if (!b) return { error: "אין ייבוא לבטל" };
      if (st?.batch === b) await d.setConfig({ [STATE]: null }); // ריצה באמצע: עוצרים אותה ומבטלים את מה שנכתב עד עכשיו
      const { data, error } = await d.db.rpc("rever_event_import_undo", { p_batch: b });
      if (error) throw new Error(`rever_event_import_undo: ${error.message}`);
      await d.setConfig({ [BATCH]: cfg[BATCH] === b ? null : cfg[BATCH] ?? null, [LAST]: JSON.stringify({ undone: b, at: d.now().toISOString(), ...(data as Row) }) });
      d.ping(cfg, ["leads", "tasks", "event_plans", "guests"]);
      return { ok: true, batch: b, ...(data as Row) };
    } finally {
      await d.db.rpc("rever_unlock", { p_key: "gcal-sync" });
    }
  }

  function status(cfg: Record<string, string>) {
    let last: unknown = null;
    try {
      last = cfg[LAST] ? JSON.parse(cfg[LAST]) : null;
    } catch {
      /* */
    }
    const st = readState(cfg);
    return { running: st ? progress(st) : null, last, batch: cfg[BATCH] ?? null };
  }

  return { step, undo, status };
}
