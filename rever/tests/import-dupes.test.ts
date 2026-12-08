// ייבוא הגיליון: חתונה = כמה אנשי קשר. מתי מאחדים, מתי מסמנים "אולי כפול", עמודה F לפי סוג הערך,
// ייבוא חוזר שלא מסמן שוב זוג שנפתר, ומצב --sql. נתונים סינתטיים בלבד
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { writeXlsxBook } from "../src/lib/xlsx";
import { mergeLeadRows } from "../src/lib/dupes";
import { freshPg } from "./pg";
// @ts-expect-error סקריפט JS
import { parseBook, planLeads, diffWithDb, applyImport, report, sqlBatches, EXPORT_SQL } from "../scripts/import-sheet.mjs";

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  n++;
  console.log("✓", name);
};
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const Q_HEAD = ["תאריך פניה", "שם הזוג", "סטאטוס טיפול", "בטיפול של", "הערות שיחה", "לינק לתיק אירוע", "טלפון", "מייל", "תאריך מועדף", "כמות מוזמנים", "הערות", "תאריך חתונה"];
const FB_HEAD = ["שם", "טלפון", "מייל", "תאריך", "סטאטוס", "שאלון", "הערות כליף"];
const q = (o: { at: string; name: string; phone: string; status?: string; f?: string; notes?: string; date?: string; call?: string; email?: string }) => [o.at, o.name, o.status ?? "", "", o.call ?? "", o.f ?? "", o.phone, o.email ?? "", "", "", o.notes ?? "", o.date ?? ""];
const fb = (o: { at: string; name: string; phone: string; f?: string; status?: string; email?: string }) => [o.name, o.phone, o.email ?? "", o.at, o.status ?? "", o.f ?? "", ""];

const book = writeXlsxBook([
  {
    name: "טופס שאלון",
    rows: [
      Q_HEAD,
      // 1. אותו טלפון, שמות שונים לגמרי → שני לידים, מסומנים
      q({ at: "2025-01-01 10:00", name: "סינתטי דלת", phone: "050-9000001", status: "פולו אפ" }),
      q({ at: "2025-01-05 10:00", name: "משפחה אחרת לגמרי", phone: "050-9000001" }),
      // 2. הורה עם שתי חתונות (שני אחים): אותו טלפון, שני זוגות, תאריכים שונים → שניים
      q({ at: "2025-01-02 10:00", name: "דנית ורון", phone: "050-9000002", date: "2026-05-01" }),
      q({ at: "2025-02-02 10:00", name: "מאיה ויואב", phone: "050-9000002", date: "2026-09-01" }),
      // 3. אותו זוג ואותו טלפון אבל תאריך חתונה סותר → שניים, "תאריך חתונה אחר"
      q({ at: "2025-01-03 10:00", name: "לירון וגיל", phone: "050-9000003", date: "2026-06-01" }),
      q({ at: "2025-03-03 10:00", name: "לירון וגיל", phone: "050-9000003", date: "2027-06-01" }),
      // 4. שם חלקי + אותו טלפון → מאוחד, השם החלקי לאנשי הקשר; המאוחר קובע, הקודם להיסטוריה; הערות של שניהם
      q({ at: "2025-01-04 10:00", name: "נוגה", phone: "050-9000004", status: "פולו אפ", call: "שיחה א", f: "https://example.com/file/4" }),
      q({ at: "2025-01-20 10:00", name: "נוגה ואלון", phone: "050-9000004", status: "נקבעה פגישה", call: "שיחה ב" }),
      // 5. כלה (שאלון) — החתן מגיע מפייסבוק עם טלפון אחר, אותו מייל (שמות פרטיים לבד כבר לא סיבה)
      q({ at: "2025-01-06 10:00", name: "טליה ועומרי", phone: "050-9000005", email: "couple5@example.com" }),
      // 6. עמודה F בשאלון: טקסט = סטאטוס / הערה
      q({ at: "2025-01-07 10:00", name: "שקד ונדב", phone: "050-9000006", f: "נקבעה פגישה" }),
      q({ at: "2025-01-08 10:00", name: "ענבל ויגאל", phone: "050-9000007", f: "שלחנו בוואטסאפ", notes: "הערה קיימת" }),
      // 7. שם פרטי נפוץ אחד, טלפונים שונים, חודשים בהפרש → לא מסומן
      q({ at: "2025-01-09 10:00", name: "רוני ואביב", phone: "050-9000008" }),
      q({ at: "2025-06-09 10:00", name: "רוני וקרן", phone: "050-9000009" }),
    ],
  },
  {
    name: "טופס מיידי פייסבוק",
    rows: [
      FB_HEAD,
      fb({ at: "2025-01-10 09:00", name: "עומרי וטליה", phone: "052-8000005", f: "נשלח טופס שאלון", email: "couple5@example.com" }),
      // עמודה F בפייסבוק: קישור → תיק אירוע + חריג
      fb({ at: "2025-01-11 09:00", name: "הדס ואורי", phone: "052-8000006", f: "https://example.com/file/fb" }),
    ],
  },
]);

(async () => {
  const parsed = parseBook(book);
  const plan = planLeads(parsed, []);
  const byName = (nm: string) => plan.leads.filter((l: R) => l.name === nm);
  const one = (nm: string) => {
    const x = byName(nm);
    assert.equal(x.length, 1, nm);
    return x[0] as R;
  };
  const susIds = (l: R) => (l.dup_suspect ?? []).map((d: R) => d.id).sort();

  await ok("אותו טלפון + שמות שונים לגמרי: שני לידים, שניהם מסומנים 'אולי כפול' (לא מאוחד, לא נבלע בחריג)", () => {
    const a = one("סינתטי דלת"), b = one("משפחה אחרת לגמרי");
    assert.notEqual(a.id, b.id);
    assert.deepEqual([susIds(a), susIds(b)], [[b.id], [a.id]]);
    assert.equal(a.dup_suspect[0].reason, "אותו טלפון, שם אחר");
    assert.equal(a.contacts, undefined);
  });

  await ok("הורה עם שתי חתונות (אותו טלפון): נשארים שני לידים; אותו זוג עם תאריך סותר: שניים, 'תאריך חתונה אחר'", () => {
    const a = one("דנית ורון"), b = one("מאיה ויואב");
    assert.deepEqual([a.event_date, b.event_date], ["2026-05-01", "2026-09-01"]);
    assert.deepEqual(susIds(a), [b.id]);
    const lg = byName("לירון וגיל");
    assert.equal(lg.length, 2);
    assert.equal(lg[0].dup_suspect[0].reason, "אותו טלפון, תאריך חתונה אחר");
  });

  await ok("שם חלקי + אותו טלפון: מאוחד; השם החלקי לאנשי הקשר; המאוחר קובע והקודם בהיסטוריה; שתי ההערות נשמרות", () => {
    const l = one("נוגה ואלון");
    assert.equal(byName("נוגה").length, 0);
    assert.deepEqual(JSON.parse(l.contacts).map((c: R) => [c.name, c.phone]), [["נוגה", "050-9000004"]]);
    assert.equal(l.handling_status, "נקבעה פגישה"); // המאוחר
    assert.equal(l.status, "meeting");
    assert.match(l.history.join("\n"), /סטאטוס טיפול: "פולו אפ" → "נקבעה פגישה"/);
    assert.equal(l.call_notes, "שיחה א\n---\nשיחה ב");
    assert.equal(l.event_file_url, "https://example.com/file/4");
    assert.equal(l.inquiry_at, "2025-01-04 10:00"); // הראשון
    assert.equal(l.dup_suspect, undefined);
  });

  await ok("כלה ו/או חתן בטלפונים שונים עם אותו שם זוג: מסומנים, לא מאוחדים. שם פרטי נפוץ אחד בהפרש של חודשים: לא מסומן", () => {
    const q1 = one("טליה ועומרי"), f1 = one("עומרי וטליה");
    assert.deepEqual([susIds(q1), susIds(f1)], [[f1.id], [q1.id]]);
    assert.equal(q1.dup_suspect[0].reason, "אותו מייל, טלפון אחר");
    assert.equal(one("רוני ואביב").dup_suspect, undefined);
    assert.equal(one("רוני וקרן").dup_suspect, undefined);
  });

  await ok("עמודה F לפי סוג הערך: שאלון קישור → תיק אירוע; שאלון טקסט → סטאטוס / הערות + חריג; פייסבוק קישור → תיק אירוע + חריג; פייסבוק טקסט → שאלון", () => {
    assert.equal(one("נוגה ואלון").event_file_url, "https://example.com/file/4");
    const s = one("שקד ונדב");
    assert.deepEqual([s.event_file_url, s.handling_status, s.status], [undefined, "נקבעה פגישה", "meeting"]);
    const e = one("ענבל ויגאל");
    assert.equal(e.event_file_url, undefined);
    assert.equal(e.notes, "הערה קיימת\nלינק לתיק אירוע: שלחנו בוואטסאפ");
    const h = one("הדס ואורי");
    assert.deepEqual([h.event_file_url, h.questionnaire_status], ["https://example.com/file/fb", undefined]);
    assert.equal(one("עומרי וטליה").questionnaire_status, "נשלח טופס שאלון");
    const ex = plan.exceptions.map((x: R) => x.what).join("\n");
    assert.match(ex, /"לינק לתיק אירוע" עם טקסט ולא קישור \(נשמר בסטאטוס טיפול\)/);
    assert.match(ex, /"לינק לתיק אירוע" עם טקסט ולא קישור \(נשמר בהערות\)/);
    assert.match(ex, /"שאלון" עם קישור/);
  });

  await ok("דוח: כמה אוחדו בביטחון וכמה זוגות מסומנים, בלי שמות", () => {
    const t = report(plan);
    assert.match(t, /איחוד בטוח \(אותו טלפון \+ שם מתאים\): 1 שורות/);
    assert.match(t, /"אולי כפול" בקובץ \(לא אוחדו, לבדיקה במערכת\): 4 זוגות/);
    for (const nm of ["סינתטי", "נוגה", "טליה", "שלחנו"]) assert.ok(!t.includes(nm), nm);
  });

  const db = await freshPg();
  const all = async () => (await db.query("select * from leads order by id")).rows as R[];
  // ליד שכבר במערכת: אותו טלפון כמו "דנית ורון", אבל שם אחר (אמא של חתן אחר)
  await db.query("insert into leads (id, name, phone, status) values ('manual-1', 'רחל לוי', '0509000002', 'talk')");

  await ok("--apply: חדשים עם 'אולי כפול'; ליד קיים עם אותו טלפון ושם אחר = לא ממולא, שניהם מסומנים; היסטוריה נכתבת", async () => {
    const d = await diffWithDb(db, plan);
    assert.equal(d.inserts.length, plan.leads.length);
    assert.equal(d.fills.length, 0);
    const r = await applyImport(db, d);
    assert.deepEqual(r, { inserted: plan.leads.length, filled: 0, flagged: 1 });
    const m = (await all()).find((l) => l.id === "manual-1")!;
    const dn = one("דנית ורון"), my = one("מאיה ויואב");
    assert.deepEqual(JSON.parse(m.dup_suspect).map((x: R) => x.id).sort(), [dn.id, my.id].sort());
    const dnRow = (await all()).find((l) => l.id === dn.id)!;
    assert.deepEqual(JSON.parse(dnRow.dup_suspect).map((x: R) => x.id).sort(), ["manual-1", my.id].sort());
    const h = (await db.query("select text from activities where id = $1", ["imph-" + one("נוגה ואלון").id.slice(6)])).rows[0] as R;
    assert.match(h.text, /"פולו אפ" → "נקבעה פגישה"/);
  });

  await ok("ייבוא חוזר: 'חתונות שונות' לא מסומן שוב; ליד שאוחד במערכת לא נוצר מחדש (ממלא את הכרטיס שנשאר); בלי כפילויות בסימון", async () => {
    const a = one("סינתטי דלת"), b = one("משפחה אחרת לגמרי");
    // מה ש-lead_dup_dismiss כותב
    await db.query("update leads set dup_suspect = null, dup_ok = $2 where id = $1", [a.id, JSON.stringify([b.id])]);
    await db.query("update leads set dup_suspect = null, dup_ok = $2 where id = $1", [b.id, JSON.stringify([a.id])]);
    // מה ש-lead_merge כותב: "עומרי וטליה" אוחד לתוך "טליה ועומרי"
    const keep = one("טליה ועומרי"), gone = one("עומרי וטליה");
    await db.query("delete from leads where id = $1", [gone.id]);
    await db.query("update leads set dup_suspect = null, dup_ok = $2 where id = $1", [keep.id, JSON.stringify(["=" + gone.id])]);
    const again = planLeads(parseBook(book), []);
    const d = await diffWithDb(db, again);
    assert.equal(d.inserts.length, 0);
    assert.equal(d.flags.length, 0, JSON.stringify(d.flags));
    assert.deepEqual(d.fills.map((f: R) => [f.id, Object.keys(f.set)]), [[keep.id, ["questionnaire_status"]]]); // מה שהיה רק אצל השני
    await applyImport(db, d);
    const rows = await all();
    assert.equal(rows.find((l) => l.id === a.id)!.dup_suspect, null);
    assert.ok(!rows.some((l) => l.id === gone.id));
    assert.equal(rows.find((l) => l.id === keep.id)!.questionnaire_status, "נשלח טופס שאלון");
  });

  await ok("--sql: אותה תוצאה כמו --apply (מול existing.json), בחלקים, וריצה חוזרת לא משנה כלום", async () => {
    const db2 = await freshPg();
    await db2.query("insert into leads (id, name, phone, status) values ('manual-1', 'רחל לוי', '0509000002', 'talk')");
    const existing = ((await db2.query(EXPORT_SQL)).rows[0] as R).leads;
    const d = await diffWithDb(null, planLeads(parseBook(book), []), existing);
    const batches = sqlBatches(d, 5);
    assert.ok(batches.length >= 3 && batches.every((b: string) => b.includes("begin;") && b.includes("commit;")));
    for (const b of batches) await db2.exec(b);
    const pick = (rows: R[]) => rows.map((l) => [l.id, l.name, l.phone, l.handling_status, l.notes, l.contacts, l.event_file_url, l.dup_suspect && JSON.parse(l.dup_suspect).map((x: R) => x.id).sort()]);
    const db3 = await freshPg();
    await db3.query("insert into leads (id, name, phone, status) values ('manual-1', 'רחל לוי', '0509000002', 'talk')");
    await applyImport(db3, await diffWithDb(db3, planLeads(parseBook(book), [])));
    const rows2 = (await db2.query("select * from leads order by id")).rows as R[];
    assert.deepEqual(pick(rows2), pick((await db3.query("select * from leads order by id")).rows as R[]));
    assert.ok(rows2.some((l) => l.name === "ענבל ויגאל" && l.notes.includes("שלחנו בוואטסאפ"))); // גרש / שורה חדשה עברו נכון
    // שוב, עם המצב החדש: אפס כתיבות
    const ex2 = ((await db2.query(EXPORT_SQL)).rows[0] as R).leads;
    const d2 = await diffWithDb(null, planLeads(parseBook(book), []), ex2);
    assert.deepEqual([d2.inserts.length, d2.fills.length, d2.flags.length], [0, 0, 0]);
    for (const b of sqlBatches(d, 5)) await db2.exec(b); // גם הרצה חוזרת של אותו SQL: לא משנה
    assert.deepEqual(pick((await db2.query("select * from leads order by id")).rows as R[]), pick(rows2));
  });

  await ok("שורת הפקודה עובדת (node --import tsx, בלי שגיאת export): בדיקה, --export-sql, --sql --existing --out", () => {
    const dir = mkdtempSync(join(tmpdir(), "rever-imp-"));
    const f = join(dir, "book.xlsx");
    writeFileSync(f, book);
    const run = (...a: string[]) => execFileSync(process.execPath, ["--import", "tsx", "scripts/import-sheet.mjs", ...a], { encoding: "utf8", env: { ...process.env, REVER_DB_URL: "" }, stdio: ["ignore", "pipe", "pipe"] });
    assert.match(run(f), /איחוד בטוח/);
    assert.match(run("--export-sql"), /^select coalesce\(json_agg/);
    writeFileSync(join(dir, "existing.json"), JSON.stringify([{ leads: [] }]));
    run(f, "--sql", "--existing", join(dir, "existing.json"), "--out", join(dir, "sql"));
    const files = readdirSync(join(dir, "sql"));
    assert.ok(files.length >= 1 && readFileSync(join(dir, "sql", files[0]), "utf8").includes("insert into leads"));
  });

  await ok("איחוד במערכת: אותה תוצאה ב-TS (דמו) וב-Code.gs (השרת)", () => {
    const ctx: Record<string, unknown> = {};
    vm.createContext(ctx);
    vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
    const keep = { id: "K", name: "טליה ועומרי", phone: "050-1", notes: "א", regions: JSON.stringify(["צפון"]), status: "talk", contacts: JSON.stringify([{ id: "c1", name: "אמא", phone: "054-1", role: "אמא של הכלה" }]), dup_suspect: JSON.stringify([{ id: "O", reason: "x" }, { id: "Z", reason: "y" }]), dup_ok: JSON.stringify(["Q"]), created_at: "2025-02-01", row_rev: 3 };
    const other = { id: "O", name: "עומרי", phone: "052-2", notes: "ב", regions: JSON.stringify(["ירושלים", "צפון"]), status: "won", handling_status: "אירוע נסגר", event_date: "2027-01-01", contacts: JSON.stringify([{ id: "c2", name: "אמא", phone: "054-1" }, { id: "c3", name: "חבר", phone: "053-3" }]), dup_suspect: JSON.stringify([{ id: "K", reason: "x" }, { id: "W", reason: "w" }]), dup_ok: JSON.stringify(["K", "P"]), created_at: "2025-01-01" };
    let i = 0, j = 0;
    const ts = mergeLeadRows(keep as never, other as never, "החתן", () => "n" + i++);
    const gs = (ctx.mergeLeadRows_ as (...a: unknown[]) => unknown)(keep, other, "החתן", () => "n" + j++);
    assert.deepEqual(JSON.parse(JSON.stringify(gs)), JSON.parse(JSON.stringify(ts)));
    assert.deepEqual(JSON.parse(String(ts.contacts)).map((c: R) => [c.name, c.role ?? ""]), [["אמא", "אמא של הכלה"], ["עומרי", "החתן"], ["חבר", ""]]);
    assert.deepEqual([ts.notes, ts.status, ts.handling_status, ts.event_date, ts.created_at], ["א\n---\nב", "won", "אירוע נסגר", "2027-01-01", "2025-01-01"]);
    assert.deepEqual(JSON.parse(String(ts.regions)), ["צפון", "ירושלים"]);
    assert.deepEqual(JSON.parse(String(ts.dup_suspect)).map((d: R) => d.id), ["Z", "W"]);
    assert.deepEqual(JSON.parse(String(ts.dup_ok)), ["Q", "P", "=O"]);
    // אותו טלפון כמו הכרטיס שנשאר, שם אחר: נכנס עם התפקיד (זהה בשני השרתים)
    const k2 = { id: "K2", name: "בדיקה כפול אלף", phone: "050-0000201" }, o2 = { id: "O2", name: "בדיקה משפחה אחרת", phone: "0500000201" };
    const a2 = mergeLeadRows(k2 as never, o2 as never, "אמא של הכלה", () => "z"), b2 = (ctx.mergeLeadRows_ as (...a: unknown[]) => unknown)(k2, o2, "אמא של הכלה", () => "z");
    assert.deepEqual(JSON.parse(JSON.stringify(b2)), JSON.parse(JSON.stringify(a2)));
    assert.deepEqual(JSON.parse(String(a2.contacts)), [{ id: "z", name: "בדיקה משפחה אחרת", role: "אמא של הכלה", phone: "0500000201" }]);
  });

  console.log(`כל ${n} בדיקות הכפילויות בייבוא עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
