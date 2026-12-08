// ייבוא "תיק אירוע" (scripts/import-event-files.mjs) על קבצים סינתטיים בלבד:
// תבנית א' עם סדר עמודות שונה בכל קובץ, לשונית חסרה, קובץ בלי ליד, תבנית ב' (ישנה), הרצה חוזרת = אפס שינויים,
// --sql = אותה תוצאה, והזוג אף פעם לא רואה עלויות
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeXlsxBook } from "../src/lib/xlsx";
import { clientView } from "../src/lib/portal";
import { freshPg } from "./pg";
// @ts-expect-error סקריפט JS
import { parseFile, planImport, loadExisting, applyEventFiles, sqlBatches, report, readDir, driveId, num, nameFromTitle, normExisting, EXPORT_SQL, deriveTemplate } from "../scripts/import-event-files.mjs";

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  n++;
  console.log("✓", name);
};
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const ID1 = "1AaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA1", ID2 = "1BbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbB2", ID3 = "1CccccccccccccccccccccccccccccccccccccccccC3", ID4 = "1DdddddddddddddddddddddddddddddddddddddddddD4";
const GUEST_HEAD = ["שם מלא", "צד", "טלפון", "כמות", "סוג קבוצה", "שולחן", "אישורי הגעה", "הגיעו בפועל", "ילדים", "הערות"];

// קובץ 1: תבנית א', לשוניות בסדר אחר, כותרת ההוצאות בשורה 2 ובסדר אחר, שורת סה"כ, עלות + רווח
const f1 = writeXlsxBook([
  { name: "גאנט", rows: [["סטטוס", "משימה", "אחראי", "תאריך יעד"], ["הושלמה", "חתימה על חוזה אולם", "גל", "01/02/2026"], ["בעבודה", "בחירת צלם", "", "2026-03-01"], ["לא התחילה", "טעימות", "", ""], ["משהו אחר", "סידורי הושבה", "", ""]] },
  {
    name: "הוצאות ותשלומים",
    rows: [
      ["תיק אירוע"],
      ["ספק", "שירות", "מחיר", "שולם", "נותר", "אמצעי תשלום", "תאריך תשלום", "פרטים", "מחיר למנה", "עלות", "רווח"],
      ["סטודיו אור", "צילום", "₪12,000", "3,000", "9000", "העברה בנקאית", "15/05/2026", "כולל מגנטים", "", "10000", ""],
      ["די ג'יי רון", "DJ", "8000", "", "7000", "ביט", "", "", "", "", "1500"],
      ["", "קייטרינג", "", "", "", "", "", "", "320", "", ""],
      ["", "סה\"כ", "20000", "3000", "17000", "", "", "", "", "", ""],
    ],
  },
  { name: "מוזמנים", rows: [GUEST_HEAD, ["דודה רחל", "כלה", "052-1234567", "3", "משפחה", "4", "מגיע", "", "1", ""], ["יוסי", "חתן", "", "2", "חברים", "", "לא מגיע", "", "", ""]] },
  { name: "ספקים", rows: [["שם הספק", "תחום", "טלפון", "אינסטגרם"], ["פרחי בר", "עיצוב ופרחים", "054-1", "https://instagram.com/prachei.bar"], ["סטודיו אור", "צילום", "", ""]] },
  { name: "אולמות", rows: [["אולם", "מחיר"], ["גן ורדים", "300"]] },
]);
// קובץ 2: תבנית א' בלי גאנט, עמודות בסדר שלישי; לליד כבר יש שורות כסף (לא נדרס)
const f2 = writeXlsxBook([
  { name: "הוצאות ותשלומים", rows: [["מחיר", "שירות", "ספק", "שולם"], ["5000", "עיצוב", "פרחי בר", "1000"]] },
  { name: "מוזמנים", rows: [GUEST_HEAD, ["אורח", "", "", "1", "", "", "", "", "", ""]] },
]);
// קובץ 3: אין ליד שמצביע אליו
const f3 = writeXlsxBook([{ name: "הוצאות ותשלומים", rows: [["שירות", "ספק", "מחיר", "שולם"], ["אולם", "גן ורדים", "60000", "20000"]] }, { name: "גאנט", rows: [["משימה", "סטטוס"], ["חוזה", "הושלמה"]] }]);
// קובץ 4: תבנית ב' (לשונית לכל אולם) + מוזמנים
const f4 = writeXlsxBook([
  { name: "אולם השקמה", rows: [["פריט", "מחיר"], ["מנה", "350"], ["הפקה 7%", "4000"]] },
  { name: "גן ורדים", rows: [["פריט", "מחיר"], ["מנה", "320"]] },
  { name: "מוזמנים", rows: [GUEST_HEAD, ["חבר מהצבא", "חתן", "", "2", "", "", "", "", "", ""]] },
]);
const files = [
  { fileId: ID1, parsed: parseFile(f1, ID1) },
  { fileId: ID2, parsed: parseFile(f2, ID2) },
  { fileId: ID3, parsed: parseFile(f3, ID3) },
  { fileId: ID4, parsed: parseFile(f4, ID4) },
];
const names = { [ID3]: "תיק אירוע - נועה וגיא 12.06.2026" };
const past = new Set([ID1, ID4]);

const seed = async (db: R) => {
  const L = (id: string, name: string, x: R = {}) =>
    db.query("insert into leads (id, name, phone, status, event_type, source, event_file_url, event_date, money_items, handling_status) values ($1,$2,'',$3,'חתונה','שאלון',$4,$5,$6,$7)", [id, name, x.status ?? "won", x.url ?? null, x.date ?? null, x.money ?? null, x.status === "talk" ? "פולו אפ" : "אירוע נסגר"]);
  await L("L1", "שירה ועידו", { url: `https://docs.google.com/spreadsheets/d/${ID1}/edit#gid=0`, date: "2025-06-01" });
  await L("L2", "מאיה ורון", { url: `https://docs.google.com/spreadsheets/d/${ID2}`, money: JSON.stringify([{ id: "m0", service: "הפקה", price: 30000 }]) });
  await L("L4", "דנה ויוסי", { url: ID4 });
  await L("L5", "נועה וגיא", { status: "talk" }); // אותו זוג כמו קובץ 3, בלי קישור
  await db.query("insert into guests (id, lead_id, name, count, rsvp) values ('g-existing', 'L2', 'כבר קיים', 1, 'pending')");
  await db.query("insert into suppliers (id, category, name) values ('cat-or', 'photo', 'סטודיו אור')");
};

(async () => {
  await ok("עזרים: מזהה קובץ מקישור, מספרים עם ₪ ופסיקים, שם זוג משם הקובץ", () => {
    assert.equal(driveId(`https://docs.google.com/spreadsheets/d/${ID1}/edit#gid=0`), ID1);
    assert.equal(driveId(ID4), ID4);
    assert.equal(driveId("https://example.com/x"), null);
    assert.deepEqual([num("₪12,000"), num("3,000.50"), num(""), num("-"), num("abc")], [12000, 3000.5, undefined, undefined, undefined]);
    assert.equal(nameFromTitle("תיק אירוע - נועה וגיא 12.06.2026"), "נועה וגיא");
  });

  await ok("תבנית א': לפי טקסט הכותרת (לא מיקום), כותרת בשורה 2, בלי שורת סה\"כ; שולם = מקדמה; פרטים = הערה; עלות / רווח → עלות; 'נותר' מחושב מחדש", () => {
    const p = files[0].parsed;
    assert.equal(p.template, "A");
    assert.deepEqual(p.money.map((m: R) => [m.service, m.supplier, m.price, m.deposit, m.method, m.due, m.cost, m.note, m.show_client]), [
      ["צילום", "סטודיו אור", 12000, 3000, "transfer", "2026-05-15", 10000, "כולל מגנטים", false],
      ["DJ", "די ג'יי רון", 8000, undefined, "bit", undefined, 6500, undefined, false],
      ["קייטרינג", undefined, 0, undefined, undefined, undefined, undefined, "מחיר למנה: 320", false],
    ]);
    const ex = p.ex.map((e: R) => e.what).join("\n");
    assert.match(ex, /"נותר" בקובץ \(7000\) לא תואם מחיר פחות שולם \(8000\)/);
    assert.match(ex, /רק מחיר למנה/);
    assert.deepEqual(p.gantt.map((t: R) => [t.label, t.done, t.due ?? "", t.note ?? ""]), [
      ["חתימה על חוזה אולם", true, "2026-02-01", "אחראי: גל"],
      ["בחירת צלם", false, "2026-03-01", "בעבודה"],
      ["טעימות", false, "", ""],
      ["סידורי הושבה", false, "", ""],
    ]);
    assert.match(ex, /סטטוס לא מוכר/);
    assert.equal(files[1].parsed.template, "A");
    assert.match(files[1].parsed.ex.map((e: R) => e.what).join(), /חסרה לשונית "גאנט"/);
    assert.equal(files[3].parsed.template, "B");
    assert.deepEqual(files[3].parsed.money, []); // לא מנחשים איזה אולם נבחר
  });

  const db = await freshPg();
  await seed(db);
  let plan: R;

  await ok("תוכנית: קישור לפי event_file_url; קובץ בלי ליד = ליד 'נסגר' חדש + 'אולי כפול'; לא דורס כסף / מוזמנים שכבר קיימים; ספק מהכסף מקושר לקטלוג", async () => {
    plan = planImport(files, await loadExisting(db), { names, past, catalog: true });
    const s = plan.stats;
    assert.deepEqual([s.files, s.linked, s.created, s.templateB], [4, 3, 1, 1]);
    assert.deepEqual([s.money, s.suppliers, s.tasks, s.guests, s.catalog], [3 + 1, 2 + 1 + 1, 0, 2 + 1, 1]); // קובץ 2: כסף דולג (כבר יש) אבל הספק נכנס לספקי האירוע (הרשימה ריקה); מוזמנים של קובץ 2 דולגו
    // הגאנט של קובץ 1 (2025) ושל קובץ 3 (06/2026) לא נכנס: אירועים שעברו (משימות היסטוריות לא ממלאות את היומן)
    assert.deepEqual(s.skipped, { money: 1, suppliers: 0, checklist: 0, guests: 1, pastTasks: 2, contacts: 0 });
    const nl = plan.ops.newLeads[0];
    assert.deepEqual([nl.name, nl.status, nl.event_date, nl.source], ["נועה וגיא", "won", "2026-06-12", "תיק אירוע"]);
    assert.deepEqual(nl.dup_suspect.map((d: R) => d.id), ["L5"]);
    assert.deepEqual(plan.ops.flags, [{ id: "L5", add: [{ id: nl.id, reason: "תיק אירוע בלי ליד, שם דומה" }] }]);
    const sup = plan.ops.suppliers.find((x: R) => x.id === "L1").suppliers;
    assert.deepEqual(sup.map((x: R) => [x.name, x.role, x.category, x.supplier_id ?? "", x.confirmed]), [["סטודיו אור", "צילום", "photo", "cat-or", true], ["די ג'יי רון", "DJ", "dj", "", true]]);
    assert.deepEqual(plan.ops.catalog.map((c: R) => [c.name, c.category, c.instagram]), [["פרחי בר", "design", "prachei.bar"]]); // "סטודיו אור" כבר בקטלוג
    assert.equal(s.pastNoDate, 1); // קובץ 4: בלי תאריך
  });

  await ok("דוח: ספירות בלבד, בלי שמות", () => {
    const t = report(plan);
    assert.match(t, /קבצים: 4 · מקושרים לליד: 3 · לידים חדשים מקבצים: 1 · תבנית ישנה \(לבדיקה\): 1/);
    assert.match(t, /בדיקה בלבד/);
    for (const nm of ["שירה", "נועה", "סטודיו", "דודה", "רחל"]) assert.ok(!t.includes(nm), nm);
  });

  await ok("--apply: הכל נכתב לכרטיס הנכון; ממלא רק ריק; תבנית ב' = מוזמנים + הערה 'לבדוק ידנית'", async () => {
    await applyEventFiles(db, plan.ops);
    const L1 = (await db.query("select * from leads where id = 'L1'")).rows[0] as R;
    assert.equal(JSON.parse(L1.money_items).length, 3);
    const P1 = (await db.query("select * from event_plans where id = 'L1'")).rows[0] as R;
    assert.equal(JSON.parse(P1.suppliers).length, 2);
    assert.equal(P1.extra_checks, null, "הגאנט לא נכנס יותר לצ'קליסט (המשימות הן המקור)");
    assert.equal(((await db.query("select count(*)::int c from tasks where lead_id = 'L1' or created_by = 'ייבוא מתיק אירוע'")).rows[0] as R).c, 0, "אירועים שעברו: בלי משימות מהגאנט (ל-L2 / L4 בלי תאריך יש משימות תבנית מהסגירה)");
    assert.equal(((await db.query("select count(*)::int c from guests where lead_id = 'L1'")).rows[0] as R).c, 2);
    assert.equal(((await db.query("select count(*)::int c from guests where lead_id = 'L2'")).rows[0] as R).c, 1); // לא נגע
    assert.equal(JSON.parse(((await db.query("select money_items from leads where id = 'L2'")).rows[0] as R).money_items)[0].service, "הפקה");
    assert.equal(((await db.query("select count(*)::int c from guests where lead_id = 'L4'")).rows[0] as R).c, 1);
    assert.ok(((await db.query("select text from activities where lead_id = 'L4'")).rows as R[]).some((a) => /תבנית הישנה/.test(a.text)));
    const nl = (await db.query("select * from leads where source = 'תיק אירוע'")).rows[0] as R;
    assert.equal(JSON.parse(nl.dup_suspect)[0].id, "L5");
    assert.equal(JSON.parse(((await db.query("select dup_suspect from leads where id = 'L5'")).rows[0] as R).dup_suspect)[0].id, nl.id);
    assert.equal(((await db.query("select count(*)::int c from suppliers")).rows[0] as R).c, 2);
  });

  await ok("הרצה חוזרת: אפס שינויים (גם אחרי שערכו במערכת)", async () => {
    await db.query("update event_plans set suppliers = '[]' where id = 'L4'");
    const again = planImport(files, await loadExisting(db), { names, past, catalog: true });
    const o = again.ops;
    assert.deepEqual([o.newLeads.length, o.money.length, o.suppliers.length, o.tasks.length, o.guests.length, o.catalog.length, o.flags.length], [0, 0, 0, 0, 0, 0, 0]);
    const before = JSON.stringify((await db.query("select * from leads order by id")).rows);
    await applyEventFiles(db, o);
    assert.equal(JSON.stringify((await db.query("select * from leads order by id")).rows), before);
  });

  await ok("הזוג אף פעם לא רואה עלויות / הערות פנימיות (גם כשהכסף מוצג לו)", async () => {
    const lead = (await db.query("select * from leads where id = 'L1'")).rows[0] as R;
    const items = JSON.parse(lead.money_items).map((i: R) => ({ ...i, show_client: true, show_pay: true }));
    const v = clientView({ lead: { ...lead, money_items: JSON.stringify(items) } as never, plan: { id: "L1", portal_sections: JSON.stringify({ payments: true, suppliers: true }) }, db: { payments: [], docs: [], settings: [{ id: "main", business_name: "רבר" }], members: [], suppliers: [] } as never });
    const t = JSON.stringify(v);
    assert.ok(v.payments && v.payments.items.length === 3);
    for (const secret of ["10000", "6500", "cost", "כולל מגנטים", "מחיר למנה"]) assert.ok(!t.includes(secret), secret);
  });

  await ok("--sql (מול existing.json): אותה תוצאה כמו --apply, בחלקים, והרצה חוזרת של אותו SQL לא משנה", async () => {
    const db2 = await freshPg();
    await seed(db2);
    const ex = ((await db2.query(EXPORT_SQL)).rows[0] as R).existing;
    const p2 = planImport(files, normExisting(JSON.parse(JSON.stringify([{ existing: ex }]))), { names, past, catalog: true });
    const batches = sqlBatches(p2.ops, 2);
    assert.ok(batches.length >= 3 && batches.every((b: string) => b.startsWith("-- חלק") && b.includes("begin;")));
    for (const b of batches) await db2.exec(b);
    const pick = async (d: R) => JSON.stringify([
      ((await d.query("select id, name, status, money_items, dup_suspect from leads order by id")).rows as R[]).map((r) => ({ ...r, id: r.id })),
      (await d.query("select id, suppliers, extra_checks, checklist, check_meta from event_plans order by id")).rows,
      (await d.query("select lead_id, name, count, side, rsvp, kids from guests order by id")).rows,
      (await d.query("select id, title, due::text, status, notes, template_id, due_manual from tasks order by id")).rows,
      (await d.query("select name, category from suppliers order by name")).rows,
    ]);
    assert.equal(await pick(db2), await pick(db));
    const snap = await pick(db2);
    for (const b of batches) await db2.exec(b);
    assert.equal(await pick(db2), snap);
  });

  await ok("שורת הפקודה: תיקייה של קבצים, --export-sql, --sql --existing --out", () => {
    const dir = mkdtempSync(join(tmpdir(), "rever-ef-"));
    mkdirSync(join(dir, "files"));
    writeFileSync(join(dir, "files", ID1 + ".xlsx"), f1);
    writeFileSync(join(dir, "files", ID3 + ".xlsx"), f3);
    writeFileSync(join(dir, "names.json"), JSON.stringify(names));
    assert.deepEqual(readDir(join(dir, "files")).map((f: R) => f.fileId), [ID1, ID3]);
    const run = (...a: string[]) => execFileSync(process.execPath, ["--import", "tsx", "scripts/import-event-files.mjs", ...a], { encoding: "utf8", env: { ...process.env, REVER_DB_URL: "" }, stdio: ["ignore", "pipe", "pipe"] });
    assert.match(run(join(dir, "files")), /קבצים: 2/);
    assert.match(run("--export-sql"), /json_build_object/);
    writeFileSync(join(dir, "existing.json"), JSON.stringify([{ existing: { leads: [], plans: [], guests: {}, catalog: [] } }]));
    run(join(dir, "files"), "--names", join(dir, "names.json"), "--sql", "--existing", join(dir, "existing.json"), "--out", join(dir, "sql"));
    const out = readdirSync(join(dir, "sql"));
    assert.ok(out.length >= 1 && readFileSync(join(dir, "sql", out[0]), "utf8").includes("insert into leads"));
  });

  await ok("גאנט → משימות בלי כפילויות מול התבנית: מספר המשימות = שורות הגאנט; סטטוס / יעד (ידני) / הערה / אחראי מהתיק; הרצה חוזרת לא משנה; --sql זהה", async () => {
    const day = (k: number) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
    const W = day(300); // חתונה עתידית
    const fmt = (iso: string) => iso.split("-").reverse().join("/");
    const gantt = (extra: string[][] = []) =>
      writeXlsxBook([
        { name: "הוצאות ותשלומים", rows: [["שירות", "מחיר"]] },
        { name: "מוזמנים", rows: [GUEST_HEAD] },
        {
          name: "גאנט",
          rows: [
            ["משימה", "סטטוס", "תאריך יעד", "אחראי", "הערות"],
            ["חתימה על חוזה אולם", "הושלמה", fmt(day(10)), "גל", ""],
            ["בחירת צלם", "בעבודה", fmt(day(100)), "", "שלושה מועמדים"],
            ["טעימות", "לא התחילה", "", "", ""],
            ...extra,
          ],
        },
      ]);
    const A = "1EeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeE5", B = "1FfffffffffffffffffffffffffffffffffffffffffF6";
    const fa = { fileId: A, parsed: parseFile(gantt(), A) };
    const fb = { fileId: B, parsed: parseFile(gantt([["סידורי הושבה", "לא התחילה", fmt(day(280)), "", ""]]), B) };
    // התבנית נגזרת מאותם שמות (קובץ A), ועוד פריט שלא בגאנט לא קיים בה
    const tpl = deriveTemplate([fa], { leads: [{ id: "x", name: "", event_file_url: A, event_date: W }], plans: [], guests: {}, catalog: [] }, { minFiles: 1 }).template;
    assert.equal(tpl.length, 2, "טעימות בלי תאריך יעד לא נכנסת לתבנית");
    const t3 = [...tpl, { id: "d_tasting", label: "טעימות", days_before: 60, who: "couple" }];
    for (const d of [await freshPg(), await freshPg()]) {
      await d.query("update settings set task_template = $1 where id = 'main'", [JSON.stringify(t3)]);
      await d.query("insert into members (id, name, role) values ('m-gal', 'גל', 'admin')");
      for (const [id, f] of [["LA", A], ["LB", B]]) await d.query("insert into leads (id, name, phone, status, event_type, source, event_file_url, event_date) values ($1, 'זוג', '', 'won', 'חתונה', 'שאלון', $2, $3)", [id, `https://docs.google.com/spreadsheets/d/${f}`, W]);
    }
    const db3 = await freshPg();
    await db3.query("update settings set task_template = $1 where id = 'main'", [JSON.stringify(t3)]);
    await db3.query("insert into members (id, name, role) values ('m-gal', 'גל', 'admin')");
    for (const [id, f] of [["LA", A], ["LB", B]]) await db3.query("insert into leads (id, name, phone, status, event_type, source, event_file_url, event_date) values ($1, 'זוג', '', 'won', 'חתונה', 'שאלון', $2, $3)", [id, `https://docs.google.com/spreadsheets/d/${f}`, W]);
    assert.equal(((await db3.query("select count(*)::int c from tasks where lead_id = 'LA'")).rows[0] as R).c, 3, "הטריגר יצר את משימות התבנית");
    const p3 = planImport([fa, fb], await loadExisting(db3), {});
    assert.deepEqual([p3.stats.tasks, p3.stats.tasksTpl], [3 + 4, 3 + 3]);
    await applyEventFiles(db3, p3.ops);
    const rows = async (lead: string) => (await db3.query("select id, title, due::text as due, status, notes, assignee, template_id, due_manual from tasks where lead_id = $1 order by title", [lead])).rows as R[];
    const la = await rows("LA");
    assert.equal(la.length, 3, "LA: 3 שורות גאנט = 3 משימות, אפס כפילויות");
    assert.deepEqual(la.map((t) => [t.title, t.status, t.due, t.due_manual, t.assignee, t.notes]), [
      ["בחירת צלם", "open", day(100), true, null, "בעבודה · שלושה מועמדים"],
      ["חתימה על חוזה אולם", "done", day(10), true, "m-gal", "אחראי: גל"],
      ["טעימות", "open", day(300 - 60), false, null, null], // בלי תאריך בתיק: נשאר מהתבנית וזז עם החתונה
    ]);
    assert.ok(la.every((t) => t.template_id && t.id === `tpl:LA:${t.template_id}`));
    assert.equal(((await db3.query("select who from tasks where id = 'tpl:LA:d_tasting'")).rows[0] as R).who, "couple", "who מהתבנית");
    const lb = await rows("LB");
    assert.equal(lb.length, 4, "LB: 4 שורות גאנט = 4 משימות");
    assert.deepEqual(lb.filter((t) => !t.template_id).map((t) => [t.title, t.due]), [["סידורי הושבה", day(280)]]);
    // הרצה חוזרת: לא משנה כלום (גם אחרי שהצוות ערך משימה)
    await db3.query("update tasks set status = 'open' where id = $1", [la[1].id]);
    const snap = JSON.stringify(await db3.query("select * from tasks order by id").then((r) => r.rows));
    await applyEventFiles(db3, planImport([fa, fb], await loadExisting(db3), {}).ops);
    assert.equal(JSON.stringify(await db3.query("select * from tasks order by id").then((r) => r.rows)), snap);
    // החתונה זזה: רק המשימה בלי תאריך מהתיק זזה
    await db3.query("update leads set event_date = $1 where id = 'LA'", [day(310)]);
    assert.deepEqual((await rows("LA")).map((t) => t.due), [day(100), day(10), day(310 - 60)]);
    // --sql מול existing.json = אותה תוצאה
    const db4 = await freshPg();
    await db4.query("update settings set task_template = $1 where id = 'main'", [JSON.stringify(t3)]);
    await db4.query("insert into members (id, name, role) values ('m-gal', 'גל', 'admin')");
    for (const [id, f] of [["LA", A], ["LB", B]]) await db4.query("insert into leads (id, name, phone, status, event_type, source, event_file_url, event_date) values ($1, 'זוג', '', 'won', 'חתונה', 'שאלון', $2, $3)", [id, `https://docs.google.com/spreadsheets/d/${f}`, W]);
    const ex = ((await db4.query(EXPORT_SQL)).rows[0] as R).existing;
    for (const b of sqlBatches(planImport([fa, fb], normExisting(JSON.parse(JSON.stringify(ex))), {}).ops, 1)) await db4.exec(b);
    const pickT = async (d: R) => JSON.stringify((await d.query("select id, title, status, notes, assignee, template_id, due_manual from tasks where lead_id = 'LB' order by id")).rows);
    assert.equal(await pickT(db4), await pickT(db3));
  });

  await ok("גאנט שכבר יובא בעבר לצ'קליסט (g_…): לא נכנס שוב כמשימות (מקור אחד)", async () => {
    const day = new Date(Date.now() + 200 * 864e5).toISOString().slice(0, 10);
    const C = "1GgggggggggggggggggggggggggggggggggggggggggG7";
    const d = await freshPg();
    await d.query("insert into leads (id, name, phone, status, event_type, source, event_file_url, event_date) values ('LC', 'זוג', '', 'quote', 'חתונה', 'שאלון', $1, $2)", [C, day]);
    await d.query(`insert into event_plans (id, extra_checks) values ('LC', '["g_abc"]')`);
    const fc = { fileId: C, parsed: parseFile(writeXlsxBook([{ name: "הוצאות ותשלומים", rows: [["שירות", "מחיר"]] }, { name: "גאנט", rows: [["משימה", "סטטוס"], ["משהו", "הושלמה"]] }]), C) };
    const p = planImport([fc], await loadExisting(d), {});
    assert.deepEqual([p.ops.tasks.length, p.stats.skipped.checklist], [0, 1]);
  });

  console.log(`כל ${n} בדיקות ייבוא תיקי האירוע עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
