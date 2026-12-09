/**
 * קישור פגישות ביומן לזוג (רק במערכת: אף פעם לא נכתב לגוגל). נתונים סינתטיים, Google מדומה, Postgres אמיתי (pglite).
 * - טלפון בכותרת / בתיאור שמוביל לליד אחד בדיוק = lead_id בסנכרון. טלפון של שני לידים = לא מקשרים.
 * - שם = רק הצעה, וגם זה רק כשכל המילים בשם הזוג בכותרת (שם פרטי לבד = כלום).
 * - cal_link (כל עובד): מקשר / מבטל, גם פריט מגוגל שנעול לעריכה; שורה בהיסטוריה של הליד.
 */
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { makeGcal } from "../supabase/functions/rever-gcal/gcal.ts";
import { linkByPhone, nameSuggestions, nameTokens, phoneIndex, phonesIn } from "../supabase/functions/_shared/meetingLink.ts";
import { meetingWhen, nextMeeting, lastPassedMeeting } from "../src/components/LeadMeetings.tsx";
import { makeGoogleMock } from "./gcal-mock";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NEWC = "newc@group.calendar.google.com";
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await ok("טלפונים בטקסט: 050-1234567, 0501234567, +972 50 123 4567, 03-1234567 (9 הספרות האחרונות); מספר קצר = לא", () => {
    assert.deepEqual(phonesIn("טל׳ 050-123-4567 או +972 52 765 4321"), ["501234567", "527654321"]);
    assert.deepEqual(phonesIn("משרד 03-1234567"), ["031234567"]);
    assert.deepEqual(phonesIn("חדר 12 בשעה 18:00, 2026"), []);
  });

  await ok("קישור לפי טלפון: רק לליד אחד בדיוק, רק פגישות (meeting / existing_client / new_client), רק בלי קישור קיים", () => {
    const idx = phoneIndex([
      { id: "L1", phone: "052-777-1234" },
      { id: "A", phone: "050-1112222" },
      { id: "B", phone: "0501112222" },
      { id: "D", phone: "054-0000000", deleted_at: "2026-01-01" },
    ]);
    assert.equal(linkByPhone({ title: "פגישה", description: "טלפון 0527771234", cat: "meeting" }, idx), "L1");
    assert.equal(linkByPhone({ title: "שיחה 050-111-2222", cat: "meeting" }, idx), null, "שני לידים עם אותו טלפון");
    assert.equal(linkByPhone({ title: "0527771234", cat: "supplier_client" }, idx), null, "לא פגישה עם זוג");
    assert.equal(linkByPhone({ title: "פגישה 0527771234", cat: "new_client" }, idx), "L1", "פגישה עם לקוח חדש");
    assert.equal(linkByPhone({ title: "0527771234", cat: "meeting", lead_id: "X" }, idx), null, "כבר מקושר");
    assert.equal(linkByPhone({ title: "054-0000000", cat: "existing_client" }, idx), null, "ליד שנמחק");
  });

  await ok("הצעה לפי שם: כל המילים בשם הזוג בכותרת (עם / בלי ו'); שם פרטי לבד = לא; יותר מ-3 התאמות = לא", () => {
    const leads = [{ id: "L1", name: "דנה ויובל" }, { id: "L2", name: "משפחת לוי" }, { id: "L3", name: "דנה" }, { id: "L4", name: "רון ושירן כהן" }];
    assert.deepEqual(nameTokens("דנה ויובל"), ["דנה", "יובל"]);
    assert.deepEqual(nameSuggestions({ title: "פגישת היכרות - דנה ויובל", cat: "meeting" }, leads).map((l) => l.id), ["L1"]);
    assert.deepEqual(nameSuggestions({ title: "פגישה עם יובל ודנה", cat: "existing_client" }, leads).map((l) => l.id), ["L1"]);
    assert.deepEqual(nameSuggestions({ title: "פגישה עם דנה", cat: "meeting" }, leads).map((l) => l.id), [], "שם פרטי לבד");
    assert.deepEqual(nameSuggestions({ title: "סיור עם משפחת לוי", cat: "meeting" }, leads).map((l) => l.id), ["L2"]);
    assert.deepEqual(nameSuggestions({ title: "רון ושירן", cat: "meeting" }, leads).map((l) => l.id), [], "חסרה מילה (כהן)");
    assert.deepEqual(nameSuggestions({ title: "פגישה - דנה ויובל", cat: "supplier_client" }, leads), [], "לא פגישה עם זוג");
    const many = Array.from({ length: 4 }, (_, i) => ({ id: "M" + i, name: "דנה ויובל" }));
    assert.deepEqual(nameSuggestions({ title: "דנה ויובל", cat: "meeting" }, many), []);
  });

  await ok("כרטיס הליד: הפגישה הבאה ('יום ג׳ 18:00' / 'מחר 18:00'), פגישה שעברה ב-14 הימים האחרונים", () => {
    const now = new Date("2026-12-08T11:20:00+02:00"); // שלישי
    assert.equal(meetingWhen("2026-12-08T18:00:00+02:00", now), "היום 18:00");
    assert.equal(meetingWhen("2026-12-09T18:00:00+02:00", now), "מחר 18:00");
    assert.equal(meetingWhen("2026-12-10T18:00:00+02:00", now), "יום ה׳ 18:00");
    assert.equal(meetingWhen("2026-12-22T18:00:00+02:00", now), "יום ג׳ 22.12 18:00");
    const items = [
      { id: "a", lead_id: "L1", kind: "meeting", title: "עבר", start: "2026-12-06T18:00:00+02:00", ends_at: "2026-12-06T19:00:00+02:00" },
      { id: "b", lead_id: "L1", kind: "meeting", title: "הבאה", start: "2026-12-10T18:00:00+02:00" },
      { id: "c", lead_id: "L2", kind: "meeting", title: "אחר", start: "2026-12-09T18:00:00+02:00" },
    ] as never[];
    assert.equal(nextMeeting({ id: "L1" }, items, now)?.id, "b");
    assert.equal(lastPassedMeeting({ id: "L1" }, items, now)?.id, "a");
    assert.equal(nextMeeting({ id: "L3" }, items, now), undefined);
  });

  // ── שרת: סנכרון + cal_link ──
  const pg = await freshPg();
  const G = makeGoogleMock();
  const errors: unknown[] = [];
  const api = makeHandler(pgSupabase(pg), CODE, (e) => errors.push(e));
  const gcal = makeGcal(pgSupabase(pg), CODE, { clientId: "cid", clientSecret: "csec", cronSecret: "c", siteUrl: "https://site.test", selfUrl: "https://p.test/functions/v1/rever-gcal", google: G.U, fetch: G.fetch, log: (e) => errors.push(e) });
  const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
  const gpost = async (body: object): Promise<R> => (await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal", { method: "POST", body: JSON.stringify(body) }))).json();
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  const sync = async (o: R = {}) => {
    for (let i = 0; i < 100; i++) {
      const r = (await gcal.sync("test", o)) as R;
      if (!r.busy) return r;
      await sleep(30);
    }
    throw new Error("sync busy");
  };
  const nonGet = () => G.log.filter((l) => l.method !== "GET");
  const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
  assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
  assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
  const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;
  const lead = (id: string, name: string, phone: string) => post({ action: "upsert", token: gal, table: "leads", row: { id, name, phone, status: "new", event_type: "חתונה", source: "אתר", created_at: "2026-11-01T00:00:00Z" } });
  for (const [id, name, phone] of [["L1", "דנה ויובל", "052-777-1234"], ["L2", "רון ושירן", "052-888-0000"], ["A", "אחד", "050-1112222"], ["B", "שניים", "050-1112222"]]) assert.ok((await lead(id, name, phone)).ok);

  await ok("סנכרון: טלפון בתיאור / בכותרת של ליד אחד = מקושר (גם בלי השם); טלפון של שני לידים / שם בלבד = לא; אפס כתיבות לגוגל", async () => {
    const url = new URL((await gpost({ action: "gcal_connect", token: gal })).url);
    await gcal.handle(new Request("https://p.test/functions/v1/rever-gcal/auth/callback?" + new URLSearchParams({ code: "good-code", state: url.searchParams.get("state")! }), { method: "GET" }));
    assert.ok((await gpost({ action: "gcal_options_save", token: gal, dry_run: false })).ok);
    const ev = (summary: string, description = "") => G.human.create(NEWC, { summary, description, start: { dateTime: day(3) + "T10:00:00Z" }, end: { dateTime: day(3) + "T11:00:00Z" } });
    ev("פגישת היכרות", "טל׳ 052-777-1234");
    ev("שיחה עם 0528880000");
    ev("שיחה 050-111-2222");
    ev("פגישה עם דנה ויובל");
    // היומן "פגישה עם לקוח חדש" = new_client: מקושר כבר בסנכרון הראשון
    const before = nonGet().length;
    const r = await sync({ full: true });
    assert.deepEqual(nonGet().slice(before), [], "נשלחה כתיבה לגוגל");
    assert.equal(r.linked, 2, JSON.stringify({ ...r, plan: undefined }));
    const by = Object.fromEntries((await q(`select title, lead_id from calendar_items where source = 'google'`)).map((x) => [x.title, x.lead_id]));
    assert.deepEqual(by, { "פגישת היכרות": "L1", "שיחה עם 0528880000": "L2", "שיחה 050-111-2222": null, "פגישה עם דנה ויובל": null });
    assert.equal((await q(`select count(*)::int c from activities where lead_id = 'L1' and text like '📅 פגישה מהיומן קושרה%'`))[0].c, 1);
    assert.equal((await sync({ full: true })).linked, 0, "ריצה נוספת: כלום");
    assert.equal((await q(`select lead_id from calendar_items where title = 'פגישת היכרות'`))[0].lead_id, "L1");
  });

  await ok("cal_link (כל עובד): מקשר פגישה מגוגל שנעולה לעריכה, שורה בהיסטוריה; ביטול; ליד שלא קיים = שגיאה", async () => {
    const [it] = await q(`select id, row_rev from calendar_items where title = 'פגישה עם דנה ויובל'`);
    assert.match(String((await post({ action: "upsert", token: arad, table: "calendar_items", row: { id: it.id, kind: "meeting", title: "x", start: new Date().toISOString(), cat: "meeting", lead_id: "L1" } })).error), /גוגל/);
    const r = await post({ action: "cal_link", token: arad, id: it.id, lead_id: "L1" });
    assert.ok(r.ok, JSON.stringify(r));
    const [after] = await q(`select lead_id, row_rev, title from calendar_items where id = $1`, [it.id]);
    assert.deepEqual([after.lead_id, after.title, Number(after.row_rev)], ["L1", "פגישה עם דנה ויובל", Number(it.row_rev) + 1]);
    assert.ok((await q(`select text from activities where lead_id = 'L1'`)).some((a) => a.text === "📅 פגישה קושרה: פגישה עם דנה ויובל"));
    assert.match(String((await post({ action: "cal_link", token: arad, id: it.id, lead_id: "nope" })).error), /לא נמצא/);
    assert.ok((await post({ action: "cal_link", token: arad, id: it.id, lead_id: "", prev: "L1" })).ok);
    assert.equal((await q(`select lead_id from calendar_items where id = $1`, [it.id]))[0].lead_id, null);
    // הסנכרון לא דורס קישור ידני
    assert.ok((await post({ action: "cal_link", token: arad, id: it.id, lead_id: "L1" })).ok);
    await sync({ full: true });
    assert.equal((await q(`select lead_id from calendar_items where id = $1`, [it.id]))[0].lead_id, "L1");
  });

  console.log(`כל ${n} בדיקות קישור הפגישות לזוג עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
