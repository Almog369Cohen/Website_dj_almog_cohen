/** רשימת מוזמנים: ולידציה (זהה בשני השרתים), ייבוא מקובץ, ייצוא לאקסל והגנה מנוסחאות */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { rsvpFrom, nextGuestRev, viewGuest, applyGuestBatch, buildGuests, exportName, exportRows, guestSummary, importMessage, MAX_GUESTS, sanitizeGuest, toCsv, EXPORT_HEADER, GUEST_SHEET, SUMMARY_SHEET, summaryRows, pickGuestSheet } from "../src/lib/guests";
import { readXlsx, readXlsxSheets, safeCell, writeXlsx, writeXlsxBook } from "../src/lib/xlsx";
import type { Guest } from "../src/lib/types";

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const ctx: Record<string, unknown> = {};
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
const gas = <T,>(name: string, ...a: unknown[]) => {
  try {
    return { v: (ctx[name] as (...x: unknown[]) => T)(...a) };
  } catch (e) {
    return { e: (e as Error).message };
  }
};
const ts = <T,>(f: () => T) => {
  try {
    return { v: f() };
  } catch (e) {
    return { e: (e as Error).message };
  }
};
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

ok("ולידציה זהה בשני השרתים (TS ו-Code.gs)", () => {
  const cases: unknown[] = [
    { id: "a1", name: "  דוד   כהן ", phone: "050-123<script>4567", side: "groom", group_name: "משפחה", count: "4", rsvp: "yes", table_no: "12", notes: "הערה" },
    { id: "a2", name: "x".repeat(200), count: 999, side: "hacker", rsvp: "admin" },
    { id: "a3", name: "רותי", count: -3 },
    { id: "a4", name: "רותי", count: "abc", lead_id: "OTHER", added_by: "hacker" },
    { id: "bad id!", name: "x" },
    { id: "a5", name: "   " },
    { id: "a6" },
    null,
    "str",
  ];
  for (const c of cases) assert.deepEqual(plain(ts(() => sanitizeGuest(c))), plain(gas("sanitizeGuest_", c)), JSON.stringify(c));
  const g = sanitizeGuest(cases[0]);
  assert.equal(g.name, "דוד כהן"); assert.equal(g.phone, "050-1234567"); assert.equal(g.count, 4);
  assert.ok(!("lead_id" in sanitizeGuest(cases[3])) && !("added_by" in sanitizeGuest(cases[3])));
});

ok("applyGuestBatch זהה בשני השרתים: אירוע אחר, זיוף, מגבלה, מחיקה", () => {
  const mine: Guest[] = [{ id: "m1", lead_id: "A", name: "קיים", count: 1, rsvp: "pending", added_by: "ספיר", created_at: "t0" }];
  const all = [...mine, { id: "o1", lead_id: "B" }];
  const inputs = [
    { upserts: [{ id: "m1", name: "קיים 2", lead_id: "B", added_by: "x", rev: 1 }, { id: "n1", name: "חדש", created_at: "1999" }] },
    { upserts: [{ id: "m1", name: "גרסה ישנה" }] },
    { upserts: [{ id: "o1", name: "גניבה" }] },
    { deletes: ["o1"] },
    { deletes: ["m1"] },
    { upserts: Array.from({ length: MAX_GUESTS }, (_, i) => ({ id: "x" + i, name: "a" })) }, // 1500 + הקיים = 1501
    { upserts: Array.from({ length: MAX_GUESTS + 1 }, (_, i) => ({ id: "y" + i, name: "a" })) },
    { upserts: "nope", deletes: 5 },
  ];
  for (const inp of inputs) assert.deepEqual(plain(ts(() => applyGuestBatch(mine, all, "A", inp, "NOW"))), plain(gas("applyGuestBatch_", mine, all, "A", inp, "NOW")), JSON.stringify(inp).slice(0, 80));
  // הזוג: מוזמן שהצוות הוסיף לא נערך ולא נמחק (שני השרתים); הצוות: כן, והזיוף של lead_id / added_by / created_at לא עובר
  assert.throws(() => applyGuestBatch(mine, all, "A", inputs[0], "NOW"), /הוסיף הצוות/);
  assert.throws(() => applyGuestBatch(mine, all, "A", inputs[4], "NOW"), /הוסיף הצוות/);
  assert.deepEqual(plain(gas("applyGuestBatch_", mine, all, "A", inputs[4], "NOW", "couple")), plain(ts(() => applyGuestBatch(mine, all, "A", inputs[4], "NOW", "couple"))));
  assert.equal(applyGuestBatch(mine, all, "A", { upserts: [{ id: "m1", name: "קיים", rev: 1 }] }, "NOW").upserts.length, 0); // אותו דבר בדיוק: לא נשמר, בלי שגיאה
  const r = applyGuestBatch(mine, all, "A", inputs[0], "NOW", "גל");
  assert.deepEqual(r.upserts.map((g) => [g.lead_id, g.added_by, g.created_at]), [["A", "ספיר", "t0"], ["A", "גל", "NOW"]]);
  assert.throws(() => applyGuestBatch(mine, all, "A", inputs[5], "NOW"), /1500/);
});

ok("מה שהזוג מקבל: רשימה סגורה של שדות, זהה בשני השרתים; עמודה זרה לא עוברת; added_by רק couple/staff", () => {
  const rows = [
    { id: "g1", lead_id: "A", name: "דוד", phone: "050", side: "groom", count: 2, rsvp: "yes", notes: "הערה", added_by: "ספיר", created_at: "t", staff_secret: "סוד-צוות", internal_note: "פנימי" },
    { id: "g2", lead_id: "A", name: "רותי", count: 1, rsvp: "pending", added_by: "couple", table_no: "" },
    { id: "g3", lead_id: "A", name: "x", count: 1, rsvp: "no" },
  ];
  for (const r of rows) for (const sn of [false, true]) assert.deepEqual(plain(viewGuest(r, { staffNotes: sn })), plain(gas("viewGuest_", r, sn).v), r.id + ":" + sn);
  // פרטיות קודם (11.12): הערה על מוזמן של הצוות רק כשהודלק "הערות הצוות על מוזמנים"
  const v = viewGuest(rows[0]);
  assert.deepEqual(Object.keys(v).sort(), ["added_by", "count", "id", "name", "phone", "rsvp", "side"].sort());
  assert.equal(v.added_by, "staff");
  assert.ok("notes" in viewGuest(rows[0], { staffNotes: true }), "כשהודלק: ההערה של הצוות מגיעה");
  const flat = JSON.stringify(rows.map((r) => viewGuest(r)));
  for (const s of ["סוד-צוות", "פנימי", "ספיר", "lead_id", "created_at"]) assert.ok(!flat.includes(s), "דלף לזוג: " + s);
});

ok("גרסה (עריכה בו-זמנית): זהה בשני השרתים; גרסה ישנה נדחית; applyGuestBatch בודק גרסה", () => {
  const cases: [unknown, unknown][] = [[null, undefined], [null, 7], [{ rev: 0 }, 1], [{}, 1], [{ rev: 3 }, 4], [{ rev: 3 }, 3], [{ rev: 3 }, 5], [{ rev: 3 }, undefined], [{ rev: "2" }, "3"]];
  for (const [p, s] of cases) {
    const a = ts(() => nextGuestRev(p as never, s)), b = gas("nextGuestRev_", p, s);
    assert.deepEqual(a.v ?? "ERR", b.v ?? "ERR", JSON.stringify([p, s]));
  }
  const mine = [{ id: "m1", lead_id: "A", name: "x", count: 1, rsvp: "pending", rev: 2 }] as Guest[];
  assert.throws(() => applyGuestBatch(mine, mine, "A", { upserts: [{ id: "m1", name: "y", rev: 2 }] }, "t"), /עודכן בינתיים/);
  assert.equal(applyGuestBatch(mine, mine, "A", { upserts: [{ id: "m1", name: "y", rev: 3 }] }, "t").upserts[0].rev, 3);
});

ok("ייבוא: זיהוי עמודות לפי כותרת, בלי ריקות, בלי כפולים (טלפון, ואם אין שם), הודעה בעברית", () => {
  const rows = [
    ["שם מלא", "נייד", "צד", "קבוצה", "כמות", "עמודה זרה"],
    ["דוד כהן", "050-1234567", "חתן", "צבא", "2", "x"],
    ["דוד כהן (שוב)", "+972 50 123 4567", "כלה", "", "", ""], // אותו טלפון
    ["רותי", "", "צד הכלה", "משפחה", "3", ""],
    ["  רותי ", "", "", "", "", ""], // אותו שם בלי טלפון
    ["", "050-9999999", "", "", "", ""], // בלי שם
    ["", "", "", "", "", ""], // ריקה לגמרי: לא נספרת
    ["קיים", "054-1111111", "", "", "", ""], // כבר ברשימה
    ["=HYPERLINK(\"http://x\")", "", "משותף", "", "", ""],
  ];
  let i = 0;
  const r = buildGuests(rows, [{ name: "אחר", phone: "0541111111" }], () => "g" + i++);
  assert.deepEqual(r.add.map((g) => g.name), ["דוד כהן", "רותי", '=HYPERLINK("http://x")']);
  assert.deepEqual(r.add.map((g) => g.side), ["groom", "bride", "both"]);
  assert.deepEqual(r.add.map((g) => g.count), [2, 3, 1]);
  assert.equal(r.add[0].group_name, "צבא");
  assert.deepEqual([r.dup, r.empty, r.over], [3, 1, 0]);
  assert.equal(importMessage(r), "דילגנו על 3 כפולים (אותו טלפון או שם), 1 שורות בלי שם");
  assert.ok(buildGuests([["טלפון"], ["050"]], [], () => "x").missingName);
  // מגבלה: 1501 שורות לקובץ ריק → 1500 נוספים, 1 מעבר
  const big = [["שם"], ...Array.from({ length: 1501 }, (_, k) => ["אורח " + k])];
  const rb = buildGuests(big, [], () => "g" + i++);
  assert.equal(rb.add.length, 1500); assert.equal(rb.over, 1);
  assert.match(importMessage(rb), /מעבר למגבלה של 1500/);
});

ok("ייצוא בפורמט של רבר: אותן עמודות ואותו סדר, xlsx מימין לשמאל, לשונית רשימה + 'טבלת_סיכום', נקרא חזרה", () => {
  const list: Guest[] = [
    { id: "1", lead_id: "A", name: "רותי", phone: "050-1", side: "bride", count: 2, rsvp: "yes", group_name: "משפחה", arrived: 2, kids: 1 },
    { id: "2", lead_id: "A", name: "אבי <&>", count: 1, rsvp: "pending", notes: 'ציטוט "כפול"' },
  ];
  const rows = exportRows(list);
  assert.deepEqual(rows[0], ["שם מלא", "צד", "טלפון", "כמות מוזמנים", "סוג קבוצה", "שולחן", "אישורי הגעה", "הגיעו בפועל", "ילדים", "הערות"]);
  const file = writeXlsxBook([{ name: GUEST_SHEET, rows }, { name: SUMMARY_SHEET, rows: summaryRows(list) }]);
  const z = unzipSync(file);
  assert.match(strFromU8(z["xl/worksheets/sheet1.xml"]), /rightToLeft="1"/);
  const sheets = readXlsxSheets(file);
  assert.deepEqual(sheets.map((x) => x.name), ["Rever_Guest_Listt_Manager", "טבלת_סיכום"]);
  const back = pickGuestSheet(sheets);
  assert.deepEqual(back[0], rows[0]);
  assert.deepEqual(back[1], ["אבי <&>", "", "", "1", "", "", "ממתין", "", "", 'ציטוט "כפול"']);
  assert.deepEqual(back[2], ["רותי", "כלה", "050-1", "2", "משפחה", "", "מגיע", "2", "1", ""]);
  const sum = Object.fromEntries(sheets[1].rows.slice(1).map((r) => [r[0], r[1]]));
  assert.deepEqual([sum["סה״כ מוזמנים (אנשים)"], sum["מגיעים"], sum["הגיעו בפועל"], sum["ילדים"]], ["3", "2", "2", "1"]);
  assert.equal(exportName("חתונה דנה/יובל"), "מוזמנים - חתונה דנהיובל.xlsx");
});

ok("ייבוא מהפורמט של רבר: כותרת בשורה 2, הלשונית הנכונה (לא הסיכום), אישורי הגעה / הגיעו / ילדים / שולחן / הערות", () => {
  const file = writeXlsxBook([
    { name: SUMMARY_SHEET, rows: [["סיכום", "כמות"], ["מגיעים", 99]] },
    { name: GUEST_SHEET, rows: [["רשימת מוזמנים - רבר הפקות"], EXPORT_HEADER, ["דנה לוי", "כלה", "052-7654321", 3, "חברים", "12", "מגיע", 2, 1, "צמחונית"], ["יוסי", "חתן", "", 1, "", "", "לא מגיע", "", "", ""], ["רון", "", "", 2, "", "", "אולי", "", "", ""]] },
  ]);
  const rows = pickGuestSheet(readXlsxSheets(file));
  let i = 0;
  const r = buildGuests(rows, [], () => "g" + i++);
  assert.equal(r.missingName, false);
  assert.deepEqual(r.add.map((g) => [g.name, g.side, g.phone, g.count, g.group_name, g.table_no, g.rsvp, g.arrived, g.kids, g.notes]), [
    ["דנה לוי", "bride", "052-7654321", 3, "חברים", "12", "yes", 2, 1, "צמחונית"],
    ["יוסי", "groom", undefined, 1, undefined, undefined, "no", undefined, undefined, undefined],
    ["רון", undefined, undefined, 2, undefined, undefined, "maybe", undefined, undefined, undefined],
  ]);
  assert.equal(guestSummary(r.add as Guest[]).arrived, 2);
  // שם עמודה "קבוצה" לבד עדיין עובד, וגם כותרת בשורה הראשונה
  assert.equal(buildGuests([["שם", "קבוצה"], ["א", "עבודה"]], [], () => "x").add[0].group_name, "עבודה");
});

ok("מוזמן: הגיעו בפועל / ילדים = מספר 0-30, טקסט זבל נזרק", () => {
  const g = sanitizeGuest({ id: "a1", name: "x", arrived: "4", kids: 99 });
  assert.deepEqual([g.arrived, g.kids], [4, 30]);
  const h = sanitizeGuest({ id: "a2", name: "y", arrived: "abc", kids: -2 });
  assert.deepEqual([h.arrived, h.kids], [undefined, undefined]);
});

ok("ייצוא: הגנה מנוסחאות (= + - @) גם ב-xlsx וגם ב-CSV; אין תא מסוג נוסחה", () => {
  for (const v of ["=1+1", "+972", "-5", "@SUM(A1)", "\t=x"]) assert.equal(safeCell(v), "'" + v);
  assert.equal(safeCell("דוד"), "דוד"); assert.equal(safeCell(""), "");
  const list = [{ id: "1", lead_id: "A", name: '=HYPERLINK("http://evil","x")', phone: "+972501234567", notes: "@cmd", count: 1, rsvp: "pending" }] as Guest[];
  const rows = exportRows(list);
  const sheet = strFromU8(unzipSync(writeXlsx(rows))["xl/worksheets/sheet1.xml"]);
  assert.ok(!/<f>/.test(sheet), "אין נוסחאות בקובץ");
  const back = readXlsx(writeXlsx(rows))[1];
  assert.equal(back[0], `'=HYPERLINK("http://evil","x")`); assert.equal(back[2], "'+972501234567"); assert.equal(back[9], "'@cmd");
  const csv = toCsv(rows);
  assert.ok(csv.startsWith("﻿"));
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"",""x"")"`) && csv.includes("'+972501234567") && csv.includes("'@cmd"));
});

ok("קריאת xlsx מאקסל: מחרוזות משותפות, מספרים ותאים חסרים; קובץ לא תקין = הודעה בעברית", () => {
  const x = (s: string) => strToU8(`<?xml version="1.0"?>${s}`);
  const file = zipSync({
    "xl/workbook.xml": x(`<workbook xmlns:r="r"><sheets><sheet name="a" sheetId="1" r:id="rId7"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": x(`<Relationships><Relationship Id="rId7" Type="t" Target="worksheets/sheet3.xml"/></Relationships>`),
    "xl/sharedStrings.xml": x(`<sst><si><t>שם</t></si><si><r><t>דוד </t></r><r><t>כהן</t></r></si><si><t>טלפון</t></si></sst>`),
    "xl/worksheets/sheet3.xml": x(`<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>501234567</v></c></row></sheetData></worksheet>`),
  });
  assert.deepEqual(readXlsx(file), [["שם", "", "טלפון"], ["דוד כהן", "", "501234567"]]);
  const far = zipSync({ "xl/worksheets/sheet1.xml": x(`<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>שם</t></is></c><c r="ZZZZZ1"><v>1</v></c></row></sheetData></worksheet>`) });
  assert.deepEqual(readXlsx(far), [["שם"]]); // עמודה רחוקה בקובץ פגום לא מנפחת זיכרון
  assert.throws(() => readXlsx(new Uint8Array([1, 2, 3])), /לא נראה כמו אקסל/);
});

ok("סיכום: שורות, אנשים, מגיעים/לא/ממתינים, לפי צד", () => {
  const s = guestSummary([
    { id: "1", lead_id: "A", name: "a", count: 3, rsvp: "yes", side: "groom" },
    { id: "2", lead_id: "A", name: "b", count: 2, rsvp: "no", side: "bride" },
    { id: "3", lead_id: "A", name: "c", count: 1, rsvp: "pending" },
    { id: "4", lead_id: "A", name: "d", count: 4, rsvp: "maybe", side: "both" },
  ]);
  assert.deepEqual(s, { arrived: 0, kids: 0, rows: 4, people: 10, yes: 3, no: 2, pending: 1, maybe: 4, bySide: { groom: 3, bride: 2, both: 4, none: 1 } });
});

ok("קובץ מתוכנה אחרת (openpyxl / Google Sheets): Target לפני Id ונתיב מוחלט /xl/... = נקרא", () => {
  const base = unzipSync(writeXlsxBook([{ name: SUMMARY_SHEET, rows: [["x"]] }, { name: GUEST_SHEET, rows: [["כותרת"], ["שם מלא", "צד"], ["דנה", "כלה"]] }]));
  base["xl/_rels/workbook.xml.rels"] = strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet1.xml" Id="rId1"/><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml" Id="rId2"/></Relationships>`);
  const sh = readXlsxSheets(zipSync(base));
  assert.deepEqual(sh.map((x) => x.name), [SUMMARY_SHEET, GUEST_SHEET]);
  assert.equal(buildGuests(pickGuestSheet(sh), [], () => "g1").add[0].side, "bride");
  // בלי קובץ קשרים בכלל: לפי הסדר
  delete base["xl/_rels/workbook.xml.rels"];
  assert.equal(readXlsxSheets(zipSync(base))[1].rows[2][0], "דנה");
});

ok("ייבוא: כמות מעל 30 נשמרת כ-30 אבל מדווחת (לא בשקט)", () => {
  const r = buildGuests([["שם", "כמות", "ילדים"], ["משפחה גדולה", "45", ""], ["רגיל", "2", "40"], ["קטן", "3", ""]], [], (() => { let i = 0; return () => "g" + i++; })());
  assert.deepEqual(r.add.map((g) => [g.count, g.kids]), [[30, undefined], [2, 30], [3, undefined]]);
  assert.equal(r.clamped, 2);
  assert.match(importMessage(r), /ב-2 שורות כמות \/ ילדים \/ הגיעו מעל 30: נשמר 30/);
});

console.log(`כל ${n} בדיקות המוזמנים עברו`);

// 16.12 (גיליון 6–7): "לא" לבד = לא מגיע; כותרת "חתן" / "כלה" מעל השמות = עמודת השם, הצד ממנה; שתי רשימות זו ליד זו
{
  const rf = rsvpFrom, bg = buildGuests;
  assert.deepEqual(["לא", "כן", "אולי", "לא מגיע", ""].map(rf), ["no", "yes", "maybe", "no", "pending"]);
  let k = 0;
  const id = () => "t" + ++k;
  const a = bg([["חתן", "טלפון", "כמות"], ["דוד לוי", "0501234567", "2"]], [], id);
  assert.deepEqual(a.add.map((g) => [g.name, g.side, g.count]), [["דוד לוי", "groom", 2]]);
  assert.equal(a.missingName, false);
  const b = bg([["חתן", "כלה"], ["דוד", "שרה"], ["", "מיכל"]], [], id);
  assert.deepEqual(b.add.map((g) => [g.name, g.side]), [["דוד", "groom"], ["שרה", "bride"], ["מיכל", "bride"]]);
  console.log("✓ ייבוא מוזמנים: 'לא' לבד, כותרת חתן / כלה כעמודת שם");
}
