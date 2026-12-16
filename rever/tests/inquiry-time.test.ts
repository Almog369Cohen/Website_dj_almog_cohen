/** "מתי נכנס הליד" (תאריך ושעה) בטבלת הלידים: מהגיליון, ולליד שנוצר במערכת: created_at בשעון ישראל. נתונים סינתטיים */
import assert from "node:assert/strict";
import { inquiryLabel, inquiryMs, inquiryText, sortRows } from "../src/lib/leadsGrid";
import { isOpenLead, sortLeads } from "../src/lib/leadList";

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

// ליאל וארד 15.12: ליד מייבוא בלי תאריך פנייה לא קופץ לראש המיון (שעת הייבוא היא לא שעת הפנייה)
{
  const imp = inquiryMs({ created_at: "2026-12-14T20:57:27Z", source: "תיק אירוע" } as never);
  if (!Number.isNaN(imp.ms)) throw new Error("ייבוא תיק אירוע בלי תאריך פנייה צריך להיות לא ידוע");
  const own = inquiryMs({ created_at: "2026-12-14T20:57:27Z", source: "טלפון" } as never);
  if (!Number.isFinite(own.ms)) throw new Error("ליד שנפתח במערכת ממשיך לפי created_at");
  const withInq = inquiryMs({ inquiry_at: "2026-11-02 10:00", created_at: "2026-12-14T20:57:27Z", source: "תיק אירוע" } as never);
  if (!Number.isFinite(withInq.ms)) throw new Error("עם תאריך פנייה: לפיו");
  console.log("✓ ייבוא בלי תאריך פנייה: לסוף המיון");
}

// 16.12 (אלמוג): הפנייה החדשה למעלה, בלי קפיצה בגלל פולואפ; מיובא בלי תאריך בסוף
{

  const rows = [
    { id: "old-fu", status: "talk", inquiry_at: "2026-11-01 09:00", next_followup: "2026-12-15T08:00:00Z", created_at: "2026-11-01T07:00:00Z" },
    { id: "imp", status: "meeting", source: "תיק אירוע", created_at: "2026-12-14T20:57:27Z" },
    { id: "new", status: "new", inquiry_at: "2026-12-15 18:40", created_at: "2026-12-15T16:40:00Z" },
    { id: "mid", status: "new", created_at: "2026-12-10T10:00:00Z" },
  ];
  const got = sortLeads(rows as never).map((r: { id: string }) => r.id);
  if (got.join() !== "new,mid,old-fu,imp") throw new Error("סדר ברירת מחדל: " + got.join());
  console.log("✓ ברירת מחדל: הפנייה החדשה למעלה (פולואפ לא קופץ); מיובא בלי תאריך בסוף");
}

// 16.12: ליד פייסבוק שסומן "לא רלוונטי" בעמודת שאלון אינו פתוח; סטאטוס טיפול במערכת קובע לפניו
{
  const fb = (o: object) => ({ id: "x", name: "x", status: "new", source: "פייסבוק", created_at: "2026-06-01", ...o }) as never;
  if (isOpenLead(fb({ questionnaire_status: "לא רלוונטי " }))) throw new Error("פייסבוק לא רלוונטי צריך להיות לא פתוח");
  if (!isOpenLead(fb({ questionnaire_status: "נשלח טופס שאלון" }))) throw new Error("שאלון אחר: פתוח");
  if (!isOpenLead(fb({ questionnaire_status: "לא רלוונטי", handling_status: "פולו אפ" }))) throw new Error("סטאטוס טיפול במערכת קובע");
  console.log("✓ פייסבוק 'לא רלוונטי' בשאלון: לא פתוח");
}
