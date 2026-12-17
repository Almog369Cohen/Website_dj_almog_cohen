/** תצוגת טבלת הכספים לכל עובד (סעיף 42, סקיצה 16.12): ניקוי ההגדרה השמורה, ועמודות לפי הרשאה / מוזמנים */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MONEY_COLS, moneyColsFor, sanitizeMoneyView } from "../src/lib/moneyView";

assert.deepEqual(sanitizeMoneyView(null), { mode: "table", hide: [] });
assert.deepEqual(sanitizeMoneyView({ mode: "narrow", hide: ["detail", "detail", "price", "service", 7, "x"] }), { mode: "narrow", hide: ["detail"] }, "שירות ומחיר לא ניתנים להסתרה; כפולים וזבל נזרקים");
assert.deepEqual(sanitizeMoneyView({ mode: "cards" }).mode, "table", "כרטיסים = טלפון בלבד, לא נבחר");
assert.deepEqual(moneyColsFor({ perHead: false, canMark: false }).map((c) => c.id), ["supplier", "detail", "show"]);
assert.equal(moneyColsFor({ perHead: true, canMark: true }).length, MONEY_COLS.length);
const SRC = readFileSync(new URL("../src/components/MoneyPanel.tsx", import.meta.url), "utf8");
for (const c of MONEY_COLS) assert.ok(SRC.includes(`vis("${c.id}")`), `עמודה ${c.id} מחוברת להסתרה בטבלה`);
assert.ok(SRC.includes("hideOn = wide && mv.mode === \"table\""), "הסתרה רק בתצוגת טבלה רחבה: בטבלה הצרה ובטלפון כל השדות לעריכה");
console.log("✓ 6 בדיקות תצוגת כספים");
