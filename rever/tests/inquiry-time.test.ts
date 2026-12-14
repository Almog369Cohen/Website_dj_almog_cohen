/** "מתי נכנס הליד" (תאריך ושעה) בטבלת הלידים: מהגיליון, ולליד שנוצר במערכת: created_at בשעון ישראל. נתונים סינתטיים */
import assert from "node:assert/strict";
import { inquiryLabel, inquiryMs, inquiryText, sortRows } from "../src/lib/leadsGrid";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const NOW = Date.parse("2026-12-14T10:00:00Z"); // 12:00 בישראל
type L = { id: string; inquiry_at?: string; created_at?: string };

ok("מהגיליון: תאריך + שעה כפי שנכתבו (שעון ישראל)", () => {
  assert.equal(inquiryText({ inquiry_at: "2026-12-12 09:14" } as never), "12.12.26 09:14");
  assert.equal(inquiryMs({ inquiry_at: "2026-12-12 09:14" } as never).time, true);
});
ok("נוצר במערכת (בלי תאריך פניה): created_at מומר לשעון ישראל (חורף +2, קיץ +3)", () => {
  assert.equal(inquiryText({ created_at: "2026-12-13T19:58:00Z" } as never), "13.12.26 21:58");
  assert.equal(inquiryText({ created_at: "2026-07-01T06:30:00Z" } as never), "1.7.26 09:30");
});
ok("מתחת לשם: היום / אתמול עם שעה, אחרת תאריך + שעה + לפני כמה ימים", () => {
  assert.equal(inquiryLabel({ inquiry_at: "2026-12-14 10:32" } as never, NOW)!.short, "היום 10:32");
  assert.equal(inquiryLabel({ inquiry_at: "2026-12-13 18:05" } as never, NOW)!.short, "אתמול 18:05");
  assert.equal(inquiryLabel({ inquiry_at: "2026-12-12 09:14" } as never, NOW)!.short, "12.12 09:14 · לפני 2 ימים");
  assert.equal(inquiryLabel({ inquiry_at: "2025-11-30 23:59" } as never, NOW)!.short, "30.11.25 23:59 · לפני 379 ימים");
});
ok("ליד מאתמול בלילה לפי UTC אבל היום בישראל: 'היום'", () => {
  assert.equal(inquiryLabel({ created_at: "2026-12-13T22:30:00Z" } as never, NOW)!.short, "היום 00:30");
});
ok("רק תאריך (בלי שעה) / ריק: בלי שעה מומצאת, בלי שגיאה", () => {
  assert.equal(inquiryText({ inquiry_at: "2026-12-12" } as never), "12.12.26");
  assert.equal(inquiryLabel({ inquiry_at: "2026-12-14" } as never, NOW)!.short, "היום");
  assert.equal(inquiryLabel({} as never, NOW), null);
  assert.equal(inquiryText({ inquiry_at: "לא תאריך" } as never), "לא תאריך");
});
ok("חלון 'עוד': תאריך מלא ושעה", () => {
  assert.equal(inquiryLabel({ inquiry_at: "2026-12-12 09:14" } as never, NOW)!.full, "נכנס: 12.12.2026 בשעה 09:14");
});
ok("מיון לפי 'תאריך פניה': לידים מאותו יום לפי שעת הכניסה (גם מעורב גיליון / מערכת)", () => {
  const rows: L[] = [
    { id: "a", inquiry_at: "2026-12-14 08:00" },
    { id: "b", created_at: "2026-12-14T09:30:00Z" }, // 11:30 בישראל
    { id: "c", inquiry_at: "2026-12-14 10:15" },
  ];
  const f = [{ key: "inquiry_at", label: "תאריך פניה" }] as never;
  const desc = sortRows(rows as never, { key: "inquiry_at", dir: -1 } as never, f, () => undefined).map((r: L) => r.id);
  assert.deepEqual(desc, ["b", "c", "a"]);
});
console.log(`\n✓ ${n} בדיקות "מתי נכנס הליד"`);
