/**
 * משימות / פולואפ מהיומן → משימות צוות אוטומטית (rever-gcal/autoTasks.ts) מול Postgres (pglite). סינתטי, בלי גוגל.
 * כלל: קטגוריית משימות / פולואפ או "פולואפ" / "משימה" בכותרת או בשם הקטגוריה; רק מה שנוצר אחרי cal_autotask_since;
 * לא פגישות, לא ימי אירוע, לא "משימה: …", לא מה שבוצע, בלי כפילויות; כתיבה רק ל-tasks.
 */
import assert from "node:assert/strict";
import { runAutoTasks } from "../supabase/functions/rever-gcal/autoTasks.ts";
import { autoTaskCandidates } from "../supabase/functions/_shared/calTodos.ts";
import { MEETING_CATS, countMeetings } from "../supabase/functions/_shared/calCats.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));

(async () => {
  const T0 = Date.parse("2026-12-10T08:00:00Z");
  const I = (id: string, x: R) => ({ id, title: "x", start: "2026-12-11T08:00:00Z", created_at: new Date(T0 + 60000).toISOString(), ...x });

  await ok("כלל (טהור): משימות / פולואפ / מילה בכותרת או בשם הקטגוריה; לא פגישות, ימי אירוע, 'משימה: …', בוצע, מקושר, ישן", () => {
    const items = [
      I("t1", { cat: "tasks", title: "להתקשר לאולם" }),
      I("t2", { cat: "followup", kind: "followup", title: "דנה" }),
      I("t3", { cat: "custom1", title: "פולואפ: דנה ויובל" }),
      I("t4", { cat: "custom2", title: "לשלוח" }),
      I("m1", { cat: "new_client", title: "פולואפ פגישה" }),
      I("m2", { cat: "supplier_client", title: "משימה עם ספק" }),
      I("e1", { cat: "tasks", kind: "event", title: "אירוע" }),
      I("own", { cat: "tasks", title: "משימה: לשלוח חוזה" }),
      I("done", { cat: "tasks", title: "בוצע", done_at: "2026-12-10T09:00:00Z" }),
      I("linked", { cat: "tasks", title: "מקושר" }),
      I("old", { cat: "tasks", title: "ישן", created_at: new Date(T0 - 60000).toISOString() }),
      I("nocreated", { cat: "tasks", title: "בלי זמן", created_at: null }),
    ];
    const got = autoTaskCandidates(items, new Set(["linked"]), T0, (id) => (id === "custom2" ? "משימות משרד" : "")).map((x) => x.id);
    assert.deepEqual(got, ["t1", "t2", "t3", "t4"]);
    assert.deepEqual(MEETING_CATS, ["new_client", "existing_client", "supplier_client", "meeting"]);
    // "X פגישות": כל קטגוריית פגישה; לא משימות / פולואפ / ימי אירוע / "משימה: …"
    const c = countMeetings([{ cat: "new_client" }, { cat: "meeting", title: "פגישה במשרד" }, { cat: "supplier_client" }, { cat: "tasks" }, { cat: "followup" }, { cat: "event" }, { cat: "meeting", title: "משימה: לשלוח חוזה" }]);
    // אפיון ב1 (14.12): "פגישת לקוח & ספק" לא נספרת. 1 לקוח חדש + 1 "פגישה במשרד" (היומן "פגישה עם לקוח חדש") = 2
    assert.deepEqual([c.total, c.by.map((x) => x.id + ":" + x.n).join(",")], [2, "new_client:1,meeting:1"]);
    // יום עם פגישה אחת ו-8 משימות = "1 פגישות" (שורת הבדיקה של ב1)
    assert.equal(countMeetings([{ cat: "meeting", title: "פגישה במשרד קוראל & רבר הפקות" }, ...Array.from({ length: 8 }, (_, i) => ({ cat: "tasks", title: "משימה " + i }))]).total, 1);
  });

  const pg = await freshPg();
  const sb = pgSupabase(pg);
  const q = async (sql: string, p: unknown[] = []) => (await pg.query<R>(sql, p)).rows;
  let clock = new Date(T0);
  const cfg: Record<string, string> = {};
  const deps = {
    db: sb,
    all: async (t: string, c: string) => (((await sb.from(t).select(c)) as R).data ?? []) as R[],
    allIn: async (t: string, c: string, col: string, vals: string[]) => (((await sb.from(t).select(c).in(col, vals)) as R).data ?? []) as R[],
    setConfig: async (v: Record<string, string | null>) => void Object.assign(cfg, v),
    now: () => clock,
  };
  await q(`insert into members (id, name, role, active) values ('gal', 'גל', 'admin', true), ('liel', 'ליאל', 'team', true)`);
  const item = (id: string, x: R, created: string | null) => q(`insert into calendar_items (id, kind, title, start, cat, source, created_at) values ($1, $2, $3, '2026-12-12T08:00:00Z', $4, 'google', $5)`, [id, x.kind ?? "meeting", x.title, x.cat ?? null, created]);

  await ok("פעם ראשונה: נקבע cal_autotask_since = עכשיו, לא ממירים כלום (גם פריטים קיימים)", async () => {
    await item("old1", { cat: "tasks", title: "ישן מלפני" }, new Date(T0 - 86400000).toISOString());
    assert.equal(await runAutoTasks(deps, cfg), 0);
    assert.equal(cfg.cal_autotask_since, clock.toISOString());
    assert.equal((await q(`select count(*)::int c from tasks`))[0].c, 0);
  });

  await ok("אחרי: משימה / פולואפ חדשים → משימות צוות מקושרות (cal_item_id, תאריך, רמז לאחראי); פגישה / 'משימה:' / ישן — לא", async () => {
    clock = new Date(T0 + 3600000);
    await item("n1", { cat: "tasks", title: "לשלוח לליאל את החוזה" }, new Date(T0 + 60000).toISOString());
    await item("n2", { cat: "existing_client", title: "פולואפ סבב אולמות" }, new Date(T0 + 60000).toISOString());
    await item("n3", { cat: null, title: "פולואפ: זוג חדש" }, new Date(T0 + 60000).toISOString());
    await item("n4", { cat: "tasks", title: "משימה: כבר משימת צוות" }, new Date(T0 + 60000).toISOString());
    await item("n5", { cat: "tasks", kind: "event", title: "אירוע דנה" }, new Date(T0 + 60000).toISOString());
    assert.equal(await runAutoTasks(deps, cfg), 2);
    const t = await q(`select id, title, cal_item_id, assignee, due::text due, status, row_rev from tasks order by id`);
    assert.deepEqual(t.map((x) => [x.cal_item_id, x.title, x.status]), [["n1", "לשלוח לליאל את החוזה", "open"], ["n3", "פולואפ: זוג חדש", "open"]]);
    assert.deepEqual([t[0].assignee, t[0].due, t[0].row_rev], ["liel", "2026-12-12", 1]);
  });

  await ok("ריצה נוספת: בלי כפילויות; הנקודה התקדמה; משימה שנמחקה ידנית לא נוצרת שוב", async () => {
    assert.equal(await runAutoTasks(deps, cfg), 0);
    assert.equal((await q(`select count(*)::int c from tasks`))[0].c, 2);
    assert.equal(cfg.cal_autotask_since, new Date(T0 + 60000).toISOString());
    await q(`delete from tasks where cal_item_id = 'n3'`);
    assert.equal(await runAutoTasks(deps, cfg), 0);
    assert.equal((await q(`select count(*)::int c from tasks`))[0].c, 1);
    // פריט חדש אחרי הנקודה עדיין נקלט
    await item("n6", { cat: "tasks", title: "עוד משימה" }, new Date(T0 + 120000).toISOString());
    assert.equal(await runAutoTasks(deps, cfg), 1);
  });

  await ok("כותב רק ל-tasks: היומן לא השתנה", async () => {
    const items = await q(`select id, title, cat, done_at from calendar_items order by id`);
    assert.equal(items.length, 7);
    assert.ok(items.every((x) => !x.done_at));
  });
  console.log(`כל ${n} בדיקות ההמרה האוטומטית עברו`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
