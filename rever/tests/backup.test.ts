/**
 * גיבוי לילי (rever-backup) ושחזור (scripts/restore-backup.mjs): נתונים סינתטיים בלבד, Postgres אמיתי (pglite).
 * - קריאה בעמודים (כמו PostgREST: עד 1,000 שורות לבקשה) של 2,000+ שורות; קובץ אחד מכווץ ליום
 * - שחזור מלא למסד חדש = זהה בדיוק (כל טבלה, כל עמודה); טריגרים לא מכפילים (משימות מהתבנית)
 * - מסד לא ריק: נעצר בלי --replace; שחזור שנכשל באמצע לא משנה כלום
 * - cron: רק עם הסוד, רק ב-03 בישראל, פעם ביום; מנהל בלבד לסטטוס / גיבוי עכשיו / הורדה
 * - שמירה: 30 יום + ה-1 בחודש לשנה; bucket פרטי (ציבורי = לא כותבים)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { NO_KEY_ERROR, makeBackupFn, type BackupStore } from "../supabase/functions/rever-backup/backup.ts";
import { BUCKET, SKIPPED, TABLES, decryptBackup, fileOf, gzipJson, israel, readBackup, restoreInto, retention } from "../supabase/functions/_shared/backupFormat.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Storage בזיכרון */
function memStore(): BackupStore & { files: Map<string, Uint8Array>; pub: boolean | null; urls: string[] } {
  const files = new Map<string, Uint8Array>();
  const s = {
    files,
    pub: null as boolean | null,
    urls: [] as string[],
    isPublic: async () => s.pub,
    createPrivate: async () => void (s.pub = false),
    put: async (p: string, b: Uint8Array) => void files.set(p, b),
    list: async (prefix: string) => [...files.keys()].filter((k) => k.startsWith(prefix + "/")).sort(),
    remove: async (ps: string[]) => ps.forEach((p) => files.delete(p)),
    signedUrl: async (p: string, sec: number) => (s.urls.push(p), `https://storage.test/${p}?exp=${sec}`),
  };
  return s;
}
/** כל טבלה בגיבוי, בסדר קבוע, כ-JSON (להשוואה מדויקת בין מסדים) */
async function dump(pg: { query: (s: string) => Promise<{ rows: R[] }> }) {
  const out: Record<string, string> = {};
  // app_config: בלי backup_last / backup_error (נכתבים אחרי שהגיבוי נלקח) ובלי SECRET (לא בגיבוי אף פעם)
  for (const [t, key] of TABLES) out[t] = JSON.stringify((await pg.query(`select to_jsonb(x) j from public."${t}" x${t === "app_config" ? " where key not like 'backup\\_%' and key <> 'SECRET'" : ""} order by "${key}"::text collate "C"`)).rows.map((r) => r.j));
  return out;
}

(async () => {
  await ok("שמירה: 30 יום אחרונים + ה-1 בכל חודש לשנה; החדש ביותר אף פעם לא נמחק; קבצים אחרים לא נוגעים", () => {
    const today = "2026-12-08";
    const names: string[] = [];
    for (let i = 0; i < 420; i++) names.push(fileOf(new Date(Date.parse(today + "T00:00:00Z") - i * 86400000).toISOString().slice(0, 10)));
    names.push("daily/notes.txt");
    const del = new Set(retention(names, today));
    const kept = names.filter((x) => !del.has(x) && x.endsWith(".gz"));
    assert.ok(kept.includes(fileOf("2026-12-08")) && kept.includes(fileOf("2026-11-08")), "30 יום");
    assert.ok(!kept.includes(fileOf("2026-11-07")), "יום 31 נמחק");
    assert.ok(kept.includes(fileOf("2026-01-01")) && kept.includes(fileOf("2025-12-01")), "ה-1 בחודש לשנה");
    assert.ok(!kept.includes(fileOf("2025-11-01")), "יותר משנה: נמחק");
    assert.equal(kept.length, 31 + 12, kept.join(" ")); // 31 ימים (כולל היום) + ה-1 בחודש: 2025-12 .. 2026-11
    assert.ok(!del.has("daily/notes.txt"));
    assert.deepEqual(retention([fileOf("2020-01-05")], today), [], "גיבוי יחיד (גם ישן) נשאר");
  });

  // ── מסד מקור עם 2,000+ שורות סינתטיות ──
  const src = await freshPg();
  const api = makeHandler(pgSupabase(src), CODE, () => {});
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  await src.exec(`
    insert into leads (id, name, phone, status, event_type, source, event_date, contacts, regions, row_rev, created_at)
      select 'L' || lpad(i::text, 5, '0'), 'זוג סינתטי ' || i, '05' || lpad(i::text, 8, '0'), case when i % 5 = 0 then 'won' else 'talk' end, 'חתונה', 'פייסבוק',
        (date '2027-01-01' + i), '[{"id":"c1","name":"אמא","phone":"0540000000"}]', '["צפון","מרכז"]', 1, now() - (i || ' minutes')::interval
      from generate_series(1, 1200) i;
    insert into activities (id, lead_id, kind, text, at, by)
      select 'A' || i, 'L' || lpad((1 + i % 1200)::text, 5, '0'), 'note', 'הערה סינתטית ' || i || E'\\nשורה שנייה "מרכאות"', now(), 'gal' from generate_series(1, 700) i;
    insert into calendar_items (id, kind, title, start, cat, row_rev, description)
      select 'C' || i, 'meeting', 'פגישה ' || i, now() + (i || ' hours')::interval, 'meeting', 1, case when i % 3 = 0 then 'תיאור ' || i end from generate_series(1, 300) i;
  `);
  const srcCount = (await src.query<R>("select (select count(*) from leads) + (select count(*) from activities) + (select count(*) from calendar_items) + (select count(*) from tasks) as c")).rows[0].c;
  assert.ok(Number(srcCount) >= 2000, String(srcCount));

  const KEY = "test-backup-key-0123456789abcdef";
  const store = memStore();
  let clock = new Date("2026-12-08T01:15:00Z"); // 03:15 בישראל (חורף)
  const errors: unknown[] = [];
  const fn = makeBackupFn(pgSupabase(src, { maxRows: 1000 }), CODE, { cronSecret: "cron-b", store, now: () => clock, log: (e) => errors.push(e), backupKey: KEY });
  const cron = async (secret = "cron-b") => (await fn.handle(new Request("https://p.test/functions/v1/rever-backup/cron", { method: "POST", headers: { "x-cron-secret": secret } }))).json();
  const call = async (body: object) => (await fn.handle(new Request("https://p.test/functions/v1/rever-backup", { method: "POST", body: JSON.stringify(body) }))).json();
  let file: Uint8Array; // הגיבוי אחרי פענוח (gzip)

  await ok("cron: בלי הסוד = 401; לא 03 בישראל = מדלג; 03:15 = גיבוי אחד מכווץ, bucket פרטי נוצר, backup_last עם ספירות; פעם שנייה באותו יום = מדלג", async () => {
    assert.equal((await fn.handle(new Request("https://p.test/functions/v1/rever-backup/cron", { method: "POST", headers: { "x-cron-secret": "x" } }))).status, 401);
    clock = new Date("2026-12-08T00:15:00Z"); // 02:15 בישראל
    assert.match((await cron()).skipped, /לא 03/);
    assert.equal(store.files.size, 0);
    clock = new Date("2026-12-08T01:15:00Z");
    const r = await cron();
    assert.ok(r.ok, JSON.stringify(r) + String(errors[0]));
    assert.deepEqual([r.day, r.hm, r.path, store.pub, r.encrypted], ["2026-12-08", "03:15", "daily/2026-12-08.json.gz.enc", false, true]);
    const enc = store.files.get("daily/2026-12-08.json.gz.enc")!;
    assert.ok(enc && !(enc[0] === 0x1f && enc[1] === 0x8b), "מוצפן, לא gzip גלוי");
    file = await decryptBackup(enc, KEY);
    assert.ok(file[0] === 0x1f && file[1] === 0x8b, "gzip");
    assert.equal(r.counts.leads, 1200);
    assert.equal(r.counts.activities, 700);
    assert.ok(r.rows >= 2000);
    const last = JSON.parse((await src.query<R>("select value from app_config where key = 'backup_last'")).rows[0].value);
    assert.deepEqual([last.rows, last.bytes, last.trigger], [r.rows, enc.length, "cron"]);
    assert.match((await cron()).skipped, /כבר גובה היום/);
    // קיץ: 00:15 UTC = 03:15 בישראל
    assert.equal(israel(new Date("2026-07-01T00:15:00Z")).hm, "03:15");
  });

  await ok("הקובץ: כל הטבלאות, כל השורות (מעבר ל-1,000 בעמודים), כולל app_config (קישורי לקוחות / Google), אבל בלי מפתח החתימה (SECRET)", async () => {
    const b = await readBackup(file);
    const live = await dump(src);
    for (const [t] of TABLES) assert.equal(b.tables[t].length, JSON.parse(live[t]).length, t);
    assert.ok((await src.query<R>("select 1 from app_config where key = 'SECRET'")).rows.length, "במסד יש SECRET");
    assert.ok(!b.tables.app_config.some((r) => r.key === "SECRET"), "SECRET לא בגיבוי");
    const secret = (await src.query<R>("select value from app_config where key = 'SECRET'")).rows[0].value as string;
    assert.ok(!JSON.stringify(b).includes(secret), "הערך עצמו לא מופיע בשום מקום בקובץ");
    assert.ok(!("rate_hits" in b.tables) && !("app_locks" in b.tables) && !("row_deletes" in b.tables));
  });

  await ok("app_secrets (אסימוני Google) לא בגיבוי אף פעם: לא בקובץ, ערך הסוד לא מופיע; מסומן כ'לא בגיבוי'", async () => {
    await src.query(`insert into app_secrets (key, value) values ('gcal_refresh', 'refresh-token-SYNTHETIC-123') on conflict (key) do update set value = excluded.value`);
    const r = await fn.run("manual", "גל");
    assert.ok("ok" in r && r.ok, JSON.stringify(r));
    const b = await readBackup(await decryptBackup(store.files.get((r as R).path)!, KEY));
    assert.ok(!("app_secrets" in b.tables));
    assert.ok(!JSON.stringify(b).includes("refresh-token-SYNTHETIC-123"));
    assert.ok(SKIPPED.includes("app_secrets") && !TABLES.some(([t]) => t === "app_secrets"));
    await src.query(`delete from app_secrets where key = 'gcal_refresh'`);
  });

  await ok("שחזור מלא למסד חדש: זהה בדיוק לכל טבלה ועמודה; טריגרים לא מכפילים משימות; אפשר להתחבר עם אותו קוד", async () => {
    const dst = await freshPg();
    const q = (sql: string, p?: unknown[]) => dst.query<R>(sql, p);
    await restoreInto(q, await readBackup(file));
    const [a, b] = [await dump(src), await dump(dst)];
    for (const [t] of TABLES) assert.equal(b[t], a[t], t);
    const api2 = makeHandler(pgSupabase(dst), CODE, () => {});
    const login = await (await api2(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "login", staff_id: "arad", pin: "333333" }) }))).json();
    assert.ok(login.token, JSON.stringify(login));
    // הטריגרים חזרו לעבוד אחרי השחזור
    const trg = (await q("select count(*)::int c from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and t.tgenabled = 'D' and c.relnamespace = 'public'::regnamespace")).rows[0].c;
    assert.equal(trg, 0, "טריגרים כבויים נשארו");
  });

  await ok("מסד לא ריק: נעצר בלי replace (בלי שינוי); עם replace מחליף; שחזור שנכשל באמצע לא משנה כלום", async () => {
    const dst = await freshPg();
    const q = (sql: string, p?: unknown[]) => dst.query<R>(sql, p);
    await dst.exec(`insert into leads (id, name, phone, status, event_type, source) values ('X1', 'קיים', '0500000000', 'talk', 'חתונה', 'אתר')`);
    const b = await readBackup(file);
    await assert.rejects(restoreInto(q, b), /לא ריק/);
    assert.equal((await q("select count(*)::int c from leads")).rows[0].c, 1);
    const bad = { ...b, tables: { ...b.tables, activities: [...b.tables.activities, { id: "BAD", lead_id: "NOPE", kind: "note", text: "x", at: "2026-01-01T00:00:00Z" }] } };
    await assert.rejects(restoreInto(q, bad, { replace: true }));
    assert.deepEqual((await q("select id from leads")).rows.map((r) => r.id), ["X1"], "rollback");
    await restoreInto(q, b, { replace: true });
    assert.equal((await dump(dst)).leads, (await dump(src)).leads);
  });

  await ok("סקריפט השחזור: בדיקה בלי מסד = ספירות בלבד (בלי שמות / טלפונים)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rb-"));
    writeFileSync(join(dir, "b.json.gz"), file); // אחרי פענוח
    const out = execFileSync(process.execPath, ["--import", "tsx", new URL("../scripts/restore-backup.mjs", import.meta.url).pathname, join(dir, "b.json.gz")], { encoding: "utf8" });
    assert.match(out, /leads\s+1200/);
    assert.ok(!/זוג סינתטי|050000|גל/.test(out), out);
    assert.deepEqual(readdirSync(dir), ["b.json.gz"]);
  });

  await ok("מנהל בלבד: סטטוס / גיבוי עכשיו / הורדה בקישור קצר; עובד נחסם", async () => {
    assert.match((await call({ action: "backup_status", token: arad })).error, /רק מנהלים/);
    assert.match((await call({ action: "backup_download", token: arad })).error, /רק מנהלים/);
    assert.ok((await call({ action: "backup_status", token: "zzz" })).error);
    const st = await call({ action: "backup_status", token: gal });
    assert.equal(st.last.day, "2026-12-08");
    const d = await call({ action: "backup_download", token: gal });
    assert.equal(d.url, "https://storage.test/daily/2026-12-08.json.gz.enc?exp=120");
    clock = new Date("2026-12-09T09:00:00Z");
    const r = await call({ action: "backup_run", token: gal });
    assert.deepEqual([r.ok, r.day, r.trigger, r.by], [true, "2026-12-09", "manual", "גל"]);
    assert.equal(store.files.size, 2);
  });

  await ok("שמירה בפועל: ישנים נמחקים בגיבוי הבא; bucket ציבורי = לא כותבים + הודעה; ב-SQL: bucket פרטי בלי מדיניות", async () => {
    for (let i = 40; i < 50; i++) store.files.set(fileOf(new Date(Date.parse("2026-12-09T00:00:00Z") - i * 86400000).toISOString().slice(0, 10)), new Uint8Array([1]));
    store.files.set(fileOf("2026-11-01"), new Uint8Array([1]));
    clock = new Date("2026-12-10T01:15:00Z");
    const r = await cron();
    assert.equal(r.removed, 10);
    assert.ok(store.files.has(fileOf("2026-11-01")));
    store.pub = true;
    clock = new Date("2026-12-11T01:15:00Z");
    const before = store.files.size;
    const bad = await cron();
    assert.match(bad.error, /ציבורי/);
    assert.equal(store.files.size, before);
    assert.match((await call({ action: "backup_status", token: gal })).failure.error, /ציבורי/);
    const b = (await src.query<R>("select public from storage.buckets where id = $1", [BUCKET])).rows[0];
    assert.equal(b.public, false);
    const sql = readdirSync(new URL("../supabase/migrations/", import.meta.url)).map((f) => readFileSync(new URL("../supabase/migrations/" + f, import.meta.url), "utf8")).join("\n");
    assert.ok(!/create policy[^;]*storage\.objects[^;]*rever-backups/is.test(sql), "אין מדיניות גישה ל-bucket הגיבויים");
  });

  await ok("BACKUP_KEY: הקובץ מוצפן (v2.<iv>.<ct>, .json.gz.enc), סטטוס 'מוצפן'; שחזור רק עם המפתח (--key / BACKUP_KEY); בלי מפתח בשרת: נכשל בקול, לא נשמר קובץ גלוי", async () => {
    assert.equal((await call({ action: "backup_status", token: gal })).encrypted, true);
    const store2 = memStore();
    const fn2 = makeBackupFn(pgSupabase(src, { maxRows: 1000 }), CODE, { cronSecret: "cron-b", store: store2, now: () => new Date("2026-12-12T01:15:00Z"), log: (e) => errors.push(e), backupKey: KEY });
    const r = await fn2.run("manual", "גל");
    assert.ok("ok" in r && r.ok, JSON.stringify(r));
    assert.equal((r as R).path, "daily/2026-12-12.json.gz.enc");
    assert.equal((r as R).encrypted, true);
    const enc = store2.files.get("daily/2026-12-12.json.gz.enc")!;
    const text = new TextDecoder().decode(enc);
    assert.match(text, /^v2\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
    assert.ok(!(enc[0] === 0x1f && enc[1] === 0x8b), "לא gzip גלוי");
    await assert.rejects(decryptBackup(enc, undefined), /מוצפן/);
    await assert.rejects(decryptBackup(enc, "wrong-key"), /לא מתאים/);
    const b = await readBackup(await decryptBackup(enc, KEY));
    assert.equal(b.counts.leads, 1200);
    assert.ok(!b.tables.app_config.some((x) => x.key === "SECRET"));
    const st = await (await fn2.handle(new Request("https://p.test/functions/v1/rever-backup", { method: "POST", body: JSON.stringify({ action: "backup_status", token: gal }) }))).json();
    assert.equal(st.encrypted, true);
    // סקריפט השחזור: עם --key / BACKUP_KEY עובד; בלי = שגיאה ברורה
    const dir = mkdtempSync(join(tmpdir(), "rbe-"));
    const f = join(dir, "b.json.gz.enc");
    writeFileSync(f, enc);
    const script = new URL("../scripts/restore-backup.mjs", import.meta.url).pathname;
    assert.match(execFileSync(process.execPath, ["--import", "tsx", script, f, "--key", KEY], { encoding: "utf8" }), /leads\s+1200/);
    assert.match(execFileSync(process.execPath, ["--import", "tsx", script, f], { encoding: "utf8", env: { ...process.env, BACKUP_KEY: KEY } }), /leads\s+1200/);
    assert.throws(() => execFileSync(process.execPath, ["--import", "tsx", script, f], { encoding: "utf8", stdio: "pipe", env: { ...process.env, BACKUP_KEY: "" } }), /מוצפן/);
    // בלי מפתח בשרת: הגיבוי נכשל בקול (לא נשמר שום קובץ, גם לא גלוי), backup_error נרשם ומופיע ב"מצב המערכת"
    const fn3 = makeBackupFn(pgSupabase(src, { maxRows: 1000 }), CODE, { cronSecret: "cron-b", store: store2, now: () => new Date("2026-12-12T02:15:00Z"), log: () => {} });
    const bad = await fn3.run("manual", "גל");
    assert.equal((bad as R).error, NO_KEY_ERROR);
    assert.deepEqual([...store2.files.keys()], ["daily/2026-12-12.json.gz.enc"]);
    assert.equal(JSON.parse((await src.query<R>("select value from app_config where key = 'backup_error'")).rows[0].value).error, NO_KEY_ERROR);
    const health = await post({ action: "health", token: gal });
    assert.equal(health.backup_error?.error, NO_KEY_ERROR, JSON.stringify(health));
    const { healthRows } = await import("../src/lib/systemHealth");
    const row = healthRows({ server: health, gcal: null, leads: [], members: [] }).find((x) => x.id === "backup")!;
    assert.deepEqual([row.state, row.text], ["red", NO_KEY_ERROR]);
    assert.equal((await fn3.handle(new Request("https://p.test/functions/v1/rever-backup", { method: "POST", body: JSON.stringify({ action: "backup_status", token: gal }) })).then((x) => x.json())).encrypted, false);
    await fn2.run("manual", "גל"); // חזרה לגיבוי תקין (מנקה את backup_error)
    // ובהגדרות: אזהרה כשהגיבוי לא מוצפן
    const ui = readFileSync(new URL("../src/components/BackupSettings.tsx", import.meta.url), "utf8");
    assert.match(ui, /st\.encrypted === false[\s\S]*הגיבוי לא מוצפן · להגדיר מפתח/);
  });

  await ok("REVER_TOKEN_SECRET: אסימון שנחתם במפתח מה-Edge secrets תקף בגיבוי; אסימון שנחתם ב-SECRET של המסד נדחה", async () => {
    const ENV = "env-secret-" + "x".repeat(40);
    const api3 = makeHandler(pgSupabase(src), CODE, () => {}, { tokenSecret: ENV });
    const before = (await src.query<R>("select value from app_config where key = 'SECRET'")).rows[0].value;
    const t = (await (await api3(new Request("https://x/f", { method: "POST", body: JSON.stringify({ action: "login", staff_id: "arad", pin: "333333" }) }))).json()).token;
    assert.ok(t);
    const fnEnv = makeBackupFn(pgSupabase(src, { maxRows: 1000 }), CODE, { cronSecret: "cron-b", store: memStore(), log: (e) => errors.push(e), tokenSecret: ENV });
    const st = async (token: string) => (await fnEnv.handle(new Request("https://p.test/functions/v1/rever-backup", { method: "POST", body: JSON.stringify({ action: "backup_status", token }) }))).json();
    assert.match((await st(t)).error, /רק מנהלים/); // ארד: האסימון תקף (נחתם במפתח מה-env), אבל לא מנהל
    assert.equal((await st(gal)).code, "auth"); // נחתם ב-SECRET של המסד: לא תקף כשהמפתח מה-env
    assert.equal((await src.query<R>("select value from app_config where key = 'SECRET'")).rows[0].value, before, "המסד לא השתנה");
  });

  await ok("cron: הסוד נבדק בהשוואה בזמן קבוע (safeEq)", async () => {
    const code = readFileSync(new URL("../supabase/functions/rever-backup/backup.ts", import.meta.url), "utf8");
    assert.match(code, /!safeEq\(s, opts\.cronSecret\)/);
    assert.ok(!/s !== opts\.cronSecret/.test(code));
    assert.equal((await cron("cron-x")).error, "אין הרשאה");
    assert.equal((await cron("cron-bb")).error, "אין הרשאה");
  });

  await ok("סל המחזור מתרוקן בגיבוי הלילי (לא רק כשמנהל פותח 'נמחקו לאחרונה'): ליד שנמחק לפני 31+ יום וכל מה ששייך לו; אחרי 5 ימים נשאר", async () => {
    await src.exec(`
      insert into leads (id, name, phone, status, event_type, source, deleted_at, deleted_by) values
        ('OLD1', 'ישן', '0500000001', 'talk', 'חתונה', 'אתר', now() - interval '40 days', 'גל'),
        ('NEW1', 'חדש', '0500000002', 'talk', 'חתונה', 'אתר', now() - interval '5 days', 'גל');
      insert into activities (id, lead_id, kind, text, at, by) values ('AO1', 'OLD1', 'note', 'x', now(), 'gal'), ('AN1', 'NEW1', 'note', 'y', now(), 'gal');
      insert into tasks (id, title, status, lead_id) values ('TO1', 'משימה של ישן', 'open', 'OLD1');
    `);
    clock = new Date("2026-12-20T01:15:00Z");
    store.pub = false; // (הבדיקה הקודמת הפכה את ה-bucket לציבורי)
    const r = await cron();
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(r.purged, 1);
    const ids = (await src.query<R>("select id from leads where id in ('OLD1', 'NEW1') order by id")).rows.map((x) => x.id);
    assert.deepEqual(ids, ["NEW1"]);
    assert.deepEqual((await src.query<R>("select id from activities where id in ('AO1', 'AN1')")).rows.map((x) => x.id), ["AN1"]);
    assert.equal((await src.query<R>("select count(*)::int c from tasks where id = 'TO1'")).rows[0].c, 0);
    // הגיבוי של אותו לילה עוד כולל את מה שנמחק (נלקח לפני הניקוי)
    const b = await readBackup(await decryptBackup(store.files.get(r.path)!, KEY));
    assert.ok(b.tables.leads.some((l) => l.id === "OLD1"));
  });

  await ok("גיבוי ריק / פורמט: קובץ שהוא לא גיבוי של רבר נדחה", async () => {
    await assert.rejects(readBackup(await gzipJson({ hello: 1 })), /לא קובץ גיבוי/);
  });

  assert.deepEqual(errors.filter((e) => !/ציבורי/.test(String((e as Error)?.message ?? e))), []);
  console.log(`\n${n} בדיקות גיבוי עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
