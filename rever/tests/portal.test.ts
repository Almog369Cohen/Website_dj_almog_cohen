// הקישור ללקוח: מה הלקוח מקבל, ושגרסת השרת וגרסת גוגל שיטס זהות.
import { framedCrossOrigin } from "../src/lib/frame";
import { portalDemoAllowed, sheetsUrl } from "../src/lib/repo";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { allocatePlan, applyClientTasks, clientLoginFail, clientPath, clientPublic, clientTitle, clientView, newPortalCode, CLIENT_SESSION_DAYS, newPortalToken, normPhone, CLIENT_LINK_INACTIVE, CLIENT_LOCKED_ERROR, CLIENT_LOGIN_ERROR, CLIENT_LOCK_MIN, CLIENT_MAX_TRIES } from "../src/lib/portal";
import { changedKeys } from "../src/lib/merge";
import { partnersOf, sanitizeTasks, starterTasks, suggestions, whenText } from "../src/lib/tasks";
import type { DB, EventPlan, Lead } from "../src/lib/types";
const OLD_ON = { status: true, tasks: true, guests: true, timeline: true, suppliers: true, details: true, payments: false }; // ברירת המחדל הישנה, במפורש (היום הכל כבוי)

const lead = { id: "L3", name: "שירן ועומר", phone: "0500000003", event_type: "חתונה", event_date: "2026-11-30", guests: 400, venue: "אולם הגן", source: "אינסטגרם", status: "won", price: 30000, assigned_to: "m-gal", notes: "הערה פנימית בליד", created_at: "x",
  money_items: JSON.stringify([{ id: "i1", service: "אולם", supplier: "אולם הגן", price: 20000, show_client: true }, { id: "i2", service: "צילום", supplier: "סטודיו", price: 7500, show_client: true }, { id: "i3", service: "פנימי-מוסתר", supplier: "x", price: 2500, show_client: false }]),
  money_plan: JSON.stringify([{ id: "a", name: "מקדמה", amount: 10000, due: "2026-10-03", paid: { date: "2026-10-03", amount: 10000, method: "transfer", note: "אסמכתא פנימית 77" } }, { id: "b", name: "ביניים", amount: 5000, due: "2026-11-08", paid: { date: "2026-11-08", amount: 5000, method: "bit" } }, { id: "c", name: "אחרון", amount: 12500, due: "2026-11-23" }]) } as Lead; // תוכנית = 27,500 = הסכום הגלוי
const plan: EventPlan = {
  id: "L3",
  portal_token: "tok_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  portal_enabled: true,
  portal_sections: JSON.stringify({ ...OLD_ON, payments: true, payment_plan: true, day_contact: true }), // תשלומים כבויים כברירת מחדל: בבדיקות האלה הצוות הדליק
  client_steps: JSON.stringify(["contract", "deposit", "meeting", "suppliers", "timeline"]), // השלבים: כבויים עד שהצוות בוחר
  timeline: JSON.stringify([
    { id: "1", time: "00:30", title: "סיום ופירוק", who: "גל", show_client: false },
    { id: "2", time: "19:30", title: "קבלת פנים", who: "אולם", show_client: true },
    { id: "3", time: "16:00", title: "הקמה", who: "גל", show_client: false },
    { id: "4", time: "21:00", title: "חופה", who: "רב", show_client: true },
  ]),
  suppliers: JSON.stringify([
    { id: "s1", role: "DJ", name: "די ג'יי", phone: "050", cost: 8000, confirmed: true, category: "dj", show_client: true },
    { id: "s2", role: "תאורה", name: "תאורה", phone: "051", cost: 5000, category: "light", show_client: false },
  ]),
  checklist: JSON.stringify({ contract: true, deposit: true, meeting: true, suppliers: false }),
  payment_plan: JSON.stringify([{ id: "a", name: "מקדמה", amount: 10000, due: "2026-10-03" }, { id: "b", name: "ביניים", amount: 5000, due: "2026-11-08" }, { id: "c", name: "אחרון", amount: 15000, due: "2026-11-23" }]),
  internal_notes: "סודי: אבא רגיש למחיר",
  contact_name: "אמא של הכלה",
  requests: "בלי עשן",
};
const db = {
  payments: [
    { id: "p1", lead_id: "L3", kind: "deposit", amount: 10000, date: "2026-10-03", method: "ביט" },
    { id: "p2", lead_id: "L3", kind: "payment", amount: 5000, date: "2026-11-08", method: "ביט", note: "פנימי" },
    { id: "pX", lead_id: "OTHER", kind: "payment", amount: 99999, date: "2026-11-01", method: "x" },
  ],
  docs: [
    { id: "d1", lead_id: "L3", type: "receipt", number: "R-1", amount: 10000, date: "2026-10-03", status: "paid", show_client: true },
    { id: "d2", lead_id: "L3", type: "invoice", number: "INV-SECRET", amount: 1, date: "2026-10-03", status: "draft" },
  ],
  settings: [{ id: "main", business_name: "רבר הפקות", owner_name: "גל", whatsapp_mode: "link", vat_rate: 18, make_webhook_url: "https://hook.secret", contact_phone: "050-0000000" }],
  members: [{ id: "m-gal", name: "גל כהן", role: "admin", can_prices: true, can_finance: true, can_delete: true, can_templates: true, active: true, pin: "111111" }],
} as unknown as Pick<DB, "payments" | "docs" | "settings" | "members">;

let n = 0;
const ok = (name: string, fn: () => void) => (fn(), console.log(`✓ ${++n}. ${name}`));
const view = clientView({ lead, plan, db });
const flat = JSON.stringify(view);

ok("לא נשלחים: עלויות ספקים, רווח, הערות פנימיות, מי אחראי, webhook, קודים", () => {
  for (const secret of ["8000", "5000\"", "cost", "סודי", "הערה פנימית", "who", "hook.secret", "1111", "INV-SECRET", "99999", "פנימי", "method"]) assert.ok(!flat.includes(secret), "דלף: " + secret);
});
ok("לו\"ז: רק שורות שמוצגות ללקוח, ממוין, בלי 'מי אחראי'", () => {
  assert.deepEqual(view.timeline, [{ time: "19:30", title: "קבלת פנים" }, { time: "21:00", title: "חופה" }]);
});
ok("ספקים: רק מי שסומן להציג, בלי מחיר ובלי טלפון; מסומן מאושר = סגור", () => {
  assert.deepEqual(view.suppliers, [{ category: "DJ", icon: "🎧", closed: true, items: [{ name: "די ג'יי", cat: "dj", closed: true }] }]);
  assert.ok(!JSON.stringify(view.suppliers).includes("phone"));
});
ok("ספקים מוצעים מהקטלוג: באקורדיון לפי קטגוריה, שם + אינסטגרם בלבד, סגור, בלי דליפה; זהה בשני השרתים", () => {
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  const catalog = [
    { id: "sp1", category: "photo", name: "סטודיו אור", instagram: "studio.or", phone: "054-1111111", notes: "סוד-ספק-1", active: true },
    { id: "sp2", category: "photo", name: "רגעים", instagram: "https://www.instagram.com/regaim.il/?igsh=abc", phone: "054-2222222", active: true },
    { id: "sp3", category: "design", name: "פרחי בר", instagram: "javascript:alert(1)", notes: "סוד-ספק-3", active: false }, // הושבת אבל הוצע: נשאר
    { id: "sp4", category: "dj", name: "לא הוצע", instagram: "nope", phone: "054-4444444", active: true },
    { id: "sp5", category: "mystery", name: "בלי קטגוריה", active: true },
  ];
  const p2 = {
    ...plan,
    suggested_suppliers: JSON.stringify(["sp2", "sp1", "sp3", "sp5", "sp-missing", 42]),
    suppliers: JSON.stringify([
      { id: "e1", role: "צילום", name: "סטודיו אור", category: "photo", phone: "054-1111111", cost: 6000, confirmed: true, show_client: false }, // נסגר מהקטלוג
      { id: "e2", role: "DJ", name: "די ג'יי", category: "dj", phone: "050", cost: 8000, confirmed: false, show_client: true },
      { id: "e3", role: "פנימי", name: "ספק פנימי", category: "light", phone: "059", show_client: false },
    ]),
  };
  const ts = clientView({ lead, plan: p2, db: { ...db, suppliers: catalog } as never });
  const gs = (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, p2, db.payments, db.docs, db.settings, db.members, catalog);
  const J = (x: unknown) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(J(gs), J(ts));
  assert.deepEqual(ts.suppliers, [
    { category: "הפקה / עיצוב", icon: "🎨", closed: false, items: [{ name: "פרחי בר", cat: "design", closed: false }] }, // אינסטגרם לא תקין לא נשלח
    // פרטיות קודם (11.12): "נסגר" רק מספק שמסומן "הזוג רואה". סטודיו אור נסגר אבל מוסתר, אז אצל הזוג הוא הצעה פתוחה
    { category: "צילום", icon: "📸", closed: false, items: [{ name: "רגעים", cat: "photo", closed: false, instagram: "regaim.il" }, { name: "סטודיו אור", cat: "photo", closed: false, instagram: "studio.or" }] },
    { category: "DJ", icon: "🎧", closed: false, items: [{ name: "די ג'יי", cat: "dj", closed: false }] },
    { category: "אחר", icon: "🤝", closed: false, items: [{ name: "בלי קטגוריה", cat: "other", closed: false }] },
  ]);
  const f = JSON.stringify(ts);
  for (const secret of ["054-", "סוד-ספק", "6000", "8000", "javascript", "igsh", "לא הוצע", "ספק פנימי"]) assert.ok(!f.includes(secret), "דלף: " + secret);
  const fs = JSON.stringify(ts.suppliers); // שמות שדות פנימיים (בשאר הדף יש "phone" של איש הקשר, וזה מכוון)
  for (const k of ["phone", "notes", "cost", "active", "role", "id"]) assert.ok(!fs.includes(`"${k}"`), "שדה פנימי: " + k);
  // חלק ספקים כבוי: כלום לא נשלח
  const off = clientView({ lead, plan: { ...p2, portal_sections: JSON.stringify({ ...OLD_ON, suppliers: false }) }, db: { ...db, suppliers: catalog } as never });
  assert.equal(off.suppliers, undefined);
  // גיליון ישן בלי קטלוג: רק ספקי האירוע
  assert.deepEqual(J((ctx.clientView_ as (...a: unknown[]) => unknown)(lead, p2, db.payments, db.docs, db.settings, db.members)).suppliers, J(clientView({ lead, plan: p2, db }).suppliers));
});
ok("דליפה: שדות לא מוכרים במשימות ובהצעות שנסגרו לא נשלחים ללקוח, בשני השרתים", () => {
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  const dirty = {
    ...plan,
    client_tasks: JSON.stringify([
      { id: "t1", title: "טבעות", owner: "both", category: "rings", status: "todo", done: false, section: "before", order: 0, staff_note: "סודי-משימה", cost: 4321 },
      { id: "t2", title: "x", owner: "hacker", status: "weird", section: "zzz", start: "לא-תאריך", category: "nope" },
      { id: "", title: "בלי מזהה" },
      "לא אובייקט",
    ]),
    dismissed_suggestions: JSON.stringify(["s-bus", "<script>", { internal: "סודי-הצעה" }]),
  };
  const ts = clientView({ lead, plan: dirty, db });
  const gs = (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, dirty, db.payments, db.docs, db.settings, db.members);
  const J = (x: unknown) => JSON.parse(JSON.stringify(x));
  assert.deepEqual(J(gs), J(ts));
  const f = JSON.stringify(ts);
  for (const secret of ["סודי-משימה", "staff_note", "4321", "hacker", "weird", "לא-תאריך", "<script>", "סודי-הצעה", "בלי מזהה"]) assert.ok(!f.includes(secret), "דלף: " + secret);
  // ב23 (14.12): הרשימה הפנימית (client_tasks) לא נשלחת לזוג. הזוג רואה רק את משימות הגאנט "ע"י הזוג"
  assert.ok(!f.includes("טבעות") && !f.includes("s-bus"));
  assert.deepEqual(ts.tasks, { gantt: [] });
});
ok("תשלומים: סה\"כ, שולם, יתרה, ותוכנית לפי הסדר", () => {
  assert.equal(view.payments!.total, 27500); // רק השורות הגלויות (20000 + 7500), בלי השורה המוסתרת של 2500
  assert.equal(view.payments!.paid, 15000);
  assert.equal(view.payments!.balance, 12500);
  assert.deepEqual(view.payments!.plan.map((p) => p.paid), [true, true, false]);
  assert.deepEqual(view.payments!.items.map((i) => i.service), ["אולם", "צילום"]); // שורה מוסתרת לא נשלחת
  const pf = JSON.stringify(view.payments);
  assert.ok(!pf.includes("אסמכתא") && !pf.includes("transfer") && !pf.includes("method") && !pf.includes("פנימי-מוסתר"));
});
ok("דליפה: סה\"כ ונותר מחושבים רק מהשורות הגלויות, בשני השרתים (אי אפשר לחשב שורה מוסתרת מההפרש)", () => {
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  const J = (x: unknown) => JSON.parse(JSON.stringify(x));
  const gs = (l: Lead) => J((ctx.clientView_ as (...a: unknown[]) => unknown)(l, plan, db.payments, db.docs, db.settings, db.members)) as ReturnType<typeof clientView>;
  const items = (arr: unknown[]) => ({ ...lead, money_items: JSON.stringify(arr) }) as Lead;
  const cases: [Lead, number][] = [
    [items([{ id: "a", service: "אולם", price: 20000, show_client: true }, { id: "b", service: "צילום", price: 9500, show_client: true }, { id: "h", service: "עמלה", price: 1777, show_client: false }]), 29500],
    [items([{ id: "h1", service: "עמלה", price: 1777, show_client: false }, { id: "h2", service: "פנימי", price: 3333, show_client: false }]), 0], // הכל מוסתר: לא חוזרים למחיר הליד
    [items([]), 30000], // אין שורות בכלל: מחיר הליד
  ];
  for (const [l, total] of cases) {
    for (const v of [clientView({ lead: l, plan, db }), gs(l)]) {
      const p = v.payments!;
      assert.equal(p.total, total);
      assert.equal(p.total, p.items.length ? p.items.reduce((s, i) => s + i.price, 0) : total);
      if (p.pending) assert.equal(p.balance, undefined); // התוכנית (27,500) לא תואמת לגלוי: בלי יתרה
      else assert.equal(p.balance, Math.max(0, total - 15000));
      const f = JSON.stringify(v);
      for (const secret of ["1777", "3333", "5110", "עמלה", "פנימי"]) assert.ok(!f.includes(secret), "דלף: " + secret);
      if (total === 0) assert.ok(!JSON.stringify(p).includes("30000") && !JSON.stringify(p).includes("31777"));
    }
    assert.deepEqual(gs(l).payments, J(clientView({ lead: l, plan, db }).payments));
  }
});
ok("סטטוס: רק השלבים שנבחרו ללקוח; איש הקשר = העסק (לא העובד המטפל)", () => {
  assert.ok(!("steps" in view) && !("readiness" in view)); // ג3: צ'קליסט ההכנה ירד מדף הזוג
  assert.deepEqual(view.contact, { name: "רבר הפקות", phone: "050-0000000" });
  assert.equal(view.details!.arrival, "19:30");
});
ok("ספק בדף הזוג: תג מחיר רק אם הוזן לאירוע, 'מה כולל' מהקטלוג או דריסה לאירוע, ועמוד לרשתות", () => {
  const sp = JSON.stringify([
    { id: "a", role: "צלם", name: "סטודיו אור", category: "photo", show_client: true, client_price: " ₪8,000 ", supplier_id: "c1" },
    { id: "b", role: "די ג'יי", name: "די ג'יי רון", category: "dj", show_client: true, includes: "5 שעות + תאורה" },
    { id: "c", role: "אולם", name: "גן", category: "venue", show_client: false, client_price: "₪99" },
  ]);
  const catalog = [{ id: "c1", category: "photo", name: "סטודיו אור", instagram: "studio.or", includes: "6 שעות צילום, אלבום" }, { id: "c2", category: "dj", name: "די ג'יי רון", includes: "ישן" }];
  const v = clientView({ lead, plan: { ...plan, suppliers: sp, portal_sections: JSON.stringify({ ...OLD_ON, suppliers: true }) }, db: { ...db, suppliers: catalog as never } });
  const items = v.suppliers!.flatMap((g) => g.items);
  assert.deepEqual(items.find((i) => i.name === "סטודיו אור"), { name: "סטודיו אור", cat: "photo", closed: false, instagram: "studio.or", price: "₪8,000", includes: "6 שעות צילום, אלבום" });
  assert.deepEqual(items.find((i) => i.name === "די ג'יי רון"), { name: "די ג'יי רון", cat: "dj", closed: false, includes: "5 שעות + תאורה" }); // דריסה לאירוע, בלי תג = בלי מחיר
  assert.ok(!items.some((i) => i.name === "גן") && !JSON.stringify(v).includes("₪99"));
  // Code.gs (Supabase / Apps Script) מחזיר בדיוק אותו דבר
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  const J2 = (x: unknown) => JSON.parse(JSON.stringify(x));
  const gsv = J2((ctx.clientView_ as (...a: unknown[]) => unknown)(lead, { ...plan, suppliers: sp, portal_sections: JSON.stringify({ ...OLD_ON, suppliers: true }) }, db.payments, db.docs, db.settings, db.members, catalog)) as ReturnType<typeof clientView>;
  assert.deepEqual(gsv.suppliers, J2(v.suppliers));
  assert.deepEqual(gsv.contact, v.contact);
});
ok("חלק שכובה לא נשלח בכלל", () => {
  const v = clientView({ lead, plan: { ...plan, portal_sections: JSON.stringify({ ...OLD_ON, payments: false, suppliers: false }) }, db });
  assert.equal(v.payments, undefined);
  assert.equal(v.suppliers, undefined);
  assert.ok(!JSON.stringify(v).includes("30000"));
});
ok("חלוקת תשלום חלקי", () => {
  assert.deepEqual(allocatePlan([{ id: "a", name: "א", amount: 100 }, { id: "b", name: "ב", amount: 100 }], 150).map((p) => p.paid), [true, false]);
});
ok("קוד קישור: 32 תווים, שונה בכל פעם", () => {
  const a = newPortalToken(), b = newPortalToken();
  assert.equal(a.length, 32); assert.notEqual(a, b); assert.match(a, /^[\w-]+$/);
});
ok("השרת שבגוגל שיטס מחזיר בדיוק את אותה גרסת לקוח", () => {
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  const J = (x: unknown) => JSON.parse(JSON.stringify(x));
  const gs = (ctx.clientView_ as (...a: unknown[]) => unknown)(lead, plan, db.payments, db.docs, db.settings, db.members);
  assert.deepEqual(J(gs), J(view));
  for (const sec of [{ status: false }, { timeline: false, details: false }]) {
    const p2 = { ...plan, portal_sections: JSON.stringify({ ...OLD_ON, ...sec }) };
    assert.deepEqual(J((ctx.clientView_ as (...a: unknown[]) => unknown)(lead, p2, db.payments, db.docs, db.settings, db.members)), J(clientView({ lead, plan: p2, db })));
  }
});
const gsCtx = (() => {
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  return ctx as Record<string, (...a: unknown[]) => unknown>;
})();
const J = (x: unknown) => JSON.parse(JSON.stringify(x));
const T = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, owner: "both", category: "guests", status: "todo", done: false, section: "before", order: 0, ...extra });

ok("משימות הזוג: מגיעות ללקוח עם שמות בני הזוג; חלק כבוי לא נשלח; זהה בשני השרתים", () => {
  const p2 = { ...plan, client_tasks: JSON.stringify([T("k1", "טבעות", { done: true })]), client_tasks_rev: 4, dismissed_suggestions: JSON.stringify(["s-bus"]) };
  const v = clientView({ lead, plan: p2, db });
  assert.deepEqual(v.tasks, { gantt: [] }); // בלי גאנט מקושר: רשימה ריקה. בלי client_tasks / שמות / rev (ב23)
  assert.deepEqual(J(gsCtx.clientView_(lead, p2, db.payments, db.docs, db.settings, db.members)), J(v));
  const off = { ...p2, portal_sections: JSON.stringify({ ...OLD_ON, tasks: false }) };
  assert.equal(clientView({ lead, plan: off, db }).tasks, undefined);
  assert.deepEqual(J(gsCtx.clientView_(lead, off, db.payments, db.docs, db.settings, db.members)), J(clientView({ lead, plan: off, db })));
});
ok("ולידציית משימות זהה ב-TS וב-Apps Script (כולל הודעות שגיאה)", () => {
  const cases: unknown[] = [
    [T("a", "  טבעות ", { note: "  x ", start: "2026-01-02", order: "3", hack: 1 })],
    [T("b", "y", { category: "nope", done: "yes", order: null })],
    [T("c", "z", { owner: "x" })],
    [T("d", "z", { status: "x" })],
    [T("e", "z", { section: "x" })],
    [T("f", "z", { start: "2.1.26" })],
    [T("g", "")],
    [T("h", "x".repeat(121))],
    [T("i", "a"), T("i", "b")],
    Array.from({ length: 101 }, (_, i) => T("k" + i, "x")),
    "not array",
  ];
  for (const c of cases) {
    let ts: unknown, gs: unknown;
    try { ts = sanitizeTasks(c); } catch (e) { ts = { error: (e as Error).message }; }
    try { gs = gsCtx.sanitizeTasks_(c); } catch (e) { gs = { error: (e as Error).message }; }
    assert.deepEqual(J(gs), J(ts), "שונה: " + JSON.stringify(c).slice(0, 80));
  }
});
ok("כניסת הזוג: אותן הודעות ואותם גבולות בשני השרתים; הקישור האישי לא חושף מידע", () => {
  const g = gsCtx as unknown as Record<string, unknown>;
  assert.deepEqual([g.CLIENT_LOGIN_ERROR, g.CLIENT_LOCKED_ERROR, g.CLIENT_LINK_INACTIVE, g.CLIENT_MAX_TRIES, g.CLIENT_LOCK_MIN], [CLIENT_LOGIN_ERROR, CLIENT_LOCKED_ERROR, CLIENT_LINK_INACTIVE, CLIENT_MAX_TRIES, CLIENT_LOCK_MIN]);
  const tok = newPortalToken();
  assert.equal(clientPath(tok), "/e?k=" + tok);
  assert.ok(!clientPath(tok).includes("482913"));
});
ok("שמירה בלי דריסה: 'מה השתנה' זהה ב-TS וב-Apps Script", () => {
  const base = { id: "x", a: "1", b: null, c: "", d: 5, e: true, f: '{"k":1}', g: "same" };
  const row = { id: "y", a: "2", b: "", c: undefined, d: "5", e: false, f: '{"k":2}', g: "same", h: "new" };
  assert.deepEqual(changedKeys(row, base), ["a", "e", "f", "h"]);
  assert.deepEqual(J(gsCtx.changedKeys_(row, base)), changedKeys(row, base));
});
ok("שמות בני הזוג, טלפון, קוד, רשימה מוכנה והצעות", () => {
  assert.deepEqual(partnersOf({ name: "דנה ויובל" }, {}), { a: "דנה", b: "יובל" });
  assert.deepEqual(partnersOf({ name: "משפחת לוי" }, {}), { a: "צד א׳", b: "צד ב׳" });
  assert.deepEqual(partnersOf({ name: "דנה ויובל" }, { partner_a: "דני" }), { a: "דני", b: "יובל" });
  assert.equal(normPhone("+972-50-123-4567"), "0501234567");
  const c = newPortalCode(); assert.match(c, /^\d{6}$/);
  const st = starterTasks("חתונה", "2099-11-30");
  assert.ok(st.length >= 8 && st.every((t) => t.title && t.id) && new Set(st.map((t) => t.id)).size === st.length);
  assert.equal(st.find((t) => t.title === "אישורי הגעה מהמוזמנים")!.start, "2099-11-09");
  const past = starterTasks("חתונה", new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10));
  assert.ok(past.every((t) => !whenText(t).late), "משימה חדשה לא נולדת באיחור");
  assert.ok(st.some((t) => t.section === "after"));
  const sg = suggestions("חתונה", st, ["s-bus"]);
  assert.equal(sg.length, 3); assert.ok(!sg.some((x) => x.key === "s-bus"));
  assert.deepEqual(J(sanitizeTasks(st)), J(st)); // רשימה מוכנה עוברת ולידציה
  assert.equal(whenText(T("w", "x", { start: "2026-01-01" }) as never, new Date("2026-01-05T10:00:00")).text, "באיחור של 4 ימים");
  assert.equal(whenText(T("w", "x", { start: "2026-01-08" }) as never, new Date("2026-01-05T10:00:00")).text, "להתחיל בעוד 3 ימים");
});
ok("השקה: באתר אמיתי דף הזוג לא נופל לדמו, ו-?connect לא עובד בדף הזוג", () => {
  const env = process.env as Record<string, string | undefined>;
  const keep = { node: env.NODE_ENV, demo: env.NEXT_PUBLIC_REVER_DEMO };
  env.NODE_ENV = "production"; delete env.NEXT_PUBLIC_REVER_DEMO;
  assert.equal(portalDemoAllowed(), false);
  env.NEXT_PUBLIC_REVER_DEMO = "1";
  assert.equal(portalDemoAllowed(), true); // בניית הדמו של ליאל
  env.NODE_ENV = keep.node; if (keep.demo === undefined) delete env.NEXT_PUBLIC_REVER_DEMO; else env.NEXT_PUBLIC_REVER_DEMO = keep.demo;
  const store: Record<string, string> = {};
  const g = globalThis as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => (store[k] = v), removeItem: (k: string) => delete store[k] };
  const evil = "https://script.google.com/macros/s/ATTACKER/exec";
  for (const path of ["/e", "/e/", "/demo/rever/e/"]) {
    g.window = { location: { pathname: path, search: "?k=tok&connect=" + encodeURIComponent(evil) } };
    assert.equal(sheetsUrl(), null, "connect נשמר בדף הזוג: " + path);
  }
  g.window = { location: { pathname: "/today", search: "?connect=" + encodeURIComponent(evil) } };
  assert.equal(sheetsUrl(), evil); // במסכי הצוות (בלי כתובת קבועה) עדיין אפשר לחבר מכשיר
  delete g.window; delete g.localStorage;
});
ok("תוכנית תשלומים שחושפת שורה מוסתרת: בלי סכומי התוכנית, בלי 'שולם' ובלי יתרה (שני השרתים); תוכנית תואמת: הכל מוצג", () => {
  const ctx2: Record<string, unknown> = {};
  vm.createContext(ctx2);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx2);
  const gas = (l: Lead) => JSON.parse(JSON.stringify((ctx2.clientView_ as (...a: unknown[]) => { payments: unknown })(l, plan, db.payments, db.docs, db.settings, db.members).payments));
  // השורה המוסתרת 2,500 ותוכנית של 30,000 מול 27,500 גלויים = ההפרש חושף את המוסתרת
  const reveal = { ...lead, money_plan: JSON.stringify([{ id: "a", name: "מקדמה", amount: 10000, due: "2026-10-03", paid: { date: "2026-10-03", amount: 10000 } }, { id: "b", name: "ביניים", amount: 5000, due: "2026-11-08", paid: { date: "2026-11-08", amount: 5000 } }, { id: "c", name: "אחרון", amount: 15000, due: "2026-11-23" }]) } as Lead;
  for (const pay of [JSON.parse(JSON.stringify(clientView({ lead: reveal, plan, db }).payments)), gas(reveal)]) {
    assert.equal(pay.pending, true);
    assert.equal(pay.total, 27500);
    assert.equal(pay.paid, undefined); assert.equal(pay.balance, undefined);
    // "שולם" כ-true/false בלבד (✓ בדף), בלי סכום: התוכנית המוסתרת לא נחשפת (UX 15.12)
    assert.deepEqual(pay.plan, [{ name: "מקדמה", due: "2026-10-03", paid: true }, { name: "ביניים", due: "2026-11-08", paid: true }, { name: "אחרון", due: "2026-11-23", paid: false }]);
    for (const x of pay.plan) assert.deepEqual(Object.keys(x).sort(), ["due", "name", "paid"]);
    for (const x of pay.plan) assert.equal(typeof x.paid, "boolean");
    const flat = JSON.stringify(pay);
    for (const leak of ["30000", "15000", "10000", "2500", "פנימי-מוסתר"]) assert.ok(!flat.includes(leak), "דלף: " + leak);
  }
  // תוכנית שתואמת לגלוי (או בלי שורה מוסתרת): הכל כרגיל
  const okLead = { ...lead, money_items: JSON.stringify(JSON.parse(lead.money_items!).filter((i: { show_client?: boolean }) => i.show_client !== false)), money_plan: JSON.stringify([{ id: "a", name: "מקדמה", amount: 10000, paid: { date: "2026-10-03", amount: 10000 } }, { id: "c", name: "אחרון", amount: 17500 }]) } as Lead;
  for (const pay of [JSON.parse(JSON.stringify(clientView({ lead: okLead, plan, db }).payments)), gas(okLead)]) {
    assert.equal(pay.pending, undefined);
    assert.deepEqual([pay.total, pay.paid, pay.balance], [27500, 10000, 17500]);
    assert.equal(pay.plan[1].amount, 17500);
  }
});
ok("כלל אחד לגלוי/מוסתר (שני השרתים): שורה עם מחיר ובלי שם שירות = גלויה ונספרת; מוסתרת עם מחיר 0 לא מסתירה את התוכנית", () => {
  const ctx3: Record<string, unknown> = {};
  vm.createContext(ctx3);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx3);
  const both = (l: Lead) => [JSON.parse(JSON.stringify(clientView({ lead: l, plan, db }).payments)), JSON.parse(JSON.stringify((ctx3.clientView_ as (...a: unknown[]) => { payments: unknown })(l, plan, db.payments, db.docs, db.settings, db.members).payments))];
  // (א) 1000 עם שם + 777 בלי שם שירות + מוסתרת; תוכנית 1777. קודם: total 1000 מול תוכנית 1777 = דליפה של 777
  const a = { ...lead, money_items: JSON.stringify([{ id: "1", service: "אולם", price: 1000, show_client: true }, { id: "2", service: "", supplier: "ספק", price: 777, show_client: true }, { id: "3", service: "עמלה", price: 500, show_client: false }]), money_plan: JSON.stringify([{ id: "p", name: "הכל", amount: 1777 }]) } as Lead;
  for (const pay of both(a)) {
    assert.equal(pay.total, 1777);
    assert.equal(pay.pending, undefined); // התוכנית תואמת לגלוי (1777): אין מה להסתיר
    assert.equal(pay.items.length, 2);
    assert.ok(!JSON.stringify(pay).includes("500") && !JSON.stringify(pay).includes("עמלה"));
  }
  // (ב) מוסתרת עם מחיר 0 (נוצרת בהעברת עלויות): לא מפעילה הסתרה, גם כשהתוכנית לא תואמת
  const b = { ...lead, money_items: JSON.stringify([{ id: "1", service: "אולם", price: 1000, show_client: true }, { id: "mi_s3", service: "תאורה", price: 0, show_client: false, cost: 3000 }]), money_plan: JSON.stringify([{ id: "p", name: "מקדמה", amount: 400 }]) } as Lead;
  for (const pay of both(b)) {
    assert.equal(pay.pending, undefined);
    assert.equal(pay.plan[0].amount, 400);
    assert.ok(!JSON.stringify(pay).includes("3000"));
  }
});
ok("מסגרת: אתר אחר שמטמיע את דף הזוג נחסם; התצוגה המקדימה של הצוות (אותו מקור) עובדת", () => {
  type W = Parameters<typeof framedCrossOrigin>[0];
  const loc = { origin: "https://rever.example" };
  const self = {};
  const w = (top: unknown) => ({ top, self, location: loc }) as unknown as W;
  assert.equal(framedCrossOrigin(w(self)), false); // לא במסגרת
  assert.equal(framedCrossOrigin(w({ location: { origin: "https://rever.example" } })), false); // אותו מקור
  assert.equal(framedCrossOrigin(w({ location: { origin: "https://evil.example" } })), true);
  const crossTop = { get location(): never { throw new Error("SecurityError"); } };
  assert.equal(framedCrossOrigin(w(crossTop)), true); // הדפדפן חוסם גישה = מקור אחר
});
ok("ברירת מחדל: הכל כבוי. אירוע חדש = 0 סעיפים ללקוח, רק שם / סוג / תאריך; ספק חדש מוסתר; ערך חסר = מוסתר, בשני השרתים", () => {
  const fresh = { id: "N1", portal_enabled: true } as EventPlan;
  const withSup = { ...fresh, suppliers: JSON.stringify([{ id: "s1", name: "ספק-חדש", category: "dj", confirmed: true }, { id: "s2", name: "ספק-גלוי", category: "photo", show_client: true }]), timeline: JSON.stringify([{ id: "t", time: "19:00", title: "קבלת פנים" }]), checklist: JSON.stringify({ contract: true }) } as EventPlan;
  const ctx2: Record<string, unknown> = {};
  vm.createContext(ctx2);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx2);
  const gsv = (pl: EventPlan) => JSON.parse(JSON.stringify((ctx2.clientView_ as (...a: unknown[]) => unknown)(lead, pl, db.payments, db.docs, db.settings, db.members, [])));
  for (const pl of [fresh, withSup, { ...withSup, portal_sections: "" }, { ...withSup, portal_sections: "{bad" }, { ...withSup, portal_sections: JSON.stringify({ suppliers: "yes", tasks: 1 }) }]) {
    const v = clientView({ lead, plan: pl, db });
    assert.equal(Object.values(v.sections).filter(Boolean).length, 0, "סעיפים דלוקים");
    for (const k of ["readiness", "steps", "tasks", "timeline", "payments", "suppliers", "details"]) assert.equal((v as unknown as Record<string, unknown>)[k], undefined, k);
    assert.deepEqual(Object.keys(v.event).sort(), ["date", "name", "type"]);
    assert.deepEqual(gsv(pl), J(v), "Code.gs = portal.ts");
  }
  // ספקים דלוק: רק ספק שסומן במפורש "הזוג רואה"
  const on = { ...withSup, portal_sections: JSON.stringify({ suppliers: true }) };
  const names = JSON.stringify(clientView({ lead, plan: on, db }).suppliers);
  assert.ok(names.includes("ספק-גלוי") && !names.includes("ספק-חדש"));
  // סטטוס דלוק: צ'קליסט ההכנה ירד מדף הזוג (ג3), אין steps
  assert.equal((clientView({ lead, plan: { ...withSup, portal_sections: JSON.stringify({ status: true }) }, db }) as unknown as Record<string, unknown>).steps, undefined);
  // משימות כבויות: הזוג לא יכול לשמור משימות
  assert.throws(() => applyClientTasks(fresh, { tasks: [], rev: 0 }), /לא פתוחות/);
});

ok("פרטי תשלום לזוג (show_pay): שיטה רק מפתח מוכר ותאריך רק YYYY-MM-DD, בשני השרתים", () => {
  const items = [
    { id: "a", service: "צילום", price: 8000, deposit: 2000, show_pay: true, method: "bit", due: "2027-01-05", show_client: true },
    { id: "b", service: "DJ", price: 6000, deposit: 0, show_pay: true, method: "<script>", due: "5 בינואר", show_client: true },
    { id: "c", service: "הפקה", price: 1000, show_pay: true, method: "constructor", due: "2027-1-5T00:00", show_client: true },
  ];
  const l2 = { ...lead, money_items: JSON.stringify(items), money_plan: "[]" } as Lead;
  const p2 = { ...plan, portal_sections: JSON.stringify({ payments: true }) };
  const ctx2: Record<string, unknown> = {};
  vm.createContext(ctx2);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx2);
  const ts = clientView({ lead: l2, plan: p2, db }).payments!.items;
  const gs = JSON.parse(JSON.stringify((ctx2.clientView_ as (...a: unknown[]) => { payments: { items: unknown } })(l2, p2, db.payments, db.docs, db.settings, db.members, []).payments.items));
  assert.deepEqual(ts.map((i) => [i.method ?? "", i.due ?? ""]), [["bit", "2027-01-05"], ["", ""], ["", ""]]);
  assert.deepEqual(gs, JSON.parse(JSON.stringify(ts)));
});

/* ───── UX דף הזוג (15.12): parity בין portal.ts ל-Code.gs ───── */
{
  const gx: Record<string, unknown> = {};
  vm.createContext(gx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), gx);
  const G = gx as unknown as { clientLoginFail_(n: number): unknown; clientPublic_(s: unknown): unknown; clientTitle_(t: unknown): string; clientView_(...a: unknown[]): { producer?: unknown }; CLIENT_DAYS: number };
  ok("UX: קוד שגוי = 'הקוד לא נכון. נשארו X ניסיונות' (זהה בשני השרתים); בלי אזהרת נעילה בטעות הראשונה; החמישית נועלת", () => {
    for (let f = 1; f <= 16; f++) assert.deepEqual(J(G.clientLoginFail_(f)), J(clientLoginFail(f)), "fails=" + f);
    assert.deepEqual(clientLoginFail(1), { error: "הקוד לא נכון. נשארו 4 ניסיונות", remaining: 4 });
    assert.ok(!/נעיל|ננעל/.test(clientLoginFail(1).error) && !/נעיל|ננעל/.test(CLIENT_LOGIN_ERROR));
    assert.equal(clientLoginFail(4).error, "הקוד לא נכון. נשאר ניסיון אחד לפני נעילה זמנית");
    assert.deepEqual(clientLoginFail(5), { error: CLIENT_LOCKED_ERROR, remaining: 0 });
    assert.equal(clientLoginFail(6).remaining, 4); // אחרי נעילה: סבב חדש של 5
  });
  ok("UX: מסך הכניסה (לפני הקוד) מקבל רק שם עסק + טלפון עסק, זהה בשני השרתים", () => {
    const cases = [db.settings[0], {}, undefined, { business_name: "<b>רבר</b>", contact_phone: "050-1234567 <script>", make_webhook_url: "https://x", owner_name: "סוד" }, { business_name: "x".repeat(200), contact_phone: "+972 50 123 4567 999999" }];
    for (const c of cases) assert.deepEqual(J(G.clientPublic_(c)), J(clientPublic(c as never)), JSON.stringify(c));
    assert.deepEqual(clientPublic(db.settings[0] as never), { business: "רבר הפקות", phone: "050-0000000" });
    const flat = JSON.stringify(clientPublic(cases[3] as never));
    for (const leak of ["hook", "סוד", "<", "script"]) assert.ok(!flat.includes(leak), "דלף: " + leak);
  });
  ok("UX: תפקיד המפיק לזוג רק כשהוא מיועד ללקוח ('בעלים' / 'מזכירה' לא יוצאים), זהה בשני השרתים", () => {
    for (const t of ["בעלים", "מזכירה", "תפעול", "admin", "", undefined, "מפיקה", "מפיק אירועים", "מנהלת אירוע", "רכזת הפקה", "Producer"]) assert.equal(G.clientTitle_(t), clientTitle(t), String(t));
    assert.equal(clientTitle("בעלים"), "");
    assert.equal(clientTitle("מפיקה"), "מפיקה");
    const plan2 = { ...plan, portal_sections: JSON.stringify({ producer: true }) } as EventPlan;
    const owner = { ...db, members: [{ id: "m-gal", name: "גל כהן", title: "בעלים", phone: "050-9", active: true }] } as never;
    const ts = clientView({ lead, plan: plan2, db: owner });
    assert.deepEqual(ts.producer, { name: "גל כהן" });
    assert.deepEqual(J(G.clientView_(lead, plan2, db.payments, db.docs, db.settings, (owner as { members: unknown[] }).members).producer), J(ts.producer));
  });
  ok("UX: 'זכור אותי' = 30 יום, זהה ב-portal.ts וב-Code.gs", () => {
    assert.equal(CLIENT_SESSION_DAYS, 30);
    assert.equal(G.CLIENT_DAYS, CLIENT_SESSION_DAYS);
  });
}

/* ───── מכשיר משותף: /e בלי ?k= לא פותח אירוע; "לא לזכור אותי" = sessionStorage בלבד ───── */
ok("UX: /e בלי הקישור האישי לא חוזר ל'אירוע האחרון'; מכשיר משותף שומר רק ללשונית; יציאה מוחקת משניהם", async () => {
  const mk = () => {
    const m: Record<string, string> = {};
    return { m, s: { getItem: (k: string) => (k in m ? m[k] : null), setItem: (k: string, v: string) => void (m[k] = String(v)), removeItem: (k: string) => void delete m[k], key: (i: number) => Object.keys(m)[i] ?? null, get length() { return Object.keys(m).length; } } };
  };
  const L = mk(), S = mk();
  const g = globalThis as Record<string, unknown>;
  g.localStorage = L.s; g.sessionStorage = S.s;
  try {
    const { clientSession } = await import("../src/lib/portalClient");
    // מכשיר שנכנס בעבר (הגרסה הישנה שמרה "האחרון"): בלי ?k= אין מפתח, והשארית נמחקת
    L.m["rever-client-last"] = "tok-old-xxxxxxxxxxxxxxxxxxxxxxx";
    L.m["rever-client-session:tok-old-xxxxxxxxxxxxxxxxxxxxxxx"] = "sess-old";
    assert.equal(clientSession.key(""), "");
    assert.equal(clientSession.get(clientSession.key("")), null);
    assert.equal(L.m["rever-client-last"], undefined);
    // מכשיר משותף: רק sessionStorage
    clientSession.set("tokA", "s1", { shared: true });
    assert.equal(S.m["rever-client-session:tokA"], "s1");
    assert.equal(L.m["rever-client-session:tokA"], undefined);
    assert.equal(clientSession.get("tokA"), "s1");
    // ברירת מחדל: localStorage (ומוחק עותק משותף ישן)
    clientSession.set("tokA", "s2");
    assert.equal(L.m["rever-client-session:tokA"], "s2");
    assert.equal(S.m["rever-client-session:tokA"], undefined);
    clientSession.renew("s2", "s3");
    assert.equal(clientSession.get("tokA"), "s3");
    clientSession.set("tokA", null);
    assert.equal(clientSession.get("tokA"), null);
    assert.ok(!Object.keys(L.m).some((k) => k.includes("tokA")) && !Object.keys(S.m).some((k) => k.includes("tokA")));
    // הדף עצמו: בלי k לא קורא סשן ולא שולח בקשה (מסך "פתחו את הקישור האישי")
    const page = readFileSync(new URL("../src/app/e/page.tsx", import.meta.url), "utf8");
    assert.match(page, /if \(!k\) return setNeedLogin\(true\)/);
    assert.ok(!readFileSync(new URL("../src/lib/portalClient.ts", import.meta.url), "utf8").includes("ls.get(LAST_KEY)"));
  } finally {
    delete g.localStorage; delete g.sessionStorage;
  }
});

console.log(`\nכל ${n} בדיקות הקישור ללקוח עברו`);
