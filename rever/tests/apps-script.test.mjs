// מריץ את apps-script/Code.gs מול גוגל שיטס מדומה, ובודק כניסה, הרשאות ושמירה.
// REVER_RUNTIME=edge: אותן בדיקות בדיוק, על שרת ה-Edge של Supabase (rever-api/runtime.ts) במקום גוגל שיטס.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, createHmac, randomUUID } from "node:crypto";
import vm from "node:vm";
const OLD_ON = { status: true, tasks: true, guests: true, timeline: true, suppliers: true, details: true, payments: false }; // ברירת המחדל הישנה, במפורש (היום הכל כבוי)

// ---- גוגל שיטס מדומה ----
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getValues() { return Array.from({ length: this.nr }, (_, i) => Array.from({ length: this.nc }, (_, j) => this.sh.cell(this.r + i, this.c + j))); }
  setValues(v) { v.forEach((row, i) => row.forEach((x, j) => this.sh.set(this.r + i, this.c + j, x))); return this; }
  setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; } setNumberFormat() { return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.rows = []; }
  cell(r, c) { return this.rows[r - 1]?.[c - 1] ?? ""; }
  set(r, c, v) { while (this.rows.length < r) this.rows.push([]); this.rows[r - 1][c - 1] = v; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map((r) => r.length)); }
  getMaxRows() { return 1000; } getMaxColumns() { return 26; }
  getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); }
  appendRow(v) { this.rows.push([...v]); }
  deleteRow(n) { this.rows.splice(n - 1, 1); }
  deleteColumn(c) { this.rows.forEach((r) => r.splice(c - 1, 1)); }
  setFrozenRows() {} setRightToLeft() {}
  getName() { return this.name; }
}
const sheets = {};
const ss = {
  getSheetByName: (n) => sheets[n] || null,
  insertSheet: (n) => (sheets[n] = new Sheet(n)),
  getSheets: () => Object.values(sheets),
  deleteSheet: (s) => delete sheets[s.name],
  getUrl: () => "https://docs.google.com/spreadsheets/d/TEST",
};
const props = {};
let ctx = {
  SpreadsheetApp: { getActive: () => ss },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => (props[k] = v) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ContentService: { MimeType: { JSON: "json" }, createTextOutput: (s) => ({ s, setMimeType() { return this; } }) },
  Utilities: {
    getUuid: () => randomUUID(),
    base64EncodeWebSafe: (x) => Buffer.from(typeof x === "string" ? x : Buffer.from(x)).toString("base64url"),
    base64DecodeWebSafe: (s) => [...Buffer.from(s, "base64url")],
    base64Encode: (x) => Buffer.from(x).toString("base64"),
    newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString() }),
    computeHmacSha256Signature: (s, k) => [...createHmac("sha256", k).update(s).digest()],
    computeDigest: (_a, s) => [...createHash("sha256").update(s).digest()],
    DigestAlgorithm: { SHA_256: "sha256" },
    formatDate: (d) => d.toISOString().slice(0, 10),
  },
};
const EDGE = process.env.REVER_RUNTIME === "edge";
let call;
if (!EDGE) {
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8"), ctx);
  call = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).s);
} else {
  // ---- שרת ה-Edge: Code.gs רץ מול "מסד" בזיכרון. כל קריאה מחושבת כשינויים ונשמרת כמו ב-Postgres (כולל השווה-והחלף) ----
  const { createRuntime } = await import("../supabase/functions/rever-api/runtime.ts");
  const { deps } = await import("../supabase/functions/rever-api/deps.ts");
  // REVER_DEPLOY=1: Code.gs כמו שהוא נפרס (scripts/build-deploy.mjs, בלי הערות)
  let gsSource = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
  if (process.env.REVER_DEPLOY === "1") gsSource = (await import("../scripts/build-deploy.mjs")).stripGs(gsSource);
  const rt = createRuntime(gsSource, deps);
  let store = { tables: Object.fromEntries(rt.tables().map((t) => [t, []])), config: {} };
  const commit = (r) => {
    for (const c of r.changes.filter((c) => c.expect)) {
      const row = store.tables[c.table].find((x) => String(x.id) === c.id) ?? {};
      for (const [k, v] of Object.entries(c.expect)) if ((row[k] ?? null) !== v) throw new Error("CAS conflict " + k);
    }
    store = rt.apply(store, r.changes, r.config);
  };
  call = (body) => { const r = rt.post(store, JSON.stringify(body)); commit(r); return JSON.parse(r.body); };
  const fn = (name) => (...args) => { const r = rt.invoke(store, name, args); commit(r); return r.result; };
  // התקנה ב-Supabase = המיגרציה (הגדרות + תבניות) + הסוד שנוצר בבקשה הראשונה
  const setup = () => {
    if (!fn("readTable_")("settings").length) fn("writeRow_")("settings", { id: "main", business_name: "רבר הפקות", owner_name: "", whatsapp_mode: "link", vat_rate: 18 });
    if (!fn("readTable_")("templates").length) for (const r of fn("DEFAULT_TEMPLATES")()) fn("writeRow_")("templates", { id: r[0], name: r[1], description: r[2], body: r[3], sort: r[4] });
    store.config.SECRET ??= deps.uuid() + deps.uuid();
  };
  ctx = new Proxy({}, { get: (_, name) => (name === "setup" ? setup : fn(name)) });
  // "לשוניות": הכותרות בעברית מ-TABLES, והשורות מהמסד (לבדיקות שמסתכלות על הגיליון)
  const T = fn("TABLES")();
  for (const [t, [heb, cols]] of Object.entries(T))
    Object.defineProperty(sheets, heb, { enumerable: true, get: () => ({ rows: [cols.map((c) => c[1]), ...store.tables[t].map((r) => cols.map((c) => r[c[0]] ?? ""))] }) });
}
let n = 0;
const ok = (name, fn) => { fn(); console.log(`✓ ${++n}. ${name}`); };

ok("התקנה יוצרת לשוניות בעברית, תבניות והגדרות", () => {
  ctx.setup();
  for (const t of ["לידים", "היסטוריה", "יומן", "תבניות", "תשלומים", "הוצאות", "מסמכים", "הגדרות", "צוות"]) assert.ok(sheets[t], t);
  assert.equal(sheets["לידים"].rows[0][1], "שם");
  assert.equal(sheets["תבניות"].rows.length, 7);
  ctx.setup(); // הרצה חוזרת לא מכפילה
  assert.equal(sheets["תבניות"].rows.length, 7);
});

let gal, liel, sapir;
ok("הגדרה ראשונה: גל נכנס כמאסטר, ואי אפשר לעשות את זה שוב", () => {
  assert.equal(call({ action: "staff" }).setup, true);
  const r = call({ action: "setup_first", name: "גל", pin: "111111" });
  assert.ok(r.token); gal = r.token;
  assert.match(call({ action: "setup_first", name: "x", pin: "999999" }).error, /כבר הוגדרה/);
});
ok("גל מוסיף את ליאל (מאסטר) ואת ספיר (עובדת) עם קודים", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "liel", name: "ליאל", role: "admin", active: true } });
  call({ action: "upsert", token: gal, table: "members", row: { id: "sapir", name: "ספיר", title: "מזכירה", role: "team", active: true } });
  assert.equal(call({ action: "set_pin", token: gal, staff_id: "liel", pin: "222222" }).ok, true);
  assert.equal(call({ action: "set_pin", token: gal, staff_id: "sapir", pin: "444444" }).ok, true);
  const staff = call({ action: "staff" }).staff;
  assert.deepEqual(staff.map((s) => s.name), ["גל", "ליאל", "ספיר"]);
  assert.ok(staff.every((s) => !("pin_hash" in s)));
});
ok("קוד שגוי נדחה, קוד נכון נכנס", () => {
  assert.match(call({ action: "login", staff_id: "sapir", pin: "000000" }).error, /שגוי/);
  sapir = call({ action: "login", staff_id: "sapir", pin: "444444" }).token;
  liel = call({ action: "login", staff_id: "liel", pin: "222222" }).token;
  assert.ok(sapir && liel);
});
ok("הקוד נשמר מוצפן בגיליון", () => {
  const flat = JSON.stringify(sheets["צוות"].rows);
  assert.ok(!flat.includes('"4444"') && !flat.includes('"1111"'));
});
ok("טעויות קוד: אחרי 5 השהיה הדרגתית (30 שנ׳, דקה… עד רבע שעה, לא נעילה ליממה); מכשיר מוכר עוקף; כניסה נכונה מאפסת", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "temp", name: "זמני", role: "team", active: true } });
  call({ action: "set_pin", token: gal, staff_id: "temp", pin: "555555" });
  // מכשיר מוכר: כניסה עם "זכור" מחזירה אסימון מכשיר
  const dev = call({ action: "login", staff_id: "temp", pin: "555555", remember: true }).device;
  assert.ok(dev);
  for (let i = 0; i < 4; i++) assert.equal(call({ action: "login", staff_id: "temp", pin: "000000" }).error, "קוד שגוי");
  assert.match(call({ action: "login", staff_id: "temp", pin: "000000" }).error, /קוד שגוי\. אפשר לנסות שוב בעוד 30 שניות/);
  assert.match(call({ action: "login", staff_id: "temp", pin: "555555" }).error, /יותר מדי ניסיונות/); // גם הנכון מחכה
  const secsLeft = () => Math.round((new Date(ctx.readTable_("members").find((m) => m.id === "temp").locked_until) - Date.now()) / 1000);
  assert.ok(Math.abs(secsLeft() - 30) <= 2);
  const expire = () => { const m = ctx.readTable_("members").find((x) => x.id === "temp"); m.locked_until = new Date(Date.now() - 1000).toISOString(); ctx.writeRow_("members", m); };
  expire();
  assert.match(call({ action: "login", staff_id: "temp", pin: "000000" }).error, /בעוד 60 שניות|בעוד 1 דקות/);
  assert.ok(Math.abs(secsLeft() - 60) <= 2);
  assert.equal(ctx.delaySeconds_(19), 15 * 60); // תקרה: רבע שעה
  assert.equal(ctx.delaySeconds_(20), 60 * 60); // מ-20 טעויות ברצף: שעה
  assert.equal(ctx.delaySeconds_(50), 60 * 60);
  // ממכשיר מוכר: עוקף את ההשהיה (עם הקוד הנכון)
  assert.ok(call({ action: "login", staff_id: "temp", pin: "555555", device: dev }).token);
  assert.equal(ctx.readTable_("members").find((m) => m.id === "temp").failed_attempts, 0);
  // אסימון מכשיר של עובד אחר / מזויף: לא עוקף
  for (let i = 0; i < 5; i++) call({ action: "login", staff_id: "temp", pin: "000000" });
  const other = call({ action: "login", staff_id: "liel", pin: "222222", remember: true }).device;
  assert.match(call({ action: "login", staff_id: "temp", pin: "555555", device: other }).error, /יותר מדי/);
  assert.match(call({ action: "login", staff_id: "temp", pin: "555555", device: dev.slice(0, -2) + "xx" }).error, /יותר מדי/);
  // הרבה טעויות מאותה רשת (השרת מסמן ip_blocked): רק ממכשיר מוכר
  expire();
  assert.match(call({ action: "login", staff_id: "temp", pin: "555555", ip_blocked: true }).error, /מהרשת הזו/);
  assert.ok(call({ action: "login", staff_id: "temp", pin: "555555", ip_blocked: true, device: dev }).token);
});
ok("קוד: חדש 6-8 ספרות; קוד ישן בן 4 ממשיך לעבוד; גיבוב ישן מוחלף ב-PBKDF2 בכניסה בלי לנתק", () => {
  assert.match(call({ action: "set_pin", token: gal, staff_id: "temp", pin: "1234" }).error, /6-8 ספרות/);
  assert.match(call({ action: "setup_first", name: "x", pin: "12345" }).error, /כבר הוגדרה|6-8/);
  // קוד ישן בן 4 ספרות עם גיבוב ישן (כמו שנשמר בעבר)
  const m = ctx.readTable_("members").find((x) => x.id === "temp");
  ctx.writeRow_("members", { ...m, pin_hash: ctx.legacyHash_("4321", "salt-1"), failed_attempts: 0, locked_until: "" });
  const r1 = call({ action: "login", staff_id: "temp", pin: "4321" });
  const t1 = r1.token;
  assert.ok(t1);
  assert.equal(r1.pin_change, true); // קוד ישן בן 4: המסך מחייב להחליף לפני שהמערכת נפתחת
  const h = String(ctx.readTable_("members").find((x) => x.id === "temp").pin_hash);
  if (EDGE) assert.match(h, /^p2\$120000\$/); // בשרת Supabase: הוחלף ל-PBKDF2
  else assert.equal(h, ctx.legacyHash_("4321", "salt-1")); // בגוגל שיטס אין PBKDF2: נשאר
  assert.ok(call({ action: "load", token: t1 }).db); // האסימון עדיין תקף (pin_ver לא השתנה)
  assert.ok(call({ action: "login", staff_id: "temp", pin: "4321" }).token); // ועדיין נכנס
  assert.ok(call({ action: "login", staff_id: "temp", pin: "1234" }).error);
});
ok("מסך הכניסה: במקום מזהה העובד ידית חתומה; כניסה עם הידית מחזירה את המזהה; אחרי כניסה הידית זמינה ללינק האישי", () => {
  const st = call({ action: "staff" }).staff;
  const temp = st.find((x) => x.name === "זמני");
  assert.ok(temp && /^h[A-Za-z0-9_-]{20}$/.test(temp.id) && temp.id !== "temp");
  assert.ok(!JSON.stringify(st).includes('"temp"') && !JSON.stringify(st).includes('"liel"'));
  const r = call({ action: "login", staff_id: temp.id, pin: "4321" });
  assert.equal(r.id, "temp");
  assert.equal(call({ action: "load", token: gal }).db.members.find((x) => x.id === "temp").handle, temp.id);
  assert.match(call({ action: "login", staff_id: "hAAAAAAAAAAAAAAAAAAAAA", pin: "4321" }).error, /לא נמצא/);
});
ok("סשן מזויף נדחה", () => {
  const [p] = sapir.split(".");
  const forged = Buffer.from(JSON.stringify({ sid: ctx.readTable_("members").find((m) => m.name === "גל").id, exp: Date.now() + 1e7 })).toString("base64url");
  assert.equal(call({ action: "load", token: `${forged}.${sapir.split(".")[1]}` }).code, "auth");
  assert.equal(call({ action: "load", token: `${p}.xxx` }).code, "auth");
});

ok("גל רושם ליד עם מחיר, תשלום והיסטוריה", () => {
  call({ action: "upsert", token: gal, table: "leads", row: { id: "L1", name: "דנה ויובל", phone: "0500000001", status: "won", price: 24500, event_type: "חתונה", event_date: "2027-09-09", source: "אתר", created_at: new Date().toISOString() } });
  call({ action: "upsert", token: gal, table: "payments", row: { id: "P1", lead_id: "L1", kind: "deposit", amount: 5000, date: "2026-11-10", method: "ביט" } });
  call({ action: "upsert", token: gal, table: "activities", row: { id: "A1", lead_id: "L1", kind: "note", text: "נשלחה הצעת מחיר ₪24,500", at: new Date().toISOString() } });
  const db = call({ action: "load", token: gal }).db;
  assert.equal(db.leads[0].price, 24500);
  assert.equal(db.leads[0].phone, "0500000001");
  assert.equal(db.payments.length, 1);
});
ok("ספיר לא מקבלת מחירים, תשלומים או סכומים בהיסטוריה", () => {
  const db = call({ action: "load", token: sapir }).db;
  assert.equal("price" in db.leads[0], false);
  assert.equal(db.payments.length, 0);
  assert.equal(db.activities[0].text, "נשלחה הצעת מחיר ₪•••");
  assert.ok(db.members.every((m) => !("pin_hash" in m)));
});
ok("אנשי קשר נוספים נשמרים בגיליון בעמודה משלהם", () => {
  const c = JSON.stringify([{ id: "c1", name: "אמא", phone: "050" }]);
  call({ action: "upsert", token: gal, table: "leads", row: { ...ctx.readTable_("leads")[0], contacts: c } });
  assert.equal(ctx.readTable_("leads")[0].contacts, c);
  assert.ok(sheets["לידים"].rows[0].includes("אנשי קשר נוספים"));
});
/** מצב מנהל: הקוד האישי שוב → אסימון קצר. רק איתו עלויות ושכר הפקה נשמרים / נשלחים (גם למנהל) */
const amOf = (token, pin) => call({ action: "admin_mode_unlock", token, pin }).am;
ok("כספים בכרטיס (כולל עלות פנימית): עובד תפעול לא מקבל ולא משנה", () => {
  const MI = JSON.stringify([{ id: "i1", service: "אולם", price: 20000, cost: 14000, cost_paid: { date: "2026-11-01", amount: 14000, method: "transfer" } }]);
  call({ action: "upsert", token: gal, am: amOf(gal, "111111"), table: "leads", row: { ...ctx.readTable_("leads")[0], money_items: MI } });
  const row = call({ action: "load", token: sapir }).db.leads[0];
  assert.equal(row.money_items, undefined);
  call({ action: "upsert", token: sapir, table: "leads", row: { ...row, money_items: "[]" } });
  assert.equal(ctx.readTable_("leads")[0].money_items, MI);
});
ok("ספיר מעדכנת סטטוס, והמחיר נשמר", () => {
  call({ action: "upsert", token: sapir, table: "leads", row: { id: "L1", name: "דנה ויובל", phone: "0500000001", status: "talk", event_type: "חתונה", source: "אתר" } });
  const lead = ctx.readTable_("leads")[0];
  assert.equal(lead.status, "talk");
  assert.equal(lead.price, 24500);
});
ok("ספיר לא יכולה: לשנות מחיר, לרשום תשלום, למחוק, לשנות הגדרות או להפוך למאסטר", () => {
  call({ action: "upsert", token: sapir, table: "leads", row: { ...ctx.readTable_("leads")[0], price: 1 } });
  assert.equal(ctx.readTable_("leads")[0].price, 24500);
  assert.match(call({ action: "upsert", token: sapir, table: "payments", row: { id: "P2", lead_id: "L1", amount: 1 } }).error, /כספים/);
  assert.match(call({ action: "remove", token: sapir, table: "leads", id: "L1" }).error, /למחוק/);
  assert.match(call({ action: "upsert", token: sapir, table: "settings", row: { id: "main", business_name: "x" } }).error, /מנהלים/);
  assert.match(call({ action: "upsert", token: sapir, table: "members", row: { id: "sapir", name: "ספיר", role: "admin", active: true } }).error, /מנהלים/);
});
ok("עדכון עובד מהמסך לא מוחק לו את הקוד", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "sapir", name: "ספיר", title: "מזכירה", role: "team", can_prices: true, active: true } });
  assert.ok(call({ action: "login", staff_id: "sapir", pin: "444444" }).token);
  const sd = call({ action: "load", token: sapir }).db;
  assert.equal(sd.leads[0].price, 24500); // מנהל הדליק לה "רואה מחירים"
  assert.equal(sd.payments.length, 1); // "מחירים" = גם תשלומי הלקוח (מקדמה, נותר, מועד, שיטה)
});
ok("מאסטר לא יכול להוריד לעצמו מאסטר או למחוק את עצמו", () => {
  const galId = ctx.readTable_("members").find((m) => m.name === "גל").id;
  assert.match(call({ action: "upsert", token: gal, table: "members", row: { id: galId, name: "גל", role: "team", active: true } }).error, /מנהל/);
  assert.match(call({ action: "remove", token: gal, table: "members", id: galId }).error, /למחוק/);
});
ok("עובד שהושבת מאבד גישה מיד", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "sapir", name: "ספיר", role: "team", active: false } });
  assert.equal(call({ action: "load", token: sapir }).code, "auth");
});
ok("מחיקה ע\"י מאסטר עובדת", () => {
  call({ action: "remove", token: liel, table: "payments", id: "P1" });
  assert.equal(ctx.readTable_("payments").length, 0);
});
ok("כרטיס אירוע: עלויות ספקים מוסתרות ממי שאין לו מחירים, ונשמרות כשהוא עורך", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "arad", name: "ארד", role: "team", active: true } });
  call({ action: "set_pin", token: gal, staff_id: "arad", pin: "333333" });
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  call({ action: "upsert", token: gal, am: amOf(gal, "111111"), table: "event_plans", row: { id: "L1", suppliers: JSON.stringify([{ id: "s1", role: "DJ", name: "דני", cost: 8000, confirmed: false }]) } });
  const seen = JSON.parse(call({ action: "load", token: arad }).db.event_plans[0].suppliers);
  assert.equal("cost" in seen[0], false);
  seen[0].confirmed = true; seen[0].cost = 1;
  call({ action: "upsert", token: arad, table: "event_plans", row: { id: "L1", suppliers: JSON.stringify(seen) } });
  const stored = JSON.parse(ctx.readTable_("event_plans")[0].suppliers);
  assert.equal(stored[0].confirmed, true);
  assert.equal(stored[0].cost, 8000);
});
const TOK = "tok_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
let session = "";
ok("כניסת הזוג: רק כשהליד נסגר והדף פעיל, עם קישור אישי + קוד נכונים, בלי טלפון; תצוגה מקדימה לא רושמת צפייה", () => {
  call({ action: "upsert", token: gal, table: "leads", row: { ...ctx.readTable_("leads")[0], status: "won" } });
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], portal_token: TOK, portal_enabled: false, portal_code: "482913", portal_code_ver: 1, portal_sections: JSON.stringify(OLD_ON), client_steps: JSON.stringify(["contract", "deposit", "meeting", "suppliers", "timeline"]), payment_plan: JSON.stringify([{ id: "a", name: "מקדמה", amount: 5000 }]), internal_notes: "סודי" } });
  assert.match(call({ action: "portal_login", portal_token: TOK, code: "482913" }).error, /הקישור לא פעיל/);
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], portal_enabled: true, portal_code_ver: 2 } });
  assert.match(call({ action: "portal_login", portal_token: TOK, code: "111111" }).error, /הקוד לא נכון/);
  assert.match(call({ action: "portal_login", phone: "0500000001", code: "482913" }).error, /הקישור לא פעיל/); // טלפון לא מספיק
  assert.match(call({ action: "portal_login", portal_token: "tok_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", code: "482913" }).error, /הקישור לא פעיל/);
  session = call({ action: "portal_login", portal_token: TOK, code: "482913" }).session;
  assert.equal(ctx.readTable_("event_plans")[0].portal_fails, 0);
  assert.ok(session && session.length > 20);
  const pv = call({ action: "portal_preview", token: gal, portal_token: TOK });
  assert.ok(pv.view && pv.view.event.name === "דנה ויובל");
  assert.equal(ctx.readTable_("event_plans")[0].portal_seen_at, undefined);
  const v = call({ action: "portal_view", session }).view;
  assert.ok(ctx.readTable_("event_plans")[0].portal_seen_at);
  const flat = JSON.stringify(v);
  assert.ok(!flat.includes("סודי") && !flat.includes("8000") && !flat.includes("cost") && !flat.includes("482913"));
  // דליפה: טלפון ועלות ספק, ושדה זר שנשמר במשימה, לא מגיעים ללקוח
  const p0 = ctx.readTable_("event_plans")[0], keep = { suppliers: p0.suppliers, client_tasks: p0.client_tasks, gantt: p0.gantt || "" };
  // ב23: הזוג רואה רק שורות גאנט "ע"י הזוג" (שם, סטטוס, תאריך). הרשימה הפנימית, שורת צוות, הערות וקישור לשיטס לא יוצאים
  const gantt = JSON.stringify({ at: "2026-12-14T07:00:00.000Z", tab: "גאנט", url: "https://docs.google.com/spreadsheets/d/SECRET-SHEET", items: [
    { title: "טבעות", status: "todo", due: "2027-01-02", note: 'ע"י הזוג סודי-הערה', couple: true },
    { title: "סגירת-ספקים-צוות", status: "doing", due: "2027-01-03", note: "פנימי" },
  ] });
  ctx.writeRow_("event_plans", { ...p0, gantt, suppliers: JSON.stringify([{ id: "s1", name: "דני", phone: "054-9998877", cost: 8000, category: "dj", show_client: true }]), client_tasks: JSON.stringify([{ id: "k9", title: "טבעות-פנימי", owner: "both", category: "rings", status: "todo", done: false, section: "before", order: 0, staff_note: "סודי-משימה" }]) });
  const gv = call({ action: "portal_view", session }).view, lv = JSON.stringify(gv);
  assert.ok(lv.includes("דני") && lv.includes("טבעות"));
  assert.deepEqual(gv.tasks, { gantt: [{ title: "טבעות", status: "todo", due: "2027-01-02" }] });
  for (const secret of ["054-9998877", "8000", "staff_note", "סודי-משימה", "טבעות-פנימי", "סגירת-ספקים-צוות", "סודי-הערה", "SECRET-SHEET", "docs.google", "2026-12-14"]) assert.ok(!lv.includes(secret), "דלף: " + secret);
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], ...keep });
  // דליפה: סה"כ ונותר רק מהשורות הגלויות (שורה מוסתרת לא ניתנת לחישוב מההפרש)
  const l0 = ctx.readTable_("leads")[0], keepLead = { money_items: l0.money_items, money_plan: l0.money_plan };
  ctx.writeRow_("leads", { ...l0, money_items: JSON.stringify([{ id: "a", service: "אולם", price: 20000, show_client: true }, { id: "b", service: "צילום", price: 9500, show_client: true }, { id: "h", service: "עמלה", price: 2000, show_client: false }]), money_plan: JSON.stringify([{ id: "p1", name: "מקדמה", amount: 5000, paid: { date: "2026-01-01", amount: 5000, method: "bit" } }, { id: "p2", name: "יתרה", amount: 24500 }]) });
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], portal_sections: JSON.stringify({ ...OLD_ON, payments: true, payment_plan: true }) }); // כבוי כברירת מחדל
  const mv = call({ action: "portal_view", session }).view;
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], portal_sections: JSON.stringify(OLD_ON) });
  assert.equal(call({ action: "portal_view", session }).view.payments, undefined); // ברירת מחדל: הזוג לא רואה תשלומים
  assert.equal(mv.payments.total, 29500);
  assert.equal(mv.payments.balance, 24500);
  assert.ok(!JSON.stringify(mv).includes("31500") && !JSON.stringify(mv).includes("עמלה") && !JSON.stringify(mv).includes("26500"));
  ctx.writeRow_("leads", { ...ctx.readTable_("leads")[0], ...keepLead });
  // ספקים מוצעים מהקטלוג: שם + אינסטגרם + סגור. טלפון והערות של הקטלוג לא יוצאים
  ctx.writeRow_("suppliers", { id: "spA", category: "photo", name: "סטודיו בדיקה", instagram: "studio.test", phone: "054-7654321", notes: "סוד-קטלוג", active: true });
  const pS = ctx.readTable_("event_plans")[0], keepSug = pS.suggested_suppliers;
  ctx.writeRow_("event_plans", { ...pS, suggested_suppliers: JSON.stringify(["spA"]) });
  const sv = call({ action: "portal_view", session }).view;
  const photo = sv.suppliers.find((g) => g.category === "צילום");
  assert.deepEqual(photo.items, [{ name: "סטודיו בדיקה", cat: "photo", closed: false, instagram: "studio.test" }]);
  assert.ok(!JSON.stringify(sv).includes("054-7654321") && !JSON.stringify(sv).includes("סוד-קטלוג"));
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], suggested_suppliers: keepSug });
  assert.equal(call({ action: "portal_view", portal_token: TOK }).code, "auth"); // הקישור הסודי לא מספיק לכניסה
  assert.equal(call({ action: "portal_view", session: session.slice(0, -2) + "xx" }).code, "auth");
  assert.equal(call({ action: "portal_view", session: gal }).code, "auth"); // אסימון עובד לא נכנס כלקוח
  assert.equal(call({ action: "load", token: session }).code, "auth"); // אסימון לקוח לא נכנס כעובד
});
ok("5 טעויות קוד לאותו קישור נועלות ל-15 דקות; כל טעות מחזירה remaining, בלי אזהרת נעילה בראשונה", () => {
  const errs = [];
  for (let i = 0; i < 5; i++) errs.push(call({ action: "portal_login", portal_token: TOK, code: "000000" }));
  assert.deepEqual(errs.map((e) => e.remaining), [4, 3, 2, 1, 0]);
  assert.equal(errs[0].error, "הקוד לא נכון. נשארו 4 ניסיונות");
  assert.ok(!/נעיל|ננעל/.test(errs[0].error));
  assert.match(errs[4].error, /יותר מדי ניסיונות/);
  assert.match(call({ action: "portal_login", portal_token: TOK, code: "482913" }).error, /יותר מדי ניסיונות/); // נעול, גם עם הקוד הנכון
  const p = ctx.readTable_("event_plans")[0];
  p.portal_locked_until = ""; ctx.writeRow_("event_plans", p);
});
ok("מסך הכניסה של הזוג (portal_public, בלי קוד): רק שם העסק וטלפון העסק", () => {
  const r = call({ action: "portal_public" });
  assert.equal(typeof r.business, "string");
  assert.deepEqual(Object.keys(r).filter((k) => !["business", "phone"].includes(k)), []);
  const flat = JSON.stringify(r);
  for (const leak of ["דנה ויובל", TOK, "482913", "hook", "pin"]) assert.ok(!flat.includes(leak), "דלף: " + leak);
});
ok("שני אירועים: קוד של אירוע אחד לא פותח את השני, והנעילה היא לכל אירוע בנפרד", () => {
  const T2 = "tok_cccccccccccccccccccccccccccccc";
  ctx.writeRow_("leads", { ...ctx.readTable_("leads")[0], id: "L9", name: "אירוע שני" });
  ctx.writeRow_("event_plans", { id: "L9", portal_token: T2, portal_enabled: true, portal_code: "121212", portal_code_ver: 0 });
  assert.match(call({ action: "portal_login", portal_token: TOK, code: "121212" }).error, /הקוד לא נכון/);
  for (let i = 0; i < 5; i++) call({ action: "portal_login", portal_token: T2, code: "000000" });
  assert.match(call({ action: "portal_login", portal_token: T2, code: "121212" }).error, /יותר מדי ניסיונות/);
  assert.ok(call({ action: "portal_login", portal_token: TOK, code: "482913" }).session); // הראשון לא ננעל
  ctx.deleteRow_("event_plans", "L9"); ctx.deleteRow_("leads", "L9");
});
ok("עובד בלי הרשאת קישור ללקוח לא רואה קישור/קוד ולא יכול לשנות; בלי מחירים לא רואה תוכנית תשלומים", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const row = call({ action: "load", token: arad }).db.event_plans[0];
  assert.equal(row.portal_token, undefined); assert.equal(row.portal_code, undefined); assert.equal(row.portal_fails, undefined);
  assert.equal(row.payment_plan, undefined);
  call({ action: "upsert", token: arad, table: "event_plans", row: { ...row, portal_enabled: false, portal_token: "hacked_hacked_hacked_hacked_x", portal_code: "000000", payment_plan: "[]", notes: "עודכן" } });
  const stored = ctx.readTable_("event_plans")[0];
  assert.equal(stored.portal_enabled, true);
  assert.equal(stored.portal_token, TOK); assert.equal(stored.portal_code, "482913");
  assert.match(stored.payment_plan, /5000/);
  assert.equal(stored.notes, "עודכן");
});
ok("צפייה של הלקוח נרשמת בהיסטוריה פעם אחת (לא בכל רענון)", () => {
  const seen = () => ctx.readTable_("activities").filter((a) => a.text.includes("הלקוח צפה")).length;
  assert.equal(seen(), 1);
  call({ action: "portal_view", session });
  assert.equal(seen(), 1);
});
ok("איש הקשר בדף הזוג = העסק (הטלפון הכללי), לא העובד המטפל", () => {
  const g = ctx.readTable_("members").find((m) => m.role === "admin");
  call({ action: "upsert", token: gal, table: "members", row: { ...ctx.publicMember_(g), phone: "050-1112222" } });
  call({ action: "upsert", token: gal, table: "leads", row: { ...ctx.readTable_("leads")[0], assigned_to: g.id } });
  const st = ctx.readTable_("settings")[0];
  call({ action: "upsert", token: gal, table: "settings", row: { ...st, contact_phone: "03-5550000" }, base: st });
  const c = call({ action: "portal_preview", token: gal, portal_token: TOK }).view.contact;
  assert.deepEqual([c.name, c.phone], [ctx.readTable_("settings")[0].business_name, "03-5550000"]);
  assert.ok(!JSON.stringify(c).includes("050-1112222"));
});
const T = (id, title, extra = {}) => ({ id, title, owner: "both", category: "guests", status: "todo", done: false, section: "before", order: 0, ...extra });
ok("הזוג שומר משימות וכותב רק אותן; היסטוריה מקובצת", () => {
  const r = call({ action: "portal_tasks", session, tasks: [T("k1", "טבעות"), { ...T("k2", "רבנות"), price: 1 }], dismissed: ["s-bus", "BAD KEY"], rev: 0 });
  assert.equal(r.rev, 1);
  const p = ctx.readTable_("event_plans")[0];
  assert.equal(JSON.parse(p.client_tasks).length, 2); assert.ok(!p.client_tasks.includes("price"));
  assert.equal(p.dismissed_suggestions, JSON.stringify(["s-bus"]));
  assert.equal(p.internal_notes, "סודי"); assert.equal(ctx.readTable_("leads")[0].price, 24500);
  const logs = () => ctx.readTable_("activities").filter((a) => a.text.startsWith("✅ הזוג עדכן משימות"));
  assert.equal(logs().length, 1);
  call({ action: "portal_tasks", session, tasks: [T("k1", "טבעות", { done: true }), T("k2", "רבנות")], rev: 1 });
  assert.equal(logs().length, 1);
  assert.ok(logs()[0].text.includes("סימנו: טבעות"));
});
ok("התנגשות גרסה, ולידציה, וחלק משימות כבוי חוסמים", () => {
  assert.equal(call({ action: "portal_tasks", session, tasks: [], rev: 0 }).code, "conflict");
  assert.match(call({ action: "portal_tasks", session, tasks: Array.from({ length: 101 }, (_, i) => T("k" + i, "x")), rev: 2 }).error, /עד 100/);
  assert.match(call({ action: "portal_tasks", session, tasks: [T("k1", "x", { owner: "hacker" })], rev: 2 }).error, /אחראי/);
  assert.match(call({ action: "portal_tasks", session, tasks: [T("k1", "x".repeat(121))], rev: 2 }).error, /120/);
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], portal_sections: JSON.stringify({ ...OLD_ON, tasks: false }) } });
  assert.match(call({ action: "portal_tasks", session, tasks: [], rev: 2 }).error, /לא פתוחות/);
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], portal_sections: JSON.stringify(OLD_ON) } });
});
ok("שמירה רגילה של הצוות לא דורסת משימות; הצוות שומר משימות בגרסה; קוד חדש מנתק", () => {
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], client_tasks: "[]", client_tasks_rev: 0 } });
  assert.equal(JSON.parse(ctx.readTable_("event_plans")[0].client_tasks).length, 2);
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  assert.equal(call({ action: "tasks_save", token: arad, id: "L1", tasks: [T("k1", "טבעות")], rev: 2 }).rev, 3);
  assert.equal(call({ action: "tasks_save", token: arad, id: "L1", tasks: [], rev: 2 }).code, "conflict");
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], portal_code: "777777", portal_code_ver: ctx.readTable_("event_plans")[0].portal_code_ver + 1 } });
  assert.equal(call({ action: "portal_view", session }).code, "auth");
});
ok("(ב) מחירים בלבד: מחיר, תוכנית ותשלומים כן; עלות ושולם לספק לא נשלחים ונשמרים כמו שהיו", () => {
  const a = ctx.readTable_("members").find((m) => m.id === "arad");
  call({ action: "upsert", token: gal, table: "members", row: { ...ctx.publicMember_(a), can_prices: true, can_finance: false } });
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const MI = JSON.stringify([{ id: "i1", service: "אולם", price: 20000, deposit: 5000, due: "2026-12-01", method: "bit", show_pay: true, cost: 14000, cost_paid: { date: "2026-11-01", amount: 14000, method: "transfer" } }]);
  const lead0 = ctx.readTable_("leads")[0];
  call({ action: "upsert", token: gal, am: amOf(gal, "111111"), table: "leads", row: { ...lead0, money_items: MI, money_plan: JSON.stringify([{ id: "p1", name: "מקדמה", amount: 5000 }]) } });
  const db = call({ action: "load", token: arad }).db;
  const l = db.leads[0], items = JSON.parse(l.money_items);
  assert.deepEqual([items[0].price, items[0].deposit, items[0].method, "cost" in items[0], "cost_paid" in items[0], "money_plan" in l], [20000, 5000, "bit", false, false, true]);
  assert.equal(db.expenses.length, 0);
  call({ action: "upsert", token: arad, table: "leads", row: { ...l, money_items: JSON.stringify([{ ...items[0], price: 21000 }]) } });
  const saved = ctx.readTable_("leads")[0];
  assert.deepEqual([JSON.parse(saved.money_items)[0].price, JSON.parse(saved.money_items)[0].cost], [21000, 14000]);
  assert.equal(JSON.parse(db.event_plans[0].suppliers)[0].cost, undefined);
  call({ action: "upsert", token: gal, am: amOf(gal, "111111"), table: "leads", row: { ...ctx.readTable_("leads")[0], money_items: lead0.money_items ?? "", money_plan: lead0.money_plan ?? "" } });
});
ok("(ג) מצב מנהל: עלויות ושכר הפקה רק עם הקוד שוב (גם למנהל); קוד שגוי נספר בנעילה; כספת = הרשאה נפרדת", () => {
  const a = ctx.readTable_("members").find((m) => m.id === "arad");
  call({ action: "upsert", token: gal, table: "members", row: { ...ctx.publicMember_(a), can_prices: true, can_admin_mode: true, can_vault: false } });
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  // בלי האסימון: אין עלות, גם למנהל
  assert.equal(JSON.parse(call({ action: "load", token: gal }).db.event_plans[0].suppliers)[0].cost, undefined);
  // קוד שגוי: נדחה ונספר
  assert.match(call({ action: "admin_mode_unlock", token: arad, pin: "000000" }).error, /שגוי/);
  assert.equal(ctx.readTable_("members").find((m) => m.id === "arad").failed_attempts, 1);
  const am = amOf(arad, "333333");
  assert.ok(am);
  assert.equal(ctx.readTable_("members").find((m) => m.id === "arad").failed_attempts, 0);
  assert.equal(JSON.parse(call({ action: "load", token: arad, am }).db.event_plans[0].suppliers)[0].cost, 8000);
  assert.equal(JSON.parse(call({ action: "load", token: arad }).db.event_plans[0].suppliers)[0].cost, undefined);
  // אסימון של מישהו אחר / מזויף = כאילו אין
  assert.equal(JSON.parse(call({ action: "load", token: gal, am }).db.event_plans[0].suppliers)[0].cost, undefined);
  assert.equal(JSON.parse(call({ action: "load", token: arad, am: am.slice(0, -2) + "xx" }).db.event_plans[0].suppliers)[0].cost, undefined);
  // שכר הפקה: נשמר ונשלח רק במצב מנהל
  const L = ctx.readTable_("leads")[0];
  call({ action: "upsert", token: arad, table: "leads", row: { ...L, rever_pct: 12, fee_type: "pct", fee_value: 10, fee_vat: "incl" } });
  assert.ok(!ctx.readTable_("leads")[0].fee_type); // בלי מצב מנהל: לא נשמר
  call({ action: "upsert", token: arad, am, table: "leads", row: { ...L, rever_pct: 12, fee_type: "pct", fee_value: 10, fee_vat: "incl" } });
  assert.equal(ctx.readTable_("leads")[0].fee_type, "pct");
  assert.equal(call({ action: "load", token: arad }).db.leads[0].fee_type, undefined);
  assert.equal(call({ action: "load", token: arad, am }).db.leads[0].fee_value, 10);
  // שכר הפקה צפוי (ליד): אותן שלוש אפשרויות, גם הוא רק במצב מנהל
  const L2 = ctx.readTable_("leads")[0];
  call({ action: "upsert", token: arad, table: "leads", row: { ...L2, exp_fee_type: "fixed", exp_fee_value: 9000, exp_fee_vat: "excl" } });
  assert.ok(!ctx.readTable_("leads")[0].exp_fee_type);
  call({ action: "upsert", token: arad, am, table: "leads", row: { ...L2, exp_fee_type: "fixed", exp_fee_value: 9000, exp_fee_vat: "excl" } });
  assert.deepEqual(["exp_fee_type", "exp_fee_value", "exp_fee_vat"].map((k) => ctx.readTable_("leads")[0][k]), ["fixed", 9000, "excl"]);
  assert.ok(!JSON.stringify(call({ action: "load", token: arad }).db.leads).includes("exp_fee"));
  assert.equal(call({ action: "load", token: arad, am }).db.leads[0].exp_fee_value, 9000);
  // שמירה רגילה בלי מצב מנהל לא מוחקת את הבחירה
  call({ action: "upsert", token: arad, table: "leads", row: { ...call({ action: "load", token: arad }).db.leads[0], notes: "x" } });
  assert.equal(ctx.readTable_("leads")[0].exp_fee_value, 9000);
  // כספת: בלי הרשאת כספת אין הוצאות גם במצב מנהל; מנהל רק עם האסימון
  const gam = amOf(gal, "111111");
  assert.ok(call({ action: "upsert", token: gal, am: gam, table: "expenses", row: { id: "X1", date: "2026-11-01", amount: 900, category: "משרד", supplier: "" } }).ok);
  assert.match(call({ action: "upsert", token: gal, table: "expenses", row: { id: "X3", amount: 1 } }).error, /מצב מנהל/);
  assert.equal(call({ action: "load", token: arad, am }).db.expenses.length, 0);
  assert.match(call({ action: "upsert", token: arad, am, table: "expenses", row: { id: "X2", amount: 1 } }).error, /כספת/);
  assert.equal(call({ action: "load", token: gal }).db.expenses.length, 0);
  assert.equal(call({ action: "load", token: gal, am: gam }).db.expenses.length, 1);
  // עובד בלי מצב מנהל ובלי כספת: לא יכול לפתוח
  call({ action: "upsert", token: gal, table: "members", row: { ...ctx.publicMember_(a), can_prices: true, can_admin_mode: false, can_finance: false } });
  const arad2 = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  assert.match(call({ action: "admin_mode_unlock", token: arad2, pin: "333333" }).error, /אין הרשאה/);
  assert.equal(JSON.parse(call({ action: "load", token: arad2, am }).db.event_plans[0].suppliers)[0].cost, undefined); // אסימון ישן בלי ההרשאה
  assert.ok(call({ action: "remove", token: gal, am: gam, table: "expenses", id: "X1" }).ok);
  call({ action: "upsert", token: gal, table: "members", row: { ...ctx.publicMember_(a), can_prices: false, can_finance: false } });
});
ok("צ'קליסט: כל עובד שומר פרטים (תאריך יעד, הערה, סדר), נשמרים בעמודה משלהם ונטענים חזרה", () => {
  const meta = JSON.stringify({ order: ["venue"], items: { venue: { due: "2027-01-01", note: "הערה" } } });
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token; // עובד בלי הרשאות מיוחדות
  const res = call({ action: "upsert", token: arad, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], check_meta: meta } });
  assert.ok(res.ok, JSON.stringify(res));
  assert.equal(ctx.readTable_("event_plans")[0].check_meta, meta);
  assert.ok(sheets["אירועים"].rows[0].includes("פרטי צקליסט"));
  assert.equal(call({ action: "load", token: arad }).db.event_plans[0].check_meta, meta);
});
ok("שמירה במקביל: שני עובדים משנים שדות שונים מאותה גרסה, ושני השינויים נשמרים", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const basePlan = { ...ctx.readTable_("event_plans")[0], requests: "ישן", internal_notes: "ישן" };
  ctx.writeRow_("event_plans", basePlan);
  assert.ok(call({ action: "upsert", token: arad, table: "event_plans", row: { ...basePlan, requests: "בלי עשן" }, base: basePlan }).ok);
  assert.ok(call({ action: "upsert", token: gal, table: "event_plans", row: { ...basePlan, internal_notes: "לתאם דרך הכלה" }, base: basePlan }).ok);
  const p = ctx.readTable_("event_plans")[0];
  assert.equal(p.requests, "בלי עשן"); assert.equal(p.internal_notes, "לתאם דרך הכלה");
  const baseLead = { ...ctx.readTable_("leads")[0], venue: "ישן", guests: 100 };
  ctx.writeRow_("leads", baseLead);
  const seen = call({ action: "load", token: arad }).db.leads.find((l) => l.id === baseLead.id); // ארד בלי מחירים
  call({ action: "upsert", token: gal, table: "leads", row: { ...baseLead, venue: "אולם הגן" }, base: baseLead });
  call({ action: "upsert", token: arad, table: "leads", row: { ...seen, guests: 400 }, base: seen });
  const l = ctx.readTable_("leads").find((x) => x.id === baseLead.id);
  assert.equal(l.venue, "אולם הגן"); assert.equal(l.guests, 400); assert.equal(l.price, baseLead.price);
  // שורה חדשה עם בסיס: נשמרת במלואה
  call({ action: "upsert", token: gal, table: "calendar_items", row: { id: "C9", kind: "meeting", title: "פגישה", start: "2027-01-01T10:00" }, base: { id: "C9" } });
  assert.equal(ctx.readTable_("calendar_items").find((c) => c.id === "C9").title, "פגישה");
});
ok("עבודה במקביל על רשימות: שתי הוספות נשמרות; מחיקה + עריכת פריט אחר נשמרות; אותו שדה = האחרון + הודעה עם השם", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const J = JSON.stringify, P = () => ctx.readTable_("event_plans")[0];
  const tl = [{ id: "t1", time: "19:00", title: "קבלת פנים" }, { id: "t2", time: "20:00", title: "חופה" }];
  const base = { ...P(), timeline: J(tl), requests: "ישן" };
  ctx.writeRow_("event_plans", base);
  // שניהם מוסיפים שורה שונה מאותה גרסה
  const r1 = call({ action: "upsert", token: gal, table: "event_plans", row: { ...base, timeline: J([...tl, { id: "g", time: "21:00", title: "ריקודים" }]) }, base });
  const r2 = call({ action: "upsert", token: arad, table: "event_plans", row: { ...base, timeline: J([...tl, { id: "a", time: "23:00", title: "אפטר" }]) }, base });
  assert.ok(r1.ok && r2.ok && !r2.notice, J(r2));
  assert.deepEqual(JSON.parse(P().timeline).map((x) => x.id), ["t1", "t2", "g", "a"]);
  // אחד מוחק פריט, השני עורך פריט אחר: שניהם נשמרים, בלי הודעה
  const b2 = { ...P() }, cur = JSON.parse(b2.timeline);
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...b2, timeline: J(cur.filter((x) => x.id !== "t1")) }, base: b2 });
  const r3 = call({ action: "upsert", token: arad, table: "event_plans", row: { ...b2, timeline: J(cur.map((x) => (x.id === "t2" ? { ...x, time: "20:30" } : x))) }, base: b2 });
  assert.ok(r3.ok && !r3.notice, J(r3));
  assert.deepEqual(JSON.parse(P().timeline).map((x) => x.id + x.time), ["t220:30", "g21:00", "a23:00"]);
  // אותו שדה טקסט ממש: האחרון נשמר, והוא מקבל "גל עדכן את זה עכשיו"
  const b3 = { ...P() };
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...b3, requests: "בלי עשן" }, base: b3 });
  const r4 = call({ action: "upsert", token: arad, table: "event_plans", row: { ...b3, requests: "עשן רק בכניסה" }, base: b3 });
  assert.ok(r4.ok); assert.equal(P().requests, "עשן רק בכניסה");
  assert.match(r4.notice, /^גל עדכן את זה עכשיו/);
  assert.equal(P().updated_by, "ארד");
});
ok("יומן: קטגוריה ושעת סיום נשמרות; מזהה גוגל ומקור נקבעים בשרת (לא מהדפדפן); קטגוריות היומן בהגדרות רק למנהל", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  assert.ok(call({ action: "upsert", token: arad, table: "calendar_items", row: { id: "C7", kind: "meeting", title: "סיור", start: "2027-01-01T10:00:00.000Z", ends_at: "2027-01-01T11:30:00.000Z", cat: "k1", gcal_id: "g1" } }).ok);
  const c = ctx.readTable_("calendar_items").find((x) => x.id === "C7");
  assert.deepEqual([c.ends_at, c.cat, c.gcal_id || "", c.source], ["2027-01-01T11:30:00.000Z", "k1", "", "system"]);
  assert.ok(c.updated_at);
  const cats = JSON.stringify([{ id: "k1", label: "חזרות", color: "teal" }]);
  const st = ctx.readTable_("settings")[0];
  assert.match(call({ action: "upsert", token: arad, table: "settings", row: { ...st, calendar_cats: cats } }).error, /מנהלים/);
  assert.ok(call({ action: "upsert", token: gal, table: "settings", row: { ...st, calendar_cats: cats } }).ok);
  assert.equal(call({ action: "load", token: arad }).db.settings[0].calendar_cats, cats);
  for (const h of ["עד", "קטגוריה", "מזהה ביומן גוגל"]) assert.ok(sheets["יומן"].rows[0].includes(h));
});
ok("קטלוג ספקים: עובד תפעול מוסיף ורואה; לשונית משלו; הצעה לזוג נשמרת", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  assert.ok(call({ action: "upsert", token: arad, table: "suppliers", row: { id: "sp1", category: "photo", name: "סטודיו", instagram: "studio", phone: "050-1", active: true } }).ok);
  const s = call({ action: "load", token: arad }).db.suppliers.find((x) => x.id === "sp1");
  assert.deepEqual([s.name, s.phone, s.active], ["סטודיו", "050-1", true]);
  assert.ok(sheets["קטלוג ספקים"].rows[0].includes("טלפון (פנימי)"));
  assert.ok(call({ action: "upsert", token: arad, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], suggested_suppliers: '["sp1"]' } }).ok);
  assert.equal(ctx.readTable_("event_plans")[0].suggested_suppliers, '["sp1"]');
});
ok("חוזים גלויים ונערכים לכל הצוות (קטלוג + ספקי האירוע); עלות הספק נשארת למנהלים ונשמרת", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  assert.ok(call({ action: "upsert", token: gal, table: "suppliers", row: { id: "sp9", category: "dj", name: "די ג'יי", active: true, contract_url: "https://drive/c", contract_note: "10% הנחה", contract_until: "2027-12-31" } }).ok);
  const ops = call({ action: "load", token: arad }).db.suppliers.find((x) => x.id === "sp9");
  assert.deepEqual([ops.contract_url, ops.contract_note, ops.contract_until], ["https://drive/c", "10% הנחה", "2027-12-31"]);
  call({ action: "upsert", token: arad, table: "suppliers", row: { ...ops, contract_url: "https://drive/c2" } });
  assert.equal(ctx.readTable_("suppliers").find((x) => x.id === "sp9").contract_url, "https://drive/c2");
  const p0 = ctx.readTable_("event_plans")[0];
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...p0, suppliers: JSON.stringify([{ id: "s1", name: "די ג'יי", supplier_id: "sp9", cost: 8000, contract_url: "https://drive/e", contract_note: "מקדמה 30%" }]) } });
  const row = call({ action: "load", token: arad }).db.event_plans[0];
  const seen = JSON.parse(row.suppliers)[0];
  assert.equal("cost" in seen, false);
  assert.deepEqual([seen.contract_url, seen.contract_note], ["https://drive/e", "מקדמה 30%"]);
  call({ action: "upsert", token: arad, table: "event_plans", row: { ...row, suppliers: JSON.stringify([{ ...seen, confirmed: true, contract_url: "https://drive/e2", cost: 1 }]) } });
  const kept = JSON.parse(ctx.readTable_("event_plans")[0].suppliers)[0];
  assert.deepEqual([kept.confirmed, kept.cost, kept.contract_url, kept.contract_note], [true, 8000, "https://drive/e2", "מקדמה 30%"]);
  for (const h of ["חוזה (קישור)", "הערת חוזה", "חוזה בתוקף עד"]) assert.ok(sheets["קטלוג ספקים"].rows[0].includes(h));
});
ok("משימות צוות: כולם יוצרים ורואים; 'נוצר על ידי' נקבע בשרת; מוחקים רק את שלך (בלי הרשאת מחיקה)", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const aradId = "arad", galId = ctx.readTable_("members").find((m) => m.name === "גל").id;
  assert.ok(call({ action: "upsert", token: arad, table: "tasks", row: { id: "t1", title: "לאשר תאורה", assignee: galId, status: "weird", created_by: galId } }).ok);
  let t = ctx.readTable_("tasks").find((x) => x.id === "t1");
  assert.deepEqual([t.created_by, t.status, t.assignee], [aradId, "open", galId]);
  assert.ok(t.created_at);
  assert.equal(call({ action: "load", token: gal }).db.tasks.find((x) => x.id === "t1").title, "לאשר תאורה");
  call({ action: "upsert", token: gal, table: "tasks", row: { ...t, status: "done", created_by: galId } });
  t = ctx.readTable_("tasks").find((x) => x.id === "t1");
  assert.deepEqual([t.status, t.created_by], ["done", aradId]);
  call({ action: "upsert", token: gal, table: "tasks", row: { id: "t2", title: "של גל", status: "open" } });
  assert.match(call({ action: "remove", token: arad, table: "tasks", id: "t2" }).error, /אין הרשאה/);
  assert.ok(call({ action: "remove", token: arad, table: "tasks", id: "t1" }).ok);
  assert.ok(call({ action: "remove", token: gal, table: "tasks", id: "t2" }).ok);
  assert.equal(ctx.readTable_("tasks").length, 0);
  assert.ok(sheets["משימות צוות"].rows[0].includes("אחראי"));
});
ok("מסמכים: כולם מוסיפים; 'הועלה על ידי' נקבע בשרת; נתיב לא זז; מוחקים רק את שלך (בלי הרשאת מחיקה)", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const lead = ctx.readTable_("leads")[0].id;
  const aradPrices = !!ctx.readTable_("members").find((m) => m.id === "arad").can_prices;
  const c = call({ action: "upsert", token: arad, table: "files", row: { id: "F0", lead_id: lead, kind: "contract", name: "חוזה", path: "events/" + lead + "/c0.pdf" } });
  if (!aradPrices) assert.match(c.error, /הרשאת מחירים/); // חוזה / הצעה / קבלה: רק עם הרשאת מחירים
  assert.ok(call({ action: "upsert", token: arad, table: "files", row: { id: "F1", lead_id: lead, kind: "other", name: "חוזה", path: "events/" + lead + "/abc-file.pdf", uploaded_by: "x" } }).ok);
  let f = ctx.readTable_("files").find((x) => x.id === "F1");
  assert.equal(f.uploaded_by, "arad");
  call({ action: "upsert", token: arad, table: "files", row: { ...f, name: "חוזה חתום", path: "events/" + lead + "/other.pdf" } });
  f = ctx.readTable_("files").find((x) => x.id === "F1");
  assert.deepEqual([f.name, f.path], ["חוזה חתום", "events/" + lead + "/abc-file.pdf"]);
  assert.match(call({ action: "upsert", token: arad, table: "files", row: { id: "F2", kind: "other", name: "x", url: "https://x" } }).error, /אירוע או לספק/);
  assert.ok(call({ action: "upsert", token: gal, table: "files", row: { id: "F3", lead_id: lead, kind: "other", name: "של גל", url: "https://drive/x" } }).ok);
  assert.match(call({ action: "remove", token: arad, table: "files", id: "F3" }).error, /אין הרשאה/);
  assert.ok(call({ action: "remove", token: arad, table: "files", id: "F1" }).ok);
  assert.ok(call({ action: "remove", token: gal, table: "files", id: "F3" }).ok);
});
ok("שדות דיג'יי ישנים (שירים, רגעים, ציוד) לא נשמרים, ועמודות ישנות נמחקות מהגיליון", () => {
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], must_songs: "x", equipment: "{}" } });
  const r = ctx.readTable_("event_plans")[0];
  assert.equal(r.must_songs, undefined); assert.equal(r.equipment, undefined);
  if (EDGE) return; // ב-Supabase אין עמודות ישנות בגיליון: המיגרציה מוחקת אותן
  const sh = sheets["אירועים"]; const c = sh.getLastColumn() + 1;
  sh.set(1, c, "שירי חובה"); sh.set(1, c + 1, "ציוד");
  ctx.setup();
  const head = sh.rows[0];
  assert.ok(!head.includes("שירי חובה") && !head.includes("ציוד") && head.includes("לוז"));
});
ok("תצוגה מקדימה: רק לעובד מחובר; בלי מחירים+כספים אין תשלומים", () => {
  assert.equal(call({ action: "portal_preview", portal_token: TOK }).code, "auth");
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  call({ action: "upsert", token: gal, table: "members", row: { ...ctx.publicMember_(ctx.readTable_("members").find((m) => m.id === "arad")), can_prices: false, can_finance: false, can_portal: true } });
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], portal_sections: JSON.stringify({ ...OLD_ON, payments: true, payment_plan: true }) });
  const v = call({ action: "portal_preview", token: arad, portal_token: ctx.readTable_("event_plans")[0].portal_token }).view;
  assert.equal(v.payments, undefined); assert.equal(v.sections.payments, false);
  assert.ok(call({ action: "portal_preview", token: gal, portal_token: ctx.readTable_("event_plans")[0].portal_token }).view.payments);
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], portal_sections: JSON.stringify(OLD_ON) });
});
ok("עותק ישן של הדף לא מחזיר קוד שהוחלף ולא מדליק דף שכובה", () => {
  const old = ctx.readTable_("event_plans")[0];
  const V = old.portal_code_ver;
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...old, portal_code: "555555", portal_code_ver: V + 1 } }); // "קוד חדש"
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...old, notes: "עריכה מעותק ישן" } });
  let r = ctx.readTable_("event_plans")[0];
  assert.equal(r.portal_code, "555555"); assert.equal(r.portal_code_ver, V + 1); assert.equal(r.notes, "עריכה מעותק ישן");
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...r, portal_enabled: false } }); // שינוי בלי להעלות גרסה = נדחה
  assert.equal(ctx.readTable_("event_plans")[0].portal_enabled, true);
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...r, portal_enabled: false, portal_code_ver: V + 2 } });
  assert.equal(ctx.readTable_("event_plans")[0].portal_enabled, false);
  call({ action: "upsert", token: gal, table: "event_plans", row: { ...r, portal_enabled: true, portal_code_ver: V + 1 } }); // ישן מנסה להדליק
  assert.equal(ctx.readTable_("event_plans")[0].portal_enabled, false);
});
ok("מוזמנים: זוג לא רואה ולא כותב מוזמנים של אירוע אחר, ולא מזייף lead_id / added_by; המוזמנים לא בדף עצמו", () => {
  const base = ctx.readTable_("leads")[0];
  for (const [id, tok, code] of [["GA", "tok_gaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "131313"], ["GB", "tok_gbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "242424"]]) {
    ctx.writeRow_("leads", { ...base, id, name: "זוג " + id, status: "won" });
    ctx.writeRow_("event_plans", { id, portal_token: tok, portal_enabled: true, portal_code: code, portal_code_ver: 0, portal_sections: JSON.stringify(OLD_ON) });
  }
  const sA = call({ action: "portal_login", portal_token: "tok_gaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", code: "131313" }).session;
  const sB = call({ action: "portal_login", portal_token: "tok_gbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", code: "242424" }).session;
  assert.ok(sA && sB);
  const r = call({ action: "portal_guests_save", session: sA, upserts: [{ id: "ga1", name: "דוד בדיקה", count: 3, lead_id: "GB", added_by: "hacker", created_at: "1999" }, { id: "ga2", name: "רותי", phone: "050-0000001", side: "bride", rsvp: "yes" }] });
  assert.equal(r.count, 2);
  const mine = () => ctx.readTable_("guests");
  for (const g of mine()) { assert.equal(g.lead_id, "GA"); assert.equal(g.added_by, "couple"); assert.notEqual(g.created_at, "1999"); }
  assert.deepEqual(call({ action: "portal_guests", session: sA }).guests.map((g) => g.name).sort(), ["דוד בדיקה", "רותי"]);
  assert.equal(call({ action: "portal_guests", session: sB }).guests.length, 0);
  assert.match(call({ action: "portal_guests_save", session: sB, upserts: [{ id: "ga1", name: "נגנב" }] }).error, /לא נמצא/);
  assert.match(call({ action: "portal_guests_save", session: sB, deletes: ["ga1"] }).error, /לא נמצא/);
  assert.equal(mine().find((g) => g.id === "ga1").name, "דוד בדיקה");
  ctx.writeRow_("guests", { ...mine().find((g) => g.id === "ga2"), added_by: "ספיר" });
  // מוזמן שהצוות הוסיף: הזוג לא עורך ולא מוחק (גם לא בזיוף added_by); אותו ערך בדיוק (ייבוא חוזר) = לא נשמר, בלי שגיאה
  assert.match(call({ action: "portal_guests_save", session: sA, upserts: [{ id: "ga2", name: "רותי כהן", lead_id: "GB", added_by: "couple", rev: 2 }] }).error, /הוסיף הצוות/);
  assert.match(call({ action: "portal_guests_save", session: sA, deletes: ["ga2"] }).error, /הוסיף הצוות/);
  const same = mine().find((g) => g.id === "ga2");
  assert.ok(call({ action: "portal_guests_save", session: sA, upserts: [{ id: "ga2", name: same.name, phone: same.phone, side: same.side, rsvp: same.rsvp, rev: Number(same.rev) + 1 }] }).ok);
  const g2 = mine().find((g) => g.id === "ga2");
  assert.equal(g2.lead_id, "GA"); assert.equal(g2.added_by, "ספיר"); assert.equal(g2.name, "רותי"); assert.equal(g2.rev, same.rev);
  // קריאה: רק השדות של הזוג; שם העובד לא עובר (רק couple / staff)
  const read = call({ action: "portal_guests", session: sA }).guests;
  assert.ok(read.every((g) => Object.keys(g).every((k) => ["id", "name", "phone", "side", "group_name", "count", "rsvp", "table_no", "notes", "added_by", "rev"].includes(k))));
  assert.equal(read.find((g) => g.id === "ga2").added_by, "staff");
  for (const s of ["ספיר", "lead_id", "created_at"]) assert.ok(!JSON.stringify(read).includes(s), "דלף לזוג: " + s);
  assert.equal(call({ action: "portal_guests", session: sA.slice(0, -2) + "xx" }).code, "auth");
  assert.equal(call({ action: "portal_guests", session: gal }).code, "auth");
  const flat = JSON.stringify(call({ action: "portal_view", session: sA }).view);
  assert.ok(!flat.includes("דוד בדיקה") && !flat.includes("050-0000001"));
  assert.ok(call({ action: "portal_view", session: sA }).view.sections.guests);
});
ok("מוזמנים: 1501 נדחים (בבת אחת ובהצטברות), שורה בלי שם נדחית, חלק כבוי חוסם", () => {
  const sB = call({ action: "portal_login", portal_token: "tok_gbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", code: "242424" }).session;
  const many = (n, p = "b") => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, name: `אורח ${i}` }));
  assert.match(call({ action: "portal_guests_save", session: sB, upserts: many(1501) }).error, /1500/);
  assert.equal(ctx.readTable_("guests").filter((g) => g.lead_id === "GB").length, 0);
  assert.equal(call({ action: "portal_guests_save", session: sB, upserts: many(1500) }).count, 1500);
  assert.match(call({ action: "portal_guests_save", session: sB, upserts: [{ id: "extra", name: "עוד" }] }).error, /1500/);
  assert.match(call({ action: "portal_guests_save", session: sB, upserts: [{ id: "b1", name: "  " }] }).error, /חסר שם/);
  for (const g of ctx.readTable_("guests").filter((g) => g.lead_id === "GB")) ctx.deleteRow_("guests", g.id);
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans").find((p) => p.id === "GB"), portal_sections: JSON.stringify({ ...OLD_ON, guests: false }) });
  assert.match(call({ action: "portal_guests", session: sB }).error, /לא פתוחה/);
  assert.match(call({ action: "portal_guests_save", session: sB, upserts: [{ id: "x1", name: "x" }] }).error, /לא פתוחה/);
});
ok("מוזמנים בצוות: כל עובד רואה, מוסיף, עורך ומוחק; added_by = העובד; lead_id לא זז", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const aradName = ctx.readTable_("members").find((m) => m.id === "arad").name;
  assert.ok(call({ action: "load", token: arad }).db.guests.some((g) => g.id === "ga1"));
  call({ action: "upsert", token: arad, table: "guests", row: { id: "st1", lead_id: "GA", name: "אורח מהצוות", added_by: "couple", count: 99 } });
  const st = () => ctx.readTable_("guests").find((g) => g.id === "st1");
  assert.equal(st().added_by, aradName); assert.equal(st().count, 30);
  call({ action: "upsert", token: liel, table: "guests", row: { ...st(), lead_id: "GB", rsvp: "yes", added_by: "x", rev: 2 } });
  assert.equal(st().lead_id, "GA"); assert.equal(st().rsvp, "yes"); assert.equal(st().added_by, aradName);
  // מוזמן שהצוות הוסיף: הזוג לא עורך
  const sA2 = call({ action: "portal_login", portal_token: "tok_gaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", code: "131313" }).session;
  assert.match(call({ action: "portal_guests_save", session: sA2, upserts: [{ id: "st1", name: "שם מהזוג", rev: Number(st().rev) + 1 }] }).error, /הוסיף הצוות/);
  // עריכה בו-זמנית של מוזמן שהזוג הוסיף: שניהם פותחים באותה גרסה. הזוג שומר ראשון; הצוות לא דורס, ואחרי טעינה מחדש עובר
  const cg = () => ctx.readTable_("guests").find((g) => g.id === "ga1");
  const seen = cg(), v = Number(seen.rev) || 0;
  assert.equal(call({ action: "portal_guests_save", session: sA2, upserts: [{ id: "ga1", name: "שם מהזוג", rev: v + 1 }] }).ok, true);
  const c = call({ action: "upsert", token: liel, table: "guests", row: { ...seen, name: "שם מהצוות", rev: v + 1 } });
  assert.equal(c.code, "conflict"); assert.match(c.error, /עודכן בינתיים/);
  assert.equal(cg().name, "שם מהזוג");
  call({ action: "upsert", token: liel, table: "guests", row: { ...cg(), rsvp: "no", rev: v + 2 } });
  assert.equal(cg().rsvp, "no"); assert.equal(cg().name, "שם מהזוג");
  assert.equal(call({ action: "portal_guests_save", session: sA2, upserts: [{ id: "ga1", name: "ישן", rev: v + 2 }] }).code, "conflict");
  assert.match(call({ action: "upsert", token: arad, table: "guests", row: { id: "st2", lead_id: "NOPE", name: "x" } }).error, /לא נמצא/);
  assert.match(call({ action: "upsert", token: arad, table: "guests", row: { id: "st2", lead_id: "GA", name: "" } }).error, /חסר שם/);
  assert.equal(call({ action: "remove", token: arad, table: "guests", id: "st1" }).ok, true); // בלי הרשאת מחיקה
  assert.equal(st(), undefined);
  for (const id of ["GA", "GB"]) { ctx.deleteRow_("event_plans", id); ctx.deleteRow_("leads", id); }
});
ok("ארכיון ומחיקה: ארכיון/שחזור = הרשאת מחיקה; מחיקה סופית = רק מנהל ורק מהארכיון", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "deleter", name: "מוחק", role: "team", can_delete: true, active: true } });
  call({ action: "set_pin", token: gal, staff_id: "deleter", pin: "555555" });
  const d = call({ action: "login", staff_id: "deleter", pin: "555555" }).token;
  ctx.writeRow_("leads", { ...ctx.readTable_("leads")[0], id: "LD", name: "למחיקה" });
  ctx.writeRow_("event_plans", { id: "LD" });
  assert.match(call({ action: "remove", token: d, table: "leads", id: "LD" }).error, /אין הרשאה/);
  assert.match(call({ action: "remove", token: d, table: "event_plans", id: "LD" }).error, /אין הרשאה/);
  assert.ok(ctx.readTable_("leads").some((l) => l.id === "LD"));
  call({ action: "upsert", token: gal, table: "members", row: { id: "deleter", name: "מוחק", role: "team", can_delete: true, can_finance: true, active: true } });
  const d2 = call({ action: "login", staff_id: "deleter", pin: "555555" }).token;
  assert.match(call({ action: "remove", token: d2, table: "leads", id: "LD" }).error, /אין הרשאה/); // גם עם כספים: רק מנהל
  assert.ok(call({ action: "remove", token: gal, table: "event_plans", id: "LD" }).ok);
  // ארכיון: מי שיש לו הרשאת מחיקה מעביר לארכיון ומשחזר; עובד בלי הרשאה לא
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token; // צוות בלי הרשאת מחיקה
  const lead = () => ctx.readTable_("leads").find((l) => l.id === "LD");
  assert.match(call({ action: "upsert", token: arad, table: "leads", row: { ...lead(), archived_at: "2027-01-01T00:00:00.000Z" }, base: lead() }).error, /ארכיון/);
  assert.ok(!lead().archived_at);
  assert.match(call({ action: "remove", token: gal, table: "leads", id: "LD" }).error, /אין הרשאה/); // מנהל: מחיקה סופית רק מהארכיון
  assert.ok(call({ action: "upsert", token: d2, table: "leads", row: { ...lead(), archived_at: "2027-01-01T00:00:00.000Z" }, base: lead() }).ok);
  assert.ok(lead().archived_at);
  // עובד בלי הרשאת מחיקה עורך שדה אחר בליד שבארכיון: הארכיון נשאר
  assert.ok(call({ action: "upsert", token: arad, table: "leads", row: { ...lead(), notes: "x" }, base: lead() }).ok);
  assert.ok(lead().archived_at);
  assert.ok(call({ action: "upsert", token: d2, table: "leads", row: { ...lead(), archived_at: "" }, base: lead() }).ok); // שחזור
  assert.ok(!lead().archived_at);
  assert.ok(call({ action: "upsert", token: d2, table: "leads", row: { ...lead(), archived_at: "2027-01-02T00:00:00.000Z" }, base: lead() }).ok);
  assert.match(call({ action: "remove", token: d2, table: "leads", id: "LD" }).error, /אין הרשאה/); // גם מהארכיון: רק מנהל
  assert.ok(call({ action: "remove", token: gal, table: "leads", id: "LD" }).ok);
  call({ action: "upsert", token: gal, table: "members", row: { id: "deleter", name: "מוחק", role: "team", active: false } });
});
ok("זכור את המכשיר: אסימון ל-14 יום רק כשביקשו (אחרת 12 שעות); מתחדש באותו אורך; פג / קוד הוחלף / עובד הושבת = נדרשת כניסה; ברשימת הכניסה שם בלבד", () => {
  const dec = (t) => JSON.parse(Buffer.from(t.split(".")[0], "base64url").toString());
  const day = 864e5, now = Date.now();
  const short = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const long = call({ action: "login", staff_id: "arad", pin: "333333", remember: true }).token;
  assert.ok(Math.abs(dec(short).exp - now - 12 * 3600000) < 60000 && !dec(short).r, "בלי זכור: 12 שעות");
  assert.ok(Math.abs(dec(long).exp - now - 14 * day) < 60000 && dec(long).r === 1, "עם זכור: 14 יום");
  assert.ok(call({ action: "load", token: long }).db);
  // אסימון שפג (חתום כמו שצריך) = נדרשת כניסה
  const forge = (o) => { const p = Buffer.from(JSON.stringify(o)).toString("base64url"); return p + "." + ctx.sign_("staff:" + p); };
  const aradId = dec(long).sid;
  assert.equal(call({ action: "load", token: forge({ typ: "staff", sid: aradId, v: 0, r: 1, exp: now - 1000 }) }).code, "auth");
  // אסימון "זכור" שעבר חצי מהזמן: הטעינה מחזירה אסימון חדש, שוב ל-30 יום
  const old = forge({ typ: "staff", sid: aradId, v: dec(long).v, tv: dec(long).tv, r: 1, exp: now + 5 * day });
  const renew = call({ action: "load", token: old }).renew;
  assert.ok(renew && dec(renew).r === 1 && dec(renew).exp - now > 13 * day, "התחדשות שומרת על 14 יום");
  assert.equal(call({ action: "load", token: long }).renew, undefined); // אסימון טרי לא מתחדש
  // עובד שהושבת: גם אסימון של 30 יום לא עובד
  const m = ctx.readTable_("members").find((x) => x.id === aradId);
  call({ action: "upsert", token: gal, table: "members", row: { ...m, active: false } });
  assert.equal(call({ action: "load", token: long }).code, "auth");
  call({ action: "upsert", token: gal, table: "members", row: { ...m, active: true } });
  // רשימת "מי נכנס?" (בלי כניסה): רק ידית ושם. בלי תפקיד, בלי "יש קוד", בלי מזהה אמיתי; לפי השם (לא מנהלים קודם)
  const st = call({ action: "staff" }).staff;
  assert.ok(st.length && st.every((x) => Object.keys(x).sort().join() === "id,name"), JSON.stringify(st[0]));
  assert.ok(st.every((x) => /^h[\w-]{20}$/.test(x.id) && !ctx.readTable_("members").some((m) => m.id === x.id)));
  assert.deepEqual(st.map((x) => x.name), [...st.map((x) => x.name)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
});
ok("קוד לעצמי דורש את הקוד הנוכחי; החלפת קוד מנתקת אסימונים ישנים (גם כשמנהל מאפס לעובד)", () => {
  const l1 = call({ action: "login", staff_id: "liel", pin: "222222" }).token;
  assert.match(call({ action: "set_pin", token: l1, staff_id: "liel", pin: "777777" }).error, /הנוכחי שגוי/);
  assert.match(call({ action: "set_pin", token: l1, staff_id: "liel", pin: "777777", old_pin: "123456" }).error, /הנוכחי שגוי/);
  const r = call({ action: "set_pin", token: l1, staff_id: "liel", pin: "777777", old_pin: "222222" });
  assert.ok(r.ok && r.token);
  // קוד לעצמי ממכשיר "זכור": האסימון החדש נשאר ל-30 יום; אסימון של 30 יום ממכשיר אחר נותק
  const longOther = call({ action: "login", staff_id: "liel", pin: "777777", remember: true }).token;
  const r2 = call({ action: "set_pin", token: longOther, staff_id: "liel", pin: "777777", old_pin: "777777" });
  assert.equal(JSON.parse(Buffer.from(r2.token.split(".")[0], "base64url").toString()).r, 1);
  assert.equal(call({ action: "load", token: longOther }).code, "auth");
  assert.equal(call({ action: "load", token: l1 }).code, "auth"); // הישן נותק
  assert.equal(call({ action: "load", token: r.token }).code, "auth"); // (הוחלף שוב למעלה)
  r.token = r2.token;
  assert.ok(call({ action: "load", token: r.token }).db); // החדש עובד
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  assert.ok(call({ action: "set_pin", token: r.token, staff_id: "arad", pin: "333333" }).ok); // מנהל מאפס (בלי קוד ישן)
  assert.equal(call({ action: "load", token: arad }).code, "auth");
  assert.ok(call({ action: "set_pin", token: r.token, staff_id: "liel", pin: "222222", old_pin: "777777" }).ok);
});
ok("טקסטים ערוכים: רק מנהל שומר, השרת מנקה (בלי HTML, עד 120), והזוג מקבל רק client.*", () => {
  const st = ctx.readTable_("settings")[0];
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  assert.match(call({ action: "upsert", token: arad, table: "settings", row: { ...st, labels: JSON.stringify({ "nav.leads": "x" }) } }).error, /מנהלים/);
  assert.ok(call({ action: "upsert", token: gal, table: "settings", row: { ...st, labels: JSON.stringify({ "nav.leads": "<b>פניות</b>", "client.status": "מה המצב", "x y": "z" }) } }).ok);
  const saved = JSON.parse(ctx.readTable_("settings")[0].labels);
  assert.deepEqual(saved, { "nav.leads": "bפניות/b", "client.status": "מה המצב" });
  const v = ctx.clientView_(ctx.readTable_("leads")[0], ctx.readTable_("event_plans")[0], [], [], ctx.readTable_("settings"), [], []);
  assert.deepEqual(JSON.parse(JSON.stringify(v.labels)), { "client.status": "מה המצב" });
  call({ action: "upsert", token: gal, table: "settings", row: { ...ctx.readTable_("settings")[0], labels: "" } });
});
ok("תוכנית שחושפת שורה מוסתרת: לזוג רק שמות ותאריכים (pending), בשני ה-runtimes", () => {
  const lead = { ...ctx.readTable_("leads")[0], money_items: JSON.stringify([{ id: "a", service: "אולם", price: 20000, show_client: true }, { id: "h", service: "עמלה", price: 2000, show_client: false }]), money_plan: JSON.stringify([{ id: "p", name: "הכל", amount: 22000, due: "2027-01-01", paid: { date: "2026-12-01", amount: 22000 } }]) };
  const v = JSON.parse(JSON.stringify(ctx.clientView_(lead, { id: lead.id, portal_enabled: true, portal_sections: JSON.stringify({ ...OLD_ON, payments: true, payment_plan: true }) }, [], [], ctx.readTable_("settings"), [], [])));
  assert.equal(v.payments.pending, true);
  assert.deepEqual(v.payments.plan, [{ name: "הכל", due: "2027-01-01", paid: true }]); // "שולם" כ-true/false בלבד (UX 15.12), בלי סכום
  assert.equal(v.payments.paid, undefined); assert.equal(v.payments.balance, undefined);
  for (const leak of ["22000", "2000,", "עמלה"]) assert.ok(!JSON.stringify(v).includes(leak), leak);
});
ok("טבלת הכספים לזוג: מקדמה / נותר / מועד / שיטה רק בשורה שסומן לה 'ללקוח: תשלום', זהה ל-portal.ts; עלות אף פעם", async () => {
  const items = [{ id: "a", service: "אולם", supplier: "גן", price: 20000, deposit: 6000, due: "2027-01-01", method: "transfer", show_pay: true, cost: 15000, show_client: true }, { id: "b", service: "צילום", price: 8000, deposit: 2000, due: "2027-02-01", method: "bit", cost: 5000, show_client: true }];
  const lead = { ...ctx.readTable_("leads")[0], money_items: JSON.stringify(items), money_plan: "" };
  const plan = { id: lead.id, portal_enabled: true, portal_sections: JSON.stringify({ ...OLD_ON, payments: true, payment_plan: true }) };
  const v = JSON.parse(JSON.stringify(ctx.clientView_(lead, plan, [], [], ctx.readTable_("settings"), [], [])));
  assert.deepEqual(v.payments.items, [{ service: "אולם", supplier: "גן", price: 20000, deposit: 6000, remaining: 14000, due: "2027-01-01", method: "transfer" }, { service: "צילום", price: 8000 }]);
  if (process.env.REVER_RUNTIME === "edge") { // רץ עם tsx: אותה תוצאה מ-portal.ts
    const { clientView } = await import("../src/lib/portal.ts");
    const t = clientView({ lead, plan, db: { payments: [], docs: [], settings: ctx.readTable_("settings"), members: [] } });
    assert.deepEqual(JSON.parse(JSON.stringify(t.payments.items)), v.payments.items);
  }
  assert.ok(!JSON.stringify(v).includes("15000") && !JSON.stringify(v).includes("5000,"));
});
ok("לפני הניסיון: מחיקת מוזמן לפי הרשאה; מי מלווה = המטפל או שם העסק; ליד לא רלוונטי = 'הדף אינו פעיל'", () => {
  const arad = call({ action: "login", staff_id: "arad", pin: "333333" }).token; // בלי הרשאת מחיקה
  const L = ctx.readTable_("leads")[0];
  ctx.writeRow_("guests", { id: "gc1", lead_id: L.id, name: "של הזוג", count: 1, rsvp: "pending", added_by: "couple", rev: 1 });
  assert.match(call({ action: "remove", token: arad, table: "guests", id: "gc1" }).error, /אין הרשאה/);
  assert.match(call({ action: "guests_save", token: arad, lead_id: L.id, upserts: [], deletes: ["gc1"] }).error, /אין הרשאה/);
  assert.ok(call({ action: "upsert", token: arad, table: "guests", row: { id: "ga9", lead_id: L.id, name: "של ארד" } }).ok);
  assert.ok(call({ action: "remove", token: arad, table: "guests", id: "ga9" }).ok); // מה שהוסיף: מותר
  assert.ok(call({ action: "remove", token: gal, table: "guests", id: "gc1" }).ok); // מנהל
  // מי מלווה: בלי מטפל = שם העסק, לא שם של עובד
  const v = ctx.clientView_({ ...L, assigned_to: "" }, { id: L.id, portal_enabled: true }, [], [], [{ id: "main", business_name: "רבר הפקות", owner_name: "גל" }], ctx.readTable_("members").map(ctx.publicMember_), []);
  assert.equal(v.contact.name, "רבר הפקות");
  // ליד שסומן לא רלוונטי: הקישור והקוד נכונים, אבל "הדף אינו פעיל"
  const P = ctx.readTable_("event_plans")[0];
  ctx.writeRow_("event_plans", { ...P, portal_token: "tok_inactiveinactiveinactive123", portal_enabled: true, portal_code: "445566", portal_code_ver: 0, portal_fails: 0, portal_locked_until: "" });
  const s = call({ action: "portal_login", portal_token: "tok_inactiveinactiveinactive123", code: "445566" }).session;
  assert.ok(s);
  ctx.writeRow_("leads", { ...ctx.readTable_("leads")[0], status: "lost" });
  const r = call({ action: "portal_view", session: s });
  assert.equal(r.code, "inactive"); assert.match(r.error, /הדף אינו פעיל כרגע/);
  assert.equal(call({ action: "portal_login", portal_token: "tok_inactiveinactiveinactive123", code: "445566" }).code, "inactive");
  ctx.writeRow_("leads", { ...ctx.readTable_("leads")[0], status: "won" });
  assert.ok(call({ action: "portal_view", session: s }).view); // חזרה ל"נסגר": הדף חוזר לעבוד
  // ליד בארכיון: "הדף אינו פעיל" (גם לסשן פתוח וגם בכניסה); שחזור = חוזר לעבוד
  ctx.writeRow_("leads", { ...ctx.readTable_("leads")[0], archived_at: "2027-01-01T00:00:00.000Z" });
  assert.equal(call({ action: "portal_view", session: s }).code, "inactive");
  assert.equal(call({ action: "portal_login", portal_token: "tok_inactiveinactiveinactive123", code: "445566" }).code, "inactive");
  ctx.writeRow_("leads", { ...ctx.readTable_("leads")[0], archived_at: "" });
  assert.ok(call({ action: "portal_view", session: s }).view);
  ctx.writeRow_("event_plans", P);
});
ok("מגבלות אורך: הערות / בקשות עד 5,000 תווים", () => {
  const L = ctx.readTable_("leads")[0];
  assert.match(call({ action: "upsert", token: gal, table: "leads", row: { ...L, notes: "x".repeat(5001) } }).error, /ארוך מדי/);
  assert.ok(call({ action: "upsert", token: gal, table: "leads", row: { ...ctx.readTable_("leads")[0], notes: "x".repeat(5000) } }).ok);
  assert.match(call({ action: "upsert", token: gal, table: "event_plans", row: { ...ctx.readTable_("event_plans")[0], requests: "y".repeat(5001) } }).error, /ארוך מדי/);
});
ok("ללקוח אין שום פעולת כתיבה מלבד המשימות", () => {
  for (const action of ["upsert", "remove", "set_pin", "load", "tasks_save"]) {
    assert.equal(call({ action, portal_token: TOK, table: "leads", row: { id: "x" } }).code, "auth");
    assert.equal(call({ action, token: session, table: "leads", row: { id: "x" } }).code, "auth");
  }
});
if (!EDGE) ok("סשן מתארך בזמן שימוש: אחרי חצי מהזמן, load מחזיר אסימון חדש; בתחילת הסשן לא", () => {
  const fresh = call({ action: "login", staff_id: "liel", pin: "222222" }).token;
  assert.equal(call({ action: "load", token: fresh }).renew, undefined);
  const H = ctx.SESSION_HOURS;
  ctx.SESSION_HOURS = 1; const old = ctx.makeToken_("liel", ctx.readTable_("members").find((m) => m.id === "liel").pin_ver); ctx.SESSION_HOURS = H; // אסימון שנשארה לו שעה
  const r = call({ action: "load", token: old });
  assert.ok(r.db && r.renew && r.renew !== old);
  assert.ok(call({ action: "load", token: r.renew }).db);
});
if (!EDGE) ok("מסלול הזוג: קישור לא קיים לא תופס את המנעול; שגיאה פנימית חוזרת בעברית; מגבלת קצב; צפייה לא כותבת בכל רענון", () => {
  const T2 = "tok_live_aaaaaaaaaaaaaaaaaaaaaaaaaa";
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], portal_token: T2, portal_enabled: true, portal_code: "482913", portal_fails: 0, portal_locked_until: "" });
  ctx.writeRow_("leads", { ...ctx.readTable_("leads").find((l) => l.id === ctx.readTable_("event_plans")[0].id), status: "won" });
  const realLock = ctx.LockService;
  ctx.LockService = { getScriptLock: () => ({ waitLock() { throw new Error("Lock timeout"); }, releaseLock() {} }) };
  const bad = call({ action: "portal_login", portal_token: "tok_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", code: "482913" });
  assert.match(bad.error, /הקישור לא פעיל/); // לא נגע במנעול
  const busy = call({ action: "portal_login", portal_token: T2, code: "000000" });
  assert.equal(busy.error, "משהו השתבש. נסו שוב בעוד רגע"); // בלי "Lock timeout" באנגלית
  ctx.LockService = realLock;
  // צפייה: פעם ראשונה נרשמת, רענון אחרי דקה לא כותב
  const s = call({ action: "portal_login", portal_token: T2, code: "482913" }).session;
  const p0 = ctx.readTable_("event_plans")[0];
  ctx.writeRow_("event_plans", { ...p0, portal_seen_at: new Date(Date.now() - 60e3).toISOString() });
  const before = ctx.readTable_("event_plans")[0].portal_seen_at;
  assert.ok(call({ action: "portal_view", session: s }).view);
  assert.equal(ctx.readTable_("event_plans")[0].portal_seen_at, before);
  ctx.writeRow_("event_plans", { ...ctx.readTable_("event_plans")[0], portal_seen_at: new Date(Date.now() - 11 * 60e3).toISOString() });
  call({ action: "portal_view", session: s });
  assert.notEqual(ctx.readTable_("event_plans")[0].portal_seen_at, before);
  // מגבלת קצב: יותר מ-60 ניסיונות כניסה בדקה (לכל הזוגות יחד) נחסמים
  const cache = {};
  ctx.CacheService = { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => (cache[k] = v) }) };
  for (let i = 0; i < 60; i++) call({ action: "portal_login", portal_token: "tok_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyy", code: "111111" });
  assert.match(call({ action: "portal_login", portal_token: T2, code: "111111" }).error, /יותר מדי בקשות/);
  assert.ok(call({ action: "portal_view", session: s }).view); // צפייה נספרת בנפרד
  delete ctx.CacheService;
});
ok("אולי כפול: רק השרת קובע את הסימון; 'לאחד' עם הרשאת מחיקה (אנשי קשר, הערות, היסטוריה עוברים); 'חתונות שונות' נשמר לתמיד", () => {
  const L = (id, x) => ({ id, phone: "", event_type: "חתונה", source: "שאלון", status: "new", created_at: "2026-01-0" + id.slice(-1) + "T10:00:00.000Z", row_rev: 1, ...x });
  ctx.writeRow_("leads", L("D1", { name: "שירה ועידו", phone: "050-1111111", notes: "מהשאלון", regions: JSON.stringify(["צפון"]), dup_suspect: JSON.stringify([{ id: "D2", reason: "שם דומה" }]) }));
  ctx.writeRow_("leads", L("D2", { name: "שירה כהן", phone: "050-2222222", notes: "מפייסבוק", regions: JSON.stringify(["ירושלים"]), event_date: "2027-06-01", dup_suspect: JSON.stringify([{ id: "D1", reason: "שם דומה" }, { id: "D3", reason: "x" }]) }));
  ctx.writeRow_("leads", L("D3", { name: "שירה ונדב", dup_suspect: JSON.stringify([{ id: "D2", reason: "x" }]) }));
  ctx.writeRow_("leads", L("D4", { name: "דנה", phone: "050-4444444", dup_suspect: JSON.stringify([{ id: "D5", reason: "אותו טלפון, שם אחר" }]) }));
  ctx.writeRow_("leads", L("D5", { name: "משפחה אחרת", phone: "050-4444444", dup_suspect: JSON.stringify([{ id: "D4", reason: "אותו טלפון, שם אחר" }]) }));
  ctx.writeRow_("activities", { id: "act-d2", lead_id: "D2", kind: "note", text: "שיחה ראשונה", at: "2026-01-02T10:00:00.000Z" });
  call({ action: "upsert", token: gal, table: "members", row: { id: "noa", name: "נועה", role: "team", active: true } });
  call({ action: "set_pin", token: gal, staff_id: "noa", pin: "515151" });
  const sapirT = call({ action: "login", staff_id: "noa", pin: "515151" }).token; // עובדת בלי הרשאת מחיקה
  // שמירה רגילה לא מוחקת / מוסיפה סימון
  const d1 = call({ action: "load", token: gal }).db.leads.find((l) => l.id === "D1");
  const up = call({ action: "upsert", token: sapirT, table: "leads", row: { ...d1, dup_suspect: "", dup_ok: JSON.stringify(["D9"]), notes: "מהשאלון!" }, base: d1 });
  assert.ok(up.ok, JSON.stringify(up));
  let r1 = ctx.readTable_("leads").find((l) => l.id === "D1");
  assert.deepEqual([JSON.parse(r1.dup_suspect).map((d) => d.id), r1.dup_ok ?? "", r1.notes], [["D2"], "", "מהשאלון!"]);
  // לאחד: בלי הרשאת מחיקה = לא
  assert.match(call({ action: "lead_merge", token: sapirT, keep: "D1", other: "D2", role: "הכלה" }).error, /הרשאת מחיקה/);
  assert.ok(call({ action: "lead_merge", token: gal, keep: "D1", other: "D2", role: "הכלה" }).ok);
  const leads = ctx.readTable_("leads");
  const d2 = leads.find((l) => l.id === "D2"); // לא נמחק: בסל המחזור, כמו שהיה, עם "אוחד לתוך"
  assert.ok(d2 && d2.deleted_at && d2.merged_into === "D1" && d2.notes === "מפייסבוק");
  assert.ok(!call({ action: "load", token: gal }).db.leads.some((l) => l.id === "D2"));
  r1 = leads.find((l) => l.id === "D1");
  const contacts = JSON.parse(r1.contacts);
  assert.deepEqual(contacts.map((c) => [c.name, c.phone, c.role]), [["שירה כהן", "050-2222222", "הכלה"]]);
  assert.equal(r1.notes, "מהשאלון!\n---\nמפייסבוק");
  assert.deepEqual(JSON.parse(r1.regions), ["צפון", "ירושלים"]);
  assert.equal(r1.event_date, "2027-06-01");
  assert.equal(r1.created_at, "2026-01-01T10:00:00.000Z");
  assert.deepEqual(JSON.parse(r1.dup_suspect).map((d) => d.id), ["D3"]);
  assert.deepEqual(JSON.parse(r1.dup_ok), ["=D2"]); // ייבוא חוזר: D2 = הכרטיס הזה
  assert.deepEqual(JSON.parse(leads.find((l) => l.id === "D3").dup_suspect).map((d) => d.id), ["D1"]); // מצביע לכרטיס שנשאר
  const acts = ctx.readTable_("activities");
  assert.equal(acts.find((a) => a.id === "act-d2").lead_id, "D1");
  assert.ok(acts.some((a) => a.lead_id === "D1" && /אוחד עם ליד כפול.*שירה כהן 050-2222222 \(הכלה\)/.test(a.text)));
  // אותו טלפון, שם אחר (אמא של הכלה כותבת מהמספר שלה): נכנסת לאנשי הקשר עם התפקיד; כפילות מדויקת (אותו טלפון ואותו שם) לא
  ctx.writeRow_("leads", L("D6", { name: "בדיקה כפול אלף", phone: "050-0000201", contacts: JSON.stringify([{ id: "c0", name: "בדיקה כפול אלף", phone: "050-0000201" }]) }));
  ctx.writeRow_("leads", L("D7", { name: "בדיקה משפחה אחרת", phone: "050-0000201", contacts: JSON.stringify([{ id: "c9", name: "בדיקה כפול  אלף", phone: "0500000201" }]) }));
  assert.ok(call({ action: "lead_merge", token: gal, keep: "D6", other: "D7", role: "אמא של הכלה" }).ok);
  const c6 = JSON.parse(ctx.readTable_("leads").find((l) => l.id === "D6").contacts);
  assert.deepEqual(c6.map((c) => [c.name, c.phone, c.role ?? ""]), [["בדיקה משפחה אחרת", "050-0000201", "אמא של הכלה"]]); // הכפילויות של הכרטיס עצמו (גם עם רווח כפול / פורמט טלפון אחר) לא נשמרות
  // חתונות שונות: כל עובד; שני הצדדים; נשמר ב-dup_ok
  assert.ok(call({ action: "lead_dup_dismiss", token: sapirT, a: "D4", b: "D5" }).ok);
  for (const [x, y] of [["D4", "D5"], ["D5", "D4"]]) {
    const l = ctx.readTable_("leads").find((q) => q.id === x);
    assert.deepEqual([l.dup_suspect ?? "", JSON.parse(l.dup_ok)], ["", [y]]);
  }
  // שני לידים עם כרטיס אירוע: לא מאחדים; כרטיס אירוע רק לשני: מאחדים לתוכו
  ctx.writeRow_("event_plans", { id: "D3" });
  assert.match(call({ action: "lead_merge", token: gal, keep: "D1", other: "D3" }).error, /מאחדים לתוך/);
  ctx.writeRow_("event_plans", { id: "D1" });
  assert.match(call({ action: "lead_merge", token: gal, keep: "D1", other: "D3" }).error, /לשני הלידים/);
  assert.match(call({ action: "lead_merge", token: gal, keep: "D1", other: "D1" }).error, /לא נמצא/);
});
ok("היסטוריה: הוספה בלבד; מי ומתי קובע השרת; סוג מרשימה; שליחה חוזרת זהה = בסדר; עריכה ומחיקה רק למנהל", () => {
  const lead = ctx.readTable_("leads")[0].id;
  const noa = call({ action: "login", staff_id: "noa", pin: "515151" }).token;
  const noaId = "noa";
  const row = { id: "act-h1", lead_id: lead, kind: "call", text: "שיחה", at: "2020-01-01T00:00:00.000Z", by: "someone-else" };
  assert.ok(call({ action: "upsert", token: noa, table: "activities", row }).ok);
  const a = ctx.readTable_("activities").find((x) => x.id === "act-h1");
  assert.equal(a.by, noaId); // לא "someone-else"
  assert.notEqual(a.at, "2020-01-01T00:00:00.000Z");
  assert.ok(call({ action: "upsert", token: noa, table: "activities", row }).ok); // אותה שורה שוב (התור): בסדר
  assert.match(call({ action: "upsert", token: noa, table: "activities", row: { ...row, text: "שיחה ששונתה" } }).error, /רק מנהלים/);
  assert.match(call({ action: "upsert", token: noa, table: "activities", row: { ...row, id: "act-h2", kind: "hack" } }).error, /סוג לא מוכר/);
  assert.match(call({ action: "upsert", token: noa, table: "activities", row: { ...row, id: "act-h3", lead_id: "nope" } }).error, /הליד לא נמצא/);
  assert.match(call({ action: "remove", token: noa, table: "activities", id: "act-h1" }).error, /רק מנהלים/);
  assert.ok(call({ action: "upsert", token: gal, table: "activities", row: { ...row, text: "תוקן ע״י מנהל" } }).ok);
  const b = ctx.readTable_("activities").find((x) => x.id === "act-h1");
  assert.deepEqual([b.text, b.by, b.at], ["תוקן ע״י מנהל", noaId, a.at]); // מי ומתי נשארים
  assert.ok(call({ action: "remove", token: gal, table: "activities", id: "act-h1" }).ok);
});
ok("מחיקה = מצבה: שמירה ישנה מהתור (משימה, יומן, ספק בקטלוג, מוזמן) לא מחזירה שורה שנמחקה; מצבות לא נשלחות ולא נערכות", () => {
  const lead = ctx.readTable_("leads")[0].id;
  const T = { id: "tk-gone", title: "למחוק", status: "open", lead_id: lead };
  assert.ok(call({ action: "upsert", token: gal, table: "tasks", row: T }).ok);
  assert.ok(call({ action: "remove", token: gal, table: "tasks", id: "tk-gone" }).ok);
  const r1 = call({ action: "upsert", token: gal, table: "tasks", row: { ...T, title: "עריכה מהתור" } });
  assert.equal(r1.code, "gone");
  assert.ok(!ctx.readTable_("tasks").some((x) => x.id === "tk-gone"));
  assert.ok(call({ action: "upsert", token: gal, table: "calendar_items", row: { id: "ci-gone", kind: "meeting", title: "x", start: "2027-01-01T10:00:00.000Z" } }).ok);
  assert.ok(call({ action: "remove", token: gal, table: "calendar_items", id: "ci-gone" }).ok);
  assert.equal(call({ action: "upsert", token: gal, table: "calendar_items", row: { id: "ci-gone", kind: "meeting", title: "y", start: "2027-01-01T10:00:00.000Z" } }).code, "gone");
  assert.ok(call({ action: "upsert", token: gal, table: "suppliers", row: { id: "sp-gone", category: "dj", name: "x", active: true } }).ok);
  assert.ok(call({ action: "remove", token: gal, table: "suppliers", id: "sp-gone" }).ok);
  assert.equal(call({ action: "upsert", token: gal, table: "suppliers", row: { id: "sp-gone", category: "dj", name: "x", active: true } }).code, "gone");
  // מוזמנים באצווה: המחוק לא חוזר, השאר נשמר
  assert.ok(call({ action: "guests_save", token: gal, lead_id: lead, upserts: [{ id: "gg-1", name: "א", count: 1, rsvp: "pending" }, { id: "gg-2", name: "ב", count: 1, rsvp: "pending" }], deletes: [] }).ok);
  assert.ok(call({ action: "guests_save", token: gal, lead_id: lead, upserts: [], deletes: ["gg-1"] }).ok);
  const r2 = call({ action: "guests_save", token: gal, lead_id: lead, upserts: [{ id: "gg-1", name: "א (ישן)", count: 1, rsvp: "pending" }, { id: "gg-3", name: "ג", count: 1, rsvp: "pending" }], deletes: [] });
  assert.equal(r2.gone, 1);
  const ids = ctx.readTable_("guests").filter((g) => g.lead_id === lead).map((g) => g.id);
  assert.ok(!ids.includes("gg-1") && ids.includes("gg-3"));
  // המצבות: לא בטעינה, ואי אפשר לגעת בהן
  assert.equal(call({ action: "load", token: gal }).db.tombstones, undefined);
  assert.match(call({ action: "upsert", token: gal, table: "tombstones", row: { id: "tasks:tk-gone" } }).error, /רעננו ונסו שוב/);
  assert.match(call({ action: "remove", token: gal, table: "tombstones", id: "tasks:tk-gone" }).error, /רעננו ונסו שוב/);
});
ok("התנתקות מכל המכשירים: כל האסימונים של העובד (גם 'זכור') מנותקים; של אחרים לא; מנהל יכול לעובד אחר; עובד לא", () => {
  const a1 = call({ action: "login", staff_id: "arad", pin: "333333", remember: true }).token;
  const a2 = call({ action: "login", staff_id: "arad", pin: "333333" }).token;
  const g1 = call({ action: "login", staff_id: "liel", pin: "222222" }).token;
  assert.match(call({ action: "logout_all", token: a1, staff_id: "liel" }).error, /רק מנהלים/);
  assert.deepEqual(call({ action: "logout_all", token: a2 }), { ok: true, self: true });
  assert.equal(call({ action: "load", token: a1 }).code, "auth");
  assert.match(call({ action: "load", token: a2 }).error, /נותקת מכל המכשירים/);
  assert.ok(call({ action: "load", token: g1 }).db); // של עובד אחר: לא
  const a3r = call({ action: "login", staff_id: "arad", pin: "333333" });
  const a3 = a3r.token;
  const l3 = call({ action: "load", token: a3 });
  assert.ok(l3.db && a3r.ok); // כניסה חדשה עובדת
  assert.ok(call({ action: "logout_all", token: g1, staff_id: "arad" }).ok); // מנהל לעובד אחר
  assert.equal(call({ action: "load", token: a3 }).code, "auth");
  assert.ok(call({ action: "load", token: g1 }).db);
  // tok_ver לא נשלח ולא נשמר מהדפדפן
  const m = call({ action: "load", token: g1 }).db.members.find((x) => x.id === "arad");
  assert.equal(m.tok_ver, undefined);
  call({ action: "upsert", token: g1, table: "members", row: { ...m, tok_ver: 0 } });
  assert.equal(Number(ctx.readTable_("members").find((x) => x.id === "arad").tok_ver), 2);
});
ok("אבטחה: מכשיר מוכר לא עוקף אחרי 10 טעויות ברצף; 20 טעויות = שעה; התנתקות חוסמת רק את האסימון הזה; קוד בן 6 בלי pin_change", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "lk", name: "נעילה", role: "team", active: true } });
  call({ action: "set_pin", token: gal, staff_id: "lk", pin: "777777" });
  const r0 = call({ action: "login", staff_id: "lk", pin: "777777", remember: true });
  assert.equal(r0.pin_change, undefined);
  const dev = r0.device;
  const m = () => ctx.readTable_("members").find((x) => x.id === "lk");
  const expire = () => ctx.writeRow_("members", { ...m(), locked_until: new Date(Date.now() - 1000).toISOString() });
  const fail = () => { expire(); return call({ action: "login", staff_id: "lk", pin: "000000", device: dev }).error; };
  for (let i = 0; i < 9; i++) assert.match(fail(), /קוד שגוי/);
  // 9 טעויות: נעול, אבל ממכשיר מוכר עם הקוד הנכון עוד נכנסים
  ctx.writeRow_("members", { ...m(), locked_until: new Date(Date.now() + 600000).toISOString() });
  assert.ok(call({ action: "login", staff_id: "lk", pin: "777777", device: dev }).token);
  for (let i = 0; i < 10; i++) fail();
  assert.equal(Number(m().failed_attempts), 10);
  ctx.writeRow_("members", { ...m(), locked_until: new Date(Date.now() + 600000).toISOString() });
  assert.match(call({ action: "login", staff_id: "lk", pin: "777777", device: dev }).error, /יותר מדי ניסיונות/); // 10 ברצף: גם מכשיר מוכר מחכה
  // 20 ברצף: נעילה של שעה
  for (let i = 0; i < 10; i++) fail();
  const left = (new Date(m().locked_until) - Date.now()) / 60000;
  assert.ok(left > 58 && left <= 60, String(left));
  expire();
  assert.ok(call({ action: "login", staff_id: "lk", pin: "777777" }).token);
  assert.equal(Number(m().failed_attempts), 0);

  // התנתקות במכשיר: רק האסימון הזה נחסם; כניסה אחרת של אותו עובד ממשיכה
  const a = call({ action: "login", staff_id: "lk", pin: "777777" }).token, b = call({ action: "login", staff_id: "lk", pin: "777777", remember: true }).token;
  assert.ok(call({ action: "load", token: a }).db && call({ action: "load", token: b }).db);
  assert.deepEqual(call({ action: "logout", token: a }), { ok: true });
  const after = call({ action: "load", token: a });
  assert.equal(after.code, "auth");
  assert.match(after.error, /נותקת במכשיר הזה/);
  assert.ok(call({ action: "load", token: b }).db); // מכשיר אחר: עדיין מחובר
  assert.equal(Number(m().tok_ver) || 0, 0); // לא "התנתקות מכל המכשירים"
  // אסימון שחודש (renew) שומר את אותו מזהה: התנתקות חוסמת גם את הישן וגם את החדש
  const pay = JSON.parse(Buffer.from(b.split(".")[0], "base64url").toString());
  assert.match(pay.j, /^[0-9a-f]{16}$/);
  const renewed = ctx.makeToken_("lk", m().pin_ver, true, false, pay.j);
  assert.ok(call({ action: "load", token: renewed }).db);
  call({ action: "logout", token: b });
  assert.equal(call({ action: "load", token: renewed }).code, "auth");
  // אסימון מכשיר (device) לא קשור להתנתקות: הוא נמחק במכשיר עצמו (src/lib/logout.ts)
});
ok("מצב מנהל: רק קוד של 6-8 ספרות (קוד ישן בן 4 = להחליף קודם)", () => {
  call({ action: "upsert", token: gal, table: "members", row: { id: "am4", name: "ארבע", role: "admin", active: true, can_admin_mode: true } });
  const m = ctx.readTable_("members").find((x) => x.id === "am4");
  ctx.writeRow_("members", { ...m, pin_hash: ctx.hashPin_("4321") });
  const r = call({ action: "login", staff_id: "am4", pin: "4321" });
  assert.equal(r.pin_change, true);
  assert.match(call({ action: "admin_mode_unlock", token: r.token, pin: "4321" }).error, /קצר מדי/);
  const ch = call({ action: "set_pin", token: r.token, staff_id: "am4", pin: "432100", old_pin: "4321" });
  assert.ok(ch.ok && ch.token);
  assert.ok(call({ action: "admin_mode_unlock", token: ch.token, pin: "432100" }).am);
  assert.match(call({ action: "login", staff_id: "am4", pin: "4321" }).error, /קוד שגוי/);
});
ok("שגיאות: רק הודעות של המערכת (err_) מגיעות למסך; כל תקלה אחרת = הודעה כללית בלי פרטים", () => {
  assert.equal(call({ action: "nope", token: gal }).error, "הפעולה לא מוכרת. רעננו את הדף (אולי יש גרסה חדשה) ונסו שוב"); // שלנו
  assert.equal(call({ action: "upsert", token: gal, table: "leads", row: null }).error, "משהו השתבש בשמירה. רעננו ונסו שוב");
  // תקלה פנימית (TypeError בתוך הקוד): גוף בקשה null
  const r = call(null);
  assert.equal(r.error, "משהו השתבש. רעננו את הדף ונסו שוב");
  assert.equal(r.code, undefined);
});
ok("קישורים (*_url): רק https:// או ריק; קישור ישן שלא השתנה לא חוסם עריכה", () => {
  const id = "urlx";
  assert.match(call({ action: "upsert", token: gal, table: "leads", row: { id, name: "קישור", phone: "0501112233", status: "new", event_file_url: "http://x.test/a" } }).error, /https:\/\//);
  assert.match(call({ action: "upsert", token: gal, table: "leads", row: { id, name: "קישור", phone: "0501112233", status: "new", event_file_url: "javascript:alert(1)" } }).error, /https:\/\//);
  assert.ok(call({ action: "upsert", token: gal, table: "leads", row: { id, name: "קישור", phone: "0501112233", status: "new", event_file_url: " https://drive.test/a " } }).ok);
  assert.equal(ctx.readTable_("leads").find((x) => x.id === id).event_file_url, "https://drive.test/a");
  assert.ok(call({ action: "upsert", token: gal, table: "leads", row: { id, name: "קישור", phone: "0501112233", status: "new", event_file_url: "" } }).ok);
  // ערך ישן (לפני הכלל) שלא השתנה: עריכה של שדה אחר עוברת
  ctx.writeRow_("leads", { ...ctx.readTable_("leads").find((x) => x.id === id), event_file_url: "http://old.test/x" });
  const cur = ctx.readTable_("leads").find((x) => x.id === id);
  assert.ok(call({ action: "upsert", token: gal, table: "leads", row: { ...cur, notes: "עוד" }, base: cur }).ok);
  assert.match(call({ action: "upsert", token: gal, table: "suppliers", row: { id: "supx", name: "ספק", category: "צלם", active: true, contract_url: "ftp://x" } }).error, /https:\/\//);
  assert.ok(call({ action: "upsert", token: gal, table: "suppliers", row: { id: "supx", name: "ספק", category: "צלם", active: true, contract_url: "https://c.test/1" } }).ok);
  // מסמך בקישור: רק https
  assert.match(call({ action: "upsert", token: gal, table: "files", row: { id: "fx", lead_id: id, kind: "other", name: "תיק", url: "http://x.test" } }).error, /https:\/\//);
  assert.ok(call({ action: "upsert", token: gal, table: "files", row: { id: "fx", lead_id: id, kind: "other", name: "תיק", url: "https://x.test/f" } }).ok);
});
console.log(`\nכל ${n} בדיקות השרת ${EDGE ? (process.env.REVER_DEPLOY === "1" ? "ב-Supabase Edge (Code.gs כמו שנפרס)" : "ב-Supabase Edge (Code.gs)") : "בגוגל שיטס"} עברו`);
