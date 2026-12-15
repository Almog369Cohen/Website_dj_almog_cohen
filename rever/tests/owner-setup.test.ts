/**
 * קוד הקמה חד-פעמי לבעלים (owner_setup): מנהל פעיל בלי קוד אישי קובע קוד עם קוד הקמה שנכתב ישירות במסד
 * (app_config.owner_setup_code). Postgres אמיתי (pglite) לשני השרתים:
 * - rever-api (Code.gs דרך ה-handler של ה-Edge)
 * - המקבילה בשרת Next (src/lib/server/ownerSetup.ts + /api/session/owner-setup)
 * אותם תרחישים לשניהם (parity), ובנוסף: מגבלת קצב לפי IP, הגיבוי הלילי בלי הקוד, ובדיקות על מסך הכניסה.
 * הרצה: npm test
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeBackupFn, type BackupStore } from "../supabase/functions/rever-backup/backup.ts";
import { decryptBackup, NEVER_BACKED_UP, readBackup } from "../supabase/functions/_shared/backupFormat.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

(process.env as Record<string, string>).NODE_ENV = "test";
process.env.SESSION_SECRET ||= "test-secret-test-secret-test-secret-1234";
process.env.ALLOWED_GOOGLE_EMAILS = "office@example.com";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type PG = Awaited<ReturnType<typeof freshPg>>;

const SETUP = "Owner-Setup-9f3K2x";
const GENERIC = "קוד ההקמה לא נכון או שפג";

/** שרת אחד (Edge / Next) מעל מסד חדש: מנהל עם קוד (gal), הבעלים בלי קוד (almog), עובד צוות בלי קוד (sapir) */
interface Driver {
  name: string;
  pg: PG;
  logs: unknown[];
  call(staff: string, setup: unknown, pin: string, ip?: string): Promise<{ status: number; j: R; raw: string; cookie: string }>;
  /** אחרי הצלחה: האם החיבור שהתקבל עובד (Edge: אסימון ב-"me"; Next: עוגייה חתומה לעובד) */
  sessionWorks(res: { j: R; cookie: string }, id: string): Promise<boolean>;
  login(staff: string, pin: string): Promise<boolean>;
}
const member = async (pg: PG, id: string): Promise<R> => (await pg.query<R>("select * from members where id = $1", [id])).rows[0];
const codeRow = async (pg: PG) => (await pg.query<R>("select value from app_config where key = 'owner_setup_code'")).rows[0];
const setCode = (pg: PG, v: string) => pg.query("insert into app_config(key,value) values ('owner_setup_code', $1) on conflict (key) do update set value = excluded.value", [v]);

async function seed(pg: PG, post: (b: object) => Promise<R>) {
  const s = await post({ action: "setup_first", name: "גל", pin: "111111" });
  const gal = s.token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "almog", name: "אלמוג", role: "admin", active: true } })).ok);
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "sapir", name: "ספיר", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "ex", name: "לשעבר", role: "admin", active: false } })).ok);
  assert.equal((await member(pg, "almog")).pin_hash, null, "הבעלים נוצר בלי קוד");
  return { gal, galId: s.id as string };
}

async function edgeDriver(): Promise<Driver & { gal: string; galId: string }> {
  const pg = await freshPg();
  const logs: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => logs.push(e));
  const raw = async (b: object, ip?: string) => {
    const r = await api(new Request("https://x/f", { method: "POST", headers: ip ? { "cf-connecting-ip": ip } : {}, body: JSON.stringify(b) }));
    const t = await r.text();
    return { status: r.status, raw: t, j: JSON.parse(t) as R };
  };
  const post = async (b: object) => (await raw(b)).j;
  const s = await seed(pg, post);
  return {
    name: "Edge (Code.gs)",
    pg,
    logs,
    ...s,
    async call(staff, setup, pin, ip) {
      return { ...(await raw({ action: "owner_setup", staff_id: staff, setup, pin, remember: true }, ip)), cookie: "" };
    },
    async sessionWorks(res, id) {
      const me = await post({ action: "me", token: res.j.token });
      return me.me?.id === id;
    },
    async login(staff, pin) {
      return !!(await post({ action: "login", staff_id: staff, pin })).token;
    },
  };
}

async function nextDriver(): Promise<Driver> {
  const pg = await freshPg();
  // הזריעה דרך Code.gs (אותו מסד), ואז שרת Next מעל אותו Postgres
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  await seed(pg, async (b) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(b) }))).json());
  (globalThis as R).__reverTestDb = { ...pgSupabase(pg), auth: { getUser: async (t: string) => ({ data: { user: t === "google-ok" ? { email: "office@example.com" } : null }, error: null }) } };
  const routePath = "../src/app/api/session/owner-setup/route";
  const { POST } = (await import(routePath)) as { POST(req: Request): Promise<Response> };
  const { verifySession, checkPin } = await import("../src/lib/server/session");
  return {
    name: "Next (ownerSetup.ts)",
    pg,
    logs: [],
    async call(staff, setup, pin) {
      const r = await POST(new Request("http://x/api/session/owner-setup", { method: "POST", headers: { authorization: "Bearer google-ok", "content-type": "application/json" }, body: JSON.stringify({ staff_id: staff, setup, pin }) }));
      const t = await r.text();
      return { status: r.status, raw: t, j: JSON.parse(t), cookie: r.headers.get("set-cookie") ?? "" };
    },
    async sessionWorks(res, id) {
      const v = /rever_staff=([^;]+)/.exec(res.cookie)?.[1];
      return !!v && verifySession(decodeURIComponent(v)) === id;
    },
    async login(staff, pin) {
      return checkPin(pin, (await member(pg, staff)).pin_hash);
    },
  };
}

(async () => {
  for (const make of [edgeDriver, nextDriver]) {
    const d = await make();
    const { pg } = d;
    const tag = (s: string) => `[${d.name}] ${s}`;

    await ok(tag("בלי קוד הקמה במסד: הודעה כללית, שום שינוי"), async () => {
      const before = await member(pg, "almog");
      const r = await d.call("almog", SETUP, "246810");
      assert.equal(r.j.error, GENERIC);
      assert.ok(!r.j.token && !r.cookie);
      assert.equal((await member(pg, "almog")).pin_hash, null);
      assert.equal(before.pin_ver ?? 0, (await member(pg, "almog")).pin_ver ?? 0);
      await pg.query("update members set failed_attempts = 0, locked_until = null where id = 'almog'");
    });

    await ok(tag("קוד הקמה קצר מ-8 תווים במסד: נדחה גם כשמקלידים אותו בדיוק (אותה הודעה)"), async () => {
      await setCode(pg, "short7x");
      const r = await d.call("almog", "short7x", "246810");
      assert.equal(r.j.error, GENERIC);
      assert.equal((await member(pg, "almog")).pin_hash, null);
      await pg.query("update members set failed_attempts = 0, locked_until = null where id = 'almog'");
    });

    await setCode(pg, SETUP);

    await ok(tag("קוד הקמה שגוי: הודעה כללית, נספר כניסיון, הקוד נשאר במסד"), async () => {
      const r = await d.call("almog", SETUP + "x", "246810");
      assert.equal(r.j.error, GENERIC);
      assert.equal((await member(pg, "almog")).failed_attempts, 1);
      assert.equal((await member(pg, "almog")).pin_hash, null);
      assert.equal((await codeRow(pg))?.value, SETUP);
      const r2 = await d.call("almog", "", "246810");
      assert.equal(r2.j.error, GENERIC);
      const r3 = await d.call("almog", { $ne: "" }, "246810");
      assert.equal(r3.j.error, GENERIC, "ערך שאינו מחרוזת");
      await pg.query("update members set failed_attempts = 0, locked_until = null where id = 'almog'");
    });

    await ok(tag("עובד שכבר יש לו קוד (gal), עובד צוות (sapir), עובד לא פעיל, עובד שלא קיים: כולם נדחים באותה הודעה; הקוד לא נצרך"), async () => {
      const galId = (await pg.query<R>("select id from members where name = 'גל'")).rows[0].id as string;
      const galHash = (await member(pg, galId)).pin_hash;
      for (const who of [galId, "sapir", "ex", "nobody"]) {
        const r = await d.call(who, SETUP, "246810");
        assert.equal(r.j.error, GENERIC, who);
        assert.ok(!r.j.token && !r.cookie, who);
      }
      assert.equal((await member(pg, galId)).pin_hash, galHash, "הקוד של gal לא השתנה");
      assert.equal((await member(pg, "sapir")).pin_hash, null);
      assert.equal((await codeRow(pg))?.value, SETUP, "הקוד לא נצרך");
    });

    await ok(tag("קוד אישי לא תקין (5 ספרות / אותיות): נדחה לפני כל בדיקה"), async () => {
      for (const pin of ["12345", "abcdef", "123456789"]) {
        const r = await d.call("almog", SETUP, pin);
        assert.match(String(r.j.error), /6-8 ספרות/);
      }
      assert.equal((await member(pg, "almog")).failed_attempts, 0);
    });

    await ok(tag("הצלחה: קוד נקבע (PBKDF2), pin_ver ו-tok_ver עולים, ניסיונות מתאפסים, נכנסים ישר; קוד ההקמה נמחק; יומן בלי הקוד"), async () => {
      const before = await member(pg, "almog");
      const r = await d.call("almog", SETUP, "246810");
      assert.equal(r.status, 200, r.raw);
      assert.equal(r.j.ok, true);
      assert.ok(!r.raw.includes(SETUP), "קוד ההקמה לא מוחזר");
      const m = await member(pg, "almog");
      assert.ok(m.pin_hash && String(m.pin_hash).startsWith(d.name.startsWith("Edge") ? "p2$" : "") && !String(m.pin_hash).includes("246810"));
      assert.equal(Number(m.pin_ver), (Number(before.pin_ver) || 0) + 1);
      assert.equal(Number(m.tok_ver), (Number(before.tok_ver) || 0) + 1);
      assert.equal(m.failed_attempts, 0);
      assert.equal(m.locked_until, null);
      assert.ok(m.last_login);
      assert.ok(await d.sessionWorks(r, "almog"), "החיבור שהתקבל עובד");
      assert.equal(await codeRow(pg), undefined, "קוד ההקמה נמחק (חד-פעמי)");
      const log = JSON.parse((await pg.query<R>("select value from app_config where key = 'owner_setup_log'")).rows[0].value);
      assert.deepEqual([log.id, log.text], ["almog", "קוד הוגדר בקוד הקמה"]);
      assert.ok(await d.login("almog", "246810"), "כניסה רגילה עם הקוד החדש");
      const all = JSON.stringify((await pg.query<R>("select * from app_config")).rows) + JSON.stringify((await pg.query<R>("select * from members")).rows) + JSON.stringify(d.logs.map(String));
      assert.ok(!all.includes(SETUP), "הקוד לא נשאר בשום מקום (מסד / יומן שגיאות)");
    });

    await ok(tag("שימוש שני: אותו קוד שוב (גם אם נכתב מחדש) לא מחליף קוד קיים"), async () => {
      const hash = (await member(pg, "almog")).pin_hash;
      assert.equal((await d.call("almog", SETUP, "135790")).j.error, GENERIC);
      await setCode(pg, SETUP); // גם אם מישהו כתב אותו שוב: לבעלים כבר יש קוד
      assert.equal((await d.call("almog", SETUP, "135790")).j.error, GENERIC);
      assert.equal((await member(pg, "almog")).pin_hash, hash);
      await pg.query("delete from app_config where key = 'owner_setup_code'");
    });

    await ok(tag("נעילה: 3 טעויות ברצף = נעול לשעה, ואז גם הקוד הנכון נדחה; הקוד לא נצרך"), async () => {
      await pg.query("insert into members (id, name, role, active) values ('owner2', 'בעלים 2', 'admin', true)");
      await setCode(pg, SETUP);
      for (let i = 0; i < 3; i++) assert.equal((await d.call("owner2", "wrong-code-" + i, "246810")).j.error, GENERIC);
      const m = await member(pg, "owner2");
      assert.ok(m.locked_until && new Date(m.locked_until).getTime() > Date.now() + 50 * 60000, "נעול לשעה");
      const r = await d.call("owner2", SETUP, "246810");
      assert.match(String(r.j.error), /יותר מדי ניסיונות/);
      assert.equal((await member(pg, "owner2")).pin_hash, null);
      assert.equal((await codeRow(pg))?.value, SETUP, "הקוד לא נצרך בזמן נעילה");
      await pg.query("update members set locked_until = now() - interval '1 minute' where id = 'owner2'"); // הנעילה פגה
      assert.equal((await d.call("owner2", SETUP, "246810")).j.ok, true);
      assert.equal(await codeRow(pg), undefined);
    });
  }

  await ok("Edge: מגבלת קצב לפי IP (10 לדקה), טעויות נספרות לרשת (pinfail), ומעל 20 טעויות מהרשת = נחסם גם עם הקוד הנכון", async () => {
    const d = await edgeDriver();
    await setCode(d.pg, SETUP);
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await d.call("sapir", SETUP, "246810", "203.0.113.7")).status);
    assert.deepEqual(codes.slice(0, 10).every((c) => c === 200), true, codes.join(","));
    assert.equal(codes[10], 429, "הבקשה ה-11 בדקה נחסמת");
    const fails = (await d.pg.query<R>("select coalesce(sum(n), 0)::int c from rate_hits where key like 'pinfail:203.0.113.7:%'")).rows[0]?.c;
    assert.ok(Number(fails) >= 10, "טעויות נספרות לרשת: " + fails);
    // רשת עם 20+ טעויות: גם הבעלים עם הקוד הנכון נדחה (וזה לא צורך את הקוד)
    await d.pg.query("update rate_hits set n = 50 where key like 'pinfail:203.0.113.7:%'");
    await d.pg.query("delete from rate_hits where key like 'owner_setup:ip:%' or key like 'any:ip:%'");
    const r = await d.call("almog", SETUP, "246810", "203.0.113.7");
    assert.match(String(r.j.error), /יותר מדי ניסיונות מהרשת/);
    assert.equal((await member(d.pg, "almog")).pin_hash, null);
    assert.equal((await codeRow(d.pg))?.value, SETUP);
    // מרשת אחרת: עובד
    assert.equal((await d.call("almog", SETUP, "246810", "198.51.100.9")).j.ok, true);
  });

  await ok("גיבוי לילי (rever-backup): owner_setup_code לא בקובץ, והערך לא מופיע בשום מקום; owner_setup_log כן", async () => {
    const d = await edgeDriver();
    await setCode(d.pg, SETUP);
    await d.pg.query("insert into app_config(key,value) values ('owner_setup_log', '{\"id\":\"x\"}') on conflict (key) do nothing");
    assert.ok(NEVER_BACKED_UP.includes("owner_setup_code"));
    const files = new Map<string, Uint8Array>();
    const store: BackupStore = {
      isPublic: async () => false,
      createPrivate: async () => {},
      put: async (p: string, b: Uint8Array) => void files.set(p, b),
      list: async () => [...files.keys()],
      remove: async (ps: string[]) => ps.forEach((p) => files.delete(p)),
      signedUrl: async (p: string) => "https://storage.test/" + p,
    };
    const KEY = "test-backup-key-0123456789abcdef";
    const fn = makeBackupFn(pgSupabase(d.pg), CODE, { cronSecret: "cron-b", store, now: () => new Date("2026-12-08T01:15:00Z"), log: () => {}, backupKey: KEY });
    const r = await (await fn.handle(new Request("https://p.test/functions/v1/rever-backup/cron", { method: "POST", headers: { "x-cron-secret": "cron-b" } }))).json();
    assert.ok(r.ok, JSON.stringify(r));
    const gz = await decryptBackup(files.get(r.path)!, KEY);
    const b = await readBackup(gz);
    assert.ok(!b.tables.app_config.some((x: R) => x.key === "owner_setup_code"), "המפתח לא בגיבוי");
    assert.ok(b.tables.app_config.some((x: R) => x.key === "owner_setup_log"), "שאר app_config כן");
    assert.ok(!JSON.stringify(b).includes(SETUP), "הערך לא מופיע בקובץ");
    assert.equal((await codeRow(d.pg))?.value, SETUP, "הגיבוי לא נוגע בקוד במסד");
  });

  await ok("parity: הקבועים וההודעות זהים ב-Code.gs וב-ownerSetup.ts; הפעולה רשומה ב-handler (מגבלת קצב, בלי הזדהות, חסימת רשת)", async () => {
    const ts = await import("../src/lib/server/ownerSetup");
    const gs = (re: RegExp) => re.exec(CODE)?.[1];
    assert.equal(gs(/OWNER_SETUP_KEY = "([^"]+)"/), ts.OWNER_SETUP_KEY);
    assert.equal(Number(gs(/OWNER_SETUP_MIN = (\d+)/)), ts.OWNER_SETUP_MIN);
    assert.equal(Number(gs(/OWNER_SETUP_MAX_FAILS = (\d+)/)), ts.OWNER_SETUP_MAX_FAILS);
    assert.equal(Number(gs(/OWNER_SETUP_LOCK_MIN = (\d+)/)), ts.OWNER_SETUP_LOCK_MIN);
    assert.equal(gs(/var OWNER_SETUP_ERROR = "([^"]+)"/), ts.OWNER_SETUP_ERROR);
    assert.equal(gs(/var OWNER_SETUP_LOG = "([^"]+)"/), ts.OWNER_SETUP_LOG);
    assert.equal(ts.OWNER_SETUP_ERROR, GENERIC);
    const h = readFileSync(new URL("../supabase/functions/rever-api/handler.ts", import.meta.url), "utf8");
    assert.match(h, /owner_setup: \{ ip: 10 \}/);
    assert.match(h, /UNAUTH_ACTIONS = \[[^\]]*"owner_setup"/);
    assert.match(h, /action === "login" \|\| action === "owner_setup"\)\) \{\s*parsed\.ip_blocked/);
    // Code.gs: הקוד לא נכתב ליומן ולא מוחזר
    const fn = CODE.slice(CODE.indexOf("function ownerSetup_("), CODE.indexOf("/** מזהה עובד במסך הכניסה"));
    assert.ok(!/console\.|Logger\./.test(fn), "בלי הדפסה ליומן");
    assert.match(fn, /props\.deleteProperty\(OWNER_SETUP_KEY\)/);
    assert.match(fn, /safeEq_\(sign_\("owner_setup:" \+ given\), sign_\("owner_setup:" \+ stored\)\)/, "השוואה בזמן קבוע");
    // npm run edge עודכן
    const gen = readFileSync(new URL("../supabase/functions/rever-api/code.ts", import.meta.url), "utf8");
    assert.ok(gen.includes(JSON.stringify(CODE)), "code.ts לא עודכן: npm run edge");
  });

  await ok("מסך הכניסה: קישור 'יש לי קוד הקמה' (לא בדמו), שלושה שדות, כפתור 'הגדרת קוד וכניסה', 44px", () => {
    const src = readFileSync(new URL("../src/lib/auth.tsx", import.meta.url), "utf8");
    assert.match(src, /!demo && \(sel\.has_pin === false \|\| sheets\) && \(/);
    assert.match(src, />\s*יש לי קוד הקמה\s*</);
    assert.match(src, /sheetsCall<[^>]+>\("owner_setup", \{ staff_id: staff\.id, setup, pin, remember \}\)/);
    assert.match(src, /aria-label="קוד הקמה"/);
    assert.match(src, /aria-label="קוד אישי חדש"/);
    assert.match(src, /aria-label="הקוד האישי החדש שוב"/);
    assert.match(src, /"הגדרת קוד וכניסה"/);
    assert.match(src, /if \(ownerSetup && sel && !demo\)/);
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    assert.match(css, /\.logincard \.ownerlink\{min-height:44px/);
  });

  console.log(`\nowner-setup: ${n} בדיקות עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
