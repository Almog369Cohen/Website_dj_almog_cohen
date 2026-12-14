// ב5 (משימה מהיומן = המשימה עצמה) + ב8 (⭐ ידני גובר על החוק) + ב7 (wa.me עם טקסט). סינתטי
import assert from "node:assert/strict";
import { agendaItems } from "../src/lib/agenda";
import { IMPORTANT_RULE_TEXT, STAR_OFF_TEXT, STAR_ON_TEXT, importantNow, manualStars, watchMap, watchSetAt } from "../src/lib/leads";
import { matches } from "../supabase/functions/_shared/leadRules.ts";
import { waLink } from "../src/lib/whatsapp";
import type { DB } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const DAY = 86400000;
const NOW = Date.parse("2026-12-14T10:00:00Z");
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();

const base = (x: Partial<DB>): DB => ({ leads: [], activities: [], calendar_items: [], tasks: [], members: [], templates: [], settings: [], ...x }) as unknown as DB;

ok("ב5: פריט מהיומן שהפך למשימת צוות (cal_item_id) נפתח כמשימה, ניתן לסימון, ומוצג פעם אחת", () => {
  const db = base({
    calendar_items: [{ id: "g1", kind: "meeting", title: "פולואפ: דנה ויובל", start: "2026-12-15T08:00:00Z", ends_at: "2026-12-15T08:30:00Z", cat: "custom1", source: "google", gcal_id: "x" }] as DB["calendar_items"],
    tasks: [{ id: "t1", title: "פולואפ: דנה ויובל", status: "open", due: "2026-12-15", cal_item_id: "g1" }] as DB["tasks"],
  });
  const items = agendaItems(db);
  assert.equal(items.length, 1, "המשימה לא מוצגת פעמיים");
  assert.equal(items[0].task_id, "t1");
  assert.equal(items[0].checkable, true);
  assert.equal(items[0].status, undefined);
  // בוצע במשימה = מחוק ביומן; "להסתיר מה שבוצע" = לא מוצג
  db.tasks[0].status = "done";
  assert.equal(agendaItems(db)[0].status, "done");
  assert.equal(agendaItems(db, { showDone: false }).length, 0);
  // ✅ בגוגל אבל המשימה פתוחה: המשימה קובעת
  db.tasks[0].status = "open";
  db.calendar_items[0].title = "פולואפ: דנה ויובל ✅";
  assert.equal(agendaItems(db)[0].status, undefined);
  // הפריט נמחק מהיומן: המשימה עדיין ביומן ("משימה: …")
  const lone = base({ tasks: db.tasks });
  assert.deepEqual(agendaItems(lone).map((a) => [a.task_id, a.title]), [["t1", "משימה: פולואפ: דנה ויובל"]]);
});

ok("ב5: פריט משימות בלי משימת צוות נשאר ניתן לסימון (נשמר רק במערכת); פגישה רגילה לא", () => {
  const db = base({
    calendar_items: [
      { id: "c1", kind: "meeting", title: "להזמין תאורה", start: "2026-12-15T08:00:00Z", cat: "tasks", source: "google" },
      { id: "c2", kind: "meeting", title: "פגישה עם זוג", start: "2026-12-15T09:00:00Z", cat: "new_client" },
    ] as DB["calendar_items"],
  });
  const [a, b] = agendaItems(db);
  assert.equal(a.checkable, true);
  assert.equal(a.task_id, undefined);
  assert.equal(b.checkable, undefined);
});

ok("ב8: ⭐ ידני גובר על החוק לשני הכיוונים; הרישום האחרון קובע; פולו אפ חדש אחרי ההורדה מחזיר את החוק", () => {
  const leads = [
    { id: "auto", status: "talk", handling_status: "לא זמין", last_contact: ago(2) },
    { id: "plain", status: "talk", handling_status: "בטיפול", last_contact: ago(2) },
    { id: "won", status: "won", handling_status: "", last_contact: ago(2) },
  ];
  const A = (lead_id: string, text: string, d: number) => ({ lead_id, kind: "status", text, at: ago(d) });
  assert.deepEqual([...watchMap({ leads, activities: [] }, NOW).keys()], ["auto"]);
  const acts = [A("plain", STAR_ON_TEXT, 1), A("auto", STAR_OFF_TEXT, 1), A("won", STAR_ON_TEXT, 1)];
  const m = watchMap({ leads, activities: acts }, NOW);
  assert.deepEqual([...m.keys()], ["plain"], "ידני: plain חשוב, auto הוסר, ליד סגור לא");
  assert.equal(m.get("plain")!.manual, true);
  // הורדה אחרי סימון: האחרון קובע
  assert.equal(watchMap({ leads, activities: [...acts, A("plain", STAR_OFF_TEXT, 0.5)] }, NOW).has("plain"), false);
  // אחרי 30 יום עדיין חשוב (ידני = בלי ספירה)
  assert.equal(watchMap({ leads, activities: acts }, NOW + 30 * DAY).has("plain"), true);
  // מצב טיפול "פולו אפ" שנקבע שוב אחרי ההורדה: החוק חוזר
  const again = [...acts, A("auto", 'מצב טיפול: "לא זמין"', 0.2)];
  assert.equal(watchMap({ leads, activities: again }, NOW).has("auto"), true);
  assert.equal(manualStars(acts).get("auto")!.on, false);
  assert.ok(importantNow(leads[1], watchSetAt(acts), manualStars(acts), NOW));
  assert.ok(IMPORTANT_RULE_TEXT.includes("פולואפ") && IMPORTANT_RULE_TEXT.includes("ידנית"));
});

ok("ב8: חוקים אוטומטיים ('לא ⭐ חשוב') מכבדים את הסימון הידני", () => {
  const l = { id: "p", name: "p", status: "talk", created_at: ago(100), handling_status: "בטיפול" };
  const acts = [{ lead_id: "p", kind: "status", text: STAR_ON_TEXT, at: ago(1) }];
  const x = (a: typeof acts) => ({ now: NOW, setAt: new Map(), watchAt: watchSetAt(a), stars: manualStars(a) });
  assert.equal(matches({ k: "not_watch" }, l as never, x([])), true);
  assert.equal(matches({ k: "not_watch" }, l as never, x(acts)), false);
});

ok("ב7: וואטסאפ = wa.me/972… עם הטקסט מקודד (לא שולח לבד)", () => {
  assert.equal(waLink("050-123 4567", "היי דנה, מה נשמע? & ?="), "https://wa.me/972501234567?text=" + encodeURIComponent("היי דנה, מה נשמע? & ?="));
});
