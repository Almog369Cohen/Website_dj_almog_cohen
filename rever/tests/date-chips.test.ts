// "היום / מחר / בעוד שבוע" ליד שדות תאריך (src/lib/dateChips.ts)
import assert from "node:assert/strict";
import { applyQuick, quickOn, quickYmd, QUICK_DAYS } from "../src/lib/dateChips";

let n = 0;
const now = new Date(2026, 11, 30, 15, 20); // 30.12.2026, 15:20 (מעבר שנה)
assert.deepEqual(QUICK_DAYS.map((q) => q.label), ["היום", "מחר", "בעוד שבוע"]); n++;
assert.equal(quickYmd(0, now), "2026-12-30"); n++;
assert.equal(quickYmd(1, now), "2026-12-31"); n++;
assert.equal(quickYmd(7, now), "2027-01-06"); n++;
assert.equal(applyQuick("", 1, "date", now), "2026-12-31"); n++;
assert.equal(applyQuick("2026-05-01", 7, "date", now), "2027-01-06"); n++;
assert.equal(applyQuick("", 0, "datetime", now), "2026-12-30T10:00"); n++; // ריק: 10:00
assert.equal(applyQuick("2026-05-01T18:45", 1, "datetime", now), "2026-12-31T18:45"); n++; // השעה נשמרת
assert.ok(quickOn("2026-12-31", 1, now) && quickOn("2026-12-31T09:00", 1, now) && !quickOn("2026-12-31", 0, now) && !quickOn("", 0, now)); n++;
// שעון קיץ (27.3.2026 בישראל): עדיין יום קלנדרי אחד
assert.equal(quickYmd(1, new Date(2026, 2, 26, 23, 30)), "2026-03-27"); n++;
console.log(`✓ date-chips: ${n} בדיקות עברו`);
