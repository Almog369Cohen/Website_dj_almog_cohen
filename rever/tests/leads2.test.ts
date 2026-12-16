// אזור הלידים (סבב 2): מי ברשימה, חיפוש, פולואפ נגזר, מתכנן פולואפים, נרמול סטאטוס. סינתטי
import assert from "node:assert/strict";
import { baseLeads, isOpenLead, leadTabs, sortLeads } from "../src/lib/leadList";
import { matches, searchIndex } from "../src/lib/leadsGrid";
import type { Lead } from "../src/lib/types";
import { applyFilters } from "../src/lib/filters";
import { leadFilterDefs } from "../src/lib/leadFilters";
import { sortRows } from "../src/lib/leadsGrid";
import { ageDays, dayKey, isDormant, needsFollow, nextWorkdays, planFollowups, PER_OWNER_DAY } from "../src/lib/followPlan";
import { applyBulkLocal } from "../src/lib/leadBulk";
import { handlingOf, normHandling, statusFromHandling } from "../src/lib/leadSheet";
import { globalSearch } from "../src/lib/globalSearch";
import { sourceStats } from "../src/lib/sourceStats";
import { samePhone } from "../src/components/NewLeadForm";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const L = (id: string, x: Partial<Lead> = {}): Lead => ({ id, name: "זוג " + id, phone: "050000000" + id.slice(-1), status: "new", event_type: "חתונה", source: "שאלון", created_at: "2026-11-01T10:00:00Z", ...x }) as Lead;

ok("ברירת מחדל: רק פתוחים (בלי לא רלוונטי ובלי נסגרו); הכותרת והרשימה מאותה פונקציה", () => {
  const leads = [L("a"), L("b", { status: "lost", handling_status: "לא רלוונטי" }), L("c", { status: "won", handling_status: "אירוע נסגר" }), L("d", { handling_status: "לא רלוונטי" }), L("e", { status: "talk", handling_status: "פולו אפ" })];
  assert.deepEqual(baseLeads(leads).map((l) => l.id), ["a", "e"]);
  assert.equal(leads.filter(isOpenLead).length, baseLeads(leads).length);
});

ok("חיפוש: גם לא רלוונטי ונסגרו, בסוף; זוג שמתקשר שוב נמצא לפי טלפון", () => {
  const leads = [L("lost1", { name: "נועה ועידו", phone: "052-1234567", status: "lost", handling_status: "לא רלוונטי" }), L("open1", { name: "נועה כהן", phone: "0549999999" })];
  const idx = searchIndex(leads);
  const hits = sortLeads(baseLeads(leads, { searching: true }).filter((l) => matches(idx, l.id, "נועה")));
  assert.deepEqual(hits.map((l) => l.id), ["open1", "lost1"]);
  assert.deepEqual(baseLeads(leads, { searching: true }).filter((l) => matches(idx, l.id, "0521234567")).map((l) => l.id), ["lost1"]);
  assert.deepEqual(baseLeads(leads).filter((l) => matches(idx, l.id, "0521234567")), [], "בלי חיפוש: לא ברשימה");
});

ok("תאריך מועדף: סינון לפי חפיפה, מיון לפי תחילת הטווח, 'התאריך עבר' רק לפתוחים", () => {
  const leads = [
    L("aug", { preferred_date: "אוגוסט 27", inquiry_at: "2026-03-01" }),
    L("sum", { preferred_date: "קיץ 2027", inquiry_at: "2026-03-01" }),
    L("day", { preferred_date: "12/9/27" }),
    L("old", { preferred_date: "מאי 26", inquiry_at: "2026-01-01" }),
    L("oldLost", { preferred_date: "מאי 26", status: "lost", handling_status: "לא רלוונטי" }),
    L("none", { preferred_date: "גמישים" }),
  ];
  const defs = leadFilterDefs({ members: [], statuses: [], isDup: () => false, now: new Date("2026-12-09T10:00:00") });
  assert.deepEqual(applyFilters(leads, defs, { preferred: { from: "2027-08-15", to: "2027-08-20" } }).map((l) => l.id), ["aug", "sum"]);
  assert.deepEqual(applyFilters(leads, defs, { preferred: { from: "2027-09-01" } }).map((l) => l.id), ["day"]);
  assert.deepEqual(applyFilters(leads, defs, { pref_past: true }).map((l) => l.id), ["old"]);
  const sorted = sortRows(leads, { key: "preferred_date", dir: 1 }, [{ key: "preferred_date", kind: "text" }], () => undefined).map((l) => l.id);
  assert.deepEqual(sorted, ["old", "oldLost", "sum", "aug", "day", "none"]);
});

ok("פולואפ נגזר: צריך פולואפ = פתוח בלי פולואפ; רדום = חדש / שיחה מעל 120 יום (לא בתור); סגורים לא", () => {
  const now = new Date("2026-12-09T09:00:00"); // רביעי
  const fresh = L("f", { inquiry_at: "2026-12-01" });
  const old = L("o", { inquiry_at: "2026-05-01", status: "talk", handling_status: "פולו אפ" });
  const oldMeeting = L("m", { inquiry_at: "2026-05-01", status: "meeting", handling_status: "נקבעה פגישה" });
  const withFu = L("w", { next_followup: "2026-12-10T08:00:00Z" });
  const lost = L("x", { status: "lost", handling_status: "לא רלוונטי" });
  assert.equal(ageDays(fresh, now), 8);
  assert.deepEqual([fresh, old, oldMeeting, withFu, lost].map((l) => [needsFollow(l, now), isDormant(l, now)]), [[true, false], [false, true], [true, false], [false, false], [false, false]]);
});

ok("המתכנן: ≤30 יום = מחר 10:00; פגישה = בעוד יומיים; 31–120 = 10 ימי עבודה, עד 10 למטפל ביום; שישי-שבת לא; טהור", () => {
  const now = new Date("2026-12-10T09:00:00"); // חמישי → מחר = ראשון
  const leads = [
    L("fresh", { inquiry_at: "2026-12-01", assigned_to: "a" }),
    L("meet", { inquiry_at: "2026-10-01", status: "meeting", handling_status: "נקבעה פגישה", assigned_to: "a" }),
    ...Array.from({ length: 130 }, (_, i) => L("s" + String(i).padStart(3, "0"), { inquiry_at: "2026-09-15", assigned_to: i % 2 ? "a" : "b", status: "talk", handling_status: "פולו אפ" })),
    L("dorm", { inquiry_at: "2026-01-01", status: "talk" }),
    L("has", { next_followup: "2026-12-20T08:00:00Z" }),
  ];
  const p = planFollowups(leads, now);
  const at = (id: string) => new Date(p.items.find((i) => i.id === id)!.at);
  assert.equal(dayKey(at("fresh")), "2026-12-13"); // ראשון
  assert.equal(at("fresh").getHours(), 10);
  assert.equal(dayKey(at("meet")), "2026-12-13"); // +2 = שבת → ראשון
  assert.ok(!p.items.some((i) => i.id === "dorm" || i.id === "has"));
  assert.equal(p.dormant, 1);
  const work = new Set(nextWorkdays(now, 10).map(dayKey));
  for (const i of p.items.filter((x) => x.rule === "spread")) assert.ok(work.has(dayKey(new Date(i.at))), "רק ימי עבודה");
  for (const days of Object.values(p.byOwnerDay)) for (const c of Object.values(days)) assert.ok(c <= PER_OWNER_DAY, String(c));
  // 65 למטפל, 10 ימים × 10 = מקום ל-100 (פחות מה שכבר נקבע ל-a בראשון)
  assert.equal(p.overflow, 0);
  assert.equal(p.items.length, 2 + 130);
  assert.deepEqual(planFollowups(leads, now), p, "אותו קלט = אותה תוכנית");
  // יותר מהמקום: נשאר בחוץ, לא נדחס
  const many = Array.from({ length: 120 }, (_, i) => L("z" + i, { inquiry_at: "2026-09-15", assigned_to: "c", status: "talk" }));
  assert.equal(planFollowups(many, now).overflow, 20);
});

ok("פעולה על כמה לידים (מקומי, כמו בשרת): ערכים קודמים לביטול, שורה בהיסטוריה, בלי 'אירוע נסגר', ארכיון רק עם הרשאה", () => {
  const db = { leads: [L("a", { assigned_to: "m1" }), L("b", { next_followup: "2026-12-01T08:00:00Z" })], activities: [], members: [{ id: "m1" }, { id: "m2" }] } as never as import("../src/lib/types").DB;
  const r = applyBulkLocal(db, [{ id: "a", set: { assigned_to: "m2", handling_status: "לא רלוונטי" } }, { id: "b", set: { next_followup: "2026-12-11T08:00:00Z" } }], "בדיקה", { id: "m1", canDelete: false }, () => Math.random().toString(36));
  assert.equal(r.changed, 2);
  assert.deepEqual(db.leads[0].status, "lost");
  assert.equal(db.activities.length, 2);
  applyBulkLocal(db, r.prev, "", { id: "m1", canDelete: false }, () => "x");
  assert.deepEqual([db.leads[0].assigned_to, db.leads[0].handling_status ?? "", db.leads[0].status, db.leads[1].next_followup], ["m1", "", "new", "2026-12-01T08:00:00Z"]);
  assert.throws(() => applyBulkLocal(db, [{ id: "a", set: { handling_status: "אירוע נסגר" } }], "", { id: "m1", canDelete: true }, () => "x"), /סגירת אירוע/);
  assert.throws(() => applyBulkLocal(db, [{ id: "a", set: { archived_at: "2026-12-09T00:00:00Z" } }], "", { id: "m1", canDelete: false }, () => "x"), /ארכיון/);
});

ok("normHandling: רווחים כפולים / בקצוות; כל 'נשלח תיק אירוע…' = שלב הצעה", () => {
  assert.equal(normHandling("  פולו   אפ "), "פולו אפ");
  assert.equal(handlingOf({ handling_status: "נשלח תיק אירוע ללקוח " }), "נשלח תיק אירוע ללקוח");
  assert.deepEqual(["נשלח תיק אירוע ללקוח", "נשלח תיק אירוע לזוג", "נשלח  תיק אירוע במייל", "בוצעה פגישה", "לא רלוונטי "].map(statusFromHandling), ["quote", "quote", "quote", "meeting", "lost"]);
});

ok("חיפוש (⌘K + רשימה): 972 = 0, גרש / גרשיים בכל הצורות, טלפון של איש קשר נוסף, סטאטוס, אזור, תאריך מועדף; ספק לפי איש קשר", () => {
  const leads = [L("a", { name: "מור ואבי", phone: "052-1234567", contacts: JSON.stringify([{ id: "c", name: "אמא", phone: "054-7654321" }]), handling_status: "נקבעה פגישה", regions: JSON.stringify(["צפון"]), preferred_date: "אוגוסט 27" }), L("b", { name: "שי׳ ודנה", phone: "0500000002" })];
  const db = { leads, suppliers: [{ id: "s1", name: "צלם בדוי", contact_name: "רונן", category: "צילום" }], calendar_items: [], tasks: [], members: [] } as never;
  const ids = (q: string) => globalSearch(db, q).flatMap((g) => g.hits.map((h) => h.id));
  assert.deepEqual(ids("+972521234567"), ["a"]);
  assert.deepEqual(ids("0547654321"), ["a"], "טלפון של איש קשר נוסף");
  assert.deepEqual(ids("נקבעה פגישה"), ["a"]);
  assert.deepEqual(ids("צפון"), ["a"]);
  assert.deepEqual(ids("אוגוסט"), ["a"]);
  assert.deepEqual(ids("שי'"), ["b"], "גרש ישר מוצא גרש עברי");
  assert.deepEqual(ids("רונן"), ["s1"]);
  const idx = searchIndex(leads);
  assert.ok(matches(idx, "a", "972-52-123-4567"));
});

ok("מקורות: לידים → פגישה → נסגר, אחוזים, 'מדגם קטן' מתחת ל-30", () => {
  const leads = [
    ...Array.from({ length: 40 }, (_, i) => L("q" + i, { source: "שאלון", status: i < 10 ? "meeting" : i < 12 ? "won" : "talk", handling_status: i < 10 ? "נקבעה פגישה" : i < 12 ? "אירוע נסגר" : "פולו אפ" })),
    ...Array.from({ length: 5 }, (_, i) => L("f" + i, { source: "פייסבוק", status: i === 0 ? "won" : "lost", handling_status: i === 0 ? "אירוע נסגר" : "לא רלוונטי" })),
  ];
  const r = sourceStats(leads);
  assert.deepEqual(r.map((x) => [x.source, x.n, x.meeting, x.won, x.wonPct, x.small]), [["שאלון", 40, 12, 2, 5, false], ["פייסבוק", 5, 1, 1, 20, true]]);
});

ok("ליד חדש: כפילות לפי טלפון בכל הלידים (גם לא רלוונטי / בארכיון / איש קשר נוסף), בכל כתיב", () => {
  const leads = [L("x", { phone: "+972-52-111-2222", status: "lost", handling_status: "לא רלוונטי" }), L("y", { phone: "0500000000", contacts: JSON.stringify([{ id: "c", name: "אבא", phone: "053-3334444" }]), archived_at: "2026-01-01" })];
  assert.deepEqual(samePhone(leads, "052 1112222").map((l) => l.id), ["x"]);
  assert.deepEqual(samePhone(leads, "0533334444").map((l) => l.id), ["y"]);
  assert.deepEqual(samePhone(leads, "05"), []);
});

console.log(`\n${n} בדיקות לידים (סבב 2) עברו`);

// 16.12: הכפתורים של ספיר. "הכל" = כל הלידים + הארכיון בסוף; כל לשונית מצמצמת; אולי כפול בנוסף למצב
{
  const sl = sortLeads;
  const mk = (id: string, x: Partial<Lead> = {}) => ({ id, name: id, phone: "0500000000", status: "new", created_at: "2026-11-01T10:00:00Z", ...x }) as Lead;
  assert.deepEqual(leadTabs(mk("a")), ["new"]);
  assert.deepEqual(leadTabs(mk("b", { status: "talk", handling_status: "פולו אפ" })), ["fu"]);
  assert.deepEqual(leadTabs(mk("c", { status: "meeting", handling_status: "בוצעה פגישה ולא נסגור" })), ["meetx"]);
  assert.deepEqual(leadTabs(mk("d", { handling_status: "נקבע פגישה ולא הגיע" })), ["noshow"]);
  assert.deepEqual(leadTabs(mk("e", { status: "won", handling_status: "אירוע נסגר" })), ["won"]);
  assert.deepEqual(leadTabs(mk("f", { handling_status: "לא רלוונטי" })), ["lost"]);
  assert.deepEqual(leadTabs(mk("g", { handling_status: "לא זמין" })), ["other"]);
  assert.deepEqual(leadTabs(mk("h", { archived_at: "2026-12-15" })), ["arch"]);
  assert.deepEqual(leadTabs(mk("i", { handling_status: "פולו אפ" }), () => true), ["fu", "dup"]);
  const order = sl([mk("arch", { archived_at: "2026-12-15", inquiry_at: "2026-12-16 10:00" }), mk("lost", { handling_status: "לא רלוונטי", inquiry_at: "2026-12-16 09:00" }), mk("open", { inquiry_at: "2026-10-01 09:00" })]).map((l) => l.id);
  assert.deepEqual(order, ["open", "lost", "arch"]);
  const defs = leadFilterDefs({ members: [], statuses: [], isDup: () => false });
  const all = [mk("a"), mk("b", { handling_status: "פולו אפ" }), mk("h", { archived_at: "2026-12-15" })];
  assert.equal(applyFilters(all, defs, {}).length, 3, "הכל: גם הארכיון");
  assert.deepEqual(applyFilters(all, defs, { tab: ["fu"] }).map((l) => l.id), ["b"]);
  console.log("✓ הכפתורים של ספיר: הכל + ארכיון בסוף, לשונית מצמצמת");
}
