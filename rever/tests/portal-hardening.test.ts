/**
 * הקשחה של מסלול הזוג ומסך הכניסה (11.12), מול השרת האמיתי (rever-api handler + Code.gs, Postgres ב-pglite):
 * מונים נפרדים לזוגות / לצוות + לכל קישור, נעילה מדורגת עם רישום בהיסטוריה, כתובת IP רק מ-cf-connecting-ip,
 * מוזמנים (צוות מול זוג, מזהה של אירוע אחר), סשן 30 יום שמתחדש, "ניתוק כל המכשירים של הזוג", ודף הזוג ב-access.ts בלי select("*").
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler, RATE } from "../supabase/functions/rever-api/handler.ts";
import { createRuntime } from "../supabase/functions/rever-api/runtime.ts";
import { deps } from "../supabase/functions/rever-api/deps.ts";
import { clientWait } from "../src/lib/clientLock.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const pg = await freshPg();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const raw = (b: object, headers: Record<string, string> = { "cf-connecting-ip": "1.1.1.1" }) => api(new Request("https://x/f", { method: "POST", headers, body: JSON.stringify(b) }));
  const post = async (b: object, headers?: Record<string, string>): Promise<R> => (await raw(b, headers)).json();
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const sections = JSON.stringify({ status: true, guests: true, tasks: true });
  const mk = async (id: string, tok: string, code: string) => {
    await pg.query("insert into leads (id, name, phone, status, event_type, source, event_date) values ($1, $2, '0500000000', 'won', 'חתונה', 'אתר', '2027-06-01')", [id, "זוג " + id]);
    await pg.query("insert into event_plans (id, portal_token, portal_enabled, portal_code, portal_code_ver, portal_sections) values ($1, $2, true, $3, 0, $4)", [id, tok, code, sections]);
  };
  const TA = "tok_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", TB = "tok_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  await mk("EA", TA, "135790");
  await mk("EB", TB, "246802");
  const login = (tok: string, code: string, ip = "2.2.2.2") => post({ action: "portal_login", portal_token: tok, code }, { "cf-connecting-ip": ip });

  await ok("מסך 'מי נכנס?' בלי כניסה: רק ידית ושם, בלי has_pin / תפקיד / מזהה", async () => {
    const st = (await post({ action: "staff" })).staff as R[];
    assert.equal(st.length, 2);
    for (const s of st) assert.deepEqual(Object.keys(s).sort(), ["id", "name"]);
    assert.ok(!st.some((s) => s.id === "arad"));
    // ועדיין אפשר להיכנס עם הידית
    assert.ok((await post({ action: "login", staff_id: st.find((s) => s.name === "ארד")!.id, pin: "333333" })).token);
  });

  await ok("מונים נפרדים: הצפה של בקשות זוג לא חוסמת את כניסת הצוות, ולהפך; ולכל קישור מגבלה משלו", async () => {
    await pg.exec("delete from rate_hits");
    await login(TA, "000000"); // יוצר את המונים
    await post({ action: "staff" });
    await pg.query("update rate_hits set n = $1 where key like 'any_portal:all:%'", [RATE.any_portal.all]);
    assert.equal((await raw({ action: "portal_login", portal_token: TB, code: "246802" }, { "cf-connecting-ip": "3.3.3.3" })).status, 429, "הזוגות חסומים");
    assert.ok((await post({ action: "staff" }, { "cf-connecting-ip": "3.3.3.4" })).staff, "הצוות לא נחסם");
    await pg.exec("delete from rate_hits");
    await post({ action: "staff" });
    await pg.query("update rate_hits set n = $1 where key like 'any:all:%'", [RATE.any.all]);
    assert.equal((await raw({ action: "staff" }, { "cf-connecting-ip": "3.3.3.5" })).status, 429, "כניסת צוות חסומה");
    assert.ok((await login(TB, "246802", "3.3.3.6")).session, "הזוג לא נחסם");
    // לכל קישור: הקישור שהוצף חסום (גם מכתובות אחרות), קישור אחר עובד
    await pg.exec("delete from rate_hits");
    await login(TA, "000000", "4.4.4.1");
    await pg.query("update rate_hits set n = $1 where key like 'portal_link:ip:t:%'", [RATE.portal_link.ip]);
    assert.equal((await raw({ action: "portal_login", portal_token: TA, code: "135790" }, { "cf-connecting-ip": "4.4.4.2" })).status, 429);
    assert.ok((await login(TB, "246802", "4.4.4.3")).session);
    // אסימון עובד מזויף = כמו בלי הזדהות (נספר במונה הכללי, לא מקבל "כרטיס חופשי")
    await pg.exec("delete from rate_hits");
    await post({ action: "load", token: "zz.yy" });
    assert.ok((await q("select key from rate_hits where key like 'any:all:%'")).length, "אסימון מזויף לא נספר כבקשה מזוהה");
    await pg.exec("delete from rate_hits");
    await post({ action: "load", token: gal });
    assert.equal((await q("select key from rate_hits where key like 'any:all:%'")).length, 0);
    await pg.exec("delete from rate_hits");
    await pg.exec("update event_plans set portal_fails = 0, portal_locked_until = null");
  });

  await ok("ניחוש קוד זוג: נעילה מדורגת 15 דק' → שעה → 24 שעות (המונה לא מתאפס בפקיעה), עם רישום בהיסטוריה; קוד נכון מאפס", async () => {
    const expire = () => pg.exec("update event_plans set portal_locked_until = now() - interval '1 second' where id = 'EA'");
    const until = async () => (Date.parse((await q("select portal_locked_until u from event_plans where id = 'EA'"))[0].u) - Date.now()) / 60000;
    const five = async () => {
      // 4 טעויות: "הקוד לא נכון" + כמה נשארו (remaining); החמישית נועלת ומחזירה כבר את הודעת הנעילה (remaining 0)
      for (let i = 0; i < 4; i++) {
        const r = await login(TA, "000000");
        assert.match(r.error, /הקוד לא נכון/);
        assert.equal(r.remaining, 4 - i);
      }
      const last = await login(TA, "000000");
      assert.match(last.error, /יותר מדי ניסיונות/);
      assert.equal(last.remaining, 0);
    };
    await five();
    let m = await until();
    assert.ok(m > 14 && m <= 15, String(m));
    assert.match((await login(TA, "135790")).error, /רבע שעה/); // גם הנכון מחכה
    await expire();
    await five();
    m = await until();
    assert.ok(m > 59 && m <= 60, String(m));
    assert.match((await login(TA, "135790")).error, /בעוד שעה/);
    await expire();
    await five();
    m = await until();
    assert.ok(m > 24 * 60 - 1 && m <= 24 * 60, String(m));
    assert.match((await login(TA, "135790")).error, /בעוד 24 שעות/);
    const log = (await q("select text from activities where lead_id = 'EA' and text like '%ניסיונות כניסה שגויים לדף הזוג%' order by at")).map((r) => r.text);
    assert.equal(log.length, 3, JSON.stringify(log));
    assert.match(log[0], /5 ברצף.*15 דקות/);
    assert.match(log[1], /10 ברצף.*שעה/);
    assert.match(log[2], /15 ברצף.*24 שעות/);
    await expire();
    assert.ok((await login(TA, "135790")).session);
    assert.equal(Number((await q("select portal_fails f from event_plans where id = 'EA'"))[0].f), 0);
    assert.deepEqual([clientWait(14 * 60000), clientWait(60 * 60000), clientWait(23.5 * 3600000)], ["14 דקות", "שעה", "24 שעות"]);
  });

  await ok("כתובת IP: רק cf-connecting-ip. בלי: אין מונה ואין חסימת רשת לפי x-forwarded-for / x-real-ip; health מראה איזו כותרת הגיעה", async () => {
    assert.equal((await post({ action: "health", token: gal }, { "cf-connecting-ip": "5.5.5.5" })).ip_header, "cf-connecting-ip");
    assert.equal((await post({ action: "health", token: gal }, { "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.6" })).ip_header, "none");
    await pg.exec("delete from rate_hits");
    for (let i = 0; i < 3; i++) await post({ action: "login", staff_id: "arad", pin: "000000" }, { "x-forwarded-for": "7.7.7.7", "x-real-ip": "7.7.7.7" });
    const keys = (await q("select key from rate_hits")).map((r) => r.key);
    assert.ok(!keys.some((k) => k.includes("7.7.7.7")), keys.join(" "));
    assert.ok(!keys.some((k) => k.startsWith("pinfail:")), "טעות קוד בלי כתובת אמינה לא נספרת לרשת");
    await pg.exec("update members set failed_attempts = 0, locked_until = null");
  });

  await ok("מוזמנים: הזוג לא עורך / מוחק מוזמן של הצוות; מזהה של מוזמן מאירוע אחר = 'מוזמן לא נמצא' (נטען לפי id) והמוזמן לא משתנה", async () => {
    const sA = (await login(TA, "135790")).session as string, sB = (await login(TB, "246802")).session as string;
    assert.ok((await post({ action: "guests_save", token: arad, lead_id: "EA", upserts: [{ id: "staffG", name: "של הצוות" }] })).ok);
    assert.ok((await post({ action: "portal_guests_save", session: sB, upserts: [{ id: "bG", name: "של זוג ב" }] })).ok);
    assert.match((await post({ action: "portal_guests_save", session: sA, upserts: [{ id: "staffG", name: "שונה", rev: 2 }] })).error, /הוסיף הצוות/);
    assert.match((await post({ action: "portal_guests_save", session: sA, deletes: ["staffG"] })).error, /הוסיף הצוות/);
    const steal = await post({ action: "portal_guests_save", session: sA, upserts: [{ id: "bG", name: "נגנב", rev: 2 }] });
    assert.equal(steal.error, "מוזמן לא נמצא");
    const rows = await q("select id, lead_id, name from guests order by id");
    assert.deepEqual(rows.map((r) => [r.id, r.lead_id, r.name]), [["bG", "EB", "של זוג ב"], ["staffG", "EA", "של הצוות"]]);
    const list = (await post({ action: "portal_guests", session: sA })).guests as R[];
    assert.deepEqual(list.map((g) => [g.id, g.added_by]), [["staffG", "staff"]]);
  });

  await ok("סשן הזוג: 30 יום; portal_view מחדש סשן שנשארו לו פחות מ-15 יום (סשן טרי: לא)", async () => {
    const s = (await login(TA, "135790")).session as string;
    const exp = JSON.parse(Buffer.from(s.split(".")[0], "base64url").toString()).exp;
    assert.ok(Math.abs((exp - Date.now()) / 86400000 - 30) < 0.01, String(exp));
    assert.equal((await post({ action: "portal_view", session: s })).session, undefined);
    // סשן שנשארו לו 10 ימים (חתום כמו שהשרת חותם)
    const secret = (await q("select value from app_config where key = 'SECRET'"))[0].value;
    const rt = createRuntime(CODE, deps);
    const payload = Buffer.from(JSON.stringify({ typ: "client", pid: "EA", v: 0, exp: Date.now() + 10 * 86400000 })).toString("base64url");
    const old = payload + "." + rt.invoke({ tables: {}, config: { SECRET: secret } }, "sign_", ["client:" + payload]).result;
    const r = await post({ action: "portal_view", session: old });
    assert.ok(r.view && typeof r.session === "string", JSON.stringify(r).slice(0, 200));
    const exp2 = JSON.parse(Buffer.from(r.session.split(".")[0], "base64url").toString()).exp;
    assert.ok(exp2 - Date.now() > 29 * 86400000);
    assert.ok((await post({ action: "portal_view", session: r.session })).view);
    const pc = readFileSync(new URL("../src/lib/portalClient.ts", import.meta.url), "utf8");
    assert.match(pc, /clientSession\.renew\(session, r\.session\)/);
  });

  await ok("'ניתוק כל המכשירים של הזוג' (portal_logout_all): רק עם הרשאת קישור ללקוח; הסשנים הישנים מתים, הקוד עדיין עובד; נרשם בהיסטוריה", async () => {
    const s = (await login(TB, "246802")).session as string;
    assert.ok((await post({ action: "portal_view", session: s })).view);
    assert.match((await post({ action: "portal_logout_all", token: arad, id: "EB" })).error, /אין הרשאה/);
    assert.match((await post({ action: "portal_logout_all", token: gal, id: "NOPE" })).error, /לא נמצא/);
    const r = await post({ action: "portal_logout_all", token: gal, id: "EB" });
    assert.deepEqual(r, { ok: true, portal_code_ver: 1 });
    assert.equal((await post({ action: "portal_view", session: s })).code, "auth");
    assert.equal((await q("select portal_code from event_plans where id = 'EB'"))[0].portal_code, "246802");
    assert.ok((await login(TB, "246802")).session, "אותו קוד, כניסה חדשה");
    assert.equal((await q("select count(*)::int c from activities where lead_id = 'EB' and text like '%נותק מכל המכשירים%'"))[0].c, 1);
  });

  await ok("access.ts (דף הזוג בשרת Next): רשימת עמודות מפורשת, בלי select(\"*\") ובלי payments / docs", () => {
    const src = readFileSync(new URL("../src/lib/server/access.ts", import.meta.url), "utf8");
    const body = (name: string) => {
      const i = src.indexOf(`async function ${name}(`);
      return src.slice(i, src.indexOf("\n}\n", i));
    };
    for (const fn of ["buildView", "previewByToken"]) {
      assert.ok(!/select\("\*"\)/.test(body(fn)), fn + ": select(*)");
      assert.ok(!/from\("(payments|docs)"\)/.test(body(fn)), fn + ": payments / docs");
    }
    assert.match(body("buildView"), /VIEW_LEAD_COLS/);
  });

  assert.deepEqual(errors, [], String(errors[0]));
  console.log(`\nכל ${n} בדיקות הקשחת מסלול הזוג עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
