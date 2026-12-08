/** חיפוש בכל המערכת (src/lib/globalSearch.ts, ⌘K): קיבוץ לפי סוג, ליד מול אירוע, טלפון בלי מקפים, תקרה לקבוצה, מהירות. נתונים סינתטיים */
import assert from "node:assert/strict";
import { PER_GROUP, globalSearch } from "../src/lib/globalSearch";
import type { DB } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const db = {
  leads: [
    { id: "l1", name: "דנה ויובל", phone: "050-123-4567", email: "dana@example.com", status: "new", event_type: "חתונה", source: "x", created_at: "2026-01-01", handling_status: "פולו אפ" },
    { id: "l2", name: "שירן ועומר", phone: "052-000-1111", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01", event_date: "2026-12-28", venue: "אולם הגן" },
    ...Array.from({ length: 1200 }, (_, i) => ({ id: "s" + i, name: "זוג בדיקה " + i, phone: "054" + String(i).padStart(7, "0"), status: "new", event_type: "חתונה", source: "x", created_at: "2026-01-01" })),
  ],
  suppliers: [{ id: "sp1", name: "פרחי הגן", category: "design", instagram: "flowers.il", phone: "053-9999999", active: true }],
  calendar_items: [
    { id: "c1", kind: "meeting", title: "פגישה עם דנה ויובל", start: "2099-01-02T10:00:00Z" },
    { id: "c2", kind: "meeting", title: "פגישה ישנה עם דנה", start: "2001-01-02T10:00:00Z" },
  ],
  tasks: [
    { id: "t1", title: "לשלוח לדנה הצעת מחיר", status: "open", assignee: "m1", due: "2026-12-10" },
    { id: "t2", title: "דנה: משימה של הזוג", status: "open", who: "couple" },
    { id: "t3", title: "דנה: הושלם", status: "done" },
  ],
  members: [{ id: "m1", name: "גל" }],
} as unknown as Pick<DB, "leads" | "suppliers" | "calendar_items" | "tasks" | "members">;

ok("ריק = בלי תוצאות; לפי סוג בסדר קבוע: לידים, אירועים, ספקים, משימות, יומן", () => {
  assert.deepEqual(globalSearch(db, "  "), []);
  const g = globalSearch(db, "דנה");
  assert.deepEqual(g.map((x) => x.type), ["lead", "task", "calendar"]);
  assert.equal(g[0].hits[0].href, "/leads/view?id=l1");
});
ok("ליד שנסגר = אירוע (לכרטיס האירוע); ספק לפי אינסטגרם; טלפון עם / בלי מקפים; מייל", () => {
  const e = globalSearch(db, "שירן");
  assert.equal(e[0].type, "event");
  assert.equal(e[0].hits[0].href, "/events/view?id=l2");
  assert.equal(globalSearch(db, "flowers")[0].hits[0].id, "sp1");
  assert.equal(globalSearch(db, "0501234567")[0].hits[0].id, "l1");
  assert.equal(globalSearch(db, "050-123-4567")[0].hits[0].id, "l1");
  assert.equal(globalSearch(db, "DANA@example")[0].hits[0].id, "l1");
});
ok("משימות: בלי משימות הזוג, פתוחות לפני שהושלמו; יומן: הקרובים קודם", () => {
  const t = globalSearch(db, "דנה").find((x) => x.type === "task")!;
  assert.deepEqual(t.hits.map((h) => h.id), ["t1", "t3"]);
  assert.match(t.hits[0].sub!, /גל/);
  const c = globalSearch(db, "דנה").find((x) => x.type === "calendar")!;
  assert.deepEqual(c.hits.map((h) => h.id), ["c1", "c2"]);
});
ok(`עד ${PER_GROUP} לקבוצה עם הסה"כ; 1,200 לידים: כל הקשה מתחת ל-30ms`, () => {
  globalSearch(db, "זוג"); // בניית המטמון
  const t0 = performance.now();
  const g = globalSearch(db, "זוג בדיקה");
  const ms = performance.now() - t0;
  assert.equal(g[0].hits.length, PER_GROUP);
  assert.equal(g[0].total, 1200);
  assert.ok(ms < 30, `איטי: ${ms}ms`);
});
console.log(`\nכל ${n} בדיקות החיפוש בכל המערכת עברו`);
