/**
 * תבנית "משימות הזוג" (settings.client_task_template): ריק = כמו היום, תבנית חלה על אירוע חדש,
 * חבילה מוסיפה רק מה שחסר, ניקוי זהה ב-TS וב-Code.gs (גם דרך השרת מול Postgres, pglite), רק מנהל שומר,
 * והזוג מקבל את ההצעות מהתבנית רק כשהלשונית "משימות" פתוחה. נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import {
  CLIENT_TPL_LIMITS,
  DEFAULT_CLIENT_TASK_TEMPLATE,
  TASK_LIMITS,
  applyCoupleBundle,
  normTitle,
  parseClientTaskTemplate,
  sanitizeClientTaskTemplate,
  sanitizeTasks,
  starterTasks,
  suggestions,
  tplKindOf,
  type ClientTask,
} from "../src/lib/tasks";
import { clientView } from "../src/lib/portal";
import type { DB, EventPlan, Lead } from "../src/lib/types";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(CODE, ctx);
const gsSanitize = (raw: unknown) => (ctx.sanitizeClientTaskTemplate_ as (r: unknown) => string)(raw);

let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const shape = (ts: ClientTask[]) => ts.map(({ id: _id, ...rest }) => rest); // המזהה אקראי

const D = "2027-09-01";
const TPL = {
  wedding: {
    base: [
      { key: "w-a", title: "לבחור להקה לקבלת פנים", owner: "both", category: "day", section: "before", days: 90 },
      { key: "w-b", title: "תודה לספקים", owner: "a", category: "after", section: "after", days: -7 },
      { title: "בלי מפתח ובלי תאריך", category: "guests" },
    ],
    suggest: [{ key: "s-x", title: "הצעה מהתבנית", owner: "b", category: "money", section: "before", days: 5 }],
  },
};

const MESSY = {
  wedding: {
    base: [
      { key: "w-a", title: "  רווחים   כפולים <b>מודגש</b>\n", owner: "boss", category: "nope", section: "middle", days: 9999, evil: "x", __proto__: { y: 1 } },
      { key: "w-a", title: "מפתח כפול", days: "-1000" },
      { key: "BAD KEY", title: "x".repeat(500), days: "" },
      { title: "" },
      null,
      "string",
      { key: "w-c", title: "ימים לא מספר", days: "abc" },
    ],
    suggest: "not a list",
    extra: [1, 2, 3],
  },
  mitzva: [],
  generic: { base: Array.from({ length: 80 }, (_, i) => ({ title: "משימה " + i })), suggest: Array.from({ length: 40 }, (_, i) => ({ title: "הצעה " + i })) },
  other_kind: { base: [{ title: "לא אמור להישמר" }] },
};

(async () => {
  await ok("ריק / לא תקין = הרשימות שבקוד, בדיוק כמו היום (רשימה מוכנה + הצעות)", () => {
    for (const raw of [undefined, null, "", "   ", "not json", "[]", "{}", '{"x":1}', 5, [1, 2]]) {
      assert.equal(sanitizeClientTaskTemplate(raw), "", String(raw));
      assert.deepEqual(parseClientTaskTemplate(raw), DEFAULT_CLIENT_TASK_TEMPLATE);
      for (const et of ["חתונה", "בר מצווה", "בת מצווה", "יום הולדת", ""]) {
        assert.deepEqual(shape(starterTasks(et, D, raw)), shape(starterTasks(et, D)), et);
        assert.deepEqual(
          suggestions(et, [], [], 3, raw).map((s) => [s.key, s.title]),
          suggestions(et, [], []).map((s) => [s.key, s.title]),
        );
      }
    }
    // ולא השתנה מה שהיה: 11 לחתונה, 8 למצווה, 4 לאחר
    assert.deepEqual([starterTasks("חתונה").length, starterTasks("בת מצווה").length, starterTasks("כנס").length], [11, 8, 4]);
    assert.equal(starterTasks("חתונה", D)[0].title, "הכנת רשימת מוזמנים");
    assert.equal(sanitizeClientTaskTemplate(DEFAULT_CLIENT_TASK_TEMPLATE), JSON.stringify(DEFAULT_CLIENT_TASK_TEMPLATE), "ברירת המחדל עוברת את הניקוי כמו שהיא");
  });

  await ok("תבנית חלה על אירוע חדש: הרשימה המוכנה וההצעות מהתבנית; סוג שלא בתבנית נשאר מהקוד", () => {
    const raw = JSON.stringify(TPL);
    const w = starterTasks("חתונה", D, raw);
    assert.deepEqual(
      w.map((t) => [t.title, t.owner, t.category, t.section, t.start ?? null, t.order]),
      [
        ["לבחור להקה לקבלת פנים", "both", "day", "before", "2027-06-03", 0],
        ["תודה לספקים", "a", "after", "after", "2027-09-08", 1],
        ["בלי מפתח ובלי תאריך", "none", "guests", "before", null, 2],
      ],
    );
    assert.doesNotThrow(() => sanitizeTasks(w), "מה שנוצר עובר את הניקוי של שמירת המשימות");
    assert.deepEqual(suggestions("חתונה", w, [], 3, raw).map((s) => s.title), ["הצעה מהתבנית"]);
    assert.deepEqual(suggestions("חתונה", w, ["s-x"], 3, raw), [], "הצעה שנסגרה לא חוזרת");
    assert.deepEqual(shape(starterTasks("בר מצווה", D, raw)), shape(starterTasks("בר מצווה", D)), "מצווה לא בתבנית = מהקוד");
    // סוג עם רשימה ריקה במפורש = אין משימות (המנהל בחר)
    assert.deepEqual(starterTasks("כנס", D, { generic: { base: [], suggest: [] } }), []);
    assert.deepEqual([tplKindOf("חתונה"), tplKindOf("בת מצווה"), tplKindOf("ברית"), tplKindOf(undefined)], ["wedding", "mitzva", "generic", "generic"]);
  });

  await ok("ניקוי: רק שדות מותרים, אורך שם, טווח ימים, מפתח ייחודי, מגבלות כמות, סוגים לא מוכרים נזרקים", () => {
    const t = JSON.parse(sanitizeClientTaskTemplate(MESSY));
    assert.deepEqual(Object.keys(t), ["wedding", "generic"], "mitzva כמערך = לא תקין, other_kind לא מוכר");
    const [a, b, c, d] = t.wedding.base;
    assert.deepEqual(a, { key: "w-a", title: "רווחים כפולים  b מודגש /b".replace(/\s+/g, " "), owner: "none", category: "other", section: "before", days: CLIENT_TPL_LIMITS.daysMax });
    assert.equal(b.key, "wt2", "מפתח כפול מקבל מפתח חדש");
    assert.equal(b.days, CLIENT_TPL_LIMITS.daysMin);
    assert.equal(c.title.length, CLIENT_TPL_LIMITS.title);
    assert.equal("days" in c, false, "ריק = בלי תאריך");
    assert.equal(d.key, "w-c");
    assert.equal("days" in d, false);
    assert.equal(t.wedding.base.length, 4, "שם ריק / null / מחרוזת נזרקים");
    assert.deepEqual(t.wedding.suggest, []);
    for (const it of t.wedding.base) assert.deepEqual(Object.keys(it).filter((k) => k !== "days"), ["key", "title", "owner", "category", "section"]);
    assert.equal(t.generic.base.length, CLIENT_TPL_LIMITS.base);
    assert.equal(t.generic.suggest.length, CLIENT_TPL_LIMITS.suggest);
    assert.ok(!JSON.stringify(t).includes("<"), "בלי תגיות");
  });

  await ok("TS = Code.gs: אותה מחרוזת בדיוק לכל קלט", () => {
    for (const raw of [undefined, "", "x", "[]", TPL, JSON.stringify(TPL), MESSY, JSON.stringify(MESSY), DEFAULT_CLIENT_TASK_TEMPLATE, { generic: { base: [], suggest: [] } }])
      assert.equal(gsSanitize(raw), sanitizeClientTaskTemplate(raw));
  });

  await ok("applyCoupleBundle: מוסיף רק מה שחסר (שם מנורמל), בסוף הרשימה, בלי כפילויות בתוך החבילה, עד המגבלה; לא נוגע בקיים", () => {
    const existing = starterTasks("חתונה", D);
    existing[0].done = true;
    const plan = { client_tasks: JSON.stringify(existing) } as Pick<EventPlan, "client_tasks">;
    const r = applyCoupleBundle(plan, [
      { title: "  סידורי   ישיבה." }, // קיים ("סידורי ישיבה")
      { title: 'אישורי-הגעה מהמוזמנים' }, // קיים ("אישורי הגעה מהמוזמנים")
      { title: "הזמנת צלם מגנטים", category: "day", owner: "both", days: 20 },
      { title: "הזמנת צלם מגנטים!" }, // כפול בתוך החבילה
      { title: "" },
      { title: "שחרור בלונים", section: "after", days: -1 },
    ], D);
    assert.deepEqual(r.added.map((t) => t.title), ["הזמנת צלם מגנטים", "שחרור בלונים"]);
    assert.deepEqual(r.tasks.slice(0, existing.length), existing, "הקיים לא השתנה (כולל מה שבוצע)");
    assert.deepEqual(r.added.map((t) => t.order), [existing.length, existing.length + 1]);
    assert.equal(r.added[0].start, "2027-08-12");
    assert.equal(r.added[1].section, "after");
    assert.doesNotThrow(() => sanitizeTasks(r.tasks));
    // פעם שנייה = לא מוסיף כלום
    assert.equal(applyCoupleBundle({ client_tasks: JSON.stringify(r.tasks) }, [{ title: "הזמנת צלם מגנטים" }], D).added.length, 0);
    // תוכנית ריקה / חסרה
    assert.equal(applyCoupleBundle(null, [{ title: "א" }]).tasks.length, 1);
    // מגבלת 100
    const many = Array.from({ length: TASK_LIMITS.count - 1 }, (_, i) => ({ title: "קיימת " + i }));
    const full = applyCoupleBundle(null, many).tasks;
    assert.equal(applyCoupleBundle({ client_tasks: JSON.stringify(full) }, [{ title: "חדשה 1" }, { title: "חדשה 2" }]).tasks.length, TASK_LIMITS.count);
    assert.equal(normTitle("  אישורי־הגעה  ״מהמוזמנים״ "), normTitle("אישורי הגעה מהמוזמנים"));
  });

  await ok("ב23 (14.12): ההצעות מהתבנית לא נשלחות לזוג (רק משימות הגאנט 'ע\"י הזוג'), זהה ב-portal.ts וב-Code.gs", () => {
    const lead = { id: "e", name: "זוג בדיקה", status: "won", event_type: "חתונה", phone: "0", source: "x", created_at: "x" } as Lead;
    const view = (sections: object, tpl?: string) => {
      const plan = { id: "e", portal_sections: JSON.stringify(sections), client_tasks: "[]" } as EventPlan;
      const settings = [{ id: "main", business_name: "רבר", ...(tpl !== undefined ? { client_task_template: tpl } : {}) }];
      const a = JSON.parse(JSON.stringify(clientView({ lead, plan, db: { payments: [], docs: [], settings, members: [] } as unknown as DB })));
      const b = JSON.parse(JSON.stringify((ctx.clientView_ as (...x: unknown[]) => unknown)(lead, plan, [], [], settings, [], [])));
      assert.deepEqual(a.tasks, b.tasks);
      return a;
    };
    const raw = sanitizeClientTaskTemplate(TPL);
    assert.deepEqual(view({ tasks: true }, raw).tasks, { gantt: [] }, "בלי הצעות שהמערכת המציאה");
    assert.equal(view({ tasks: false }, raw).tasks, undefined, "לשונית סגורה = כלום");
    assert.equal("suggest" in view({ tasks: true }).tasks, false, "בלי תבנית: כמו היום");
    assert.equal("suggest" in view({ tasks: true }, JSON.stringify({ mitzva: { base: [], suggest: [] } })).tasks, false, "סוג אחר בתבנית: חתונה מהקוד");
    assert.ok(!JSON.stringify(view({ tasks: true }, raw)).includes("client_task_template"), "התבנית עצמה לא נשלחת לזוג");
  });

  await ok("שרת (Code.gs ב-Edge מול Postgres): מנהל שומר ערך מנוקה; עובד לא יכול; שמירת הגדרות אחרת לא מוחקת את התבנית", async () => {
    const pg = await freshPg();
    const handle = makeHandler(pgSupabase(pg), CODE, (e) => console.error("api:", String(e)), { syncOverlapMs: 0 });
    const post = async (body: object): Promise<R> => (await handle(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const q = async (sql: string) => (await pg.query<R>(sql)).rows;
    const st = async () => (await q("select * from settings where id = 'main'"))[0];
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token as string;
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
    const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token as string;

    let s0 = await st();
    let r = await post({ action: "upsert", token: gal, table: "settings", row: { ...s0, client_task_template: JSON.stringify(MESSY) }, base: s0 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal((await st()).client_task_template, sanitizeClientTaskTemplate(MESSY), "נשמר בדיוק מה ש-TS מנקה");

    s0 = await st();
    r = await post({ action: "upsert", token: arad, table: "settings", row: { ...s0, client_task_template: JSON.stringify(TPL) }, base: s0 });
    assert.match(String(r.error), /רק מנהלים/);
    assert.equal((await st()).client_task_template, sanitizeClientTaskTemplate(MESSY), "עובד לא שינה");

    s0 = await st();
    const { client_task_template: _c, ...rest } = s0;
    r = await post({ action: "upsert", token: gal, table: "settings", row: { ...rest, business_name: "רבר הפקות בדיקה" }, base: s0 });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal((await st()).client_task_template, sanitizeClientTaskTemplate(MESSY), "שמירה בלי השדה שומרת את הקיים");

    s0 = await st();
    r = await post({ action: "upsert", token: gal, table: "settings", row: { ...s0, client_task_template: "" }, base: s0 });
    assert.ok(r.ok);
    assert.ok(!(await st()).client_task_template, "ריק = חזרה לרשימות שבקוד");
  });

  console.log(`\n${n} בדיקות תבנית משימות הזוג עברו ✓`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
