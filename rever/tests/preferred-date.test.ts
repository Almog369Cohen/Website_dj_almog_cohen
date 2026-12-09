// "תאריך מועדף" חופשי → טווח (src/lib/preferredDate.ts). צורות שמופיעות בשאלון, סינתטי
import assert from "node:assert/strict";
import { guestsMid, parsePreferred, preferredLabel, preferredPast } from "../src/lib/preferredDate";

let n = 0;
const INQ = "2026-03-15"; // פנו במרץ 2026
const P = (t: string, inq: string | null = INQ) => parsePreferred(t, inq);
const eq = (t: string, from: string | null, to: string | null, precision: string, inq: string | null = INQ) => {
  const p = P(t, inq);
  assert.deepEqual([p.from, p.to, p.precision], [from, to, precision], `"${t}"`);
  n++;
};

// יום
eq("12/8/27", "2027-08-12", "2027-08-12", "day");
eq("12.8.2027", "2027-08-12", "2027-08-12", "day");
eq("1.5.26", "2026-05-01", "2026-05-01", "day");
eq("2027-08-12", "2027-08-12", "2027-08-12", "day");
eq("ב-12/08/2027 בערב", "2027-08-12", "2027-08-12", "day");
eq("15/8", "2026-08-15", "2026-08-15", "day"); // בלי שנה: המופע הבא אחרי הפניה
eq("15/2", "2027-02-15", "2027-02-15", "day");
eq("31/2/27", null, null, "unknown"); // לא קיים
// שני תאריכים = טווח
eq("12/8/27 או 19/8/27", "2027-08-12", "2027-08-19", "range");
// חודש
eq("אוגוסט 27", "2027-08-01", "2027-08-31", "month");
eq("אוגוסט 2027", "2027-08-01", "2027-08-31", "month");
eq("אוג׳ 27", "2027-08-01", "2027-08-31", "month");
eq("באוגוסט", "2026-08-01", "2026-08-31", "month");
eq("פברואר", "2027-02-01", "2027-02-28", "month"); // פברואר אחרי מרץ = השנה הבאה
eq("מרץ", "2026-03-01", "2026-03-31", "month"); // אותו חודש = אותה שנה
eq("08/2027", "2027-08-01", "2027-08-31", "month");
eq("ספטמבר 2027 בערך", "2027-09-01", "2027-09-30", "month");
// טווח חודשים
eq("ספטמבר-אוקטובר 2027", "2027-09-01", "2027-10-31", "range");
eq("יולי או אוגוסט", "2026-07-01", "2026-08-31", "range");
eq("דצמבר-ינואר", "2026-12-01", "2027-01-31", "range");
eq("מאי–יוני 27", "2027-05-01", "2027-06-30", "range");
// עונות
eq("קיץ 2027", "2027-06-01", "2027-08-31", "season");
eq("סתיו 27", "2027-09-01", "2027-11-30", "season");
eq("חורף 2027", "2026-12-01", "2027-02-28", "season");
eq("אביב", "2026-03-01", "2026-05-31", "season"); // פנו במרץ: האביב הנוכחי
eq("קיץ", "2026-06-01", "2026-08-31", "season");
eq("חורף", "2026-12-01", "2027-02-28", "season", "2026-03-15");
eq("חורף", "2025-12-01", "2026-02-28", "season", "2026-01-10"); // באמצע החורף
// שנה
eq("2027", "2027-01-01", "2027-12-31", "year");
eq("שנה הבאה 2027", "2027-01-01", "2027-12-31", "year");
// לא ידוע
eq("עוד לא יודעים", null, null, "unknown");
eq("", null, null, "unknown");
eq("גמישים", null, null, "unknown");

// הטקסט המקורי נשמר
assert.equal(P("קיץ 2027").raw, "קיץ 2027");
// תווית קצרה
assert.equal(preferredLabel(P("12/8/27")), "12.8.27");
assert.equal(preferredLabel(P("אוגוסט 27")), "אוג׳ 27");
assert.equal(preferredLabel(P("ספטמבר-אוקטובר 2027")), "ספט׳–אוק׳ 27");
assert.equal(preferredLabel(P("קיץ 2027")), "קיץ 27");
assert.equal(preferredLabel(P("2027")), "2027");
assert.equal(preferredLabel(P("גמישים")), "גמישים");
assert.equal(preferredLabel(P("דצמבר-ינואר")), "דצמ׳ 26–ינו׳ 27");
// עבר
assert.equal(preferredPast(P("מאי 26"), new Date("2026-12-09T10:00:00")), true);
assert.equal(preferredPast(P("קיץ 2027"), new Date("2026-12-09T10:00:00")), false);
assert.equal(preferredPast(P("גמישים"), new Date("2026-12-09T10:00:00")), false);
// מוזמנים
assert.deepEqual([guestsMid("בין 100-200"), guestsMid("עד 100"), guestsMid("300+"), guestsMid(""), guestsMid("לא יודעים")], [150, 100, 300, null, null]);
console.log(`✓ ${n} צורות של תאריך מועדף + תוויות + עבר + מוזמנים`);
