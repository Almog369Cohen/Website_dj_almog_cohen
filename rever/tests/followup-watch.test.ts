// ⭐ חשוב: "פולו אפ" / "לא זמין" נשאר ב"נופלים בין הכיסאות" 14 יום מ-since, גם עם פולואפ עתידי. סינתטי
import assert from "node:assert/strict";
import { followupWatch, isWatchHandling, stuckLeads, watchMap, watchSetAt, WATCH_DAYS } from "../src/lib/leads";
import type { Activity, Lead } from "../src/lib/types";

const NOW = Date.parse("2026-12-09T10:00:00Z");
const D = 86400000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * D).toISOString();
const L = (id: string, x: Partial<Lead> = {}) => ({ id, name: id, phone: "", status: "talk", event_type: "חתונה", source: "", created_at: iso(200), ...x }) as Lead;
const A = (lead_id: string, text: string, daysAgo: number, kind: Activity["kind"] = "status") => ({ id: lead_id + daysAgo, lead_id, kind, text, at: iso(daysAgo) }) as Activity;

// 1. שני הסטטוסים + וריאציות כתיב (רווח כפול, NBSP, "פולואפ", רווחים בקצוות)
for (const h of ["פולו אפ", "לא זמין", "פולו  אפ", "פולואפ", " לא זמין ", "לא  זמין"]) assert.equal(isWatchHandling(h), true, h);
for (const h of ["", undefined, "נקבעה פגישה", "לא רלוונטי", "פולו", "אפ"]) assert.equal(isWatchHandling(h), false, String(h));
console.log("✓ 1. 'פולו אפ' / 'לא זמין' (גם 'פולואפ', רווח כפול, NBSP); אחרים לא");

// 2. since = המאוחר מבין: הפעולה שקבעה את המצב, קשר אחרון, פולואפ שעבר. בלי כלום → תאריך פניה
const acts = [A("a", 'מצב טיפול: "פולו אפ"', 3), A("a", 'מצב טיפול: "נקבעה פגישה"', 1), A("a", "התקשרנו", 0, "call"), A("b", 'מצב טיפול: "לא  זמין"', 20)];
const set = watchSetAt(acts);
assert.equal(set.get("a"), NOW - 3 * D);
assert.equal(set.get("b"), NOW - 20 * D);
const a = L("a", { handling_status: "פולו אפ", last_contact: iso(5) });
assert.deepEqual(followupWatch(a, set, NOW), { since: NOW - 3 * D, left: 11 });
const b = L("b", { handling_status: "לא זמין", last_contact: iso(2) }); // הקשר האחרון מאוחר יותר
assert.equal(followupWatch(b, set, NOW)?.left, 12);
const c = L("c", { handling_status: "פולו אפ", next_followup: iso(1) }); // פולואפ שעבר
assert.equal(followupWatch(c, set, NOW)?.left, 13);
const d = L("d", { handling_status: "פולו אפ", next_followup: new Date(NOW + 5 * D).toISOString(), last_contact: iso(4) }); // פולואפ עתידי לא נחשב
assert.equal(followupWatch(d, set, NOW)?.left, 10);
const imp = L("imp", { handling_status: "לא זמין", inquiry_at: "29/11/2026" }); // ליד מיובא: תאריך פניה
assert.equal(followupWatch(imp, set, NOW)?.left, WATCH_DAYS - 10);
assert.equal(followupWatch(L("none", { handling_status: "פולו אפ" }), set, NOW), null);
console.log("✓ 2. since: פעולת המצב / קשר אחרון / פולואפ שעבר (לא עתידי); מיובא → תאריך פניה");

// 3. 14 יום: יום 13 בפנים (נשאר 1), יום 14 בחוץ
assert.equal(followupWatch(L("x", { handling_status: "פולו אפ", last_contact: iso(13.5) }), set, NOW)?.left, 1);
assert.equal(followupWatch(L("x", { handling_status: "פולו אפ", last_contact: iso(14) }), set, NOW), null);
assert.equal(followupWatch(L("x", { handling_status: "פולו אפ", last_contact: iso(0) }), set, NOW)?.left, 14);
console.log("✓ 3. 14 יום: 0 → נשארו 14, 13 → נשאר 1, 14 → יוצא");

// 4. לא: נסגר / לא רלוונטי / בארכיון / מצב אחר
for (const x of [{ status: "won" }, { status: "lost" }, { archived_at: iso(1) }, { handling_status: "נקבעה פגישה" }] as Partial<Lead>[])
  assert.equal(followupWatch(L("y", { handling_status: "פולו אפ", last_contact: iso(1), ...x }), set, NOW), null, JSON.stringify(x));
// "בשיחה" בלי מצב טיפול מפורש לא נחשב (handlingOf היה ממפה ל"פולו אפ")
assert.equal(followupWatch(L("talk", { last_contact: iso(1) }), set, NOW), null);
console.log("✓ 4. נסגר / לא רלוונטי / ארכיון / מצב אחר / שלב 'בשיחה' בלי מצב טיפול → לא חשוב");

// 5. stuckLeads: חשובים תמיד (גם עם פולואפ עתידי), ראשונים, לפי כמה נשאר; אחרי 14 יום → הלוגיקה הרגילה
const leads = [
  L("plain", { status: "new", created_at: iso(5) }),
  L("future", { handling_status: "לא זמין", next_followup: new Date(NOW + 3 * D).toISOString(), last_contact: iso(1) }),
  L("soon", { handling_status: "פולו אפ", last_contact: iso(12) }),
  L("old", { handling_status: "פולו אפ", last_contact: iso(30) }),
  L("oldfu", { handling_status: "פולו אפ", last_contact: iso(30), next_followup: new Date(NOW + 3 * D).toISOString() }),
];
const st = stuckLeads({ leads, activities: [] }, NOW);
assert.deepEqual(st.map((s) => [s.lead.id, s.reason, s.left]), [
  ["soon", "watch", 2],
  ["future", "watch", 13],
  ["plain", "new_untouched", undefined],
  ["old", "no_followup", undefined],
]);
assert.deepEqual([...watchMap({ leads, activities: [] }, NOW).keys()].sort(), ["future", "soon"]);
console.log("✓ 5. נופלים בין הכיסאות: חשובים ראשונים (גם עם פולואפ עתידי), לפי כמה נשאר; אחרי 14 יום רגיל");
