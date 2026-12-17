/** תצוגת טבלת הכספים לכל עובד (סעיף 42, סקיצה 16.12): ניקוי ההגדרה השמורה, ועמודות לפי הרשאה / מוזמנים */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MONEY_COLS, MONEY_ORDER_DEFAULT, moneyColsFor, moveMoneyCol, sanitizeMoneyView } from "../src/lib/moneyView";

assert.deepEqual(sanitizeMoneyView(null), { mode: "table", hide: [], order: MONEY_ORDER_DEFAULT });
assert.deepEqual(sanitizeMoneyView({ mode: "narrow", hide: ["detail", "detail", "price", "service", 7, "x"] }), { mode: "narrow", hide: ["detail"], order: MONEY_ORDER_DEFAULT }, "שירות ומחיר לא ניתנים להסתרה; כפולים וזבל נזרקים");
assert.deepEqual(sanitizeMoneyView({ mode: "cards" }).mode, "table", "כרטיסים = טלפון בלבד, לא נבחר");
assert.deepEqual(moneyColsFor({ perHead: false, canMark: false }).map((c) => c.id), ["supplier", "detail", "show"]);
assert.equal(moneyColsFor({ perHead: true, canMark: true }).length, MONEY_COLS.length);
const SRC = readFileSync(new URL("../src/components/MoneyPanel.tsx", import.meta.url), "utf8");
// סדר שמור: עמודות לא מוכרות / כפולות נזרקות, חסרות נוספות בסוף לפי הסדר הרגיל (עמודה חדשה בעתיד לא נעלמת)
assert.deepEqual(sanitizeMoneyView({ order: ["price", "price", "service", "show"] }).order, ["price", "show", ...MONEY_ORDER_DEFAULT.filter((c) => c !== "price" && c !== "show")]);
// הזזה מדלגת על עמודות שלא קיימות בטבלה (בלי "מחירים": שולם / נותר / שיטה / מועד)
const noPay = (c: string) => !["paid", "left", "method", "due", "head"].includes(c);
assert.deepEqual(moveMoneyCol(MONEY_ORDER_DEFAULT, "show", -1, noPay).filter(noPay), ["supplier", "detail", "show", "price"]);
assert.deepEqual(moveMoneyCol(MONEY_ORDER_DEFAULT, "supplier", -1, noPay), MONEY_ORDER_DEFAULT, "הראשונה לא זזה ימינה");
// אותה רשימת עמודות לכותרת, לשורות, לשורת שכר ההפקה ולסה"כ (לא colSpan קבוע שמתפרק כשמסתירים)
assert.ok((SRC.match(/shown\.map\(/g) ?? []).length >= 4, "כותרת + שורה + שכר הפקה + סה״כ");
assert.ok(!/colSpan=\{[234]\}/.test(SRC.split("<tfoot>")[0].split("<thead>")[1] ?? ""), "אין colSpan קבוע בטבלה");
assert.ok(SRC.includes("hideOn ? mv.order : MONEY_ORDER_DEFAULT") && SRC.includes("hideOn = wide && mv.mode === \"table\""), "סדר והסתרה רק בתצוגת טבלה רחבה: בטבלה הצרה ובטלפון כל השדות לעריכה");
console.log("✓ 10 בדיקות תצוגת כספים (כולל סדר עמודות)");
