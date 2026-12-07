// ייבוא הגיליון של רבר (scripts/import-sheet.mjs) על xlsx סינתטי בלבד (בלי נתוני לקוחות אמיתיים):
// כותרות עם רווחים ושורות חדשות, פסיקים בתוך ערכים, 16 טלפונים כפולים, שני פורמטים של תאריך,
// והרצה שנייה שלא יוצרת כפילויות ולא דורסת שדה שנערך במערכת
import assert from "node:assert/strict";
import { writeXlsxBook } from "../src/lib/xlsx";
import { freshPg } from "./pg";
// @ts-expect-error סקריפט JS
import { parseBook, planLeads, diffWithDb, applyImport, report } from "../scripts/import-sheet.mjs";

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  n++;
  console.log("✓", name);
};

const Q_HEAD = ["תאריך\nפניה", "  שם הזוג ", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים", "איזורים מועדפים\nלאולם", "סוג לוקיישן  מועדף", "עשו רשימת מוזמנים ?", "לוקיישנים ספציפיים שראיתי ואהבתי", "אטרקציות שאני רוצה", "הערות", "סגרתם אולם", "שם האולם", "תאריך חתונה", "מינימום אולם", "עמודה מיותרת"];
const FB_HEAD = ["שם", "טלפון", "מייל", "תאריך", "סטאטוס", "שאלון", "הערות כליף"];
const phone = (i: number) => `050-${String(1000000 + i).slice(-7)}`;
const STAT = ["פולו אפ", "נקבעה פגישה", "אירוע נסגר", "לא רלוונטי", "נשלח תיק אירוע ללקוח", ""];
const day = (i: number) => String((i % 27) + 1).padStart(2, "0");
// שני פורמטים: "YYYY-MM-DD HH:MM" ו-ISO עם Z (12:30Z בחורף = 14:30 בישראל)
// שמות סינתטיים שונים לכל i (אותיות בלבד, כמו שמות אמיתיים): "גאית וגאון"
const L = "אבגדהזחטיכלמנסעפצקרשת";
const nm = (i: number) => L[i % 21] + L[Math.floor(i / 21) % 21];
const bride = (i: number) => `${nm(i)}ית`;
const couple = (i: number) => `${bride(i)} ו${nm(i)}ון`;
const inq = (i: number) => (i % 2 ? `2025-01-${day(i)}T12:30:00.000Z` : `2025-01-${day(i)} 14:30`);

function qRow(i: number, dup = false) {
  return [
    dup ? `2025-02-${day(i)} 10:00` : inq(i),
    couple(i),
    STAT[i % STAT.length],
    i % 3 === 0 ? "ליאל" : i % 3 === 1 ? "גל" : "",
    dup ? `שיחה שנייה ${i}` : `שיחה ראשונה ${i}`,
    i % 5 === 0 ? `https://example.com/file/${i}` : "",
    i % 7 === 0 ? `+972 ${phone(i).slice(1)}` : phone(i), // אותו מספר בפורמט בינלאומי
    `test${i}@example.com`,
    i % 4 === 0 ? "קיץ 2027" : "גמיש",
    ["בין 100-200", "בין 200-300", "מעל 600"][i % 3],
    i % 2 ? "מרכז (רחובות עד הרצליה), צפון השרון (חדרה, קיסריה)" : "צפון, ירושלים",
    i % 2 ? "גן אירועים (גן + אולם), לוקיישן חוץ (מדבר, כרם, טבע)" : "לא יודע עדיין",
    i % 2 ? "לא - ואני רוצה שתשלחו לי פורמט ניהול מוזמנים" : "כן",
    "",
    i % 3 === 0 ? "צלם, די ג'יי" : "",
    dup ? `הערה מהשורה הכפולה ${i}` : "",
    i % 2 ? "כן" : "לא",
    i % 2 ? `אולם ${i}` : "",
    i === 4 ? "אוגוסט" : i % 2 ? `15/08/2026` : "",
    i % 2 ? "250" : "",
    "x",
  ];
}

const qRows = [Q_HEAD, ...Array.from({ length: 50 }, (_, i) => qRow(i)), ...Array.from({ length: 10 }, (_, i) => qRow(i, true))]; // 10 כפולים בתוך הלשונית
const fbRows = [
  FB_HEAD,
  ...Array.from({ length: 20 }, (_, k) => {
    const i = k < 6 ? 10 + k : 100 + k; // 6 טלפונים שכבר בשאלון + 14 חדשים
    return [k < 6 ? bride(i) : couple(i), phone(i), "", `2025-03-0${(k % 9) + 1} 09:00`, k % 2 ? "בוצעה שיחה" : "אין מענה", "נשלח טופס שאלון", k === 0 ? "הערה של כליף" : ""];
  }),
];
const xlsx = writeXlsxBook([
  { name: "טופס שאלון", rows: qRows },
  { name: "טופס מיידי פייסבוק", rows: fbRows },
]);
const members = [
  { id: "m-liel", name: "ליאל" },
  { id: "m-gal", name: "גל כהן" },
];

(async () => {
  const parsed = parseBook(xlsx);
  const plan = planLeads(parsed, members);
  const byPhone = (i: number) => plan.leads.find((l: Record<string, unknown>) => l.phone_key === phone(i).replace(/\D/g, "").slice(-9));

  await ok("קריאה: שתי הלשוניות, כותרות עם רווחים / שורות חדשות / ? מזוהות, עמודה לא מוכרת = חריג", () => {
    assert.deepEqual(parsed.tabs.map((t: { kind: string; rows: number }) => [t.kind, t.rows]), [["q", 60], ["fb", 20]]);
    assert.ok(parsed.rows[0].data.inquiry_at && parsed.rows[0].data.name && parsed.rows[0].data.regions && parsed.rows[0].data.guest_list_status);
    assert.ok(plan.exceptions.some((e: { what: string }) => e.what.includes("עמודה מיותרת")));
  });

  await ok("16 טלפונים כפולים (10 בשאלון + 6 בין הלשוניות) = ליד אחד לכל טלפון: 64 לידים", () => {
    assert.equal(plan.stats.dupPhones, 16);
    assert.equal(plan.stats.merged, 16);
    assert.equal(plan.leads.length, 50 + 14);
    assert.equal(new Set(plan.leads.map((l: { id: string }) => l.id)).size, 64);
    // +972 ו-050 = אותו טלפון
    assert.ok(byPhone(7) && byPhone(14));
    const l3 = byPhone(3)!;
    assert.match(String(l3.call_notes), /שיחה ראשונה 3\n---\nשיחה שנייה 3/); // שתי ההערות נשמרו
    assert.equal(l3.notes, "הערה מהשורה הכפולה 3"); // שדה ריק התמלא מהשורה השנייה
    assert.equal(l3.inquiry_at, "2025-01-04 14:30"); // הראשון קובע (ISO עם Z → שעון ישראל)
    const l12 = byPhone(12)!; // בשאלון וגם בפייסבוק
    assert.equal(l12.source, "שאלון");
    assert.equal(l12.fb_status, "אין מענה");
    assert.equal(l12.questionnaire_status, "נשלח טופס שאלון");
    assert.equal(l12.name, couple(12)); // השם המלא נשאר הראשי
    assert.deepEqual(JSON.parse(String(l12.contacts)).map((c: { name: string; phone: string }) => [c.name, c.phone]), [[bride(12), phone(12)]]); // השם החלקי → איש קשר
    assert.equal(byPhone(110)!.source, "פייסבוק");
    assert.equal(byPhone(10)!.khalif_notes, "הערה של כליף");
  });

  await ok("פסיקים בתוך ערכים: איזורים וסוג לוקיישן מפוצלים לפי הרשימה הידועה", () => {
    assert.deepEqual(byPhone(1)!.regions, ["מרכז (רחובות עד הרצליה)", "צפון השרון (חדרה, קיסריה)"]);
    assert.deepEqual(byPhone(1)!.location_types, ["גן אירועים (גן + אולם)", "לוקיישן חוץ (מדבר, כרם, טבע)"]);
    assert.deepEqual(byPhone(2)!.regions, ["צפון", "ירושלים"]);
    assert.equal(byPhone(1)!.guest_list_status, "לא - ואני רוצה שתשלחו לי פורמט ניהול מוזמנים");
  });

  await ok("שני פורמטים של תאריך פניה, תאריך חתונה, סטאטוס → סטאטוס פנימי, בטיפול של → עובד", () => {
    assert.equal(byPhone(0)!.inquiry_at, "2025-01-01 14:30");
    assert.equal(byPhone(1)!.inquiry_at, "2025-01-02 14:30");
    assert.equal(byPhone(1)!.event_date, "2026-08-15");
    assert.equal(byPhone(4)!.event_date, undefined); // "אוגוסט" לא תאריך: נשמר בתאריך המועדף + חריג
    assert.equal(byPhone(4)!.preferred_date, "קיץ 2027");
    assert.ok(plan.exceptions.some((e: { what: string }) => e.what.includes('"אוגוסט"')));
    assert.equal(byPhone(2)!.status, "won"); // "אירוע נסגר"
    assert.equal(byPhone(3)!.status, "lost"); // "לא רלוונטי"
    assert.equal(byPhone(1)!.status, "meeting");
    assert.equal(byPhone(5)!.status, "new");
    assert.equal(byPhone(3)!.assigned_to, "m-liel");
    assert.equal(byPhone(4)!.assigned_to, "m-gal"); // "גל" = "גל כהן"
  });

  const db = await freshPg();
  await db.query("insert into members (id, name) values ('m-liel', 'ליאל'), ('m-gal', 'גל כהן')");
  // ליד שנוצר ידנית במערכת עם טלפון שמופיע בגיליון: לא נוצר כפול, רק שדות ריקים מתמלאים
  await db.query("insert into leads (id, name, phone, status, call_notes) values ('manual-1', $1, '0501000020', 'talk', 'כתבו במערכת')", [bride(20)]);

  await ok("הרצה ראשונה: dry-run לא כותב, --apply כותב 63 חדשים + ממלא את הידני", async () => {
    const d1 = await diffWithDb(db, plan);
    assert.equal(d1.inserts.length, 63);
    assert.equal(d1.fills.length, 1);
    assert.equal(((await db.query("select count(*)::int c from leads")).rows[0] as { c: number }).c, 1); // dry-run: כלום
    const r = await applyImport(db, d1);
    assert.deepEqual(r, { inserted: 63, filled: 1, flagged: 0 });
    assert.equal(((await db.query("select count(*)::int c from leads")).rows[0] as { c: number }).c, 64);
    const m = (await db.query("select * from leads where id = 'manual-1'")).rows[0] as Record<string, unknown>;
    assert.equal(m.name, bride(20)); // לא נדרס
    assert.equal(m.call_notes, "כתבו במערכת");
    assert.equal(m.guests_text, "מעל 600"); // היה ריק: התמלא
    const l1 = (await db.query("select * from leads where id = $1", [byPhone(1)!.id])).rows[0] as Record<string, unknown>;
    assert.deepEqual(JSON.parse(String(l1.regions)), ["מרכז (רחובות עד הרצליה)", "צפון השרון (חדרה, קיסריה)"]);
    assert.equal(l1.handling_status, "נקבעה פגישה");
    assert.equal(l1.updated_by, "ייבוא מהגיליון");
    assert.equal(((await db.query("select count(*)::int c from activities where kind = 'created'")).rows[0] as { c: number }).c, 63);
  });

  await ok("הרצה שנייה: אפס חדשים, אפס עדכונים. שדה שנערך במערכת לא נדרס; שדה שנמחק מתמלא", async () => {
    const again = planLeads(parseBook(xlsx), members);
    assert.deepEqual(again.leads.map((l: { id: string }) => l.id).sort(), plan.leads.map((l: { id: string }) => l.id).sort()); // מזהה יציב
    const d2 = await diffWithDb(db, again);
    assert.equal(d2.inserts.length, 0);
    assert.equal(d2.fills.length, 0);
    assert.equal(d2.same, 64);
    await db.query("update leads set call_notes = 'נערך במערכת', handling_status = 'אירוע נסגר' where id = $1", [byPhone(1)!.id]);
    await db.query("update leads set venue = null where id = $1", [byPhone(3)!.id]);
    const d3 = await diffWithDb(db, again);
    assert.equal(d3.inserts.length, 0);
    assert.deepEqual(d3.fills.map((f: { set: Record<string, string> }) => Object.keys(f.set)), [["venue"]]);
    await applyImport(db, d3);
    const l1 = (await db.query("select * from leads where id = $1", [byPhone(1)!.id])).rows[0] as Record<string, unknown>;
    assert.equal(l1.call_notes, "נערך במערכת");
    assert.equal(l1.handling_status, "אירוע נסגר");
    assert.equal(((await db.query("select venue from leads where id = $1", [byPhone(3)!.id])).rows[0] as { venue: string }).venue, "אולם 3");
    assert.equal(((await db.query("select count(*)::int c from leads")).rows[0] as { c: number }).c, 64);
  });

  await ok("דוח בעברית: ספירות + חריגים, ובלי --apply כתוב שלא נכתב כלום", async () => {
    const txt = report(plan, await diffWithDb(db, plan));
    assert.match(txt, /שורות: 80 → לידים: 64/);
    assert.match(txt, /איחוד בטוח \(אותו טלפון \+ שם מתאים\): 16 שורות/);
    assert.match(txt, /"אולי כפול" בקובץ \(לא אוחדו, לבדיקה במערכת\): 0 זוגות/);
    assert.ok(!txt.includes(couple(3)) && !txt.includes(bride(12))); // בלי שמות
    assert.match(txt, /בדיקה בלבד/);
    assert.match(txt, /חריגים: \d+/);
  });

  console.log(`כל ${n} בדיקות ייבוא הגיליון עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
