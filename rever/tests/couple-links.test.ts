// "🔗 לינקים לזוגות" (src/lib/coupleLinks.ts): סדר, סינון, ההודעה (אותה פונקציה כמו בכרטיס), ומה לא נשלח. סינתטי
import assert from "node:assert/strict";
import { coupleLinkRows, coupleMessage, filterLinkRows, sectionChips } from "../src/lib/coupleLinks";
import { sectionsOf } from "../src/lib/portal";
import type { EventPlan, Lead } from "../src/lib/types";

const L = (id: string, name: string, extra: Partial<Lead> = {}): Lead => ({ id, name, phone: "050-000000" + id.length, status: "won", event_type: "חתונה", source: "אתר", created_at: "2026-01-01T00:00:00Z", ...extra }) as Lead;
const leads: Lead[] = [
  L("past", "עבר רחוק", { event_date: "2026-01-10" }),
  L("past2", "עבר קרוב", { event_date: "2026-11-01" }),
  L("soon", "קרוב", { event_date: "2026-12-20", venue: "אולם הגן", guests: 300 }),
  L("later", "רחוק", { event_date: "2027-05-01" }),
  L("nodate", "בלי תאריך"),
  L("open", "ליד פתוח", { status: "quote", event_date: "2026-12-18" }),
  L("arch", "בארכיון", { event_date: "2026-12-19", archived_at: "2026-12-01" }),
];
const plans: EventPlan[] = [
  { id: "soon", portal_token: "tok-soon-xxxxxxxxxxxxxxxxxx", portal_enabled: true, portal_code: "123456", portal_sections: JSON.stringify({ timeline: true, tasks: true, producer: true }), portal_seen_at: "2026-12-14T20:00:00Z" } as EventPlan,
  { id: "later", portal_token: "tok-later-xxxxxxxxxxxxxxxxx", portal_enabled: false, portal_code: "654321", portal_sections: JSON.stringify({ suppliers: true }) } as EventPlan,
  { id: "past2", portal_token: "tok-past2-xxxxxxxxxxxxxxxxx", portal_enabled: true, portal_code: "111222", portal_sections: "{}" } as EventPlan,
];
const rows = coupleLinkRows({ leads, event_plans: plans }, "https://x.test/app", "2026-12-15");
assert.deepEqual(rows.map((r) => r.lead.id), ["soon", "later", "past2", "past", "nodate"]);
console.log("✓ רק סגורים ולא בארכיון: קרובים, אחר כך שעברו (האחרון קודם), ובסוף בלי תאריך");

const soon = rows[0];
assert.equal(soon.url, "https://x.test/app/e?k=tok-soon-xxxxxxxxxxxxxxxxxx");
assert.equal(soon.code, "123456");
assert.equal(soon.enabled, true);
assert.equal(soon.blocked, undefined);
assert.deepEqual(soon.chips, ["המשימות שלנו", "לו״ז הערב", "המפיק/ה"]);
assert.equal(soon.message, coupleMessage("קרוב", soon.url, "123456", sectionsOf(plans[0].portal_sections)));
assert.match(soon.message, /הלו״ז ו?המשימות שלכם/);
assert.ok(soon.message.includes("🔑 קוד כניסה: 123456") && soon.message.includes("🔗 https://x.test/app/e?k=tok-soon"));
console.log("✓ קישור, קוד, צ'יפים וההודעה (אותה פונקציה כמו בכרטיס)");

assert.equal(rows[1].blocked, "הדף כבוי");
assert.equal(rows[2].blocked, "קודם לבחור בכרטיס מה הזוג רואה");
assert.ok(rows[3].blocked && rows[3].url === "" && rows[3].code === "");
console.log("✓ כבוי / דף ריק / בלי קוד: אין העתקה ושליחה");

assert.deepEqual(filterLinkRows(rows, "active", "").map((r) => r.lead.id), ["soon", "past2"]);
assert.deepEqual(filterLinkRows(rows, "inactive", "").map((r) => r.lead.id), ["later", "past", "nodate"]);
assert.deepEqual(filterLinkRows(rows, "all", "הגן").map((r) => r.lead.id), ["soon"]);
assert.deepEqual(filterLinkRows(rows, "all", "654321").map((r) => r.lead.id), ["later"]);
console.log("✓ סינון פעיל / כבוי / הכל + חיפוש בשם, מקום וקוד");

// ההודעה לא מכילה שום שדה פנימי: רק שם, מה דלוק, קישור וקוד
const m = coupleMessage("א", "https://x/e?k=t", "999999", sectionsOf({ payments: true }));
assert.ok(!/₪|עלות|רווח|הערות/.test(m));
assert.deepEqual(sectionChips("{}"), []);
console.log("✓ ההודעה בלי כסף ובלי הערות");
