/**
 * P2: פס "היומן לא סונכרן מאז HH:MM" בראש היומן, לכל הצוות (src/lib/calStale.ts + CalStale.tsx),
 * מ-gcal_freshness (rever-gcal): כל עובד מחובר, רק זמן הסנכרון ויש / אין תקלה (בלי פרטים). נתונים סינתטיים.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calStaleText, STALE_MIN } from "../src/lib/calStale";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | void) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");

(async () => {
  const now = new Date("2026-12-15T12:00:00Z"); // 14:00 בישראל
  await ok("טקסט: מסונכרן / לא מחובר = בלי פס; תקוע מעל 30 דק׳ או תקלה = 'לא סונכרן מאז HH:MM'; יום אחר = עם תאריך", () => {
    assert.equal(calStaleText(null, now), null);
    assert.equal(calStaleText({ connected: false, last_sync: null }, now), null);
    assert.equal(calStaleText({ connected: true, last_sync: "2026-12-15T11:50:00Z" }, now), null);
    assert.equal(calStaleText({ connected: true, last_sync: new Date(now.getTime() - (STALE_MIN + 1) * 60000).toISOString() }, now), "היומן לא סונכרן מאז 13:29. שינויים מגוגל מאז לא מופיעים כאן");
    assert.match(calStaleText({ connected: true, last_sync: "2026-12-15T11:58:00Z", error: true }, now)!, /^היומן לא סונכרן מאז 13:58/);
    assert.match(calStaleText({ connected: true, last_sync: "2026-12-13T08:05:00Z" }, now)!, /^היומן לא סונכרן מאז 13\.12 10:05/);
    assert.match(calStaleText({ connected: true, last_sync: null }, now)!, /עוד לא סונכרן/);
  });

  await ok("gcal_freshness: כל עובד (לא רק מנהל), בלי פרטי התקלה; אסימון לא תקף = שגיאה; היומן מציג את הפס", async () => {
    const pg = await freshPg();
    const G = makeGoogleMock();
    const api = makeHandler(pgSupabase(pg), CODE, () => {});
    const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: () => {} });
    const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
    const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;
    assert.deepEqual(await gpost({ action: "gcal_freshness", token: arad }), { ok: true, connected: false, last_sync: null, error: false });
    assert.match((await gpost({ action: "gcal_status", token: arad })).error, /רק מנהלים/);
    await pg.query(`insert into app_config (key, value) values ('gcal_last_sync', '2026-12-15T09:00:00Z'), ('gcal_error', 'פרטים פנימיים של התקלה') on conflict (key) do update set value = excluded.value`);
    const f = await gpost({ action: "gcal_freshness", token: arad });
    assert.deepEqual([f.last_sync, f.error], ["2026-12-15T09:00:00Z", true]);
    assert.ok(!JSON.stringify(f).includes("פרטים פנימיים"));
    assert.ok((await gpost({ action: "gcal_freshness", token: "bad" })).error);
    const page = readFileSync(new URL("../src/app/(staff)/calendar/page.tsx", import.meta.url), "utf8");
    assert.match(page, /<div className="gc-main">\s*<CalStaleBanner \/>/);
  });
  console.log(`\n✓ ${n} בדיקות פס סנכרון היומן`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
