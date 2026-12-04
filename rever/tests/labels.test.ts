/** טקסטים ערוכים: ניקוי זהה בשני השרתים, רק client.* לזוג, בלי HTML, ומפתחות קבועים */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { DEFAULT_LABELS, L, cleanLabel, clientLabels, sanitizeLabels, setLabelOverrides } from "../src/lib/labels";
import { clientView } from "../src/lib/portal";
import { STATUSES, statusLabel, type DB, type EventPlan, type Lead } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
const gas = (name: string, ...a: unknown[]) => (ctx[name] as (...x: unknown[]) => unknown)(...a);

const raw = JSON.stringify({
  "nav.leads": "  פניות  חדשות ",
  "client.status": "<img src=x onerror=alert(1)>איפה אנחנו",
  "client.details": "x".repeat(300),
  "client.empty": "   ",
  "tab.guests": "אורחים\u0000\u0007",
  "BAD KEY": "x",
  "constructor": "x",
  "a.b.c.d": "x",
  "nav.today": 5,
});

ok("ניקוי זהה ב-TS וב-Code.gs: בלי תגיות, בלי תווי בקרה, עד 120 תווים, בלי ריקים ומפתחות לא תקינים", () => {
  assert.equal(sanitizeLabels(raw), gas("sanitizeLabels_", raw));
  const o = JSON.parse(sanitizeLabels(raw));
  assert.equal(o["nav.leads"], "פניות חדשות");
  assert.equal(o["client.status"], "img src=x onerror=alert(1)איפה אנחנו"); // בלי < > אין תגית
  assert.ok(!sanitizeLabels(raw).includes("<"));
  assert.equal(o["client.details"].length, 120);
  assert.equal(o["tab.guests"], "אורחים");
  assert.equal(o["nav.today"], "5");
  for (const bad of ["client.empty", "BAD KEY", "constructor", "a.b.c.d"]) assert.ok(!Object.hasOwn(o, bad), bad);
  for (const v of ["", "<b>", "a\nb", "x".repeat(200)]) assert.equal(cleanLabel(v), gas("cleanLabel_", v));
  assert.equal(sanitizeLabels("not json"), "{}"); assert.equal(sanitizeLabels("[1]"), "{}");
});

ok("לדף הזוג רק client.* (שני השרתים), ו-clientView שולח אותם", () => {
  assert.deepEqual(clientLabels(raw), JSON.parse(JSON.stringify(gas("clientLabels_", raw))));
  assert.deepEqual(Object.keys(clientLabels(raw)).sort(), ["client.details", "client.status"]);
  const lead = { id: "e", name: "דנה", status: "won", event_type: "חתונה", phone: "0", source: "x", created_at: "x" } as Lead;
  const plan = { id: "e", portal_enabled: true } as EventPlan;
  const db = { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר", labels: raw }], members: [] } as unknown as DB;
  const ts = clientView({ lead, plan, db });
  const gs = JSON.parse(JSON.stringify(gas("clientView_", lead, plan, [], [], db.settings, [], [])));
  assert.deepEqual(gs.labels, JSON.parse(JSON.stringify(ts.labels)));
  assert.ok(!JSON.stringify(ts).includes("פניות"), "טקסט של הצוות דלף לזוג");
});

ok("בדפדפן: טקסט ערוך גובר, אחרת ברירת מחדל; סטטוס לפי id והטקסט רק לתצוגה", () => {
  setLabelOverrides(JSON.stringify({ "status.won": "סגרנו!", "nav.leads": "פניות" }));
  assert.equal(L("nav.leads"), "פניות");
  assert.equal(L("nav.events"), DEFAULT_LABELS["nav.events"]);
  assert.equal(statusLabel("won"), "סגרנו!");
  assert.equal(STATUSES.find((s) => s.id === "won")!.label, "סגרנו!");
  assert.ok(STATUSES.some((s) => s.id === "won")); // הלוגיקה לפי id, לא לפי טקסט
  setLabelOverrides("{}");
  assert.equal(statusLabel("won"), "נסגר");
});

ok("כל מפתח עומד בפורמט, וכל טקסט ברירת מחדל עד 120 תווים", () => {
  for (const [k, v] of Object.entries(DEFAULT_LABELS)) {
    assert.match(k, /^[a-z_]{1,20}(\.[a-z_]{1,40}){1,2}$/, k);
    assert.ok(v.length <= 120 && !/[<>]/.test(v), k);
  }
});
console.log(`כל ${n} בדיקות הטקסטים עברו`);
