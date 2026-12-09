/**
 * 🤖 חוקים אוטומטיים בשרת (rever-gcal/rules.ts) מול Postgres (pglite): הרשאות, תצוגה מקדימה לא כותבת, live כותב + "🤖 חוק", cron,
 * פעם בשעה, פעם אחת לליד, תקרות, ליד שנסגר לא נוגעים, ביטול ריצה מדויק (וליד שהשתנה מאז — מדלגים). בלי גוגל. סינתטי
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { RULE_TEMPLATES } from "../supabase/functions/_shared/leadRules.ts";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown>) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const pg = await freshPg();
  const G = makeGoogleMock();
  let clock = new Date("2026-12-09T10:00:00Z");
  const api = makeHandler(pgSupabase(pg), CODE, () => {});
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, now: () => clock, log: (e) => process.env.DBG && console.error("LOG", e) });
  const post = async (body: object) => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const cron = async () => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/cron", { method: "POST", headers: { "x-cron-secret": "c" } }))).json();
  const db = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const one = async (sql: string, p: unknown[] = []) => (await db(sql, p))[0];
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  for (const [id, name, extra] of [["liel", "ליאל", { can_rules: true }], ["arad", "ארד", {}], ["dana", "דנה", {}]] as const) {
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id, name, role: "team", active: true, ...extra } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: id, pin: "333333" })).ok);
  }
  const liel = (await post({ action: "login", staff_id: "liel", pin: "333333" })).token as string;
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const D = 86400000;
  const ago = (d: number) => new Date(+clock - d * D).toISOString();
  // 30 לידים "פולו אפ" שלא דיברו איתם 20 יום, 2 שנסגרו, 1 חשוב (⭐), 1 חדש בלי מטפל
  const lead = (id: string, x: R) => db(`insert into leads (id, name, phone, status, event_type, source, created_at, inquiry_at, handling_status, last_contact, assigned_to, row_rev) values ($1,$2,'050',$3,'חתונה','פייסבוק',$4,$5,$6,$7,$8,1)`, [id, x.name ?? id, x.status ?? "talk", ago(60), ago(60).slice(0, 10), x.h ?? null, x.lc ?? null, x.owner ?? null]);
  for (let i = 0; i < 30; i++) await lead("fu" + i, { h: "פולו אפ", lc: ago(20), owner: "arad" });
  await lead("won1", { status: "won", h: "אירוע נסגר", lc: ago(40) });
  await lead("star", { h: "לא זמין", lc: ago(2) });
  await lead("new1", { status: "new" });
  const tplB = RULE_TEMPLATES[1];
  const draft = { name: "פולואפ ישן", when: tplB.when, then: tplB.then, every: "5m" };

  await ok("הרשאות: עובד בלי 'חוקים אוטומטיים' לא רואה ולא שומר; ליאל (can_rules) ומנהל כן; ארכיון רק עם הרשאת מחיקה", async () => {
    assert.match((await gpost({ action: "rules_list", token: arad })).error, /אין הרשאה/);
    assert.match((await gpost({ action: "rules_save", token: arad, rule: draft })).error, /אין הרשאה/);
    assert.ok((await gpost({ action: "rules_list", token: liel })).ok);
    const bad = await gpost({ action: "rules_save", token: liel, rule: { ...draft, then: [{ k: "archive" }] } });
    assert.match(bad.error, /ארכיון/);
    assert.match((await gpost({ action: "rules_save", token: liel, rule: { ...draft, then: [{ k: "handling", value: "אירוע נסגר" }] } })).error, /סגירת אירוע/);
  });

  let ruleId = "";
  await ok("חוק חדש נשמר ב'תצוגה מקדימה': cron לא כותב כלום", async () => {
    const r = await gpost({ action: "rules_save", token: liel, rule: draft });
    assert.ok(r.ok && !r.run, JSON.stringify(r));
    ruleId = r.id;
    const list = await gpost({ action: "rules_list", token: liel });
    assert.deepEqual([list.rules.length, list.rules[0].mode, list.rules[0].name], [1, "preview", "פולואפ ישן"]);
    await cron();
    assert.equal((await one(`select count(*)::int c from leads where handling_status = 'לא רלוונטי'`)).c, 0);
    assert.equal((await one(`select count(*)::int c from rule_runs`)).c, 0);
  });

  await ok("מעבר ל-live = ריצה ראשונה מיד: 30 לידים → לא רלוונטי · לא חזרו, '🤖 חוק: <שם>' לכל ליד; ⭐ / נסגר לא נוגעים", async () => {
    const r = await gpost({ action: "rules_save", token: liel, rule: { ...draft, id: ruleId, mode: "live" } });
    assert.equal(r.run.results[0].count, 30, JSON.stringify(r));
    const lost = await db(`select id, handling_status, status, lost_reason, row_rev, updated_by from leads where handling_status = 'לא רלוונטי' order by id`);
    assert.equal(lost.length, 30);
    assert.deepEqual([lost[0].status, lost[0].lost_reason, Number(lost[0].row_rev), lost[0].updated_by], ["lost", "לא חזרו", 2, "🤖 חוק"]);
    assert.equal((await one(`select handling_status h from leads where id = 'won1'`)).h, "אירוע נסגר");
    assert.equal((await one(`select handling_status h from leads where id = 'star'`)).h, "לא זמין");
    assert.equal((await one(`select count(*)::int c from activities where text = '🤖 חוק: פולואפ ישן'`)).c, 30);
    const run = await one(`select * from rule_runs`);
    assert.deepEqual([run.count, run.trigger, run.by], [30, "enable", "ליאל"]);
  });

  await ok("פעם אחת לליד: cron נוסף לא כותב שוב; ליד שחזר לפולו אפ (ידני) לא נתפס שוב מאותו חוק", async () => {
    await db(`update leads set handling_status = 'פולו אפ', status = 'talk', row_rev = row_rev + 1 where id = 'fu0'`);
    const c = await cron();
    assert.notEqual(c.rules, "error");
    assert.equal((await one(`select count(*)::int c from rule_runs`)).c, 1);
    assert.equal((await one(`select handling_status h from leads where id = 'fu0'`)).h, "פולו אפ");
  });

  await ok("ביטול ריצה: הכל חוזר בדיוק (מצב טיפול, שלב, סיבה), '↺ בוטל'; ליד ששונה מאז (fu0) — מדלגים; הלידים יוצאים מ'done'", async () => {
    const run = await one(`select id from rule_runs`);
    const r = await gpost({ action: "rules_undo", token: liel, run_id: run.id });
    assert.deepEqual([r.restored, r.skipped], [29, 1], JSON.stringify(r));
    const back = await db(`select handling_status h, status, lost_reason from leads where id like 'fu%' and id <> 'fu0'`);
    assert.ok(back.every((l) => l.h === "פולו אפ" && l.status === "talk" && l.lost_reason === null), JSON.stringify(back[0]));
    assert.equal((await one(`select count(*)::int c from activities where text = '↺ בוטל: חוק "פולואפ ישן"'`)).c, 29);
    assert.ok((await one(`select undone_at from rule_runs`)).undone_at);
    assert.match((await gpost({ action: "rules_undo", token: liel, run_id: run.id })).error, /כבר בוטלה/);
    const done = JSON.parse((await one(`select done from lead_rules`)).done);
    assert.deepEqual(done, ["fu0"]);
  });

  await ok("פעם בשעה: אחרי ביטול, חוק 'hour' לא רץ שוב לפני שעה; אחרי שעה — רץ (29 שוב)", async () => {
    await gpost({ action: "rules_save", token: liel, rule: { ...draft, id: ruleId, mode: "live", every: "hour" } });
    await cron();
    assert.equal((await one(`select count(*)::int c from rule_runs`)).c, 1);
    clock = new Date(+clock + 61 * 60000);
    await cron();
    const runs = await db(`select count from rule_runs order by at desc`);
    assert.deepEqual(runs.map((x) => x.count), [29, 30]);
  });

  await ok("תקרה: 300 לחוק בריצה (matched, capped), השאר בריצה הבאה; תקציב יומי נשמר", async () => {
    for (let i = 0; i < 320; i++) await lead("bulk" + i, { status: "new" });
    const r = await gpost({ action: "rules_save", token: gal, rule: { name: "שיוך", when: [{ k: "stage", in: ["new"] }, { k: "unassigned" }], then: [{ k: "assign", to: "rr" }, { k: "followup", days: 1 }], mode: "live" } });
    const res = r.run.results[0];
    assert.deepEqual([res.count, res.matched, res.capped], [300, 321, true], JSON.stringify(res));
    const owners = await db(`select assigned_to a, count(*)::int c from leads where id like 'bulk%' and assigned_to is not null group by 1 order by 1`);
    assert.deepEqual(owners.map((o) => o.a), ["arad", "dana", "liel"], "בתורות: עובדים פעילים, בלי המנהל");
    const fu = await one(`select next_followup f from leads where id = 'bulk0'`);
    assert.equal(new Date(fu.f).toISOString(), "2026-12-10T08:00:00.000Z", "מחר 10:00 שעון ישראל");
    await gpost({ action: "rules_run", token: gal, id: r.id });
    assert.equal((await one(`select count(*)::int c from leads where (id like 'bulk%' or id = 'new1') and assigned_to is null`)).c, 0);
    const list = await gpost({ action: "rules_list", token: gal });
    assert.ok(list.today >= 300 + 21, String(list.today));
  });

  await ok("מחיקת חוק; קריאה בלבד מגוגל (אפס בקשות לגוגל בכלל מהחוקים)", async () => {
    const before = G.log.length;
    const list = await gpost({ action: "rules_list", token: gal });
    for (const r of list.rules) assert.ok((await gpost({ action: "rules_delete", token: gal, id: r.id })).ok);
    assert.equal((await gpost({ action: "rules_list", token: gal })).rules.length, 0);
    assert.equal(G.log.length, before);
  });
  console.log(`כל ${n} בדיקות החוקים בשרת עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
