/**
 * שלב 7 (טהור): גרירה ביומן (רק פולואפ ומשימת צוות, אף פעם פריט מגוגל), 4 הסוגים של המקרא, ודף ההדפסה של הלו״ז.
 */
process.env.TZ = "Asia/Jerusalem";
import assert from "node:assert/strict";
import { dragKind, dropPatch, dropText, snap15 } from "../src/lib/calDrag";
import { countByKind, kindOf, legendItems, MEETING_KINDS } from "../src/lib/meetingKinds";
import { timelinePrintHtml } from "../src/lib/printTimeline";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const base = { kind: "followup" as const, key: "fL1", lead_id: "L1", start: "2026-12-10T08:00:00.000Z" };

ok("מה נגרר: פולואפ של ליד ומשימת צוות פתוחה. פריט מגוגל / מטבלת היומן / יום אירוע ידני / משימה שבוצעה / אירוע: לא", () => {
  assert.equal(dragKind(base), "followup");
  assert.equal(dragKind({ ...base, key: "tT1", task_id: "T1" }), "task");
  assert.equal(dragKind({ ...base, key: "tT1", task_id: "T1", status: "done" }), null);
  assert.equal(dragKind({ ...base, src: "google" }), null);
  assert.equal(dragKind({ ...base, key: "cX", item_id: "X" }), null);
  assert.equal(dragKind({ ...base, locked: true }), null);
  assert.equal(dragKind({ kind: "event", key: "eL1", lead_id: "L1" }), null);
  assert.equal(dragKind({ kind: "meeting", key: "cM", item_id: "M", src: "system" }), null);
});

ok("הצמדה ל-15 דק׳, בתוך היום", () => {
  assert.deepEqual([snap15(0), snap15(7), snap15(8), snap15(132.5), snap15(-30), snap15(24 * 60 + 40)], [0, 0, 15, 135, 0, 23 * 60 + 45]);
});

ok("שחרור: פולואפ לשעה (מוצמדת) / ליום (אותה שעה); משימה: רק התאריך; אותו מקום = כלום", () => {
  const p1 = dropPatch("followup", { start: base.start }, { day: "2026-12-11", min: 12 * 60 + 7 });
  assert.deepEqual(p1, { field: "next_followup", value: new Date(2026, 11, 11, 12, 0).toISOString(), old: base.start });
  const p2 = dropPatch("followup", { start: base.start }, { day: "2026-12-12" });
  assert.equal(p2?.value, new Date(2026, 11, 12, 10, 0).toISOString(), "אותה שעה (10:00 בישראל)");
  assert.equal(dropPatch("followup", { start: base.start }, { day: "2026-12-10", min: 600 }), null);
  // ארד 18.12: גרירה למשבצת שעה שומרת גם שעה (חצאי שעות / רבעי שעה)
  assert.deepEqual(dropPatch("task", { start: base.start, due: "2026-12-10" }, { day: "2026-12-14", min: 300 }), { field: "due", value: "2026-12-14", old: "2026-12-10", time: "05:00" });
  assert.deepEqual(dropPatch("task", { start: base.start, due: "2026-12-10", due_time: "09:00" }, { day: "2026-12-10", min: 10 * 60 + 28 }), { field: "due", value: "2026-12-10", old: "2026-12-10", time: "10:30", oldTime: "09:00" }, "אותו יום, שעה אחרת = שינוי");
  assert.deepEqual(dropPatch("task", { start: base.start, due: "2026-12-10", due_time: "09:00" }, { day: "2026-12-12" }), { field: "due", value: "2026-12-12", old: "2026-12-10", time: "09:00", oldTime: "09:00" }, "נגרר רק ליום: השעה נשארת");
  assert.equal(dropPatch("task", { start: base.start, due: "2026-12-10", due_time: "10:30" }, { day: "2026-12-10", min: 630 }), null, "אותו יום ואותה שעה = כלום");
  assert.equal(dropPatch("task", { start: base.start, due: "2026-12-10" }, { day: "2026-12-10" }), null);
  assert.equal(dropPatch("task", { start: base.start }, { day: "bad" }), null);
  assert.equal(dropText({ day: "2026-12-10", min: 615 }), "יום ה׳ 10.12 · 10:15");
  assert.equal(dropText({ day: "2026-12-12" }), "שבת 12.12");
});

ok("מקרא: 4 סוגים בסדר, צבע מההגדרות (שינוי של מנהל) או ברירת מחדל; ספירה לפי סוג", () => {
  // משימות + כל קטגוריות הפגישה (calCats.MEETING_CATS: מקום אחד)
  assert.deepEqual(MEETING_KINDS.map((k) => k.label), ["משימות", "פגישה עם לקוח חדש", "לקוח קיים / סבב לוקיישנים", "לקוח & ספק", "פגישה"]);
  assert.deepEqual(legendItems().map((k) => k.color), ["teal", "violet", "gold", "blue", "violet"]);
  const custom = legendItems({ calendar_cats: JSON.stringify([{ id: "new_client", label: "חדשים", color: "pink" }]) });
  assert.equal(custom.find((k) => k.id === "new_client")?.color, "pink");
  assert.deepEqual([kindOf({ task_id: "x", cat: "meeting" }), kindOf({ cat: "supplier_client" }), kindOf({ cat: "event" })], ["tasks", "supplier_client", null]);
  assert.deepEqual(countByKind([{ cat: "new_client" }, { cat: "new_client" }, { task_id: "t" }, { cat: "existing_client" }, { cat: "followup" }]), { tasks: 1, new_client: 2, existing_client: 1, supplier_client: 0, meeting: 0 });
});

ok("הדפסת לו״ז: A4, שם + תאריך + מקום, לפי השעה (אחרי חצות בסוף), עמודת אחראי רק כשיש, HTML מוברח", () => {
  const html = timelinePrintHtml(
    { name: "דנה <script>alert(1)</script>", event_type: "חתונה", event_date: "2027-05-01", venue: "אולם & גן" },
    { timeline: [{ id: "b", time: "00:30", title: "סיום" }, { id: "a", time: "19:00", title: "קבלת פנים" }, { id: "c", time: "20:30", title: "חופה", who: "רב" }], plan: { contact_name: "אמא", contact_phone: "050" } } as never,
  );
  assert.match(html, /@page\{size:A4/);
  assert.ok(!html.includes("<script>alert"), "מוברח");
  assert.match(html, /דנה &lt;script&gt;/);
  assert.match(html, /אולם &amp; גן/);
  assert.ok(html.indexOf("קבלת פנים") < html.indexOf("חופה") && html.indexOf("חופה") < html.indexOf("סיום"));
  assert.match(html, /<th>אחראי<\/th>/);
  assert.match(html, /איש קשר ביום האירוע: אמא · 050/);
  const noWho = timelinePrintHtml({ name: "x", event_type: "חתונה" } as never, { timeline: [{ id: "a", time: "19:00", title: "y" }], plan: {} } as never);
  assert.ok(!noWho.includes("אחראי"));
});

console.log(`\n${n} בדיקות גרירה / מקרא / הדפסה עברו ✓`);
