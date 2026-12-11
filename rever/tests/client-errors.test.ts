/**
 * דיווח שגיאות מהדפדפן: client_error (בלי כניסה, בלי מידע אישי, מוגבל), client_errors (מנהל בלבד), טבלה עם RLS ושמירה 30 יום.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanClientError, makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { errorPayload } from "../src/lib/errorReport.ts";
import { uaShort } from "../src/components/ClientErrors.tsx";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  await ok("ניקוי: מייל, טלפון, אסימון ומספר ארוך מוחלפים; נתיב בלי פרמטרים; stack עד 2KB", () => {
    const c = cleanClientError({
      message: "x is undefined for noa@example.com 054-123-4567 +972 52 1234567 token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc 123456789",
      stack: "Error\n at f (a.js:1:2)\n".repeat(300),
      route: "/leads/view?id=l3&phone=0541234567#x",
      version: "abc1234<script>",
      ua: "Mozilla/5.0 (iPhone)",
    });
    assert.ok(!/noa@|054-123|1234567|eyJ/.test(c.message), c.message);
    assert.match(c.message, /<email>.*<phone>.*<phone>.*<token>.*<num>/);
    assert.equal(c.route, "/leads/view");
    assert.equal(c.version, "abc1234script");
    assert.ok(c.stack!.length <= 2048);
    assert.equal(cleanClientError({}).message, "(בלי הודעה)");
  });
  await ok("הדפדפן שולח רק את השדות האלה, חתוכים", () => {
    const p = errorPayload("m".repeat(900), "s".repeat(5000), "/today?x=1", "UA");
    assert.deepEqual(Object.keys(p).sort(), ["message", "route", "stack", "ua", "version"]);
    assert.equal(p.message.length, 500);
    assert.equal(p.stack!.length, 2048);
    assert.equal(p.route, "/today");
    assert.equal(uaShort("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"), "Safari · iPhone");
  });

  const pg = await freshPg();
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const post = async (body: object, ip = "1.1.1.1"): Promise<R> =>
    (await api(new Request("https://x/f", { method: "POST", headers: { "cf-connecting-ip": ip }, body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;

  await ok("client_error נשמר גם בלי כניסה, ומנוקה", async () => {
    const r = await post({ action: "client_error", message: "boom for 0541234567", stack: "Error: boom", route: "/today", version: "v1", ua: "UA" });
    assert.deepEqual(r, { ok: true });
    const rows = await q("select message, route, version from client_errors");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].message, "boom for <phone>");
    assert.equal(rows[0].route, "/today");
  });
  await ok("מוגבל לפי כתובת: אחרי 20 בשעה — 429, כתובת אחרת עדיין עוברת", async () => {
    for (let i = 0; i < 19; i++) await post({ action: "client_error", message: "e" + i }, "2.2.2.2");
    assert.ok((await post({ action: "client_error", message: "last" }, "2.2.2.2")).ok);
    const r = await post({ action: "client_error", message: "too many" }, "2.2.2.2");
    assert.ok(r.error, JSON.stringify(r));
    assert.ok((await post({ action: "client_error", message: "other ip" }, "3.3.3.3")).ok);
  });
  await ok("שמירה 30 יום: הוספה מנקה את הישנות", async () => {
    await q("insert into client_errors(at, message) values (now() - interval '31 days', 'old')");
    await post({ action: "client_error", message: "new" }, "4.4.4.4");
    assert.equal((await q("select count(*)::int c from client_errors where message='old'"))[0].c, 0);
  });
  await ok("RLS פעיל, ואין הרשאות ל-anon / authenticated", async () => {
    assert.equal((await q("select relrowsecurity from pg_class where relname='client_errors'"))[0].relrowsecurity, true);
    const g = await q("select grantee from information_schema.role_table_grants where table_name='client_errors' and grantee in ('anon','authenticated')");
    assert.equal(g.length, 0);
  });
  await ok("client_errors: מנהל רואה (החדשות קודם), עובד רגיל ובלי כניסה — לא", async () => {
    const admin = (await post({ action: "setup_first", name: "גל", pin: "111111" }, "9.9.9.1")).token as string;
    assert.ok((await post({ action: "upsert", token: admin, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } }, "9.9.9.1")).ok);
    assert.ok((await post({ action: "set_pin", token: admin, staff_id: "arad", pin: "333333" }, "9.9.9.1")).ok);
    const team = (await post({ action: "login", staff_id: "arad", pin: "333333" }, "9.9.9.2")).token as string;
    const r = await post({ action: "client_errors", token: admin }, "9.9.9.1");
    assert.ok(r.ok, JSON.stringify(r));
    assert.ok(r.errors.length >= 3);
    assert.ok(r.errors[0].at >= r.errors[r.errors.length - 1].at);
    assert.ok((await post({ action: "client_errors", token: team }, "9.9.9.2")).error);
    assert.ok((await post({ action: "client_errors" }, "9.9.9.3")).error);
  });
  console.log(`\n${n} בדיקות ✓`);
  await pg.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
