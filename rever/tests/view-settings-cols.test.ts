/**
 * דף הזוג בשרת Next (access.ts buildView) קורא מההגדרות רק את VIEW_SETTINGS_COLS, ו-Edge (Code.gs clientView_) מקבל את כל השורה.
 * הבדיקה: עם הגדרות מלאות (כל העמודות), הפלט של Next (רק העמודות ברשימה) שווה לפלט של Edge (השורה המלאה).
 * נכשל אם clientView מתחיל לקרוא עמודה שלא ברשימה (כמו client_task_template לפני 13.12: הזוג קיבל הצעות שונות). נתונים סינתטיים בלבד.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { clientReadiness, clientView } from "../src/lib/portal";
import { planView } from "../src/lib/events";
import { sanitizeClientTaskTemplate } from "../src/lib/tasks";
import { sanitizeCheckTemplate } from "../src/lib/eventTemplates";
import type { DB, EventPlan, Lead } from "../src/lib/types";

const CODE = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
const ACCESS = readFileSync(new URL("../src/lib/server/access.ts", import.meta.url), "utf8");
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(CODE, ctx);

let n = 0;
const errors: unknown[] = [];
const ok = (name: string, fn: () => void) => {
  n++;
  try {
    fn();
    console.log("  ✓ " + name);
  } catch (e) {
    errors.push(e);
    console.log("  ✗ " + name + "\n    " + String(e).split("\n").join("\n    "));
  }
};

// הרשימה מתוך הקוד (access.ts מייבא server-only ו-Supabase, אז קוראים את הטקסט)
const COLS = JSON.parse(ACCESS.match(/export const VIEW_SETTINGS_COLS = (\[[^\]]*\]);/)![1]) as string[];
// כל עמודות settings לפי הסכמה ב-Code.gs
const SCHEMA = JSON.parse("[" + CODE.match(/^\s*settings: \["הגדרות", \[(.*)\]\],$/m)![1] + "]") as [string, string][];

const SECTIONS = { status: true, tasks: true, timeline: true, details: true, payments: true, suppliers: true, producer: true, producer_phone: true };
const FULL: Record<string, unknown> = Object.fromEntries(SCHEMA.map(([k]) => [k, "x-" + k]));
Object.assign(FULL, {
  id: "main",
  business_name: "רבר הפקות",
  contact_phone: "0500000009",
  vat_rate: 17,
  labels: JSON.stringify({ portal_title: "האירוע שלכם" }),
  supplier_layout: "cards",
  client_task_template: sanitizeClientTaskTemplate({ wedding: { base: [], suggest: [{ title: "בדיקת הצעה מהתבנית", group: "pre" }] } }),
  check_template: sanitizeCheckTemplate({ items: [{ id: "contract", hidden: true }] }),
  task_template: "",
  lead_statuses: "",
  calendar_cats: "",
  sheet_map: "",
  lead_views: "",
  task_view: "",
  task_bundles: "",
});

const lead = { id: "e", name: "זוג בדיקה", status: "won", event_type: "חתונה", event_date: "2027-06-10", venue: "אולם", guests: 200, phone: "0", source: "x", created_at: "x", assigned_to: "m1" } as unknown as Lead;
const plan = {
  id: "e",
  portal_sections: JSON.stringify(SECTIONS),
  client_tasks: "[]",
  client_steps: JSON.stringify(["contract", "timeline", "music"]),
  checklist: JSON.stringify({ contract: true }),
  timeline: JSON.stringify([{ id: "t1", time: "20:00", title: "קבלת פנים", show_client: true }]),
} as unknown as EventPlan;
const members = [{ id: "m1", name: "מפיק", title: "מפיק", phone: "0501111111" }];

const next = (s: Record<string, unknown>) =>
  JSON.parse(JSON.stringify(clientView({ lead, plan, db: { payments: [], docs: [], settings: [s], members, suppliers: [] } as unknown as DB })));
const edge = (s: Record<string, unknown>) => JSON.parse(JSON.stringify((ctx.clientView_ as (...x: unknown[]) => unknown)(lead, plan, [], [], [s], members, [])));
const only = (o: Record<string, unknown>, cols: string[]) => Object.fromEntries(cols.filter((k) => k in o).map((k) => [k, o[k]]));

console.log("עמודות ההגדרות של דף הזוג (Next מול Edge)");

ok("הרשימה כוללת את client_task_template, וכל עמודה בה קיימת בסכמה", () => {
  assert.ok(COLS.includes("client_task_template"), COLS.join(","));
  const known = new Set(SCHEMA.map(([k]) => k));
  for (const c of COLS) assert.ok(known.has(c), "עמודה לא בסכמה: " + c);
});

ok("Next (רק VIEW_SETTINGS_COLS) = Edge (כל השורה), כל החלקים דלוקים", () => {
  const a = next(only(FULL, COLS));
  assert.ok(a.tasks?.suggest?.length, "ההצעות מהתבנית הגיעו גם ב-Next");
  assert.deepEqual(a, edge(FULL));
});

ok("וגם Next עם כל השורה = Next עם הרשימה (clientView לא קורא עמודה מחוץ לרשימה)", () => {
  assert.deepEqual(next(only(FULL, COLS)), next(FULL));
});

ok("לפני התיקון: בלי client_task_template ב-Next ההצעות שונות מ-Edge (הבדיקה תופסת את הבאג)", () => {
  const without = COLS.filter((c) => c !== "client_task_template");
  assert.notDeepEqual(next(only(FULL, without)).tasks, edge(FULL).tasks);
});

ok("מרכז השליטה (clientReadiness) מציג בדיוק את האחוז והשלבים שהזוג מקבל", () => {
  const v = next(only(FULL, COLS));
  const r = clientReadiness(planView(plan, lead, 17, true), plan.client_steps);
  assert.equal(r.pct, v.readiness);
  assert.deepEqual(r.steps, v.steps);
  assert.deepEqual(r.ids, ["contract", "timeline", "music"].filter((id) => r.ids.includes(id)));
});

assert.deepEqual(errors, [], String(errors[0]));
console.log(`\nכל ${n} בדיקות עמודות ההגדרות עברו`);
