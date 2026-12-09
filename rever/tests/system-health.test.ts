// "מצב המערכת" (src/lib/systemHealth.ts): ירוק / כתום / אדום לכל שורה, טקסט ופעולה. סינתטי
import assert from "node:assert/strict";
import { anyRed, dupPairs, healthRows } from "../src/lib/systemHealth";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const now = new Date("2026-12-09T10:00:00Z");
const minsAgo = (m: number) => new Date(now.getTime() - m * 60000).toISOString();
const base = { leads: [], members: [{ id: "a", active: true, google_email: "a@example.com" }], now };
const row = (rows: ReturnType<typeof healthRows>, id: string) => rows.find((r) => r.id === id)!;

ok("יומן Google: עד 15 דק׳ ירוק, 15–60 כתום, מעל / תקלה / לא מחובר אדום", () => {
  const g = (m: number | null, extra = {}) => row(healthRows({ ...base, server: null, gcal: { connected: true, last_sync: m === null ? null : minsAgo(m), ...extra } }), "gcal").state;
  assert.deepEqual([g(5), g(30), g(90), g(5, { error: "פג" })], ["green", "amber", "red", "red"]);
  assert.equal(row(healthRows({ ...base, server: null, gcal: null }), "gcal").state, "red");
  assert.equal(row(healthRows({ ...base, server: null, gcal: { connected: false } }), "gcal").text, "לא מחובר");
});

ok("גיבוי: אף פעם = אדום 'חסר מפתח בשרת'; עד 26 שעות ירוק; ישן / תקלה אדום", () => {
  const b = (server: object) => row(healthRows({ ...base, gcal: null, server }), "backup");
  assert.deepEqual([b({ backup_last: null }).state, b({ backup_last: null }).text], ["red", "הגיבוי הלילי לא רץ – חסר מפתח בשרת"]);
  assert.equal(b({ backup_last: { at: minsAgo(60 * 8), rows: 2200 }, backup_age_hours: 8 }).state, "green");
  assert.equal(b({ backup_last: { at: minsAgo(60 * 40) }, backup_age_hours: 40 }).state, "red");
  assert.equal(b({ backup_last: { at: minsAgo(60 * 30) }, backup_age_hours: 30, backup_error: { at: minsAgo(10), error: "הגיבוי נכשל" } }).text, "הגיבוי נכשל");
});

ok("תיקי אירוע 'לא הורץ' + בדיקה; לידים מהגיליון; כפולים = זוגות (פעם אחת לזוג) עם קישור; צוות בלי מייל; שגיאות", () => {
  const leads = [
    { id: "x", dup_suspect: JSON.stringify([{ id: "y", reason: "r" }]) },
    { id: "y", dup_suspect: JSON.stringify([{ id: "x", reason: "r" }, { id: "gone", reason: "r" }]) },
    { id: "z" },
  ];
  assert.equal(dupPairs(leads), 1);
  const rows = healthRows({ leads, members: [{ id: "a", active: true }, { id: "b", active: true, google_email: "b@example.com" }, { id: "c", active: false }], now, server: { backup_last: null, errors_7d: 3 }, gcal: { connected: true, last_sync: minsAgo(2), intake: { sheet_id: "s", last_run: minsAgo(5), error: null }, events_import: { last: null, running: null } } });
  assert.deepEqual([row(rows, "events").text, row(rows, "events").action?.label], ["לא הורץ", "בדיקה"]);
  assert.equal(row(rows, "intake").state, "green");
  assert.deepEqual([row(rows, "dups").text, row(rows, "dups").action?.href], ['1 זוגות "אולי כפול"', "/leads?status=dup"]);
  assert.equal(row(rows, "team").text, "1 מתוך 2 בלי מייל Google");
  assert.deepEqual([row(rows, "errors").state, row(rows, "errors").text], ["amber", "3 שגיאות ב-7 הימים האחרונים"]);
  assert.equal(row(rows, "readonly").state, "green");
  assert.ok(anyRed(rows)); // גיבוי
  assert.deepEqual(rows.map((r) => r.id), ["gcal", "readonly", "intake", "events", "backup", "dups", "team", "errors"]);
});
console.log(`\n${n} בדיקות "מצב המערכת" עברו`);
