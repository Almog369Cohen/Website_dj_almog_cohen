// יומן: קטגוריות צבע, תצוגות יום/שבוע/חודש, ופריסת פריטים חופפים
import assert from "node:assert/strict";
import { BUILTIN_CATS, MAX_CATS, MAX_LANES, planCatDelete, isTaskItem, agendaItems, isManualWedding, calendarCats, catOf, dayKeyOf, daysInRange, endOf, groupByDay, layoutDay, layoutLanes, sanitizeCats, stepCursor, viewDays, weekStart } from "../src/lib/agenda";
import type { DB } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const at = (s: string) => new Date(s).toISOString(); // זמן מקומי

ok("קטגוריות: שלוש קבועות תמיד קיימות; שם וצבע ניתנים לשינוי; ערכים לא תקינים נזרקים", () => {
  // עוד לא נשמרו קטגוריות: הקבועות + ארבע הקטגוריות של רבר (כמו בגוגל), בלי לחתוך את השם הארוך
  const defaults = [...BUILTIN_CATS.map((b) => b.id), "new_client", "supplier_client", "existing_client"]; // "משימות" קבועה (ב-BUILTIN_CATS)
  assert.deepEqual(calendarCats({}).map((c) => c.id), defaults);
  assert.deepEqual(calendarCats({ calendar_cats: "{bad" }).map((c) => c.id), defaults);
  assert.equal(calendarCats({}).find((c) => c.id === "existing_client")!.label, "סבב אולמות\\פגישת לקוח");
  // יומן Google של קטגוריה (סנכרון) נשמר; ברירת מחדל לפגישות רק עם יומן
  const g = calendarCats({ calendar_cats: JSON.stringify([{ id: "k9", label: "x", color: "red", gcal_calendar_id: "cal-9", gcal_calendar_name: "יומן", gcal_default: true }, { id: "k8", label: "y", color: "red", gcal_default: true }]) }).slice(BUILTIN_CATS.length);
  assert.deepEqual(g.map((c) => [c.gcal_calendar_id, c.gcal_default]), [["cal-9", true], [undefined, undefined]]);
  const c = sanitizeCats([{ id: "meeting", label: "פגישת מכירה", color: "blue" }, { id: "k1", label: " חזרות ", color: "teal" }, { id: "k2", label: "", color: "red" }, { id: "k3", label: "x", color: "#ff0000" }, { id: "k1", label: "כפול", color: "red" }, "junk"]);
  assert.deepEqual(c.map((x) => [x.id, x.label, x.color]), [["event", "אירוע", "green"], ["meeting", "פגישת מכירה", "blue"], ["followup", "פולואפ", "orange"], ["tasks", "משימות", "teal"], ["k1", "חזרות", "teal"], ["k3", "x", "gray"]]);
  const many = sanitizeCats(Array.from({ length: 30 }, (_, i) => ({ id: "k" + i, label: "c" + i, color: "red" })));
  assert.equal(many.length, MAX_CATS);
});

ok("צבע של פריט: לפי הקטגוריה שלו; קטגוריה שנמחקה חוזרת לצבע של הסוג", () => {
  const cats = sanitizeCats([{ id: "k1", label: "חזרות", color: "teal" }]);
  assert.equal(catOf(cats, "k1", "meeting").color, "teal");
  assert.equal(catOf(cats, "deleted", "followup").color, "orange");
  assert.equal(catOf(cats, "deleted").id, "meeting");
});

ok("פריטי היומן מקבלים קטגוריה: ידני לפי מה שנבחר, אירוע של לקוח = אירוע, פולואפ = פולואפ", () => {
  const db = {
    calendar_items: [{ id: "c1", kind: "meeting", title: "פגישה", start: at("2026-12-01T10:00"), cat: "k1", ends_at: at("2026-12-01T11:30") }, { id: "c2", kind: "followup", title: "תזכורת", start: at("2026-12-01T12:00") }],
    leads: [
      { id: "L1", name: "דנה", status: "won", event_type: "חתונה", event_date: "2026-12-10" },
      { id: "L2", name: "יוסי", status: "talk", event_type: "חתונה", next_followup: at("2026-12-02T09:00") },
    ],
  } as unknown as DB;
  const a = agendaItems(db);
  const by = (k: string) => a.find((x) => x.key === k)!;
  assert.equal(by("cc1").cat, "k1"); assert.equal(by("cc1").end, at("2026-12-01T11:30"));
  assert.equal(by("cc2").cat, "followup");
  assert.equal(by("eL1").cat, "event"); assert.equal(by("eL1").allDay, true);
  assert.equal(by("fL2").cat, "followup");
});

ok("תצוגות: יום = יום אחד, שבוע = ראשון עד שבת, חודש = שבועות שלמים", () => {
  const d = new Date(2026, 10, 26); // חמישי 26.11.26
  assert.deepEqual(viewDays("day", d).map(ymd), ["2026-11-26"]);
  const w = viewDays("week", d).map(ymd);
  assert.deepEqual([w[0], w[6], w.length], ["2026-11-22", "2026-11-28", 7]);
  assert.equal(weekStart(new Date(2026, 10, 22)).getDate(), 22); // ראשון נשאר ראשון
  const m = viewDays("month", d);
  assert.equal(m.length % 7, 0); assert.equal(ymd(m[0]), "2026-11-01"); assert.ok(m.some((x) => ymd(x) === "2026-11-30"));
  assert.equal(m[0].getDay(), 0);
});

ok("קדימה/אחורה: יום, שבוע וחודש (כולל מעבר שנה)", () => {
  const d = new Date(2026, 11, 31);
  assert.equal(ymd(stepCursor("day", d, 1)), "2027-01-01");
  assert.equal(ymd(stepCursor("3day", d, 1)), "2027-01-03");
  assert.deepEqual(viewDays("3day", d).map(ymd), ["2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.equal(ymd(stepCursor("week", d, -1)), "2026-12-24");
  assert.equal(ymd(stepCursor("month", d, 1)), "2027-01-01");
});

ok("סוף פריט: מה שנשמר; בלי סוף, או סוף לפני ההתחלה = שעה", () => {
  assert.equal(endOf({ start: at("2026-12-01T10:00"), end: at("2026-12-01T12:00") }).toISOString(), at("2026-12-01T12:00"));
  assert.equal(endOf({ start: at("2026-12-01T10:00") }).toISOString(), at("2026-12-01T11:00"));
  assert.equal(endOf({ start: at("2026-12-01T10:00"), end: at("2026-12-01T09:00") }).toISOString(), at("2026-12-01T11:00"));
});

ok("פריסה בתצוגת שעות: חופפים זה לצד זה, לא חופפים ברוחב מלא", () => {
  const day = new Date(2026, 11, 1);
  const r = layoutDay(
    [
      { key: "a", start: at("2026-12-01T10:00"), end: at("2026-12-01T12:00") },
      { key: "b", start: at("2026-12-01T11:00") },
      { key: "c", start: at("2026-12-01T11:30"), end: at("2026-12-01T13:00") },
      { key: "d", start: at("2026-12-01T15:00") },
    ],
    day,
  );
  const g = Object.fromEntries(r.map((x) => [x.it.key, x]));
  assert.equal(g.a.top, 600); assert.equal(g.a.bottom, 720);
  assert.notEqual(g.a.col, g.b.col); assert.notEqual(g.b.col, g.c.col); assert.notEqual(g.a.col, g.c.col);
  assert.equal(g.a.cols, 3); assert.equal(g.c.cols, 3);
  assert.deepEqual([g.d.col, g.d.cols], [0, 1]);
  // פריט שעובר את חצות נחתך בסוף היום
  const late = layoutDay([{ key: "x", start: at("2026-12-01T23:30"), end: at("2026-12-02T01:00") }], day)[0];
  assert.equal(late.bottom, 24 * 60);
});

ok("גוגל: ✅/❌ = סטטוס לתצוגה (הכותרת בלי הסימן); 'אירוע X ו-Y' ידני של ליד סגור מוצג פעם אחת ונפתח בכרטיס; ידני = נעול", () => {
  const db = {
    leads: [
      { id: "L1", name: "שירה ועידו", status: "won", event_type: "חתונה", event_date: "2027-05-20" },
      { id: "L2", name: "מאיה ורון", status: "won", event_type: "חתונה", event_date: "2027-07-01" },
    ],
    calendar_items: [
      { id: "g1", kind: "event", title: "אירוע שירה ו-עידו ✅", start: at("2027-05-20T10:00"), all_day: true, source: "google", cat: "event" },
      { id: "g2", kind: "meeting", title: "שיחה עם הצלם ❌", start: at("2026-12-08T10:00"), source: "google", cat: "tasks" },
      { id: "g3", kind: "event", title: "אירוע של מישהו אחר", start: at("2027-07-01T10:00"), all_day: true, source: "google", cat: "event" },
      { id: "c1", kind: "meeting", title: "פגישה ✅ באמצע", start: at("2026-12-09T10:00"), source: "system" },
    ],
  } as unknown as DB;
  const a = agendaItems(db);
  const g1 = a.find((x) => x.key === "cg1")!;
  assert.deepEqual([g1.title, g1.status, g1.locked, g1.lead_id, g1.item_id], ["אירוע שירה ו-עידו", "done", true, "L1", undefined]);
  assert.ok(!a.some((x) => x.key === "eL1")); // בלי כפילות עם תאריך החתונה מהמערכת
  assert.ok(a.some((x) => x.key === "eL2")); // "אירוע של מישהו אחר" לא תואם למאיה ורון
  assert.deepEqual([a.find((x) => x.key === "cg3")!.locked, a.find((x) => x.key === "cg3")!.item_id], [true, "g3"]);
  const g2 = a.find((x) => x.key === "cg2")!;
  assert.deepEqual([g2.title, g2.status, g2.locked], ["שיחה עם הצלם", "cancelled", undefined]);
  assert.deepEqual([a.find((x) => x.key === "cc1")!.title, a.find((x) => x.key === "cc1")!.status], ["פגישה ✅ באמצע", undefined]);
  assert.ok(isManualWedding({ source: "google", kind: "event", title: "אירוע א" }) && !isManualWedding({ source: "system", kind: "event", title: "אירוע א" }));
});

ok("מסלולים (כמו ב-Google): 8 פריטים בין 13:00 ל-18:00 = עד 3 זה לצד זה; פריט קצר לא מצר את כולם; כל אחד מתרחב למסלולים פנויים", () => {
  const day = new Date(2026, 11, 8);
  const T = (h: string) => at(`2026-12-08T${h}`);
  const eight = [
    { key: "a", start: T("13:00"), end: T("14:00") },
    { key: "b", start: T("13:00"), end: T("13:30") },
    { key: "c", start: T("13:30"), end: T("14:30") },
    { key: "d", start: T("14:00"), end: T("15:00") },
    { key: "e", start: T("15:00"), end: T("16:00") },
    { key: "f", start: T("15:15"), end: T("16:15") },
    { key: "g", start: T("16:30"), end: T("17:00") },
    { key: "h", start: T("17:00"), end: T("18:00") },
  ];
  const { placed, more } = layoutLanes(eight, day);
  assert.equal(placed.length, 8);
  assert.equal(more.length, 0);
  const g = Object.fromEntries(placed.map((x) => [x.it.key, x]));
  // אין חפיפה בין פריטים באותו מסלול
  for (const x of placed) for (const y of placed) if (x !== y && x.top < y.bottom && y.top < x.bottom) assert.ok(x.col + x.span <= y.col || y.col + y.span <= x.col, `${x.it.key}/${y.it.key} חופפים`);
  assert.ok(placed.every((x) => x.cols <= MAX_LANES));
  // פריטים לבד: כל הרוחב
  assert.deepEqual([g.g.cols, g.g.span, g.h.cols, g.h.span], [1, 1, 1, 1]);
  // 15:00 ו-15:15: חצי-חצי
  assert.deepEqual([g.e.cols, g.f.cols, g.e.col !== g.f.col], [2, 2, true]);
  assert.ok(placed.every((x) => x.col + x.span <= x.cols));
  // התרחבות: פריט ארוך + שני קצרים פותחים 3 מסלולים; פריט מאוחר יותר במסלול 2 מתרחב על מסלול 3 שהתפנה
  const x = layoutLanes(
    [
      { key: "long", start: T("10:00"), end: T("12:00") },
      { key: "s1", start: T("10:00"), end: T("10:30") },
      { key: "s2", start: T("10:00"), end: T("10:30") },
      { key: "late", start: T("11:00"), end: T("12:00") },
    ],
    day,
  ).placed;
  const k = Object.fromEntries(x.map((p) => [p.it.key, p]));
  assert.deepEqual([k.long.cols, k.late.col, k.late.span, k.s1.span], [3, 1, 2, 1]);
});

ok("מסלולים: יותר מ-3 חופפים = 2 מוצגים + '+N' במסלול השלישי עם הנסתרים; בשבוע (2 מסלולים) = 1 + '+N'", () => {
  const day = new Date(2026, 11, 8);
  const five = ["a", "b", "c", "d", "e"].map((k, i) => ({ key: k, start: at(`2026-12-08T10:0${i}`), end: at("2026-12-08T11:00") }));
  const r = layoutLanes(five, day);
  assert.equal(r.placed.length, 2);
  assert.deepEqual(r.more.map((m) => [m.items.length, m.col, m.cols]), [[3, 2, 3]]);
  assert.deepEqual([...r.placed.map((p) => p.it.key), ...r.more[0].items.map((i) => i.key)].sort(), ["a", "b", "c", "d", "e"], "אף פריט לא אבד");
  const w = layoutLanes(five, day, 2);
  assert.deepEqual([w.placed.length, w.more[0].items.length, w.more[0].col], [1, 4, 1]);
  // רצפים נפרדים של נסתרים = "+N" נפרד לכל אחד
  const two = [...five, ...five.map((x) => ({ key: x.key + "2", start: x.start.replace("T10", "T15"), end: x.end.replace("T11", "T16") }))];
  assert.equal(layoutLanes(two, day).more.length, 2);
  // 3 חופפים בדיוק: אין "+N"
  assert.equal(layoutLanes(five.slice(0, 3), day).more.length, 0);
});

ok("קיבוץ לפי יום: מפתח מקומי, כל-היום קודם ואז לפי שעה; טווח = רק ימים שיש בהם משהו; 20,000 פריטים מהר", () => {
  const its = [
    { key: "1", title: "ב", start: at("2026-12-08T15:00"), allDay: false },
    { key: "2", title: "א", start: at("2026-12-08T09:00"), allDay: false },
    { key: "3", title: "יום שלם", start: at("2026-12-08T00:00"), allDay: true },
    { key: "4", title: "מחר", start: at("2026-12-09T23:30"), allDay: false },
    { key: "5", title: "בעוד שבוע", start: at("2026-12-15T10:00"), allDay: false },
  ];
  const idx = groupByDay(its);
  assert.deepEqual(idx.get("2026-12-08")!.map((x) => x.key), ["3", "2", "1"]);
  assert.deepEqual(idx.get("2026-12-09")!.map((x) => x.key), ["4"]);
  assert.equal(dayKeyOf(at("2026-12-09T23:30")), "2026-12-09");
  assert.deepEqual(daysInRange(idx, new Date(2026, 11, 8), 7), ["2026-12-08", "2026-12-09"]);
  assert.deepEqual(daysInRange(idx, new Date(2026, 11, 8), 8), ["2026-12-08", "2026-12-09", "2026-12-15"]);
  const big = Array.from({ length: 20000 }, (_, i) => ({ key: "k" + i, title: "x" + i, start: new Date(2026, 0, 1 + (i % 700), i % 24, 0).toISOString(), allDay: i % 50 === 0 }));
  const t0 = Date.now();
  const bi = groupByDay(big);
  const t1 = Date.now() - t0;
  assert.equal([...bi.values()].reduce((n, l) => n + l.length, 0), 20000);
  assert.ok(t1 < 1500, `קיבוץ של 20,000 לקח ${t1}ms`);
});

ok("קטגוריות: 'משימות' ו'אירוע' קבועות (נשארות גם אם נמחקו מההגדרות, אפשר לשנות שם וצבע); מחיקה מעבירה חיבור ליומן Google ופריטים", () => {
  // ההגדרות בייצור: tasks ו-new_client נמחקו, followup שונה שם
  const prod = calendarCats({ calendar_cats: JSON.stringify([{ id: "event", label: "אירוע", color: "green", gcal_calendar_id: "prod" }, { id: "meeting", label: "פגישה עם לקוח חדש", color: "violet" }, { id: "followup", label: "פולואפ\\משימה", color: "orange" }, { id: "k1", label: "פגישה שבוטלה", color: "red" }]) });
  assert.deepEqual(prod.map((c) => c.id), ["event", "meeting", "followup", "tasks", "k1"]);
  assert.equal(prod.find((c) => c.id === "tasks")!.label, "משימות");
  assert.equal(prod.find((c) => c.id === "event")!.gcal_calendar_id, "prod", "שם / צבע / מחיקה של אחרות לא נוגעים בחיבור");
  const list = sanitizeCats([{ id: "new_client", label: "לקוח חדש", color: "violet", gcal_calendar_id: "newc", gcal_calendar_name: "פגישה עם לקוח חדש", gcal_default: true }, { id: "k2", label: "אחרת", color: "red" }]);
  // קבועה לא נמחקת
  assert.equal(planCatDelete(list, "tasks", "meeting").recat, null);
  assert.equal(planCatDelete(list, "event", "meeting").list.length, list.length);
  // מחוברת: "להעביר את החיבור" ל-meeting = meeting מקבלת את היומן (וגם ברירת המחדל), והפריטים עוברים אליה
  const mv = planCatDelete(list, "new_client", "meeting", "move");
  assert.deepEqual(mv.recat, { from: "new_client", to: "meeting" });
  const m = mv.list.find((c) => c.id === "meeting")!;
  assert.deepEqual([m.gcal_calendar_id, m.gcal_calendar_name, m.gcal_default, mv.list.some((c) => c.id === "new_client")], ["newc", "פגישה עם לקוח חדש", true, false]);
  // "להפסיק לסנכרן": אף קטגוריה לא מחוברת ליומן, הפריטים עוברים לקטגוריה שנבחרה
  const st = planCatDelete(list, "new_client", "k2", "stop");
  assert.deepEqual([st.list.some((c) => c.gcal_calendar_id === "newc"), st.recat], [false, { from: "new_client", to: "k2" }]);
  // יעד שכבר מחובר ליומן אחר לא מקבל חיבור שני
  const two = sanitizeCats([{ id: "a1", label: "א", color: "red", gcal_calendar_id: "c1" }, { id: "a2", label: "ב", color: "red", gcal_calendar_id: "c2" }]);
  assert.equal(planCatDelete(two, "a1", "a2", "move").list.find((c) => c.id === "a2")!.gcal_calendar_id, "c2");
});

ok("'✓ הושלם' ביומן: משימות ופריטי משימה / תזכורת ניתנים לסימון, פגישות לא; מה שהושלם מחוק או מוסתר לפי 'להציג מה שהושלם'", () => {
  const d = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const db = {
    leads: [], members: [], settings: [],
    tasks: [{ id: "t1", title: "לשלוח חוזה", status: "open", due: d }, { id: "t2", title: "בוצעה", status: "done", due: d }],
    calendar_items: [
      { id: "c1", kind: "meeting", title: "פגישה", start: at(d + "T10:00"), cat: "new_client" },
      { id: "c2", kind: "meeting", title: "משימה מגוגל", start: at(d + "T11:00"), cat: "tasks", source: "google", done_at: "2026-12-08T10:00:00Z" },
      { id: "c3", kind: "followup", title: "תזכורת", start: at(d + "T12:00") },
    ],
  } as unknown as DB;
  const a = agendaItems(db);
  const by = (k: string) => a.find((x) => x.key === k)!;
  assert.deepEqual([by("tt1").checkable, by("tt2").checkable, by("cc1").checkable, by("cc2").checkable, by("cc3").checkable], [true, true, undefined, true, true]);
  assert.deepEqual([by("tt1").status, by("tt2").status, by("cc2").status], [undefined, "done", "done"]);
  const hidden = agendaItems(db, { showDone: false }).map((x) => x.key);
  assert.deepEqual(hidden.sort(), ["cc1", "cc3", "tt1"]);
  assert.ok(isTaskItem({ cat: "tasks" }) && isTaskItem({ kind: "followup" }) && !isTaskItem({ cat: "new_client", kind: "meeting" }));
});

console.log(`כל ${n} בדיקות היומן עברו`);
