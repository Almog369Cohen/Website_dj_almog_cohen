/**
 * גיבוי לילי של רבר: פורמט, שמירה לאורך זמן (retention) ושחזור. משותף ל-rever-backup (Edge, Deno),
 * לסקריפט השחזור (scripts/restore-backup.mjs, Node) ולבדיקות (pglite).
 *
 * קובץ = JSON מכווץ (gzip): { format: "rever-backup", v: 1, at, tables: { <טבלה>: [שורות] }, counts }.
 * כל הטבלאות של המערכת (public), כולל app_config (קישורי הלקוחות נשמרים בטבלאות עצמן).
 * לא בגיבוי אף פעם: app_secrets (אסימוני Google וסודות חיבור) ו-app_config.SECRET (מפתח החתימה של האסימונים, stripSecrets).
 * אחרי שחזור: מנהל מחבר מחדש את Google בהגדרות (יומן, גיליונות, דרייב), נוצר מפתח חתימה חדש בבקשה הראשונה
 * (או REVER_TOKEN_SECRET), וכולם נכנסים מחדש עם הקוד. קישורי הזוגות והקודים שלהם לא משתנים.
 * הגיבוי תמיד מוצפן: בלי BACKUP_KEY הגיבוי נכשל בקול (backup_error, אדום ב"מצב המערכת"), ולא נשמר קובץ גלוי.
 * ה-bucket פרטי לגמרי (בלי גישה ציבורית ובלי מדיניות ל-anon / authenticated), וההורדה רק למנהל בקישור קצר.
 * עם BACKUP_KEY (Edge secret): הקובץ מוצפן AES-256-GCM (encryptBackup): "v2.<iv>.<ct>" (base64), סיומת .json.gz.enc.
 */
export const FORMAT = "rever-backup";
export const VERSION = 1;
export const BUCKET = "rever-backups";

/**
 * סדר השחזור: טבלאות שאחרות מפנות אליהן (leads, suppliers) קודם. המפתח לקריאה בעמודים (PostgREST חותך ב-1,000).
 * לא בגיבוי: app_secrets (סודות: מחברים מחדש אחרי שחזור), rate_hits / app_locks (זמניים), row_deletes (יומן מחיקות לסנכרון; אחרי שחזור כל מכשיר טוען הכל מחדש).
 */
export const TABLES: [table: string, key: string][] = [
  ["app_config", "key"],
  ["settings", "id"],
  ["members", "id"],
  ["ai_keys", "id"],
  ["templates", "id"],
  ["leads", "id"],
  ["suppliers", "id"],
  ["event_plans", "id"],
  ["activities", "id"],
  ["calendar_items", "id"],
  ["payments", "id"],
  ["expenses", "id"],
  ["docs", "id"],
  ["files", "id"],
  ["tasks", "id"],
  ["guests", "id"],
  ["tombstones", "id"],
  ["gcal_map", "key"],
  ["intake_seen", "fp"],
  ["import_files", "file_id"],
  ["import_undo", "id"],
];
export const SKIPPED = ["app_secrets", "rate_hits", "app_locks", "row_deletes"];
/** טבלאות שהמיגרציות ממלאות בברירות מחדל (לא נתונים של המשרד) */
const SEEDED = ["settings", "templates", "app_config"];

type Row = Record<string, unknown>;
export interface Backup {
  format: string;
  v: number;
  at: string;
  tables: Record<string, Row[]>;
  counts: Record<string, number>;
}

/** מפתחות ב-app_config שלא נכנסים לגיבוי: מפתח החתימה של כל האסימונים, וקוד ההקמה החד-פעמי של הבעלים (owner_setup) */
export const NEVER_BACKED_UP = ["SECRET", "owner_setup_code"];
export function stripSecrets(tables: Record<string, Row[]>): Record<string, Row[]> {
  if (!tables.app_config) return tables;
  return { ...tables, app_config: tables.app_config.filter((r) => !NEVER_BACKED_UP.includes(String(r.key))) };
}

export function makeBackup(tables: Record<string, Row[]>, at: string): Backup {
  const t = stripSecrets(tables);
  return { format: FORMAT, v: VERSION, at, tables: t, counts: Object.fromEntries(Object.entries(t).map(([k, rows]) => [k, rows.length])) };
}

/* ───────── הצפנה (BACKUP_KEY) ───────── */
const b64 = (u: Uint8Array) => {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** המפתח: SHA-256 של הטקסט ב-BACKUP_KEY (מומלץ: 32 בתים אקראיים, למשל openssl rand -base64 32) */
async function backupKey(key: string) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("rever-backup:" + key));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export const ENC_PREFIX = "v2.";
/** gzip → "v2.<iv b64>.<ct b64>" (AES-256-GCM, iv אקראי של 12 בתים) כבתים */
export async function encryptBackup(gz: Uint8Array, key: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await backupKey(key), gz as BufferSource));
  return new TextEncoder().encode(`${ENC_PREFIX}${b64(iv)}.${b64(ct)}`);
}
export const isEncrypted = (bytes: Uint8Array) => bytes.length > 3 && bytes[0] === 0x76 && bytes[1] === 0x32 && bytes[2] === 0x2e; // "v2."
export async function decryptBackup(bytes: Uint8Array, key: string | undefined): Promise<Uint8Array> {
  if (!isEncrypted(bytes)) return bytes;
  if (!key) throw new Error("הגיבוי מוצפן: צריך את המפתח (--key או BACKUP_KEY)");
  const [, iv, ct] = new TextDecoder().decode(bytes).trim().split(".");
  if (!iv || !ct) throw new Error("קובץ גיבוי מוצפן פגום");
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await backupKey(key), unb64(ct)));
  } catch {
    throw new Error("המפתח לא מתאים לגיבוי הזה (או שהקובץ פגום)");
  }
}

async function pipe(bytes: Uint8Array, stream: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
export const gzipJson = async (o: unknown) => pipe(new TextEncoder().encode(JSON.stringify(o)), new CompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>);
export async function readBackup(gz: Uint8Array): Promise<Backup> {
  const b = JSON.parse(new TextDecoder().decode(await pipe(gz, new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>))) as Backup;
  if (b?.format !== FORMAT || typeof b.tables !== "object") throw new Error("זה לא קובץ גיבוי של רבר");
  if (b.v > VERSION) throw new Error(`גיבוי בגרסה חדשה יותר (${b.v}). צריך סקריפט שחזור מעודכן`);
  return b;
}

/** תאריך בישראל (YYYY-MM-DD) ושעה (0-23) */
export function israel(d: Date): { day: string; hour: number; hm: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), hm: `${p.hour}:${p.minute}` };
}
export const fileOf = (day: string, encrypted = false) => `daily/${day}.json.gz${encrypted ? ".enc" : ""}`;
export const dayOf = (name: string) => /(\d{4}-\d{2}-\d{2})\.json\.gz(\.enc)?$/.exec(name)?.[1] ?? null;

/**
 * מה למחוק: נשמרים 30 הימים האחרונים, וה-1 בכל חודש לשנה. החדש ביותר לא נמחק אף פעם.
 * קבצים שלא נראים כמו גיבוי (שם אחר): לא נוגעים.
 */
export function retention(names: string[], today: string): string[] {
  const t = Date.parse(today + "T00:00:00Z");
  const dated = names.map((n) => ({ n, d: dayOf(n) })).filter((x): x is { n: string; d: string } => !!x.d).sort((a, b) => (a.d < b.d ? 1 : -1));
  const newest = dated[0]?.n;
  return dated
    .filter(({ n, d }) => {
      if (n === newest) return false;
      const age = Math.round((t - Date.parse(d + "T00:00:00Z")) / 86400000);
      if (age <= 30) return false;
      const months = (Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7))) - (Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)));
      if (d.endsWith("-01") && months <= 12) return false; // ה-1 בחודש, 12 החודשים האחרונים
      return true;
    })
    .map((x) => x.n);
}

/* ───────── שחזור ───────── */
export interface Query {
  (sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}
const qi = (s: string) => '"' + s.replace(/"/g, '""') + '"';

/** מה יש בגיבוי ומה במסד היעד (ספירות בלבד) */
export async function restorePlan(query: Query, b: Backup) {
  const out: { table: string; backup: number; target: number | null }[] = [];
  for (const [t] of TABLES) {
    if (!(t in b.tables)) continue;
    const ex = (await query("select to_regclass($1) is not null as ok", ["public." + t])).rows[0]?.ok;
    const target = ex ? Number((await query(`select count(*)::int as c from public.${qi(t)}`)).rows[0]?.c ?? 0) : null;
    out.push({ table: t, backup: b.tables[t].length, target });
  }
  return out;
}

/**
 * שחזור מלא בטרנזקציה אחת: או הכל או כלום. טריגרים של המערכת כבויים בזמן ההכנסה (אחרת למשל ליד שנכנס היה מוסיף
 * משימות מהתבנית פעם שנייה), ומופעלים מחדש בסוף. המסד צריך את כל המיגרציות.
 * בלי replace: רק למסד ריק (אחרת נעצר). עם replace: מוחק את מה שיש בטבלאות שבגיבוי ומכניס את הגיבוי.
 */
export async function restoreInto(query: Query, b: Backup, o: { replace?: boolean; batch?: number } = {}) {
  const plan = await restorePlan(query, b);
  const missing = plan.filter((p) => p.target === null).map((p) => p.table);
  if (missing.length) throw new Error(`חסרות טבלאות במסד היעד (צריך להריץ את המיגרציות קודם): ${missing.join(", ")}`);
  // מסד חדש אחרי המיגרציות כבר מכיל הגדרות ותבניות ברירת מחדל: הן מוחלפות בשל הגיבוי, זה עדיין "מסד ריק"
  const full = plan.filter((p) => (p.target ?? 0) > 0 && !SEEDED.includes(p.table));
  if (full.length && !o.replace) throw new Error(`מסד היעד לא ריק (${full.map((p) => `${p.table}: ${p.target}`).join(", ")}). לשחזור במקום הקיים: --replace`);
  const tables = plan.map((p) => p.table);
  const size = o.batch ?? 500;
  await query("begin");
  try {
    for (const t of tables) await query(`alter table public.${qi(t)} disable trigger user`);
    if (tables.length) await query(`truncate ${tables.map((t) => "public." + qi(t)).join(", ")}`); // ריקות (או --replace / ברירות מחדל)
    for (const t of tables) {
      const rows = b.tables[t];
      for (let i = 0; i < rows.length; i += size) {
        await query(`insert into public.${qi(t)} select * from json_populate_recordset(null::public.${qi(t)}, $1::json)`, [JSON.stringify(rows.slice(i, i + size))]);
      }
    }
    for (const t of tables) await query(`alter table public.${qi(t)} enable trigger user`);
    // מונים (bigserial): ממשיכים אחרי המזהה הכי גבוה ששוחזר
    const seqs = (await query(`select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and column_default like 'nextval(%' and table_name = any($1::text[])`, [tables])).rows;
    for (const s of seqs) await query(`select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${qi(String(s.c))}) from public.${qi(String(s.t))}), 0) + 1, false)`, ["public." + qi(String(s.t)), String(s.c)]);
    const after = await restorePlan(query, b);
    const bad = after.filter((p) => p.target !== p.backup);
    if (bad.length) throw new Error(`ספירה לא תואמת אחרי השחזור: ${bad.map((p) => `${p.table} ${p.target}/${p.backup}`).join(", ")}`);
    await query("commit");
    return after;
  } catch (e) {
    await query("rollback").catch(() => {});
    throw e;
  }
}
