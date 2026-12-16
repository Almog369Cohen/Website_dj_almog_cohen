// rever-backup: גיבוי לילי של כל טבלאות המערכת לקובץ JSON מכווץ ב-Storage פרטי (rever-backups). פורמט ושחזור: _shared/backupFormat.ts
//  - POST /cron (x-cron-secret): pg_cron פעמיים בלילה (00:15 ו-01:15 UTC); רץ רק כשבישראל השעה 03 (03:15 בחורף ובקיץ), ופעם אחת ביום
//  - POST { action, token } (מנהל בלבד, אסימון של Code.gs): backup_status / backup_run / backup_download (קישור חתום ל-2 דקות)
import { createRuntime, type Store } from "../rever-api/runtime.ts";
import { persist } from "../rever-api/persist.ts";
import { deps } from "../rever-api/deps.ts";
import { corsHeaders } from "../rever-api/handler.ts";
import { BUCKET, TABLES, SKIPPED, encryptBackup, fileOf, gzipJson, israel, makeBackup, retention } from "../_shared/backupFormat.ts";
import { applyTokenSecret } from "../_shared/tokenSecret.ts";

/** השוואה בזמן קבוע (סוד ה-cron) */
export function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const GZ = "application/gzip", ENC = "application/octet-stream";

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;
/** מה שהגיבוי צריך מ-Storage (בייצור: supabase-js; בבדיקות: בזיכרון) */
export interface BackupStore {
  /** null = אין bucket. true = ציבורי (ואז לא כותבים אליו) */
  isPublic(): Promise<boolean | null>;
  createPrivate(): Promise<void>;
  put(path: string, bytes: Uint8Array, contentType?: string): Promise<void>;
  list(prefix: string): Promise<string[]>;
  remove(paths: string[]): Promise<void>;
  signedUrl(path: string, seconds: number): Promise<string>;
}
export interface BackupOpts {
  cronSecret?: string;
  store: BackupStore;
  now?: () => Date;
  log?: (e: unknown) => void;
  /** בדיקות: לרוץ גם מחוץ לשעה 03 בישראל */
  anyHour?: boolean;
  devOrigins?: boolean;
  /** REVER_TOKEN_SECRET: מפתח החתימה מ-Edge secrets (לבדיקת אסימון המנהל). ריק = app_config.SECRET */
  tokenSecret?: string;
  /** BACKUP_KEY: מצפין את הגיבוי (AES-256-GCM, .json.gz.enc). חובה: בלי מפתח הגיבוי נכשל בקול (backup_error), לא נשמר קובץ גלוי */
  backupKey?: string;
}

const PAGE = 1000;
const LOCK = "backup";
/** בלי BACKUP_KEY: לא שומרים גיבוי גלוי (יש בו טלפונים, סכומים וגיבובי קוד) */
export const NO_KEY_ERROR = "הגיבוי לא נשמר: חסר מפתח הצפנה בשרת (BACKUP_KEY ב-Edge secrets). מגדירים אותו פעם אחת, ואז 'גיבוי עכשיו'";
const FILES_BUCKET = "rever-files";

/** Storage של Supabase */
export function supabaseStore(db: Client): BackupStore {
  const b = () => db.storage.from(BUCKET);
  const ok = <T>(r: { data: T; error: { message: string } | null }, what: string) => {
    if (r.error) throw new Error(`storage ${what}: ${r.error.message}`);
    return r.data;
  };
  return {
    async isPublic() {
      const r = await db.storage.getBucket(BUCKET);
      if (r.error) return null;
      return !!r.data?.public;
    },
    async createPrivate() {
      const r = await db.storage.createBucket(BUCKET, { public: false, fileSizeLimit: 50 * 1024 * 1024, allowedMimeTypes: [GZ, ENC] });
      if (r.error && !/exist/i.test(r.error.message)) throw new Error(`storage bucket: ${r.error.message}`);
    },
    // 50MB: מגבלת הקובץ של הפרויקט. 200MB גרם ל-updateBucket להיכשל ("exceeded the maximum allowed size"), והגיבוי המוצפן של 16.12 לא נשמר
    async put(path, bytes, contentType = GZ) {
      let r = await b().upload(path, bytes, { contentType, upsert: true });
      // bucket ישן שמקבל רק gzip: מוסיפים את סוג הקובץ המוצפן ומנסים שוב (נשאר פרטי)
      if (r.error && contentType !== GZ && /mime|type/i.test(r.error.message)) {
        const u = await db.storage.updateBucket(BUCKET, { public: false, fileSizeLimit: 50 * 1024 * 1024, allowedMimeTypes: [GZ, ENC] });
        if (u.error) throw new Error(`storage bucket: ${u.error.message}`);
        r = await b().upload(path, bytes, { contentType, upsert: true });
      }
      ok(r, "upload");
    },
    async list(prefix) {
      const out: string[] = [];
      for (let offset = 0; ; offset += 1000) {
        const rows = ok(await b().list(prefix, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } }), "list") as { name: string }[];
        out.push(...rows.map((r) => `${prefix}/${r.name}`));
        if (rows.length < 1000) break;
      }
      return out;
    },
    async remove(paths) {
      if (paths.length) ok(await b().remove(paths), "remove");
    },
    async signedUrl(path, seconds) {
      return (ok(await b().createSignedUrl(path, seconds, { download: path.split("/").pop() }), "signed url") as { signedUrl: string }).signedUrl;
    },
  };
}

export function makeBackupFn(db: Client, source: string, opts: BackupOpts) {
  const rt = createRuntime(source, deps);
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? console.error;
  const json = (o: unknown, status = 200, origin: string | null = null) =>
    new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin, !!opts.devOrigins) } });

  async function config(): Promise<Record<string, string>> {
    const { data, error } = await db.from("app_config").select("key,value");
    if (error) throw new Error(`app_config: ${error.message}`);
    return applyTokenSecret(Object.fromEntries(((data ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value])), opts.tokenSecret).cfg;
  }
  async function setConfig(key: string, value: string) {
    const { error } = await db.from("app_config").upsert({ key, value }, { onConflict: "key" });
    if (error) throw new Error(`app_config: ${error.message}`);
  }
  /** כל השורות של טבלה, בעמודים לפי המפתח */
  async function all(table: string, key: string): Promise<Row[]> {
    const out: Row[] = [];
    for (let last: string | null = null; ; ) {
      let q = db.from(table).select("*").order(key, { ascending: true }).limit(PAGE);
      if (last !== null) q = q.gt(key, last);
      const { data, error } = await q;
      if (error) throw new Error(`${table}: ${error.message}`);
      const rows = (data ?? []) as Row[];
      out.push(...rows);
      if (rows.length < PAGE) break;
      last = String(rows[rows.length - 1][key]);
    }
    return out;
  }
  async function admin(token: unknown) {
    const { data, error } = await db.from("members").select(rt.columns("members").join(","));
    if (error) throw new Error(`members: ${error.message}`);
    const store: Store = { tables: rt.normalize({ members: data ?? [] }), config: await config() };
    try {
      const me = rt.invoke(store, "auth_", [token]).result as Row;
      if (me.role !== "admin" || me.ai) return { error: "רק מנהלים" };
      return { me };
    } catch (e) {
      return { error: (e as { message: string }).message, code: (e as { code?: string }).code ?? "auth" };
    }
  }
  const status = (cfg: Record<string, string>) => {
    try {
      return cfg.backup_last ? JSON.parse(cfg.backup_last) : null;
    } catch {
      return null;
    }
  };

  /**
   * ניקוי סל המחזור (Code.gs purgeExpired_, אותה לוגיקה כמו "נמחקו לאחרונה"): ליד שנמחק לפני יותר מ-30 יום וכל מה ששייך לו.
   * רץ על מה שהגיבוי כבר קרא, ונשמר בטרנזקציה אחת (rever_apply). קבצים של לידים שנמחקו יוצאים גם מ-Storage
   */
  async function purgeExpired(tables: Record<string, Row[]>): Promise<number> {
    if (!(tables.leads ?? []).some((l) => l.deleted_at)) return 0;
    const store: Store = { tables: rt.normalize(tables), config: await config() };
    const r = rt.invoke(store, "purgeExpired_", []);
    if (!r.changes.length) return 0;
    const gone = new Set(r.changes.filter((c) => c.table === "leads" && c.op === "delete").map((c) => c.id));
    await persist(db, r.changes, rt.tables());
    const paths = (tables.files ?? []).filter((f) => gone.has(String(f.lead_id)) && f.path).map((f) => String(f.path));
    if (paths.length && db.storage?.from) {
      const { error } = await db.storage.from(FILES_BUCKET).remove(paths);
      if (error) log(error);
    }
    return Number(r.result) || gone.size;
  }

  /** גיבוי אחד: קורא הכל, שומר קובץ אחד ליום (ריצה שנייה באותו יום מחליפה), מנקה ישנים, ורושם ב-backup_last */
  async function run(trigger: "cron" | "manual", by = "") {
    if (!(await db.rpc("rever_try_lock", { p_key: LOCK, p_seconds: 600 })).data) return { busy: true };
    const t0 = Date.now();
    try {
      if (!opts.backupKey) throw new Error(NO_KEY_ERROR);
      const pub = await opts.store.isPublic();
      if (pub === null) await opts.store.createPrivate();
      else if (pub) throw new Error(`ה-bucket ${BUCKET} ציבורי. הגיבוי לא נשמר: צריך להפוך אותו לפרטי ב-Supabase → Storage`);
      const at = now();
      const tables: Record<string, Row[]> = {};
      for (const [t, key] of TABLES) tables[t] = await all(t, key);
      const backup = makeBackup(tables, at.toISOString()); // בלי app_config.SECRET
      const gz = await gzipJson(backup);
      const encrypted = true;
      const bytes = await encryptBackup(gz, opts.backupKey);
      const { day, hm } = israel(at);
      const path = fileOf(day, encrypted);
      await opts.store.put(path, bytes, encrypted ? ENC : GZ);
      // שמירה לאורך זמן: 30 יום + ה-1 בכל חודש לשנה. ואותו יום בפורמט השני (הצפנה הופעלה / כובתה היום): נמחק
      const names = await opts.store.list("daily");
      const twin = fileOf(day, !encrypted);
      const old = [...retention(names, day), ...(names.includes(twin) ? [twin] : [])];
      await opts.store.remove(old);
      const rows = Object.values(backup.counts).reduce((a, b) => a + b, 0);
      // סל המחזור: מה שנמחק לפני יותר מ-30 יום נמחק לצמיתות, רק אחרי שהגיבוי של היום נשמר (לא תלוי בפתיחת "נמחקו לאחרונה")
      let purged = 0;
      try {
        purged = await purgeExpired(tables);
      } catch (e) {
        log(e); // ניקוי שנכשל לא מכשיל את הגיבוי; ננסה שוב בלילה הבא
      }
      const last = { at: at.toISOString(), day, hm, path, bytes: bytes.length, encrypted, rows, counts: backup.counts, skipped: SKIPPED, removed: old.length, purged, trigger, by, ms: Date.now() - t0 };
      await setConfig("backup_last", JSON.stringify(last));
      await db.from("app_config").delete().eq("key", "backup_error");
      return { ok: true, ...last };
    } catch (e) {
      log(e);
      const msg = e instanceof Error && (/bucket .* ציבורי/.test(e.message) || e.message === NO_KEY_ERROR) ? e.message : "הגיבוי נכשל. ננסה שוב בלילה הבא (או 'גיבוי עכשיו' בהגדרות)";
      await setConfig("backup_error", JSON.stringify({ at: now().toISOString(), error: msg })).catch(log);
      return { error: msg };
    } finally {
      await db.rpc("rever_unlock", { p_key: LOCK });
    }
  }

  async function handle(req: Request): Promise<Response> {
    const origin = req.headers.get("origin");
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin, !!opts.devOrigins) });
    if (req.method !== "POST") return json({ error: "בקשה לא תקינה" }, 405, origin);
    const url = new URL(req.url);
    try {
      if (url.pathname.endsWith("/cron")) {
        const s = req.headers.get("x-cron-secret") ?? "";
        if (!opts.cronSecret || !safeEq(s, opts.cronSecret)) return json({ error: "אין הרשאה" }, 401);
        const il = israel(now());
        if (!opts.anyHour && il.hour !== 3) return json({ ok: true, skipped: `לא 03 בישראל (${il.hm})` });
        if (status(await config())?.day === il.day) return json({ ok: true, skipped: "כבר גובה היום" });
        return json(await run("cron"));
      }
      const body = (await req.json().catch(() => ({}))) as Row;
      const a = await admin(body.token);
      if ("error" in a) return json(a, 200, origin);
      const cfg = await config();
      if (body.action === "backup_status") {
        let err: { at?: string; error?: string } | null = null;
        try {
          err = cfg.backup_error ? JSON.parse(cfg.backup_error) : null;
        } catch {
          err = null;
        }
        return json({ ok: true, last: status(cfg), failure: err, encrypted: !!opts.backupKey }, 200, origin);
      }
      if (body.action === "backup_run") {
        const r = await run("manual", String(a.me.name ?? ""));
        return json("busy" in r ? { error: "גיבוי אחר רץ עכשיו. נסו שוב בעוד דקה" } : r, 200, origin);
      }
      if (body.action === "backup_download") {
        const last = status(cfg);
        if (!last?.path) return json({ error: "אין עדיין גיבוי" }, 200, origin);
        return json({ ok: true, url: await opts.store.signedUrl(last.path, 120), day: last.day }, 200, origin);
      }
      return json({ error: "בקשה לא תקינה" }, 400, origin);
    } catch (e) {
      log(e);
      return json({ error: "תקלה זמנית. נסו שוב בעוד רגע" }, 500, origin);
    }
  }
  return { handle, run };
}
