/**
 * בדיקות הרשאות צד-שרת (מה כל עובד מקבל ומה מותר לו לכתוב), עם מסד מדומה בזיכרון.
 * הרצה: npm test
 */
import assert from "node:assert/strict";
import type { Member } from "../src/lib/types";
const OLD_ON = { status: true, tasks: true, guests: true, timeline: true, suppliers: true, details: true, payments: false }; // ברירת המחדל הישנה, במפורש (היום הכל כבוי)

type Row = Record<string, unknown>;
const IS_NULL = Symbol("null");
const tables: Record<string, Row[]> = {};

// ---- מסד מדומה שמחקה את מה ש-supabase-js מחזיר ----
function q(table: string) {
  let rows = () => (tables[table] ??= []);
  const filters: [string, unknown][] = [];
  let op: "select" | "delete" | "update" = "select";
  let patch: Row = {};
  let head = false;
  const ins: [string, unknown[]][] = [];
  const apply = () => rows().filter((r) => filters.every(([k, v]) => (v === IS_NULL ? r[k] == null : r[k] === v)) && ins.every(([k, vs]) => vs.includes(r[k])));
  const b = {
    select(_c?: string, o?: { head?: boolean }) { head = !!o?.head; return b; },
    eq(k: string, v: unknown) { filters.push([k, v]); return b; },
    in(k: string, vs: unknown[]) { ins.push([k, vs]); return b; },
    is(k: string, _v: null) { filters.push([k, IS_NULL]); return b; },
    order() { return b; },
    maybeSingle() { return Promise.resolve({ data: apply()[0] ?? null, error: null }); },
    delete() { op = "delete"; return b; },
    update(p: Row) { op = "update"; patch = p; return b; },
    upsert(x: Row | Row[]) {
      for (const r of Array.isArray(x) ? x : [x]) {
        const i = rows().findIndex((y) => y.id === r.id);
        if (i >= 0) rows()[i] = { ...rows()[i], ...r }; else rows().push({ ...r });
      }
      return Promise.resolve({ error: null });
    },
    insert(x: Row | Row[]) { for (const r of Array.isArray(x) ? x : [x]) rows().push({ ...r }); return Promise.resolve({ error: null }); },
    then(res: (v: unknown) => void) {
      if (op === "delete") { const keep = rows().filter((r) => !apply().includes(r)); tables[table] = keep; return res({ error: null }); }
      if (op === "update") { const hit = apply(); hit.forEach((r) => Object.assign(r, patch)); return res({ data: hit.map((r) => ({ ...r })), error: null }); }
      const data = apply().map((r) => ({ ...r }));
      return res(head ? { count: data.length, error: null } : { data, error: null });
    },
  };
  return b;
}
(globalThis as Record<string, unknown>).__reverTestDb = { from: q, auth: { getUser: async (t: string) => ({ data: { user: t === "google-ok" ? { email: "office@example.com" } : null }, error: null }) } };

const M = (p: Partial<Member> & { id: string; role: Member["role"] }): Row => ({
  name: p.id, can_prices: false, can_finance: false, can_delete: false, can_templates: false, active: true, pin_hash: "x", ...p,
});

async function main() {
  const { readAll, writeRow, deleteRow, Forbidden } = await import("../src/lib/server/access");
  const { hashPin, checkPin, makeSession, verifySession } = await import("../src/lib/server/session");

  tables.members = [M({ id: "gal", role: "admin" }), M({ id: "liel", role: "admin" }), M({ id: "arad", role: "team", can_templates: true }), M({ id: "sapir", role: "team" })];
  tables.leads = [{ id: "L1", name: "דנה", phone: "050", status: "won", price: 20000, event_type: "חתונה", source: "אתר", created_at: "2026-01-01" }];
  tables.activities = [
    { id: "A1", lead_id: "L1", kind: "note", text: "נשלחה הצעת מחיר ₪20,000", at: "x" },
    { id: "A2", lead_id: "L1", kind: "payment", text: "התקבלה מקדמה ₪5,000", at: "x" },
  ];
  tables.payments = [{ id: "P1", lead_id: "L1", kind: "deposit", amount: 5000, date: "2026-01-01", method: "ביט" }];
  tables.expenses = []; tables.docs = []; tables.calendar_items = []; tables.templates = [{ id: "t1", name: "x", description: "", body: "a", sort: 1 }];
  tables.settings = [{ id: "main", business_name: "רבר", owner_name: "", whatsapp_mode: "webhook", make_webhook_url: "https://hook", vat_rate: 18 }];

  const pub = (id: string) => {
    const r = tables.members.find((m) => m.id === id)!;
    return { ...r, has_pin: true } as unknown as Member;
  };
  let n = 0;
  const ok = (name: string, fn: () => unknown) => Promise.resolve(fn()).then(() => console.log(`✓ ${++n}. ${name}`));
  const denied = async (p: Promise<unknown>) => assert.ok(await p.then(() => false, (e) => e instanceof Forbidden), "expected Forbidden");

  // ---- קריאה ----
  await ok("מאסטר רואה מחירים, תשלומים ו-webhook", async () => {
    const d = await readAll(pub("gal"));
    assert.equal(d.leads[0].price, 20000);
    assert.equal(d.payments.length, 1);
    assert.equal(d.settings[0].make_webhook_url, "https://hook");
  });
  await ok("ספיר (בלי הרשאות) לא מקבלת מחיר, תשלומים, סכומים בהיסטוריה או webhook", async () => {
    const d = await readAll(pub("sapir"));
    assert.equal("price" in d.leads[0], false);
    assert.equal(d.payments.length, 0);
    assert.ok(d.activities.every((a) => !/\d/.test(a.text.replace(/[^₪\d]/g, "")) || !a.text.includes("20,000")));
    assert.equal(d.activities.some((a) => a.kind === "payment"), false);
    assert.equal(d.activities[0].text, "נשלחה הצעת מחיר ₪•••");
    assert.equal(d.settings[0].make_webhook_url, undefined);
  });
  await ok("רשימת העובדים לא כוללת את הקוד המוצפן", async () => {
    const d = await readAll(pub("sapir"));
    assert.ok(d.members.every((m) => !("pin_hash" in m) && !("failed_attempts" in m)));
  });

  // ---- כתיבה ----
  await ok("ספיר מעדכנת סטטוס ליד, והמחיר לא נמחק", async () => {
    const { price: _p, ...lead } = tables.leads[0];
    await writeRow(pub("sapir"), "leads", { ...lead, status: "talk" });
    assert.equal(tables.leads[0].status, "talk");
    assert.equal(tables.leads[0].price, 20000);
  });
  await ok("ספיר לא יכולה לשנות מחיר", async () => {
    await writeRow(pub("sapir"), "leads", { ...tables.leads[0], price: 1 });
    assert.equal(tables.leads[0].price, 20000);
  });
  await ok("ספיר לא יכולה לרשום תשלום", () => denied(writeRow(pub("sapir"), "payments", { id: "P2", lead_id: "L1", kind: "payment", amount: 1, date: "x", method: "x" })));
  await ok("ספיר לא יכולה למחוק ליד", () => denied(deleteRow(pub("sapir"), "leads", "L1")));
  await ok("ספיר לא יכולה לשנות הגדרות", () => denied(writeRow(pub("sapir"), "settings", { ...tables.settings[0], business_name: "x" })));
  await ok("ספיר לא יכולה להפוך את עצמה למאסטר", () => denied(writeRow(pub("sapir"), "members", { ...tables.members[3], role: "admin" })));
  await ok("ספיר לא יכולה לערוך תבנית, ארד (עם הרשאה) כן", async () => {
    await denied(writeRow(pub("sapir"), "templates", { ...tables.templates[0], body: "x" }));
    await writeRow(pub("arad"), "templates", { ...tables.templates[0], body: "חדש" });
    assert.equal(tables.templates[0].body, "חדש");
  });
  await ok("עמודות לא מוכרות נזרקות (אי אפשר להזריק pin_hash)", async () => {
    await writeRow(pub("gal"), "members", { ...pub("sapir"), pin_hash: "hacked" });
    assert.equal(tables.members.find((m) => m.id === "sapir")!.pin_hash, "x");
  });
  await ok("אנשי קשר נוספים נשמרים, גם כשעובדת בלי מחירים עורכת את הליד", async () => {
    const c = JSON.stringify([{ id: "c1", name: "אמא", role: "אמא של הכלה", phone: "050" }]);
    await writeRow(pub("sapir"), "leads", { ...tables.leads[0], contacts: c });
    assert.equal(tables.leads[0].contacts, c); assert.equal(tables.leads[0].price, 20000);
  });
  const MI = JSON.stringify([{ id: "i1", service: "אולם", price: 20000, cost: 14000, cost_paid: { date: "2026-11-01", amount: 14000, method: "transfer" } }]);
  const MP = JSON.stringify([{ id: "p1", name: "מקדמה", amount: 5000, paid: { date: "2026-11-01", amount: 5000, method: "transfer" } }, { id: "p2", name: "סופי", amount: 15000 }]);
  const setFlags = (id: string, can_prices: boolean, can_finance: boolean) => writeRow(pub("gal"), "members", { ...pub(id), can_prices, can_finance });
  await ok("(א) בלי מחירים ובלי כספים: אף שדה כסף, ולא משנה אותם", async () => {
    Object.assign(tables.leads[0], { money_items: MI, money_plan: MP, price: 20000 });
    tables.expenses = [{ id: "X1", date: "2026-11-01", amount: 900, category: "משרד" }];
    tables.docs = [{ id: "D1", lead_id: "L1", type: "invoice", amount: 20000 }];
    await setFlags("sapir", false, false);
    const d = await readAll(pub("sapir"));
    for (const k of ["price", "money_items", "money_plan"]) assert.equal(k in d.leads[0], false, k);
    assert.deepEqual([d.payments.length, d.expenses.length, d.docs.length], [0, 0, 0]);
    assert.ok(!JSON.stringify(d).includes("20000") && !JSON.stringify(d).includes("14000"), "דלף סכום");
    await writeRow(pub("sapir"), "leads", { ...d.leads[0], money_items: "[]", money_plan: "[]", price: 1 });
    assert.deepEqual([tables.leads[0].money_items, tables.leads[0].money_plan, tables.leads[0].price], [MI, MP, 20000]);
    await denied(writeRow(pub("sapir"), "payments", { id: "P9", lead_id: "L1", amount: 1 }));
  });
  await ok("(ב) מחירים בלבד: מחיר ושורות (בלי עלות), בלי תוכנית תשלומים / תשלומים / מסמכים; עלות ותוכנית לא נמחקות בשמירה", async () => {
    await setFlags("sapir", true, false);
    const d = await readAll(pub("sapir"));
    assert.equal(d.leads[0].price, 20000);
    const items = JSON.parse(d.leads[0].money_items!);
    assert.deepEqual([items[0].price, "cost" in items[0], "cost_paid" in items[0]], [20000, false, false]);
    assert.equal("money_plan" in d.leads[0], false);
    assert.deepEqual([d.payments.length, d.expenses.length, d.docs.length], [0, 0, 0]);
    assert.ok(!JSON.stringify(d).includes("14000") && !JSON.stringify(d).includes("5000"), "דלף עלות / תשלום");
    // משנה מחיר בשורה; עלות, "שולם לספק" ותוכנית התשלומים נשארים
    await writeRow(pub("sapir"), "leads", { ...d.leads[0], money_items: JSON.stringify([{ ...items[0], price: 21000, cost: 1 }]), money_plan: "[]" });
    const saved = JSON.parse(String(tables.leads[0].money_items))[0];
    assert.deepEqual([saved.price, saved.cost, saved.cost_paid?.amount], [21000, 14000, 14000]);
    assert.equal(tables.leads[0].money_plan, MP);
    await denied(writeRow(pub("sapir"), "payments", { id: "P9", lead_id: "L1", amount: 1 }));
  });
  await ok("(ג) מחירים + כספים (לא מנהל): הכל כולל עלויות ותשלומים, אבל בלי הוצאות העסק (מאזן)", async () => {
    await setFlags("arad", true, true);
    const d = await readAll(pub("arad"));
    const items = JSON.parse(d.leads[0].money_items!);
    assert.equal(items[0].cost, 14000);
    assert.ok(d.leads[0].money_plan && d.payments.length === 1 && d.docs.length === 1);
    assert.equal(d.expenses.length, 0);
    await denied(writeRow(pub("arad"), "expenses", { id: "X2", date: "2026-11-02", amount: 1, category: "x", supplier: "" }));
    await denied(deleteRow(pub("arad"), "expenses", "X1"));
    // מנהל: כן
    assert.equal((await readAll(pub("gal"))).expenses.length, 1);
    const forged = JSON.stringify([{ id: "p1", name: "מקדמה", amount: 5000 }, { id: "p2", name: "סופי", amount: 15000, paid: { date: "x", amount: 15000, method: "cash" } }]);
    await writeRow(pub("arad"), "leads", { ...tables.leads[0], money_plan: forged });
    assert.ok(JSON.parse(String(tables.leads[0].money_plan))[1].paid); // עם כספים מסמנים "שולם"
    tables.expenses = []; tables.docs = [];
    Object.assign(tables.leads[0], { money_items: undefined, money_plan: undefined });
    await setFlags("arad", false, false); await setFlags("sapir", false, false);
  });
  await ok("מאסטר לא יכול להוריד לעצמו מאסטר או להסיר את עצמו", async () => {
    await denied(writeRow(pub("gal"), "members", { ...pub("gal"), role: "team" }));
    await denied(deleteRow(pub("gal"), "members", "gal"));
  });

  await ok("כרטיס אירוע: עלויות ספקים מוסתרות ונשמרות", async () => {
    tables.event_plans = [{ id: "L1", suppliers: JSON.stringify([{ id: "s1", name: "דני", cost: 8000 }]) }];
    await writeRow(pub("gal"), "members", { ...pub("arad"), can_prices: false });
    const d = await readAll(pub("arad"));
    const seen = JSON.parse(d.event_plans[0].suppliers!);
    assert.equal("cost" in seen[0], false);
    seen[0].cost = 1;
    await writeRow(pub("arad"), "event_plans", { id: "L1", suppliers: JSON.stringify(seen) });
    assert.equal(JSON.parse(String(tables.event_plans[0].suppliers))[0].cost, 8000);
  });

  await ok("קישור ללקוח ותוכנית תשלומים: מוסתרים ונשמרים לפי הרשאה", async () => {
    tables.event_plans = [{ id: "L1", portal_token: "tok_x", portal_enabled: true, payment_plan: "[{\"amount\":5000}]" }];
    const d = await readAll(pub("arad"));
    assert.equal(d.event_plans[0].portal_token, undefined);
    assert.equal(d.event_plans[0].payment_plan, undefined);
    await writeRow(pub("arad"), "event_plans", { id: "L1", portal_enabled: false, portal_token: "hacked", payment_plan: "[]", notes: "x" });
    const r = tables.event_plans[0];
    assert.equal(r.portal_token, "tok_x"); assert.equal(r.portal_enabled, true); assert.match(String(r.payment_plan), /5000/); assert.equal(r.notes, "x");
  });

  await ok("ספקי האירוע: מחירים בלי כספים לא רואה עלות ותוכנית תשלומים, ולא משנה אותן", async () => {
    tables.event_plans = [{ id: "L1", payment_plan: "[{\"amount\":5000}]", suppliers: JSON.stringify([{ id: "s1", name: "דני", cost: 8000 }]) }];
    await writeRow(pub("gal"), "members", { ...pub("arad"), can_prices: true, can_finance: false });
    const d = await readAll(pub("arad"));
    assert.equal(d.event_plans[0].payment_plan, undefined);
    assert.equal("cost" in JSON.parse(d.event_plans[0].suppliers!)[0], false);
    await writeRow(pub("arad"), "event_plans", { ...d.event_plans[0], payment_plan: "[]" });
    assert.match(String(tables.event_plans[0].payment_plan), /5000/);
    assert.equal(JSON.parse(String(tables.event_plans[0].suppliers))[0].cost, 8000);
    await writeRow(pub("gal"), "members", { ...pub("arad"), can_prices: false, can_finance: false });
  });
  await ok("צ'קליסט: כל עובד שומר פרטים (תאריך יעד, הערה, סדר) והם נטענים חזרה", async () => {
    const meta = JSON.stringify({ order: ["venue", "contract"], items: { venue: { due: "2027-01-01", note: "הערה", section: "after" } } });
    await writeRow(pub("sapir"), "event_plans", { ...tables.event_plans[0], check_meta: meta, extra_checks: "[\"c_1\"]" });
    assert.equal(tables.event_plans[0].check_meta, meta);
    assert.equal((await readAll(pub("arad"))).event_plans[0].check_meta, meta);
  });
  // כמו המסך: התנגשות גרסה = שולחים שוב פעם אחת (השרת ממזג מול מה שנשמר בינתיים)
  const { Conflict: ConflictErr } = await import("../src/lib/server/access");
  const retry = (f: () => Promise<unknown>) => f().catch((e) => (e instanceof ConflictErr ? f() : Promise.reject(e)));
  await ok("שמירה במקביל: שני עובדים משנים שדות שונים מאותה גרסה, ושני השינויים נשמרים", async () => {
    // כרטיס אירוע: א' משנה בקשות, ב' משנה הערות פנימיות, באותו זמן
    const basePlan = { ...tables.event_plans[0], requests: "ישן", internal_notes: "ישן" };
    tables.event_plans[0] = { ...basePlan };
    await Promise.all([
      retry(() => writeRow(pub("arad"), "event_plans", { ...basePlan, requests: "בלי עשן" }, basePlan)),
      retry(() => writeRow(pub("sapir"), "event_plans", { ...basePlan, internal_notes: "לתאם דרך הכלה" }, basePlan)),
    ]);
    assert.equal(tables.event_plans[0].requests, "בלי עשן");
    assert.equal(tables.event_plans[0].internal_notes, "לתאם דרך הכלה");
    // ליד: א' משנה מקום, ב' משנה מוזמנים
    const baseLead: Row = { ...tables.leads[0], venue: "ישן", guests: 100 };
    tables.leads[0] = { ...baseLead };
    const seen = (await readAll(pub("sapir"))).leads[0] as unknown as Row; // ספיר בלי מחירים: מה שהיא רואה הוא ה"בסיס" שלה
    await Promise.all([
      retry(() => writeRow(pub("gal"), "leads", { ...baseLead, venue: "אולם הגן" }, baseLead)),
      retry(() => writeRow(pub("sapir"), "leads", { ...seen, guests: 400 }, seen)),
    ]);
    assert.equal(tables.leads[0].venue, "אולם הגן");
    assert.equal(tables.leads[0].guests, 400);
    assert.equal(tables.leads[0].price, baseLead.price); // ספיר לא מחקה את המחיר
    // אותו שדה ממש ששניהם שינו מאותו בסיס: האחרון נשמר, והוא מקבל הודעה עדינה עם שם מי שעדכן
    const b2 = { ...tables.leads[0] };
    await writeRow(pub("gal"), "leads", { ...b2, venue: "א" }, b2);
    const r2 = await writeRow(pub("arad"), "leads", { ...b2, venue: "ב" }, b2);
    assert.equal(tables.leads[0].venue, "ב");
    assert.match(String(r2?.notice), /^gal עדכן את זה עכשיו/);
    // לו"ז: שני עובדים מוסיפים שורה במקביל = שתיהן נשמרות
    // כמו המסך: כל שמירה של הכרטיס מעדכנת גם updated_at. זה לא נחשב התנגשות
    const p0 = { ...tables.event_plans[0], updated_at: "2026-01-01T00:00:00.000Z", timeline: JSON.stringify([{ id: "t1", time: "19:00", title: "קבלת פנים" }]) };
    tables.event_plans[0] = { ...p0 };
    await Promise.all([
      retry(() => writeRow(pub("gal"), "event_plans", { ...p0, updated_at: "2026-01-02T10:00:00.000Z", timeline: JSON.stringify([...JSON.parse(p0.timeline as string), { id: "ta", time: "21:00", title: "חופה" }]) }, p0)),
      retry(() => writeRow(pub("arad"), "event_plans", { ...p0, updated_at: "2026-01-02T10:00:01.000Z", timeline: JSON.stringify([...JSON.parse(p0.timeline as string), { id: "tb", time: "23:00", title: "ריקודים" }]) }, p0)),
    ]);
    assert.deepEqual(JSON.parse(String(tables.event_plans[0].timeline)).map((x: { id: string }) => x.id).sort(), ["t1", "ta", "tb"]);
    // כרטיס אירוע חדש (אין שורה): שניהם מוסיפים שורה ראשונה. עם בסיס ריק ובלי בסיס (מסך ישן): שתיהן נשמרות
    for (const [pid, b] of [["NP1", { id: "NP1" }], ["NP2", undefined]] as const) {
      const one = (who: string) => ({ id: pid, timeline: JSON.stringify([{ id: "r-" + who, time: "", title: who }]) });
      await writeRow(pub("liel"), "event_plans", one("liel"), b);
      await writeRow(pub("gal"), "event_plans", one("gal"), b);
      assert.deepEqual(JSON.parse(String(tables.event_plans.find((p) => p.id === pid)!.timeline)).map((x: { title: string }) => x.title).sort(), ["gal", "liel"]);
      tables.event_plans = tables.event_plans.filter((p) => p.id !== pid);
    }
    // אחד מוחק פריט, השני עורך פריט אחר: שניהם נשמרים, בלי הודעה
    const p1 = { ...tables.event_plans[0] }, tl1 = JSON.parse(String(p1.timeline)) as { id: string; time: string }[];
    await writeRow(pub("gal"), "event_plans", { ...p1, timeline: JSON.stringify(tl1.filter((x) => x.id !== "t1")) }, p1);
    const r3 = await writeRow(pub("arad"), "event_plans", { ...p1, timeline: JSON.stringify(tl1.map((x) => (x.id === "ta" ? { ...x, time: "21:30" } : x))) }, p1);
    assert.equal(r3?.notice, undefined);
    assert.deepEqual(JSON.parse(String(tables.event_plans[0].timeline)).map((x: { id: string; time: string }) => x.id + x.time).sort(), ["ta21:30", "tb23:00"]);
    // שורה חדשה עם בסיס: נשמרת במלואה
    await writeRow(pub("gal"), "calendar_items", { id: "C9", kind: "meeting", title: "פגישה", start: "2027-01-01T10:00" }, { id: "C9" });
    assert.equal(tables.calendar_items.find((c) => c.id === "C9")!.title, "פגישה");
  });
  await ok("יומן: קטגוריה, שעת סיום ומזהה גוגל נשמרים; קטגוריות היומן בהגדרות רק למנהל", async () => {
    await writeRow(pub("sapir"), "calendar_items", { id: "C7", kind: "meeting", title: "סיור באולם", start: "2027-01-01T10:00:00.000Z", ends_at: "2027-01-01T11:30:00.000Z", cat: "k1", gcal_id: "g1" });
    const c = tables.calendar_items.find((x) => x.id === "C7")!;
    assert.deepEqual([c.ends_at, c.cat, c.gcal_id], ["2027-01-01T11:30:00.000Z", "k1", "g1"]);
    const cats = JSON.stringify([{ id: "k1", label: "חזרות", color: "teal" }]);
    await denied(writeRow(pub("sapir"), "settings", { ...tables.settings[0], calendar_cats: cats }));
    await writeRow(pub("gal"), "settings", { ...tables.settings[0], calendar_cats: cats });
    assert.equal(tables.settings[0].calendar_cats, cats);
    assert.equal((await readAll(pub("sapir"))).settings[0].calendar_cats, cats); // כולם רואים
  });
  await ok("קטלוג ספקים: עובד תפעול מוסיף ורואה (כולל טלפון פנימי); מוחק רק עם הרשאת מחיקה; הצעה לזוג נשמרת", async () => {
    tables.suppliers = [];
    await writeRow(pub("sapir"), "suppliers", { id: "sp1", category: "photo", name: "סטודיו", instagram: "studio", phone: "050-1", notes: "פנימי", active: true, hack: "x" });
    assert.deepEqual(tables.suppliers[0], { id: "sp1", category: "photo", name: "סטודיו", instagram: "studio", phone: "050-1", notes: "פנימי", active: true, contract_url: null, contract_note: null, contract_until: null, includes: null, contact_name: null, region: null, price_min: null, price_max: null, social_url: null, rever_price: null, location: null, location_type: null, capacity: null, venue_info: null, price_per_head: null, commission: null, click_producer: null, row_rev: 1 });
    assert.equal((await readAll(pub("arad"))).suppliers[0].phone, "050-1");
    await denied(deleteRow(pub("sapir"), "suppliers", "sp1"));
    await writeRow(pub("arad"), "event_plans", { ...tables.event_plans[0], suggested_suppliers: "[\"sp1\"]" });
    assert.equal(tables.event_plans[0].suggested_suppliers, "[\"sp1\"]");
    await deleteRow(pub("gal"), "suppliers", "sp1");
    assert.equal(tables.suppliers.length, 0);
  });
  await ok("חוזים גלויים ונערכים לכל הצוות (קטלוג + ספקי האירוע); עלות הספק נשארת למנהלים ונשמרת", async () => {
    tables.suppliers = [];
    await writeRow(pub("gal"), "suppliers", { id: "sp9", category: "dj", name: "די ג'יי", active: true, contract_url: "https://drive/c", contract_note: "10% הנחה", contract_until: "2027-12-31" });
    const ops = (await readAll(pub("arad"))).suppliers[0];
    assert.deepEqual([ops.contract_url, ops.contract_note, ops.contract_until], ["https://drive/c", "10% הנחה", "2027-12-31"]);
    await writeRow(pub("arad"), "suppliers", { ...ops, contract_url: "https://drive/c2", contract_until: "2028-06-30" });
    assert.deepEqual([tables.suppliers[0].contract_url, tables.suppliers[0].contract_until], ["https://drive/c2", "2028-06-30"]);
    // ספקי האירוע: חוזה גלוי ונערך, עלות מוסתרת ונשמרת
    tables.event_plans = [{ id: "L1", suppliers: JSON.stringify([{ id: "s1", name: "די ג'יי", supplier_id: "sp9", cost: 8000, contract_url: "https://drive/e", contract_note: "מקדמה 30%" }]) }];
    const seen = JSON.parse((await readAll(pub("sapir"))).event_plans[0].suppliers!)[0];
    assert.equal("cost" in seen, false);
    assert.deepEqual([seen.supplier_id, seen.contract_url, seen.contract_note], ["sp9", "https://drive/e", "מקדמה 30%"]);
    await writeRow(pub("sapir"), "event_plans", { id: "L1", suppliers: JSON.stringify([{ ...seen, confirmed: true, contract_url: "https://drive/e2", cost: 1 }]) });
    const kept = JSON.parse(String(tables.event_plans[0].suppliers))[0];
    assert.deepEqual([kept.confirmed, kept.cost, kept.contract_url, kept.contract_note], [true, 8000, "https://drive/e2", "מקדמה 30%"]);
  });
  await ok("משימות צוות: כולם יוצרים ורואים; 'נוצר על ידי' נקבע בשרת; מוחקים רק את שלך (בלי הרשאת מחיקה)", async () => {
    tables.tasks = [];
    await writeRow(pub("sapir"), "tasks", { id: "t1", title: "לאשר תאורה", assignee: "arad", status: "weird", created_by: "gal" });
    const t = tables.tasks[0];
    assert.deepEqual([t.created_by, t.status, t.assignee], ["sapir", "open", "arad"]);
    assert.ok(t.created_at);
    assert.equal((await readAll(pub("arad"))).tasks[0].title, "לאשר תאורה");
    await writeRow(pub("arad"), "tasks", { ...t, status: "done", created_by: "arad" }, { ...t });
    assert.deepEqual([tables.tasks[0].status, tables.tasks[0].created_by], ["done", "sapir"]);
    await writeRow(pub("gal"), "tasks", { id: "t2", title: "של גל", status: "open" });
    await denied(deleteRow(pub("sapir"), "tasks", "t2")); // לא שלה, ובלי הרשאת מחיקה
    await deleteRow(pub("sapir"), "tasks", "t1"); // שלה
    assert.deepEqual(tables.tasks.map((x) => x.id), ["t2"]);
    await deleteRow(pub("gal"), "tasks", "t2");
    assert.equal(tables.tasks.length, 0);
  });
  await ok("מסמכים: 'הועלה על ידי' נקבע בשרת; נתיב לא זז; נתיב מזויף נדחה; מוחקים רק את שלך", async () => {
    tables.files = [];
    await denied(writeRow(pub("sapir"), "files", { id: "F0", lead_id: "L1", kind: "contract", name: "חוזה", path: "events/L1/abc-file.pdf" })); // חוזה: רק עם הרשאת מחירים
    await writeRow(pub("sapir"), "files", { id: "F1", lead_id: "L1", kind: "other", name: "חוזה", path: "events/L1/abc-file.pdf", uploaded_by: "gal" });
    assert.equal(tables.files[0].uploaded_by, "sapir");
    await writeRow(pub("sapir"), "files", { ...tables.files[0], path: "events/L1/other.pdf", name: "חוזה חתום" });
    assert.deepEqual([tables.files[0].name, tables.files[0].path], ["חוזה חתום", "events/L1/abc-file.pdf"]);
    await denied(writeRow(pub("sapir"), "files", { id: "F2", lead_id: "L1", kind: "other", name: "x", path: "../../secret" }));
    await writeRow(pub("gal"), "files", { id: "F3", supplier_id: "sp1", kind: "quote", name: "הצעה", url: "https://drive/x" });
    await denied(deleteRow(pub("sapir"), "files", "F3"));
    await deleteRow(pub("sapir"), "files", "F1");
    await deleteRow(pub("gal"), "files", "F3");
    assert.equal(tables.files.length, 0);
  });
  await ok("שדות דיג'יי ישנים (שירים, רגעים, ציוד) נזרקים", async () => {
    await writeRow(pub("gal"), "event_plans", { id: "L1", must_songs: "x", no_songs: "y", moments: "{}", equipment: "{}" });
    const r = tables.event_plans[0];
    for (const k of ["must_songs", "no_songs", "moments", "equipment"]) assert.equal(k in r, false);
  });
  // ---- הזוג: כניסה בטלפון + קוד, צפייה, ושמירת משימות ----
  const T = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, owner: "both", category: "guests", status: "todo", done: false, section: "before", order: 0, ...extra });
  let session = "";
  const TOKA = "tok_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  await ok("כניסת הזוג: קישור אישי + קוד נכונים בלבד, בלי טלפון; 5 טעויות נועלות", async () => {
    const { portalLogin } = await import("../src/lib/server/access");
    tables.leads[0].status = "won"; tables.leads[0].phone = "050-1234567"; tables.leads[0].assigned_to = "gal";
    tables.members.find((m) => m.id === "gal")!.phone = "050-1112222";
    tables.event_plans = [{ id: "L1", portal_token: TOKA, portal_enabled: true, portal_sections: JSON.stringify(OLD_ON), portal_code: "482913", portal_code_ver: 0, client_tasks_rev: 0, internal_notes: "סודי" }];
    await denied(portalLogin(TOKA, "111111"));
    await denied(portalLogin("0501234567", "482913")); // טלפון במקום קישור: לא נכנס
    await denied(portalLogin("tok_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", "482913")); // קישור לא קיים
    await denied(portalLogin(TOKA, "48291")); // קוד קצר
    session = (await portalLogin(" " + TOKA + " ", "482913")).session;
    assert.ok(session.length > 20);
    assert.equal(tables.event_plans[0].portal_fails, 0); // כניסה נכונה מאפסת
    for (let i = 0; i < 5; i++) await denied(portalLogin(TOKA, "000000"));
    await assert.rejects(portalLogin(TOKA, "482913"), /יותר מדי ניסיונות/); // נעול, גם עם הקוד הנכון
    // במקביל: 30 ניסיונות בבת אחת לא עוקפים את הנעילה
    tables.event_plans[0].portal_locked_until = null; tables.event_plans[0].portal_fails = 0;
    const burst = await Promise.allSettled(Array.from({ length: 30 }, () => portalLogin(TOKA, "000000")));
    assert.ok(burst.every((r) => r.status === "rejected"));
    assert.ok(tables.event_plans[0].portal_locked_until, "חייב להינעל");
    tables.event_plans[0].portal_locked_until = null; tables.event_plans[0].portal_fails = 0;
    // הדף כבוי / ליד שלא נסגר: הקישור לא פעיל
    tables.event_plans[0].portal_enabled = false;
    await assert.rejects(portalLogin(TOKA, "482913"), /הקישור לא פעיל/);
    // ליד שסומן "לא רלוונטי" (או לא נסגר): "הדף אינו פעיל כרגע", לא "הקישור לא פעיל"
    tables.event_plans[0].portal_enabled = true; tables.leads[0].status = "lost";
    await assert.rejects(portalLogin(TOKA, "482913"), /הדף אינו פעיל כרגע/);
    tables.leads[0].status = "won";
    // ליד בארכיון: גם "הדף אינו פעיל כרגע"
    tables.leads[0].archived_at = "2027-01-01T00:00:00.000Z";
    await assert.rejects(portalLogin(TOKA, "482913"), /הדף אינו פעיל כרגע/);
    tables.leads[0].archived_at = null;
  });
  await ok("צפייה: רק עם אסימון תקף; נרשמת פעם אחת; טלפון העסק (לא המטפל); בלי הערות פנימיות", async () => {
    const { portalView } = await import("../src/lib/server/access");
    const before = tables.activities.length;
    const v = await portalView(session);
    await portalView(session);
    assert.equal(tables.activities.length, before + 1);
    assert.equal(v!.contact.phone, undefined); // אין טלפון עסק בהגדרות, ולא נופלים לטלפון העובד
    assert.ok(!JSON.stringify(v!.contact).includes("050-1112222"));
    assert.ok(!JSON.stringify(v).includes("סודי") && !JSON.stringify(v).includes("482913"));
    // דליפה: טלפון ועלות ספק, ושדה זר שנשמר במשימה, לא מגיעים ללקוח
    const keep = { suppliers: tables.event_plans[0].suppliers, client_tasks: tables.event_plans[0].client_tasks, gantt: tables.event_plans[0].gantt, gantt_at: tables.event_plans[0].gantt_at };
    Object.assign(tables.event_plans[0], {
      suppliers: JSON.stringify([{ id: "s1", name: "דני", phone: "054-9998877", cost: 8000, category: "dj", show_client: true }]),
      client_tasks: JSON.stringify([{ ...T("k9", "טבעות-פנימי"), staff_note: "סודי-משימה" }]),
      // ב23: הזוג רואה רק שורות גאנט "ע"י הזוג" (שם, סטטוס, תאריך). שורת צוות, הערות וקישור לשיטס לא יוצאים
      gantt: JSON.stringify({ at: "2026-12-14T07:00:00.000Z", tab: "גאנט", url: "https://docs.google.com/spreadsheets/d/SECRET-SHEET", items: [
        { title: "טבעות", status: "todo", due: "2027-01-02", note: 'ע"י הזוג סודי-הערה', couple: true },
        { title: "סגירת-ספקים-צוות", status: "doing", due: "2027-01-03", note: "פנימי" },
      ] }),
      gantt_at: "2026-12-14T07:00:00.000Z",
    });
    const gv = (await portalView(session))!;
    const lv = JSON.stringify(gv);
    assert.ok(lv.includes("דני") && lv.includes("טבעות"));
    assert.deepEqual(gv.tasks, { gantt: [{ title: "טבעות", status: "todo", due: "2027-01-02" }] });
    for (const secret of ["054-9998877", "8000", "staff_note", "סודי-משימה", "טבעות-פנימי", "סגירת-ספקים-צוות", "סודי-הערה", "SECRET-SHEET", "docs.google", "2026-12-14"]) assert.ok(!lv.includes(secret), "דלף: " + secret);
    Object.assign(tables.event_plans[0], keep);
    // דליפה: סה"כ ונותר רק מהשורות הגלויות (שורה מוסתרת לא ניתנת לחישוב מההפרש)
    const keepLead = { money_items: tables.leads[0].money_items, money_plan: tables.leads[0].money_plan };
    Object.assign(tables.leads[0], {
      money_items: JSON.stringify([{ id: "a", service: "אולם", price: 20000, show_client: true }, { id: "b", service: "צילום", price: 9500, show_client: true }, { id: "h", service: "עמלה", price: 2000, show_client: false }]),
      money_plan: JSON.stringify([{ id: "p1", name: "מקדמה", amount: 5000, paid: { date: "2026-01-01", amount: 5000, method: "bit" } }, { id: "p2", name: "יתרה", amount: 24500 }]),
    });
    tables.event_plans[0].portal_sections = JSON.stringify({ ...OLD_ON, payments: true, payment_plan: true }); // תשלומים כבויים כברירת מחדל: הצוות מדליק
    const mv = (await portalView(session))!;
    tables.event_plans[0].portal_sections = JSON.stringify(OLD_ON);
    assert.equal(mv.payments!.total, 29500);
    assert.equal(mv.payments!.balance, 24500);
    assert.ok(!JSON.stringify(mv).includes("31500") && !JSON.stringify(mv).includes("עמלה") && !JSON.stringify(mv).includes("26500"));
    Object.assign(tables.leads[0], keepLead);
    // ספקים מוצעים מהקטלוג: שם + אינסטגרם + סגור. טלפון והערות של הקטלוג לא יוצאים
    const keepCat = tables.suppliers, keepSug = tables.event_plans[0].suggested_suppliers;
    tables.suppliers = [{ id: "spA", category: "photo", name: "סטודיו בדיקה", instagram: "studio.test", phone: "054-7654321", notes: "סוד-קטלוג", active: true }];
    tables.event_plans[0].suggested_suppliers = JSON.stringify(["spA"]);
    const sv = (await portalView(session))!;
    const photo = sv.suppliers!.find((g) => g.category === "צילום")!;
    assert.deepEqual(photo.items, [{ name: "סטודיו בדיקה", cat: "photo", closed: false, instagram: "studio.test" }]);
    assert.ok(!JSON.stringify(sv).includes("054-7654321") && !JSON.stringify(sv).includes("סוד-קטלוג"));
    tables.suppliers = keepCat; tables.event_plans[0].suggested_suppliers = keepSug;
    assert.equal(await portalView("tok_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), null); // הקישור הסודי לא מספיק
    assert.equal(await portalView(session.slice(0, -2) + "xx"), null); // חתימה מזויפת
    const { makeSession } = await import("../src/lib/server/session");
    assert.equal(await portalView(makeSession("gal")), null); // אסימון עובד לא נכנס כלקוח
  });
  await ok("הזוג שומר משימות, וכותב רק אותן (לא מחיר, לא הערות, לא קישור)", async () => {
    const { portalTasksSave } = await import("../src/lib/server/access");
    const r = await portalTasksSave(session, { tasks: [T("k1", "טבעות"), { ...T("k2", "רבנות"), price: 1, internal_notes: "x" }], dismissed: ["s-bus"], rev: 0 });
    assert.equal(r.rev, 1);
    const p = tables.event_plans[0];
    assert.equal(JSON.parse(String(p.client_tasks)).length, 2);
    assert.ok(!String(p.client_tasks).includes("price"));
    assert.equal(p.internal_notes, "סודי"); assert.equal(p.portal_enabled, true); assert.equal(tables.leads[0].price, 20000);
    assert.ok(tables.activities.some((a) => String(a.text).startsWith("✅ הזוג עדכן משימות: הוסיפו: טבעות, רבנות")));
  });
  await ok("התנגשות גרסה, ולידציה, וחלק משימות כבוי חוסמים", async () => {
    const { portalTasksSave, Conflict } = await import("../src/lib/server/access");
    await assert.rejects(portalTasksSave(session, { tasks: [], rev: 0 }), (e) => e instanceof Conflict);
    await denied(portalTasksSave(session, { tasks: Array.from({ length: 101 }, (_, i) => T("k" + i, "x")), rev: 1 }));
    await denied(portalTasksSave(session, { tasks: [T("k1", "x", { owner: "hacker" })], rev: 1 }));
    await denied(portalTasksSave(session, { tasks: [T("k1", "x".repeat(121))], rev: 1 }));
    tables.event_plans[0].portal_sections = JSON.stringify({ ...OLD_ON, tasks: false });
    await denied(portalTasksSave(session, { tasks: [], rev: 1 }));
    tables.event_plans[0].portal_sections = JSON.stringify(OLD_ON);
  });
  await ok("סימון נרשם בהיסטוריה באותה שורה (מקובץ לשעה)", async () => {
    const { portalTasksSave } = await import("../src/lib/server/access");
    const n0 = tables.activities.length;
    await portalTasksSave(session, { tasks: [T("k1", "טבעות", { done: true }), T("k2", "רבנות")], rev: 1 });
    assert.equal(tables.activities.length, n0);
    assert.ok(tables.activities.some((a) => String(a.text).includes("סימנו: טבעות")));
  });
  await ok("שמירה רגילה של הצוות לא דורסת משימות; קוד חדש מנתק את הזוג", async () => {
    const { portalView, staffTasksSave } = await import("../src/lib/server/access");
    await writeRow(pub("gal"), "event_plans", { id: "L1", client_tasks: "[]", client_tasks_rev: 0, portal_fails: 0, notes: "x", portal_enabled: true, portal_code: "482913", portal_code_ver: 0 });
    assert.equal(JSON.parse(String(tables.event_plans[0].client_tasks)).length, 2);
    await staffTasksSave(pub("arad"), "L1", { tasks: [T("k1", "טבעות")], rev: 2 });
    assert.equal(tables.event_plans[0].client_tasks_rev, 3);
    const d = await readAll(pub("sapir"));
    assert.equal(d.event_plans[0].portal_code, undefined); // בלי הרשאת קישור ללקוח
    await writeRow(pub("gal"), "event_plans", { ...tables.event_plans[0], portal_code: "777777", portal_code_ver: 1 });
    assert.equal(await portalView(session), null);
  });

  await ok("שמירת משימות במקביל: אחד נשמר, השני מקבל התנגשות (לא נבלע בשקט)", async () => {
    const { portalTasksSave, staffTasksSave, Conflict } = await import("../src/lib/server/access");
    tables.event_plans[0].portal_code = "482913"; tables.event_plans[0].portal_code_ver = 0; tables.event_plans[0].portal_enabled = true;
    const s2 = (await (await import("../src/lib/server/access")).portalLogin(String(tables.event_plans[0].portal_token), "482913")).session;
    const rev = Number(tables.event_plans[0].client_tasks_rev);
    const r = await Promise.allSettled([portalTasksSave(s2, { tasks: [T("z1", "זוג")], rev }), staffTasksSave(pub("gal"), "L1", { tasks: [T("z2", "צוות")], rev })]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.ok(r.some((x) => x.status === "rejected" && x.reason instanceof Conflict));
  });
  await ok("תצוגה מקדימה: רק לעובד מחובר; בלי מחירים+כספים אין תשלומים", async () => {
    const { portalPreview } = await import("../src/lib/server/access");
    const tok = String(tables.event_plans[0].portal_token);
    assert.equal(await portalPreview(tok, null), null);
    tables.event_plans[0].portal_sections = JSON.stringify({ ...OLD_ON, payments: true, payment_plan: true });
    const v = await portalPreview(tok, pub("sapir") as never);
    assert.equal(v!.payments, undefined);
    assert.ok((await portalPreview(tok, pub("gal")))!.payments);
    tables.event_plans[0].portal_sections = JSON.stringify(OLD_ON);
    assert.equal((await portalPreview(tok, pub("gal")))!.payments, undefined); // ברירת מחדל: כבוי
  });
  await ok("עותק ישן של הדף לא מחזיר קוד שהוחלף ולא מדליק דף שכובה", async () => {
    const old = { ...tables.event_plans[0] };
    const v = Number(old.portal_code_ver) || 0;
    await writeRow(pub("gal"), "event_plans", { ...old, portal_code: "555555", portal_code_ver: v + 1 });
    await writeRow(pub("gal"), "event_plans", { ...old, notes: "ישן" });
    assert.equal(tables.event_plans[0].portal_code, "555555"); assert.equal(tables.event_plans[0].notes, "ישן");
    await writeRow(pub("gal"), "event_plans", { ...tables.event_plans[0], portal_enabled: false });
    assert.equal(tables.event_plans[0].portal_enabled, true);
  });
  await ok("שני אירועים: קוד של אירוע אחד לא פותח את השני, והנעילה היא לכל אירוע בנפרד", async () => {
    const { portalLogin } = await import("../src/lib/server/access");
    const T1 = String(tables.event_plans[0].portal_token), T2 = "tok_cccccccccccccccccccccccccccccc";
    tables.leads.push({ ...tables.leads[0], id: "L2", name: "אירוע שני" });
    tables.event_plans.push({ id: "L2", portal_token: T2, portal_enabled: true, portal_code: "121212", portal_code_ver: 0, portal_sections: JSON.stringify(OLD_ON) });
    Object.assign(tables.event_plans[0], { portal_code: "343434", portal_code_ver: 9, portal_fails: 0, portal_locked_until: null, portal_enabled: true });
    for (let i = 0; i < 7; i++) assert.ok((await portalLogin(T1, "343434")).session);
    await denied(portalLogin(T1, "121212")); // הקוד של האירוע השני
    for (let i = 0; i < 5; i++) await denied(portalLogin(T2, "000000"));
    assert.ok((await portalLogin(T1, "343434")).session); // האירוע הראשון לא ננעל
    tables.leads.pop(); tables.event_plans.pop();
  });
  await ok("אסימון לקוח לא עובר כאסימון עובד, ולהפך (גם עם קידומת)", async () => {
    const { makeClientSession, verifyClientSession } = await import("../src/lib/server/session");
    const c = makeClientSession("L1", 0);
    assert.equal(verifySession(c), null); assert.equal(verifySession("client:" + c), null);
    assert.equal(verifyClientSession(makeSession("gal")), null);
  });

  // ---- מוזמנים: הזוג רק באירוע שלו, הצוות כולו ----
  await ok("מוזמנים: זוג לא רואה ולא כותב מוזמנים של אירוע אחר, ולא מזייף lead_id / added_by", async () => {
    const { portalGuests, portalGuestsSave, portalView } = await import("../src/lib/server/access");
    const { makeClientSession } = await import("../src/lib/server/session");
    tables.leads.push({ ...tables.leads[0], id: "GA", name: "זוג א", status: "won" }, { ...tables.leads[0], id: "GB", name: "זוג ב", status: "won" });
    tables.event_plans.push({ id: "GA", portal_token: "tok_gaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", portal_enabled: true, portal_code_ver: 0, portal_sections: JSON.stringify(OLD_ON) }, { id: "GB", portal_token: "tok_gbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", portal_enabled: true, portal_code_ver: 0, portal_sections: JSON.stringify(OLD_ON) });
    tables.guests = [];
    const sA = makeClientSession("GA", 0), sB = makeClientSession("GB", 0);
    await portalGuestsSave(sA, { upserts: [{ id: "ga1", name: "דוד בדיקה", count: 3, lead_id: "GB", added_by: "hacker", created_at: "1999" }, { id: "ga2", name: "רותי", phone: "050-0000001", side: "bride", rsvp: "yes" }] });
    assert.equal(tables.guests.length, 2);
    for (const g of tables.guests) { assert.equal(g.lead_id, "GA"); assert.equal(g.added_by, "couple"); assert.notEqual(g.created_at, "1999"); }
    assert.deepEqual((await portalGuests(sA)).guests.map((g) => g.name).sort(), ["דוד בדיקה", "רותי"]);
    assert.equal((await portalGuests(sB)).guests.length, 0);
    await denied(portalGuestsSave(sB, { upserts: [{ id: "ga1", name: "נגנב" }] })); // מזהה של אירוע אחר
    await denied(portalGuestsSave(sB, { deletes: ["ga1"] }));
    assert.equal(tables.guests.find((g) => g.id === "ga1")!.name, "דוד בדיקה");
    // עדכון של הזוג (מוזמן שהזוג הוסיף): lead_id ו-added_by נשארים
    await portalGuestsSave(sA, { upserts: [{ id: "ga1", name: "דוד כהן", lead_id: "GB", added_by: "ספיר", rev: 2 }] });
    const g1 = tables.guests.find((g) => g.id === "ga1")!;
    assert.equal(g1.lead_id, "GA"); assert.equal(g1.added_by, "couple"); assert.equal(g1.name, "דוד כהן");
    // מוזמן שהצוות הוסיף: הזוג לא עורך ולא מוחק
    tables.guests.find((g) => g.id === "ga2")!.added_by = "ספיר";
    await denied(portalGuestsSave(sA, { upserts: [{ id: "ga2", name: "רותי כהן", lead_id: "GB", added_by: "couple", rev: 2 }] }));
    await denied(portalGuestsSave(sA, { deletes: ["ga2"] }));
    const g2 = tables.guests.find((g) => g.id === "ga2")!;
    assert.equal(g2.lead_id, "GA"); assert.equal(g2.added_by, "ספיר"); assert.equal(g2.name, "רותי");
    // אסימון לא תקין / עובד
    await denied(portalGuests(sA.slice(0, -2) + "xx"));
    await denied(portalGuests(makeSession("gal")));
    // קריאה: רק השדות של הזוג. עמודה זרה (עתידית) ושם העובד לא עוברים
    tables.guests.push({ id: "ga3", lead_id: "GA", name: "מהצוות", count: 1, rsvp: "pending", added_by: "sapir", staff_secret: "סוד-צוות" });
    const read = JSON.stringify((await portalGuests(sA)).guests);
    for (const s of ["סוד-צוות", "staff_secret", "sapir", "lead_id", "created_at"]) assert.ok(!read.includes(s), "דלף לזוג: " + s);
    assert.ok(read.includes('"added_by":"staff"') && read.includes('"added_by":"couple"'));
    tables.guests = tables.guests.filter((g) => g.id !== "ga3");
    // המוזמנים לא בדף הלקוח עצמו
    const flat = JSON.stringify(await portalView(sA));
    assert.ok(!flat.includes("דוד בדיקה") && !flat.includes("050-0000001"));
  });
  await ok("מוזמנים: 1501 נדחים (בבת אחת ובהצטברות), שורה בלי שם נדחית, חלק כבוי חוסם", async () => {
    const { portalGuestsSave, portalGuests } = await import("../src/lib/server/access");
    const { makeClientSession } = await import("../src/lib/server/session");
    const sB = makeClientSession("GB", 0);
    const many = (n: number, p = "b") => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, name: `אורח ${i}` }));
    await denied(portalGuestsSave(sB, { upserts: many(1501) }));
    assert.equal(tables.guests.filter((g) => g.lead_id === "GB").length, 0);
    await portalGuestsSave(sB, { upserts: many(1500) });
    assert.equal(tables.guests.filter((g) => g.lead_id === "GB").length, 1500);
    await denied(portalGuestsSave(sB, { upserts: [{ id: "extra", name: "עוד אחד" }] }));
    await denied(portalGuestsSave(sB, { upserts: [{ id: "b1", name: "   " }] }));
    tables.guests = tables.guests.filter((g) => g.lead_id !== "GB");
    tables.event_plans.find((p) => p.id === "GB")!.portal_sections = JSON.stringify({ ...OLD_ON, guests: false });
    await denied(portalGuests(sB));
    await denied(portalGuestsSave(sB, { upserts: [{ id: "x1", name: "x" }] }));
  });
  await ok("מוזמנים בצוות: כל עובד רואה, מוסיף, עורך ומוחק; added_by = העובד; lead_id לא זז; 1500 נאכף", async () => {
    const r = await readAll(pub("sapir"));
    assert.ok(r.guests.some((g) => g.id === "ga1"));
    await writeRow(pub("sapir"), "guests", { id: "st1", lead_id: "GA", name: "אורח מהצוות", added_by: "couple", count: 99 });
    const st = tables.guests.find((g) => g.id === "st1")!;
    assert.equal(st.added_by, "sapir"); assert.equal(st.count, 30);
    await writeRow(pub("arad"), "guests", { ...st, lead_id: "GB", rsvp: "yes", added_by: "x", rev: 2 });
    const st2 = { ...tables.guests.find((g) => g.id === "st1")! };
    assert.equal(st2.lead_id, "GA"); assert.equal(st2.rsvp, "yes"); assert.equal(st2.added_by, "sapir");
    const { portalGuestsSave, Conflict } = await import("../src/lib/server/access");
    const { makeClientSession } = await import("../src/lib/server/session");
    // מוזמן שהצוות הוסיף: הזוג לא עורך
    await denied(portalGuestsSave(makeClientSession("GA", 0), { upserts: [{ id: "st1", name: "שם מהזוג", rev: 3 }] }));
    // עריכה בו-זמנית של מוזמן שהזוג הוסיף: הזוג שומר ראשון; הצוות לא דורס
    const cg = () => tables.guests.find((g) => g.id === "ga1")!;
    const seen = { ...cg() }, v = Number(seen.rev) || 0;
    await portalGuestsSave(makeClientSession("GA", 0), { upserts: [{ id: "ga1", name: "שם מהזוג", rev: v + 1 }] });
    await assert.rejects(writeRow(pub("sapir"), "guests", { ...seen, name: "שם מהצוות", rev: v + 1 }), (e) => e instanceof Conflict && /עודכן בינתיים/.test(e.message));
    assert.equal(cg().name, "שם מהזוג");
    await writeRow(pub("sapir"), "guests", { ...cg(), rsvp: "no", rev: v + 2 }); // אחרי טעינה מחדש: עובר
    assert.equal(cg().rsvp, "no");
    await assert.rejects(portalGuestsSave(makeClientSession("GA", 0), { upserts: [{ id: "ga1", name: "ישן", rev: v + 2 }] }), (e) => e instanceof Conflict); // הזוג עם גרסה ישנה
    assert.equal(cg().name, "שם מהזוג");
    await denied(writeRow(pub("sapir"), "guests", { id: "st2", lead_id: "NOPE", name: "x" }));
    await denied(writeRow(pub("sapir"), "guests", { id: "st2", lead_id: "GA", name: "" }));
    await deleteRow(pub("sapir"), "guests", "st1"); // בלי הרשאת מחיקה: מוזמנים מותר
    assert.ok(!tables.guests.some((g) => g.id === "st1"));
    const keep = tables.guests;
    tables.guests = [...keep, ...Array.from({ length: 1498 }, (_, i) => ({ id: "f" + i, lead_id: "GA", name: "x" }))];
    await denied(writeRow(pub("gal"), "guests", { id: "over", lead_id: "GA", name: "x" }));
    tables.guests = keep;
    tables.leads = tables.leads.filter((l) => l.id !== "GA" && l.id !== "GB");
    tables.event_plans = tables.event_plans.filter((p) => p.id !== "GA" && p.id !== "GB");
  });

  await ok("מוזמנים מהצוות באצווה אחת (ייבוא): נוסף על ידי = העובד, 1501 נדחה, אירוע לא קיים נדחה", async () => {
    const { staffGuestsSave } = await import("../src/lib/server/access");
    tables.guests = [];
    const many = (n: number, p = "s") => Array.from({ length: n }, (_, i) => ({ id: p + i, name: "אורח " + i, lead_id: "OTHER", added_by: "x" }));
    const r = await staffGuestsSave(pub("sapir"), "L1", { upserts: many(1500) });
    assert.equal(r.count, 1500);
    assert.ok(tables.guests.every((g) => g.lead_id === "L1" && g.added_by === "sapir"));
    await denied(staffGuestsSave(pub("sapir"), "L1", { upserts: many(1, "x") }));
    await denied(staffGuestsSave(pub("sapir"), "NOPE", { upserts: many(1, "y") }));
    tables.guests = [];
  });

  await ok("מחיקת ליד / אירוע (מוחקת גם מוזמנים, מסמכים ותשלומים ב-cascade): רק מנהל", async () => {
    tables.members.push(M({ id: "deleter", role: "team", can_delete: true }));
    tables.leads.push({ ...tables.leads[0], id: "LD" });
    tables.event_plans.push({ id: "LD" });
    await denied(deleteRow(pub("deleter"), "leads", "LD"));
    await denied(deleteRow(pub("deleter"), "event_plans", "LD"));
    assert.ok(tables.leads.some((l) => l.id === "LD") && tables.event_plans.some((p) => p.id === "LD"));
    tables.members.find((m) => m.id === "deleter")!.can_finance = true;
    await denied(deleteRow(pub("deleter"), "leads", "LD")); // גם עם כספים: רק מנהל מוחק ליד / אירוע
    await deleteRow(pub("gal"), "event_plans", "LD");
    // ארכיון: עם הרשאת מחיקה מעבירים ומשחזרים; בלי הרשאה לא. מחיקה סופית: רק מנהל ורק מהארכיון
    const L = () => tables.leads.find((l) => l.id === "LD")!;
    await denied(writeRow(pub("sapir"), "leads", { ...L(), archived_at: "2027-01-01T00:00:00.000Z" }, { ...L() }));
    assert.ok(!L().archived_at);
    await denied(deleteRow(pub("gal"), "leads", "LD"));
    await writeRow(pub("deleter"), "leads", { ...L(), archived_at: "2027-01-01T00:00:00.000Z" }, { ...L() });
    assert.ok(L().archived_at);
    await writeRow(pub("sapir"), "leads", { ...L(), notes: "x" }, { ...L() }); // עריכת שדה אחר: הארכיון נשאר
    assert.ok(L().archived_at);
    await denied(deleteRow(pub("deleter"), "leads", "LD"));
    await deleteRow(pub("gal"), "leads", "LD");
    assert.ok(!tables.leads.some((l) => l.id === "LD"));
    tables.members = tables.members.filter((m) => m.id !== "deleter");
  });

  await ok("מסמכים: נתיב חייב להיות תחת האירוע/הספק של השורה, ולא בשימוש בשורה אחרת", async () => {
    tables.files = [{ id: "FX", lead_id: "L1", kind: "contract", name: "חוזה", path: "events/L1/aaa-contract.pdf", uploaded_by: "gal" }];
    tables.leads.push({ ...tables.leads[0], id: "LX" });
    await denied(writeRow(pub("sapir"), "files", { id: "FY", lead_id: "LX", kind: "other", name: "גניבה", path: "events/L1/aaa-contract.pdf" }));
    await denied(writeRow(pub("sapir"), "files", { id: "FZ", lead_id: "L1", kind: "other", name: "כפול", path: "events/L1/aaa-contract.pdf" }));
    await writeRow(pub("sapir"), "files", { id: "FW", lead_id: "LX", kind: "other", name: "תקין", path: "events/LX/bbb-x.pdf" });
    assert.ok(tables.files.some((f) => f.id === "FW"));
    // מסמך קיים לא עובר לאירוע אחר (הנתיב שלו תחת LX)
    await writeRow(pub("sapir"), "files", { ...tables.files.find((f) => f.id === "FW")!, lead_id: "L1", name: "שונה" }).catch(() => {});
    const fw = tables.files.find((f) => f.id === "FW")!;
    assert.equal(fw.lead_id, "LX", "מסמך עבר לאירוע אחר");
    await writeRow(pub("sapir"), "files", { ...fw, lead_id: "L1", path: "events/L1/fake.pdf" }).catch(() => {});
    const fw2 = tables.files.find((f) => f.id === "FW")!;
    assert.deepEqual([fw2.lead_id, fw2.path], ["LX", "events/LX/bbb-x.pdf"], "מסמך עבר לאירוע אחר (עם נתיב מזויף)");
    tables.files = []; tables.leads = tables.leads.filter((l) => l.id !== "LX");
  });

  // ---- כניסת עובד (Next): ניסיונות במקביל לא עוקפים את הנעילה ----
  await ok("כניסת עובד במקביל: 100 ניחושים + הקוד הנכון בסבב אחד = ניסיון אחד נבדק; אחרי 5 טעויות גם הנכון נחסם", async () => {
    process.env.ALLOWED_GOOGLE_EMAILS = "office@example.com";
    // נתיב דינמי: בבנייה הסטטית (דמו) תיקיית api לא קיימת, וזה לא צריך לשבור את בדיקת הטיפוסים
    const routePath = "../src/app/api/session/route";
    const { POST } = (await import(routePath)) as { POST(req: Request): Promise<Response> };
    tables.members.push({ ...M({ id: "pinuser", role: "team" }), pin_hash: hashPin("2580"), failed_attempts: 0 });
    const login = (pin: string) => POST(new Request("http://x/api/session", { method: "POST", headers: { authorization: "Bearer google-ok", "content-type": "application/json" }, body: JSON.stringify({ staff_id: "pinuser", pin }) })).then(async (r: Response) => ({ status: r.status, ok: r.status === 200, j: await r.json() }));
    const round = (good: string) => Promise.all([...Array.from({ length: 100 }, (_, k) => login(String(1000 + k))), login(good)]);
    const r1 = await round("2580");
    assert.equal(r1.filter((x) => x.ok).length, 0, "הקוד הנכון עבר בסבב מקבילי");
    assert.equal(r1.filter((x) => x.status === 401).length, 1, "רק ניסיון אחד נבדק");
    for (let i = 0; i < 5; i++) await round("0000");
    const after = await round("2580");
    assert.equal(after.filter((x) => x.ok).length, 0, "עקיפת נעילה");
    const m = tables.members.find((x) => x.id === "pinuser")!;
    assert.ok(m.locked_until && new Date(String(m.locked_until)) > new Date());
    m.locked_until = null; m.failed_attempts = 0;
    assert.equal((await login("2580")).status, 200); // שימוש רגיל
    tables.members = tables.members.filter((x) => x.id !== "pinuser");
  });

  await ok("החלפת קוד מנתקת אסימונים ישנים (pin_ver)", async () => {
    const { memberForSession } = await import("../src/lib/server/access");
    const { sessionOf } = await import("../src/lib/server/session");
    const sap = tables.members.find((m) => m.id === "sapir")!;
    sap.pin_ver = 0;
    const tok = sessionOf(makeSession("sapir", 0));
    assert.equal((await memberForSession(tok))?.id, "sapir");
    sap.pin_ver = 1; // הוחלף קוד
    assert.equal(await memberForSession(tok), null);
    assert.equal((await memberForSession(sessionOf(makeSession("sapir", 1))))?.id, "sapir");
    assert.equal(sessionOf(makeSession("sapir"))!.v, 0); // אסימון ישן בלי גרסה = 0
    sap.pin_ver = 0;
  });

  await ok("טקסטים ערוכים: רק מנהל שומר, והשרת מנקה (בלי HTML, עד 120)", async () => {
    await denied(writeRow(pub("arad"), "settings", { ...tables.settings[0], labels: JSON.stringify({ "nav.leads": "x" }) }));
    await writeRow(pub("gal"), "settings", { ...tables.settings[0], labels: JSON.stringify({ "nav.leads": "<b>פניות</b>", "x y": "z", "client.status": "y".repeat(200) }) });
    const saved = JSON.parse(String(tables.settings[0].labels));
    assert.deepEqual(Object.keys(saved).sort(), ["client.status", "nav.leads"]);
    assert.equal(saved["nav.leads"], "bפניות/b"); assert.equal(saved["client.status"].length, 120);
    tables.settings[0].labels = null;
  });

  await ok("החלפת קוד (Next, pinGuard): קוד נוכחי שגוי נספר באותה נעילה, במקביל ובטור", async () => {
    const { pinAttempt } = await import("../src/lib/server/pinGuard");
    tables.members.push({ ...M({ id: "pg", role: "team" }), pin_hash: hashPin("2580"), failed_attempts: 0 });
    const m = () => tables.members.find((x) => x.id === "pg")!;
    for (let i = 0; i < 3; i++) assert.equal(await pinAttempt("pg", String(1000 + i)), "wrong");
    assert.equal(m().failed_attempts, 3);
    const r = await Promise.all([...Array.from({ length: 200 }, (_, k) => pinAttempt("pg", String(3000 + k))), pinAttempt("pg", "2580")]);
    assert.equal(r.filter((x) => x === "ok").length, 0, "הקוד הנכון עבר בסבב מקבילי");
    assert.ok(r.filter((x) => x !== "busy").length <= 1, "יותר מניסיון אחד נבדק מאותו מצב");
    await pinAttempt("pg", "0000"); // החמישי
    assert.ok(m().locked_until && new Date(String(m().locked_until)) > new Date());
    assert.equal(await pinAttempt("pg", "2580"), "locked");
    tables.members = tables.members.filter((x) => x.id !== "pg");
  });

  await ok("מגבלות אורך: הערות עד 5,000 תווים", async () => {
    await denied(writeRow(pub("gal"), "leads", { ...tables.leads[0], notes: "x".repeat(5001) }));
    await denied(writeRow(pub("gal"), "event_plans", { ...tables.event_plans[0], requests: "y".repeat(5001) }));
  });

  // ---- קודים וסשן ----
  await ok("קוד נשמר מוצפן ונבדק נכון", () => {
    const h = hashPin("1234");
    assert.ok(!h.includes("1234"));
    assert.ok(checkPin("1234", h));
    assert.ok(!checkPin("1235", h));
  });
  await ok("סשן חתום: זיוף נדחה", () => {
    const s = makeSession("sapir");
    assert.equal(verifySession(s), "sapir");
    const [p, mac] = s.split(".");
    const forged = Buffer.from(JSON.stringify({ sid: "gal", exp: Date.now() + 1e7 })).toString("base64url");
    assert.equal(verifySession(`${forged}.${mac}`), null);
    assert.equal(verifySession(`${p}.AAAA`), null);
  });
  await ok("הערות מגיליון האירועים (sheet_notes): מוסתרות ממי שאין לו הרשאת מחירים, ורק מנהל כותב אותן (כמו Code.gs)", async () => {
    tables.leads.push({ id: "LSN", name: "זוג", phone: "051", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01", sheet_notes: "מקדמה: 4000", row_rev: 1 });
    const sap = (await readAll(pub("sapir"))).leads.find((l) => l.id === "LSN") as unknown as Row;
    const g = (await readAll(pub("gal"))).leads.find((l) => l.id === "LSN") as unknown as Row;
    assert.equal(sap.sheet_notes, undefined);
    assert.equal(g.sheet_notes, "מקדמה: 4000");
    const row = tables.leads.find((l) => l.id === "LSN")!;
    await writeRow(pub("sapir"), "leads", { ...row, sheet_notes: "נדרס", venue: "אולם" });
    assert.deepEqual([tables.leads.find((l) => l.id === "LSN")!.sheet_notes, tables.leads.find((l) => l.id === "LSN")!.venue], ["מקדמה: 4000", "אולם"]);
    await writeRow(pub("gal"), "leads", { ...tables.leads.find((l) => l.id === "LSN")!, sheet_notes: "עודכן" });
    assert.equal(tables.leads.find((l) => l.id === "LSN")!.sheet_notes, "עודכן");
  });

  await ok("קישור הזוג קבוע עד האירוע: כיבוי (יציאה מ-won) והדלקה מחדש במתג = אותו קישור ואותו קוד, הזוג נכנס; עדכון רגיל לא משנה קישור / קוד / גרסה", async () => {
    const { portalLogin } = await import("../src/lib/server/access");
    const TOKP = "tok_pppppppppppppppppppppppppppppp";
    tables.leads.push({ id: "LP", name: "זוג", phone: "052", status: "won", event_type: "חתונה", source: "x", created_at: "2026-01-01", row_rev: 1 });
    tables.event_plans.push({ id: "LP", portal_token: TOKP, portal_enabled: true, portal_code: "271828", portal_code_ver: 3, portal_sections: JSON.stringify(OLD_ON), client_tasks_rev: 0 });
    const P = () => tables.event_plans.find((p) => p.id === "LP")!;
    assert.ok((await portalLogin(TOKP, "271828")).session);
    // עדכון רגיל של אירוע סגור (לו״ז, ספקים, מה הזוג רואה): קישור, קוד וגרסה לא זזים
    await writeRow(pub("gal"), "event_plans", { id: "LP", timeline: JSON.stringify([{ id: "t1", time: "19:00", title: "חופה" }]), suppliers: JSON.stringify([{ id: "s1", role: "צלם", name: "x" }]), portal_sections: JSON.stringify({ ...OLD_ON, payments: true }) }, { id: "LP" });
    assert.deepEqual([P().portal_token, P().portal_code, P().portal_code_ver, P().portal_enabled], [TOKP, "271828", 3, true]);
    // יציאה מ-won: במסד עושה את זה הטריגר (מיגרציה 042), רק כיבוי + גרסה
    Object.assign(P(), { portal_enabled: false, portal_code_ver: 4 });
    await denied(portalLogin(TOKP, "271828"));
    // חוזר ל-won ומדליקים במתג "הדף פעיל" (portal_enabled + גרסה, כמו המסך)
    await writeRow(pub("gal"), "event_plans", { id: "LP", portal_enabled: true, portal_code_ver: 5 }, { id: "LP", portal_enabled: false, portal_code_ver: 4 });
    assert.deepEqual([P().portal_token, P().portal_code, P().portal_enabled], [TOKP, "271828", true]);
    assert.ok((await portalLogin(TOKP, "271828")).session, "אותו קישור ואותו קוד");
  });

  console.log(`\nכל ${n} הבדיקות עברו`);
}

main().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
