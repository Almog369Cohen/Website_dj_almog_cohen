/** לו״ז: שלוש גרסאות מאותן שורות + הערות פנימיות (ליאל 16.12, תוכנית שאלמוג אישר 18.12). הערות ו"מי אחראי" רק בצוות; הזוג רק שורות "ללקוח" */
import assert from "node:assert/strict";
import { timelineRows, timelineText } from "../src/lib/events";
import { timelinePrintHtml } from "../src/lib/printTimeline";
import { clientView } from "../src/lib/portal";

const NOTE = "CANARY_NOTE_7b2";
const v = {
  timeline: [
    { id: "a", time: "19:00", title: "קבלת פנים", who: "ליאל", note: NOTE + " להביא שלט", show_client: true },
    { id: "b", time: "16:00", title: "הגעת ספקים", who: "ארד", note: NOTE },
    { id: "c", time: "20:30", title: "חופה", who: "רב", show_client: true },
  ],
  plan: { contact_name: "ליאל", contact_phone: "050-0000000" },
} as never;
const lead = { name: "דנה ויוסי", event_type: "חתונה", event_date: "2027-06-01", venue: "אולם" } as never;

const team = timelineText(lead, v, "team"), sup = timelineText(lead, v, "suppliers"), cpl = timelineText(lead, v, "couple");
assert.ok(team.includes(NOTE) && team.includes("(ליאל)") && team.includes("לו״ז צוות"), "צוות: הכל");
assert.ok(!sup.includes(NOTE) && !sup.includes("(ליאל)") && !sup.includes("(רב)"), "ספקים: בלי הערות ובלי מי אחראי");
assert.ok(sup.includes("16:00  הגעת ספקים") && sup.includes("איש קשר ביום האירוע"), "ספקים: כל השורות + איש קשר");
assert.ok(!cpl.includes(NOTE) && !cpl.includes("הגעת ספקים") && cpl.includes("חופה") && !cpl.includes("איש קשר"), "זוג: רק שורות ללקוח, בלי איש קשר");
assert.deepEqual(timelineRows(v, "suppliers").map((t) => t.time), ["16:00", "19:00", "20:30"], "לפי השעה");
assert.ok(timelineRows(v, "suppliers").every((t) => !("who" in t) && !("note" in t)));
assert.equal(timelineText(lead, v), sup, "ברירת המחדל (שליחה לספקים) = ספקים");

const pTeam = timelinePrintHtml(lead, v, "team"), pSup = timelinePrintHtml(lead, v, "suppliers"), pCpl = timelinePrintHtml(lead, v, "couple");
assert.ok(pTeam.includes("<th>הערות</th>") && pTeam.includes(NOTE) && pTeam.includes("<th>אחראי</th>"));
assert.ok(!pSup.includes(NOTE) && !pSup.includes("אחראי"));
assert.ok(!pCpl.includes(NOTE) && !pCpl.includes("הגעת ספקים"));

// דף הזוג: הערות לא יוצאות גם כשהלו״ז פתוח לזוג
const view = clientView({
  lead: { id: "L1", name: "דנה ויוסי", status: "won", event_date: "2027-06-01" } as never,
  plan: { id: "L1", portal_enabled: true, portal_sections: JSON.stringify({ timeline: true }), timeline: JSON.stringify((v as { timeline: unknown[] }).timeline) } as never,
  db: { payments: [], docs: [], settings: [], members: [] },
} as never);
const vs = JSON.stringify(view);
assert.ok(!vs.includes(NOTE) && !vs.includes("ליאל\"") && !vs.includes("הגעת ספקים"), vs.slice(0, 300));
assert.ok(vs.includes("חופה") && vs.includes("קבלת פנים"), "הזוג כן רואה את שורות הערב (הבדיקה לא עוברת סתם)");
console.log("✓ 14 בדיקות לו״ז: צוות / ספקים / זוג + הערות פנימיות");
