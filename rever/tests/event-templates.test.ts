/**
 * "📋 תבניות לכל אירוע": תבנית צ'קליסט, תבנית משימות הזוג ומקבצים. נתונים סינתטיים בלבד.
 * - ריק = בדיוק כמו היום (פריטים, סדר, מוכנות)
 * - תבנית: שמות / הסתרה / סדר; מוכנות בלי פריט מוסתר; TS = Code.gs (ניקוי ומוכנות)
 * - אירוע חדש: הפריטים הנוספים + "ברירת מחדל" לכל סוג; משימות הזוג מהתבנית (בלעדיה: הרשימה המוכנה)
 * - מקבץ מוסיף רק מה שחסר; אירוע קיים לא משתנה לבד
 * - שרת: רק מנהל שומר; ניקוי, רשימה סגורה, אורך וכמות
 */
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHECKS, checkItems, checkOps, planView, readiness, setCheckTemplate } from "../src/lib/events";
import {
  missingChecks,
  missingTeamTasks,
  parseCheckTemplate,
  sanitizeBundles,
  sanitizeCheckTemplate,
  TPL_LIMITS,
} from "../src/lib/eventTemplates";
import { templatePlan } from "../src/components/EventTemplates";
import { applyCoupleBundle } from "../src/lib/tasks";
import { createRuntime } from "../supabase/functions/rever-api/runtime.ts";
import { deps } from "../supabase/functions/rever-api/deps.ts";
import { makeHandler } from "../supabase/functions/rever-api/handler.ts";
import { freshPg } from "./pg";
import { pgSupabase } from "./pg-supabase";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
let n = 0;
const ok = async (name: string, fn: () => Promise<unknown> | unknown) => (await fn(), console.log(`✓ ${++n}. ${name}`));
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const rt = createRuntime(CODE, deps);
const gs = (fn: string, ...args: unknown[]) => rt.invoke({ tables: rt.normalize({}), config: {} } as never, fn, args).result;
const LEAD = { id: "L1", name: "זוג", event_type: "חתונה", event_date: "2027-06-01", status: "won" } as never;
const TPL = JSON.stringify({ items: [{ id: "venue", label: "תיאום מול המקום" }, { id: "contract" }, { id: "invoice", hidden: true }, { id: "t_gen", label: "הזמנת גנרטור" }, { id: "t_thx", label: "מכתב תודה", section: "after" }] });

(async () => {
  await ok("ריק = בדיוק כמו היום: אותם פריטים, אותו סדר, אותה מוכנות; תבנית 'טריוויאלית' נשמרת כריק", () => {
    const v = planView({ id: "x", checklist: JSON.stringify({ contract: true }), extra_checks: JSON.stringify(["c_1"]), check_meta: JSON.stringify({ items: { "x:c_1": { label: "שלי" } } }) });
    setCheckTemplate("");
    const before = checkItems(v), r0 = readiness(v);
    assert.deepEqual(before.map((i) => i.id), [...CHECKS.map((c) => c.id), "x:c_1"]);
    assert.equal(sanitizeCheckTemplate({ items: CHECKS.map((c) => ({ id: c.id })) }), "");
    assert.equal(sanitizeCheckTemplate(""), "");
    setCheckTemplate(sanitizeCheckTemplate({ items: CHECKS.map((c) => ({ id: c.id })) }));
    assert.deepEqual(checkItems(v), before);
    assert.deepEqual(readiness(v), r0);
    setCheckTemplate("");
  });

  await ok("תבנית: שם אחר, הסתרה (לא מוצג ולא נספר), סדר; שם לאירוע (check_meta) עדיין גובר; פריט נוסף מקבל את השם מהתבנית", () => {
    setCheckTemplate(TPL);
    const v = planView({ id: "x", checklist: JSON.stringify({ venue: true }), extra_checks: JSON.stringify(["t_gen"]), check_meta: JSON.stringify({ items: { contract: { label: "החוזה של האירוע" } } }) });
    const it = checkItems(v);
    assert.equal(it[0].id, "venue");
    assert.equal(it[0].label, "תיאום מול המקום");
    assert.equal(it[1].label, "החוזה של האירוע", "שם לאירוע גובר");
    assert.ok(!it.some((i) => i.id === "invoice"), "מוסתר");
    assert.equal(it.find((i) => i.id === "x:t_gen")?.label, "הזמנת גנרטור");
    assert.equal(readiness(v).total, CHECKS.length - 1 + 1);
    setCheckTemplate("");
  });

  await ok("TS = Code.gs: ניקוי של שלוש ההגדרות (קלט מלוכלך) ומוכנות עם פריט מוסתר", () => {
    const dirty = [
      { items: [{ id: "contract", label: "<b>חוזה</b>\n" }, { id: "nope", label: "x" }, { id: "t_ok", label: "  נוסף  ", section: "after" }, { id: "t_ok", label: "כפול" }, { id: "t_BAD!", label: "y" }, { id: "invoice", hidden: true }, { id: "t_nolabel" }] },
      "not json",
      { items: Array.from({ length: 80 }, (_, i) => ({ id: "t_" + i, label: "x".repeat(300) })) },
    ];
    for (const d of dirty) assert.equal(gs("sanitizeCheckTemplate_", typeof d === "string" ? d : JSON.stringify(d)), sanitizeCheckTemplate(typeof d === "string" ? d : JSON.stringify(d)));
    // מקבץ זוג: פריטים כמו בתבנית של dev1 (אותו ניקוי בשני המימושים)
    const coupleB = [[{ id: "b_c1", name: "זוג", kind: "couple", items: [{ title: "<script>x</script>", owner: "a", category: "guests", days: "30" }, { title: "" }, { title: "y", owner: "zz", category: "nope", days: 9999, section: "after", key: "BAD KEY" }, "טקסט בלבד"] }]];
    for (const d of coupleB) assert.equal(gs("sanitizeBundles_", JSON.stringify(d)), sanitizeBundles(JSON.stringify(d)));
    assert.deepEqual(Object.keys(JSON.parse(sanitizeBundles(JSON.stringify(coupleB[0])))[0].items[0]).sort(), ["category", "days", "key", "owner", "section", "title"]);
    const bundles = [[{ id: "b_1", name: "א", kind: "check", default: true, items: ["x", "x", " y ", ""] }, { id: "b_2", name: "ב", kind: "check", default: true, items: ["z"] }, { id: "b_3", name: "ג", kind: "evil", items: ["z"] }, { id: "bad", name: "ד", kind: "team", items: ["z"] }, { id: "b_4", name: "", kind: "team", items: ["z"] }, { id: "b_5", name: "ה", kind: "couple", items: [] }]];
    for (const d of bundles) assert.equal(gs("sanitizeBundles_", JSON.stringify(d)), sanitizeBundles(JSON.stringify(d)));
    const b = JSON.parse(sanitizeBundles(JSON.stringify(bundles[0])));
    assert.deepEqual(b.map((x: R) => [x.id, !!x.default, x.items]), [["b_1", true, ["x", "y"]], ["b_2", false, ["z"]]], "ברירת מחדל אחת לסוג");
    assert.equal(JSON.parse(sanitizeCheckTemplate(JSON.stringify(dirty[2]))).items.length, TPL_LIMITS.checkItems);
    // מוכנות: אותו מספר בשני המימושים, עם / בלי פריט מוסתר
    const plan = { id: "x", checklist: JSON.stringify({ contract: true, venue: true }), extra_checks: JSON.stringify(["t_gen"]), check_meta: "{}" };
    for (const tpl of ["", TPL]) {
      setCheckTemplate(tpl);
      const ts = readiness(planView(plan as never));
      const g = gs("readiness_", null, rt.normalize({ event_plans: [plan] } as never).event_plans[0], 18, tpl) as R;
      assert.equal(g.pct, ts.pct, `pct (${tpl ? "עם" : "בלי"} תבנית)`);
    }
    setCheckTemplate("");
  });

  const bundles = JSON.stringify([
    { id: "b_c", name: "חוץ", kind: "check", default: true, items: ["הזמנת גנרטור", "שירותים ניידים"] },
    { id: "b_cp", name: "זוג", kind: "couple", default: true, items: [{ title: "לבחור שיר לכניסה", owner: "both", category: "day" }] },
    { id: "b_t", name: "צוות", kind: "team", default: true, items: ["לבדוק חשמל", "לתאם הסעות"] },
  ]);
  await ok("אירוע חדש: הפריטים הנוספים מהתבנית + 'ברירת מחדל' (צ'קליסט / זוג / צוות), בלי כפילות; משימות הזוג מהתבנית או הרשימה המוכנה", () => {
    const v = planView({ id: "L1" });
    const p = templatePlan({ check_template: TPL, task_bundles: bundles }, LEAD, v, [], { couple: true, starter: true });
    assert.deepEqual(p.checks.map((c) => c.label), ["הזמנת גנרטור", "מכתב תודה", "שירותים ניידים"], "גנרטור מהתבנית, לא שוב מהמקבץ");
    assert.equal(p.checks.find((c) => c.label === "מכתב תודה")?.section, "after");
    assert.deepEqual(p.team, ["לבדוק חשמל", "לתאם הסעות"]);
    assert.ok(p.couple.tasks.length > 5 && p.couple.added.includes("לבחור שיר לכניסה"), "הרשימה המוכנה + המקבץ");
    // משימות הזוג פעם אחת, מהתבנית של dev1 (לפי סוג האירוע), ואז המקבץ: בלי כפילות
    const withTpl = templatePlan({ client_task_template: JSON.stringify({ wedding: { base: [{ title: "לבחור צלם", days: 200 }, { title: "לבחור שיר לכניסה" }], suggest: [] } }), task_bundles: bundles }, LEAD, v, [], { couple: true, starter: true });
    assert.deepEqual(withTpl.couple.tasks.map((t) => t.title), ["לבחור צלם", "לבחור שיר לכניסה"]);
    assert.deepEqual(withTpl.couple.added, ["לבחור צלם", "לבחור שיר לכניסה"]);
    // יש כבר משימות: לא טוענים שוב את התבנית, רק מה שחסר מהמקבץ
    const v3 = planView({ id: "L1", client_tasks: JSON.stringify(withTpl.couple.tasks) } as never);
    assert.deepEqual(templatePlan({ task_bundles: bundles }, LEAD, v3, [], { couple: true, starter: true }).couple.added, []);
    // אחרי ההחלה: הפריטים נשמרים עם מזהה התבנית
    const patch = checkOps.addMany(v, p.checks);
    const v2 = planView({ id: "L1", ...patch } as never);
    setCheckTemplate(TPL);
    assert.deepEqual(checkItems(v2).filter((i) => !i.builtin).map((i) => i.label), ["הזמנת גנרטור", "מכתב תודה", "שירותים ניידים"]);
    assert.ok(v2.extra.includes("t_gen") && v2.extra.includes("t_thx"));
    // שוב: כלום לא חסר
    const again = templatePlan({ check_template: TPL, task_bundles: bundles }, LEAD, v2, [{ title: "לבדוק חשמל", lead_id: "L1" }, { title: "לתאם הסעות", lead_id: "L1" }], { couple: false, starter: false });
    assert.deepEqual([again.checks, again.team], [[], []]);
    setCheckTemplate("");
  });

  await ok("מקבץ מוסיף רק מה שחסר (לפי שם, בלי הבדל רווחים / אותיות); אירוע קיים לא משתנה לבד", () => {
    const existing = [{ id: "contract", label: "חוזה נחתם" }, { id: "x:c_1", label: "הזמנת  גנרטור" }];
    assert.deepEqual(missingChecks(existing, ["c_1"], [{ label: "הזמנת גנרטור" }, { label: "חוזה נחתם" }, { label: "שירותים" }, { label: "שירותים" }]).map((x) => x.label), ["שירותים"]);
    const base = applyCoupleBundle({ client_tasks: "[]" }, [{ title: "לבחור שיר" }]).tasks;
    const r = applyCoupleBundle({ client_tasks: JSON.stringify(base) }, [{ title: "לבחור  שיר" }, { title: "חדש" }]);
    assert.deepEqual([r.added.map((t) => t.title), r.tasks.length], [["חדש"], 2]);
    assert.deepEqual(missingTeamTasks([{ title: "לבדוק חשמל", lead_id: "L1" }, { title: "אחר", lead_id: "L2" }], "L1", ["לבדוק חשמל", "אחר"]), ["אחר"]);
    // אירוע קיים: תבנית חדשה לא מוסיפה לו פריטים (רק תצוגת השמות / הסתרה של הקבועים)
    const plan = { id: "old", extra_checks: JSON.stringify(["c_1"]), checklist: "{}", check_meta: JSON.stringify({ items: { "x:c_1": { label: "ישן" } } }) };
    setCheckTemplate(TPL);
    const v = planView(plan as never);
    assert.deepEqual(v.extra, ["c_1"]);
    assert.ok(!checkItems(v).some((i) => i.id === "x:t_gen"));
    setCheckTemplate("");
  });

  await ok("שרת: רק מנהל שומר את התבניות; ניקוי בשמירה; שמירה חלקית לא מוחקת; עובד שאינו מנהל נחסם", async () => {
    const pg = await freshPg();
    const api = makeHandler(pgSupabase(pg), CODE, () => {});
    const post = async (body: object): Promise<R> => (await api(new Request("https://x/f", { method: "POST", body: JSON.stringify(body) }))).json();
    const gal = (await post({ action: "setup_first", name: "גל", pin: "111111" })).token;
    assert.ok((await post({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true, can_templates: true, can_prices: true } })).ok);
    assert.ok((await post({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" })).ok);
    const arad = (await post({ action: "login", staff_id: "arad", pin: "333333" })).token;
    const s0 = (await post({ action: "load", token: gal })).db.settings[0];
    const r = await post({ action: "upsert", token: gal, table: "settings", row: { ...s0, check_template: JSON.stringify({ items: [{ id: "t_a", label: "<img>שלום" }, { id: "zz", label: "x" }] }), task_bundles: bundles }, base: s0 });
    assert.ok(r.ok, JSON.stringify(r));
    const s1 = (await post({ action: "load", token: gal })).db.settings[0];
    assert.equal(s1.check_template, JSON.stringify({ items: [{ id: "t_a", label: "img שלום" }] }));
    assert.equal(JSON.parse(s1.task_bundles).length, 3);
    // שמירה חלקית של הגדרות (שדה אחר): התבניות נשארות
    const part = await post({ action: "upsert", token: gal, table: "settings", row: (({ check_template: _a, task_bundles: _b, client_task_template: _c, ...rest }) => ({ ...rest, business_name: "רבר" }))(s1), base: s1 });
    assert.ok(part.ok, JSON.stringify(part));
    const s2 = (await post({ action: "load", token: gal })).db.settings[0];
    assert.deepEqual([s2.check_template, s2.task_bundles], [s1.check_template, s1.task_bundles]);
    // עובד (גם עם הרשאת תבניות הודעה): נחסם
    assert.match((await post({ action: "upsert", token: arad, table: "settings", row: { ...s2, task_bundles: "[]" }, base: s2 })).error, /רק מנהלים/);
    assert.equal((await post({ action: "load", token: gal })).db.settings[0].task_bundles, s2.task_bundles);
    // העובד רואה את התבניות (כדי להוסיף מקבץ לאירוע)
    assert.ok((await post({ action: "load", token: arad })).db.settings[0].task_bundles);
  });

  await ok("מקור אחד: מזהי הפריטים הקבועים זהים ב-TS וב-Code.gs", () => {
    const ids = CODE.match(/var CHECK_IDS = (\[[^\]]+\])/)?.[1];
    assert.deepEqual(JSON.parse(String(ids)), CHECKS.map((c) => c.id));
    assert.deepEqual(parseCheckTemplate(TPL).items.length, 5);
  });

  console.log(`\n${n} בדיקות תבניות לכל אירוע עברו ✓`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
