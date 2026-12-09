// 🤖 חוקים אוטומטיים: המנוע הטהור (evaluate) — כל תנאי וכל פעולה, תקרות, ליד שנסגר לא נוגעים, פעם אחת לליד, ביטול מדויק. סינתטי
import assert from "node:assert/strict";
import { DAILY_CAP, RULE_TEMPLATES, evaluate, israel10, matches, ruleSentence, statusSetAt, undoPlan, validateRule, type Cond, type RLead, type Rule } from "../supabase/functions/_shared/leadRules.ts";
import { watchSetAt } from "../supabase/functions/_shared/leadWatch.ts";

const NOW = new Date("2026-12-09T10:00:00Z");
const D = 86400000;
const ago = (n: number) => new Date(+NOW - n * D).toISOString();
const L = (id: string, x: Partial<RLead> = {}): RLead => ({ id, name: id, status: "talk", created_at: ago(200), inquiry_at: ago(200).slice(0, 10), ...x });
const M = [
  { id: "m1", name: "גל", role: "admin", active: true },
  { id: "m2", name: "ליאל", role: "staff", active: true },
  { id: "m3", name: "דנה", role: "staff", active: true },
  { id: "m4", name: "יוסי", role: "staff", active: false },
];
const R = (when: Cond[], then: Rule["then"], x: Partial<Rule> = {}): Rule => ({ id: "r1", name: "חוק", enabled: true, mode: "live", when, then, ...x });
const X = (acts = [] as { lead_id: string; kind: string; text: string; at: string }[]) => ({ now: +NOW, setAt: statusSetAt(acts), watchAt: watchSetAt(acts) });
const yes = (c: Cond, l: RLead, acts?: Parameters<typeof X>[0]) => matches(c, l, X(acts));
let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));

ok("תנאים: מצב טיפול (רווח כפול / ריק), שלב, ימים מהפניה (גם 'נוצר'), מקור, מטפל / בלי מטפל, לא בארכיון", () => {
  assert.equal(yes({ k: "handling", in: ["פולו אפ"] }, L("a", { handling_status: "פולו  אפ" })), true);
  assert.equal(yes({ k: "handling", in: ["פולו אפ"] }, L("a", { handling_status: "לא זמין" })), false);
  assert.equal(yes({ k: "handling", in: [""] }, L("a")), true);
  assert.equal(yes({ k: "stage", in: ["new"] }, L("a", { status: "new" })), true);
  assert.equal(yes({ k: "stage", in: ["talk"] }, L("a", { status: "new", handling_status: "פולו אפ" })), true, "שלב נגזר ממצב הטיפול");
  assert.equal(yes({ k: "inquiry_days", gte: 120 }, L("a", { inquiry_at: ago(121).slice(0, 10) })), true);
  assert.equal(yes({ k: "inquiry_days", gte: 120 }, L("a", { inquiry_at: ago(100).slice(0, 10) })), false);
  assert.equal(yes({ k: "inquiry_days", gte: 30 }, L("a", { inquiry_at: "", created_at: ago(40) })), true);
  assert.equal(yes({ k: "inquiry_days", gte: 30 }, L("a", { inquiry_at: "1/10/2026" })), true, "תאריך מהגיליון");
  assert.equal(yes({ k: "source", in: ["פייסבוק"] }, L("a", { source: "פייסבוק" })), true);
  assert.equal(yes({ k: "owner", in: ["m2"] }, L("a", { assigned_to: "m2" })), true);
  assert.equal(yes({ k: "unassigned" }, L("a", { assigned_to: "" })), true);
  assert.equal(yes({ k: "unassigned" }, L("a", { assigned_to: "m2" })), false);
  assert.equal(yes({ k: "not_archived" }, L("a", { archived_at: ago(1) })), false);
});

ok("תנאים: ימים מהקשר האחרון / מאז שנקבע מצב הטיפול (המאוחר), בלי פולואפ, פולואפ באיחור N, תאריך מועדף עבר, לא ⭐", () => {
  assert.equal(yes({ k: "quiet_days", gte: 14 }, L("a", { last_contact: ago(20) })), true);
  assert.equal(yes({ k: "quiet_days", gte: 14 }, L("a", { last_contact: ago(20) }), [{ lead_id: "a", kind: "status", text: 'מצב טיפול: "לא זמין"', at: ago(3) }]), false, "מצב הטיפול נקבע לפני 3 ימים");
  assert.equal(yes({ k: "quiet_days", gte: 14 }, L("a", { last_contact: "", inquiry_at: ago(30).slice(0, 10) })), true, "בלי קשר: מהפניה");
  assert.equal(yes({ k: "no_followup" }, L("a")), true);
  assert.equal(yes({ k: "no_followup" }, L("a", { next_followup: ago(-1) })), false);
  assert.equal(yes({ k: "followup_overdue", gte: 3 }, L("a", { next_followup: ago(5) })), true);
  assert.equal(yes({ k: "followup_overdue", gte: 3 }, L("a", { next_followup: ago(1) })), false);
  assert.equal(yes({ k: "followup_overdue", gte: 0 }, L("a", { next_followup: ago(-2) })), false, "עתידי");
  assert.equal(yes({ k: "preferred_past" }, L("a", { preferred_date: "1/11/2026" })), true);
  assert.equal(yes({ k: "preferred_past" }, L("a", { preferred_date: "קיץ 2027" })), false);
  assert.equal(yes({ k: "preferred_past" }, L("a", { preferred_date: "" })), false);
  assert.equal(yes({ k: "not_watch" }, L("a", { handling_status: "לא זמין", last_contact: ago(2) })), false, "⭐ חשוב");
  assert.equal(yes({ k: "not_watch" }, L("a", { handling_status: "לא זמין", last_contact: ago(20) })), true, "אחרי 14 יום");
});

ok("פעולות: מצב טיפול (+ שלב נגזר), לא רלוונטי + סיבה, שיוך לעובד, פולואפ +N ב-10:00 ישראל, ארכיון, הערה ⭐; רק מה שמשתנה, עם הערכים הקודמים", () => {
  const leads = [L("a", { handling_status: "פולו אפ", assigned_to: "m3" })];
  const [p] = evaluate([R([{ k: "handling", in: ["פולו אפ"] }], [{ k: "handling", value: "לא רלוונטי", reason: "לא חזרו" }, { k: "assign", to: "m2" }, { k: "followup", days: 2 }])], leads, { now: NOW, members: M });
  assert.deepEqual(p.items[0].set, { handling_status: "לא רלוונטי", status: "lost", lost_reason: "לא חזרו", assigned_to: "m2", next_followup: "2026-12-11T08:00:00.000Z" });
  assert.deepEqual(p.items[0].prev, { handling_status: "פולו אפ", status: "talk", lost_reason: "", assigned_to: "m3", next_followup: "" });
  assert.equal(israel10(new Date("2027-07-01T12:00:00Z"), 1), "2027-07-02T07:00:00.000Z", "קיץ");
  const [q] = evaluate([R([{ k: "not_archived" }], [{ k: "archive" }, { k: "note", text: "לבדוק" }])], [L("b")], { now: NOW });
  assert.deepEqual([q.items[0].set.archived_at, q.items[0].note], [NOW.toISOString(), "⭐ לבדוק"]);
  // שום דבר לא משתנה → לא נספר
  const [z] = evaluate([R([{ k: "owner", in: ["m2"] }], [{ k: "assign", to: "m2" }])], [L("c", { assigned_to: "m2" })], { now: NOW });
  assert.deepEqual([z.matched, z.items.length], [0, 0]);
});

ok("שיוך בתורות: רק עובדים פעילים (בלי מנהלים אם יש צוות), ממשיך מהמקום (rr), או מהנבחרים", () => {
  const leads = ["a", "b", "c"].map((id) => L(id, { status: "new" }));
  const [p] = evaluate([R([{ k: "unassigned" }], [{ k: "assign", to: "rr" }], { rr: 1 })], leads, { now: NOW, members: M });
  assert.deepEqual(p.items.map((i) => i.set.assigned_to), ["m3", "m2", "m3"]);
  assert.equal(p.rr, 0);
  const [q] = evaluate([R([{ k: "unassigned" }], [{ k: "assign", to: "rr" }], { pool: ["m1"] })], leads, { now: NOW, members: M });
  assert.deepEqual(q.items.map((i) => i.set.assigned_to), ["m1", "m1", "m1"]);
});

ok("לא נוגעים: ליד שנסגר (שלב / מצב טיפול), נמחק, כבר טופל בחוק (done), או שחוק קודם שינה באותה ריצה; חוק כבוי לא רץ", () => {
  const leads = [L("won1", { status: "won" }), L("won2", { handling_status: "אירוע נסגר" }), L("del", { deleted_at: ago(1) }), L("done"), L("ok")];
  const rules = [R([{ k: "not_archived" }], [{ k: "note", text: "x" }], { done: ["done"] }), R([{ k: "not_archived" }], [{ k: "note", text: "y" }], { id: "r2" }), R([{ k: "not_archived" }], [{ k: "note", text: "z" }], { id: "r3", enabled: false })];
  const plans = evaluate(rules, leads, { now: NOW });
  assert.deepEqual(plans.map((p) => p.items.map((i) => i.id)), [["ok"], ["done"]]);
});

ok("תקרות: 300 לחוק בריצה (matched = כולם, capped), תקציב יומי למשרד על כל החוקים", () => {
  const leads = Array.from({ length: 650 }, (_, i) => L("l" + i));
  const [p] = evaluate([R([{ k: "not_archived" }], [{ k: "note", text: "x" }])], leads, { now: NOW });
  assert.deepEqual([p.matched, p.items.length, p.capped], [650, 300, true]);
  const plans = evaluate([R([{ k: "not_archived" }], [{ k: "note", text: "x" }]), R([{ k: "not_archived" }], [{ k: "note", text: "y" }], { id: "r2" })], leads, { now: NOW, budget: 350 });
  assert.deepEqual(plans.map((x) => x.items.length), [300, 50]);
  assert.equal(DAILY_CAP, 1000);
});

ok("ביטול: מחזיר בדיוק את הערכים הקודמים; ליד שהשתנה מאז (גרסה אחרת) או נמחק — מדלגים", () => {
  const [p] = evaluate([R([{ k: "handling", in: ["פולו אפ"] }], [{ k: "handling", value: "לא רלוונטי", reason: "לא חזרו" }])], [L("a", { handling_status: "פולו אפ", row_rev: 4 }), L("b", { handling_status: "פולו אפ", row_rev: 7 })], { now: NOW });
  const entries = p.items.map((i, k) => ({ id: i.id, prev: i.prev, rev: k === 0 ? 5 : 8 }));
  const after = new Map<string, RLead>([["a", { id: "a", ...p.items[0].set, row_rev: 5 }], ["b", { id: "b", ...p.items[1].set, row_rev: 9 }]]);
  const u = undoPlan(entries, after);
  assert.deepEqual(u.restore, [{ id: "a", set: { handling_status: "פולו אפ", status: "talk", lost_reason: "" } }]);
  assert.deepEqual(u.skipped, ["b"]);
});

ok("תקינות: שם, תנאי, פעולה, ימים, סגירת אירוע אסורה, ארכיון רק עם הרשאת מחיקה, עובד לא מוכר", () => {
  const base = { name: "x", when: [{ k: "no_followup" }] as Cond[], then: [{ k: "followup", days: 1 }] as Rule["then"] };
  assert.equal(validateRule(base), null);
  assert.match(validateRule({ ...base, name: "" })!, /שם/);
  assert.match(validateRule({ ...base, when: [] })!, /תנאי/);
  assert.match(validateRule({ ...base, when: [{ k: "quiet_days", gte: -1 }] })!, /ימים/);
  assert.match(validateRule({ ...base, when: [{ k: "handling", in: [] }] })!, /ערך/);
  assert.match(validateRule({ ...base, then: [{ k: "handling", value: "אירוע נסגר" }] })!, /סגירת אירוע/);
  assert.match(validateRule({ ...base, then: [{ k: "archive" }] })!, /ארכיון/);
  assert.equal(validateRule({ ...base, then: [{ k: "archive" }] }, { canDelete: true }), null);
  assert.match(validateRule({ ...base, then: [{ k: "assign", to: "zz" }] }, { members: M })!, /עובד/);
});

ok("משפט בעברית + 3 התבניות (תקינות, ומה שהן תופסות)", () => {
  assert.equal(
    ruleSentence({ when: [{ k: "handling", in: ["פולו אפ"] }, { k: "quiet_days", gte: 30 }], then: [{ k: "handling", value: "לא רלוונטי", reason: "לא חזרו" }] }),
    "כשמצב הטיפול פולו אפ ועברו 30 ימים מהקשר האחרון → סמן לא רלוונטי · סיבה: לא חזרו",
  );
  for (const t of RULE_TEMPLATES) assert.equal(validateRule(t, { members: M }), null, t.name);
  const leads = [
    L("dormant", { status: "new", inquiry_at: ago(130).slice(0, 10) }),
    L("fresh", { status: "new", inquiry_at: ago(5).slice(0, 10) }),
    L("fu-old", { handling_status: "פולו אפ", last_contact: ago(20), inquiry_at: ago(40).slice(0, 10) }),
    L("fu-watch", { handling_status: "לא זמין", last_contact: ago(3) }),
  ];
  const plans = evaluate(RULE_TEMPLATES.map((t, i) => ({ ...t, id: "t" + i, enabled: true, mode: "live" as const })), leads, { now: NOW, members: M });
  assert.deepEqual(plans.map((p) => p.items.map((i) => i.id)), [["dormant"], ["fu-old"], ["fresh"]]);
});
console.log(`כל ${n} בדיקות מנוע החוקים עברו`);
