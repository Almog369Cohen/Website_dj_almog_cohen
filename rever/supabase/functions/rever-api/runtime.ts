/**
 * מריץ את apps-script/Code.gs כמו שהוא, מול זיכרון במקום גוגל שיטס.
 * אותו קובץ רץ ב-Edge Function (Deno) ובבדיקות (Node). אין כאן גישה לרשת או ל-Deno/Node:
 * הקריפטו מוזרק (deps), והטעינה/השמירה מול Postgres נעשות ב-index.ts.
 *
 * איך: Code.gs נטען פעם אחת בתוך new Function. ארבע פונקציות הגיליון שלו
 * (readTable_, findRow_, writeRow_, deleteRow_) מוחלפות בגרסה שעובדת מול Store בזיכרון,
 * עם אותה המרת ערכים בדיוק (toCell_ ואז fromCell_), כך שההתנהגות זהה לגיליון.
 * כל בקשה: טוענים Store, מריצים doPost (סינכרוני), ומחשבים מה השתנה (diff) כדי לשמור רק את זה.
 */

export type Row = Record<string, unknown>;
export interface Store {
  tables: Record<string, Row[]>;
  config: Record<string, string>; // PropertiesService (למשל SECRET)
}
export interface Deps {
  uuid(): string;
  hmacSha256(data: string, key: string): number[];
  sha256(data: string): number[];
  /** בתים → base64 / base64url, והפוך */
  b64(bytes: number[] | string, urlSafe: boolean): string;
  unb64(s: string, urlSafe: boolean): number[];
  utf8(bytes: number[]): string;
  /** PBKDF2-SHA256 (סינכרוני) → base64. בלי = Code.gs נשאר עם הגיבוב הישן (גוגל שיטס) */
  pbkdf2?(password: string, salt: string, iterations: number): string;
}

/** עמודות שנכתבות ב"השווה והחלף": אם מישהו אחר שינה אותן בינתיים, השמירה נכשלת ולא דורסת */
export const CAS_FIELDS: Record<string, string[]> = {
  event_plans: ["client_tasks_rev", "portal_fails", "portal_seq", "row_rev"],
  leads: ["row_rev"],
  tasks: ["row_rev"],
  calendar_items: ["row_rev"],
  suppliers: ["row_rev"],
  payments: ["row_rev"],
  members: ["failed_attempts", "login_seq"],
  guests: ["rev"],
};

export interface Change {
  table: string;
  op: "insert" | "update" | "delete";
  id: string;
  /** insert: כל השורה. update: רק העמודות שהשתנו (null = לרוקן) */
  values?: Row;
  /** update: ערכים שחייבים להיות עדיין כמו שנקראו (CAS) */
  expect?: Row;
}

interface Sandbox {
  doPost(e: { postData: { contents: string } }): { s: string };
  doGet(): { s: string };
  TABLES: Record<string, [string, [string, string][]]>;
  toCell_(k: string, v: unknown): string;
  fromCell_(k: string, v: unknown): unknown;
  /** גישה לכל פונקציה/משתנה ב-Code.gs לפי שם (לבדיקות ולזריעה) */
  __fn(name: string): unknown;
}

export function createRuntime(source: string, deps: Deps) {
  let store: Store | null = null;
  const cur = () => {
    if (!store) throw new Error("אין נתונים טעונים");
    return store;
  };
  const unsupported = (what: string) => () => {
    throw new Error(`${what} לא נתמך בשרת Supabase`);
  };

  const env = {
    SpreadsheetApp: { getActive: () => ({ getUrl: () => null, getSheetByName: unsupported("getSheetByName"), getSheets: unsupported("getSheets") }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => cur().config[k] ?? null,
        setProperty: (k: string, v: string) => void (cur().config[k] = String(v)),
        deleteProperty: (k: string) => void delete cur().config[k],
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, // handle_ רץ סינכרוני: אין שתי בקשות על אותו Store
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (s: string) => ({ s, setMimeType() { return this; } }) },
    Utilities: {
      getUuid: () => deps.uuid(),
      base64EncodeWebSafe: (x: number[] | string) => deps.b64(x, true),
      base64DecodeWebSafe: (s: string) => deps.unb64(s, true),
      base64Encode: (x: number[] | string) => deps.b64(x, false),
      newBlob: (bytes: number[]) => ({ getDataAsString: () => deps.utf8(bytes) }),
      computeHmacSha256Signature: (s: string, k: string) => deps.hmacSha256(s, k),
      computeDigest: (_alg: unknown, s: string) => deps.sha256(s),
      DigestAlgorithm: { SHA_256: "SHA_256" },
      formatDate: (d: Date) => d.toISOString().slice(0, 10),
      ...(deps.pbkdf2 ? { pbkdf2Sha256: (pw: string, salt: string, n: number) => deps.pbkdf2!(pw, salt, n) } : {}),
    },
  };

  // ארבע פונקציות הגיליון, מול הזיכרון. חייבות להתנהג כמו המקור ב-Code.gs (קריאה = עותק חדש, כתיבה = רק המפתחות שנשלחו)
  const shim = `
;var __need = function (t) { if (__store().tables[t] === undefined) { var e = new Error("__need:" + t); e.code = "need"; e.mine = true; throw e; } };
readTable_ = function (t) {
  if (!TABLES[t]) throw err_("משהו השתבש בשמירה. רעננו ונסו שוב");
  __need(t);
  return (__store().tables[t] || []).map(function (r) {
    var o = {};
    TABLES[t][1].forEach(function (c) { var v = fromCell_(c[0], toCell_(c[0], r[c[0]])); if (v !== undefined) o[c[0]] = v; });
    return o;
  }).filter(function (o) { return o.id; });
};
findRow_ = function (t, id) {
  var all = readTable_(t);
  for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
};
writeRow_ = function (t, row) {
  __need(t);
  var list = __store().tables[t], cur = null;
  for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(row.id)) { cur = list[i]; break; }
  if (!cur) { cur = {}; list.push(cur); }
  TABLES[t][1].forEach(function (c) { var k = c[0]; if (k in row) cur[k] = fromCell_(k, toCell_(k, row[k])); });
};
appendRows_ = function (t, rows) { rows.forEach(function (r) { writeRow_(t, r); }); };
deleteRow_ = function (t, id) {
  __need(t);
  var list = __store().tables[t];
  for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) { list.splice(i, 1); return; }
};
return { doPost: doPost, doGet: doGet, TABLES: TABLES, toCell_: toCell_, fromCell_: fromCell_, __fn: function (n) { return eval(n); } };`;

  const names = Object.keys(env);
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const factory = new Function(...names, "__store", `${source}\n${shim}`) as (...a: unknown[]) => Sandbox;
  const sb = factory(...names.map((n) => env[n as keyof typeof env]), cur);

  /** הערך כפי שהגיליון היה מחזיר אותו (null/"" → undefined, מספרים ובוליאנים לפי Code.gs) */
  const logical = (k: string, v: unknown) => (v === null || v === undefined ? undefined : sb.fromCell_(k, sb.toCell_(k, v)));
  const same = (a: unknown, b: unknown) => (a === undefined ? null : JSON.stringify(a)) === (b === undefined ? null : JSON.stringify(b));
  const columns = (t: string) => sb.TABLES[t][1].map((c) => c[0]);

  /**
   * שורות מ-Postgres → Store. רק העמודות ש-Code.gs מכיר, באותה המרה כמו בגיליון.
   * lazy: טבלה שלא נטענה נשארת "לא נטענה" (Code.gs שקורא אותה זורק need, והשרת טוען ומריץ שוב), במקום ריקה
   */
  function normalize(tables: Record<string, Row[]>, lazy = false): Record<string, Row[]> {
    const out: Record<string, Row[]> = {};
    for (const t of Object.keys(sb.TABLES)) {
      if (lazy && tables[t] === undefined) continue;
      out[t] = (tables[t] ?? []).map((r) => {
        const o: Row = {};
        for (const k of columns(t)) {
          const v = logical(k, r[k]);
          if (v !== undefined) o[k] = v;
        }
        return o;
      });
    }
    return out;
  }

  function diff(before: Record<string, Row[]>, after: Record<string, Row[]>): Change[] {
    const out: Change[] = [];
    for (const t of Object.keys(sb.TABLES)) {
      const old = new Map((before[t] ?? []).map((r) => [String(r.id), r]));
      const now = new Map((after[t] ?? []).map((r) => [String(r.id), r]));
      for (const [id, r] of now) {
        const o = old.get(id);
        if (!o) {
          const values: Row = {};
          for (const k of columns(t)) if (r[k] !== undefined) values[k] = r[k];
          out.push({ table: t, op: "insert", id, values });
          continue;
        }
        const values: Row = {};
        for (const k of columns(t)) if (!same(o[k], r[k])) values[k] = r[k] === undefined ? null : r[k];
        if (!Object.keys(values).length) continue;
        const expect: Row = {};
        for (const k of CAS_FIELDS[t] ?? []) if (k in values) expect[k] = o[k] === undefined ? null : o[k];
        out.push({ table: t, op: "update", id, values, ...(Object.keys(expect).length ? { expect } : {}) });
      }
      for (const id of old.keys()) if (!now.has(id)) out.push({ table: t, op: "delete", id });
    }
    return out;
  }

  function run<T>(loaded: Store, fn: () => T) {
    const before = clone(loaded.tables);
    const cfgBefore = { ...loaded.config };
    store = { tables: clone(loaded.tables), config: { ...loaded.config } };
    try {
      const result = fn();
      const after = store;
      return {
        result,
        changes: diff(before, after.tables),
        configChanged: Object.keys(after.config).filter((k) => after.config[k] !== cfgBefore[k]),
        /** מפתחות שנמחקו (deleteProperty), למשל קוד ההקמה החד-פעמי owner_setup_code */
        configDeleted: Object.keys(cfgBefore).filter((k) => !(k in after.config)),
        config: after.config,
      };
    } finally {
      store = null;
    }
  }

  const clone = (tables: Record<string, Row[]>) => Object.fromEntries(Object.entries(tables).filter(([, rows]) => rows !== undefined).map(([t, rows]) => [t, rows.map((r) => ({ ...r }))]));

  return {
    tables: () => Object.keys(sb.TABLES),
    columns,
    normalize,
    /** בקשת POST אחת: מחזיר את התשובה (כמו doPost) ואת השינויים לשמירה. גם כשיש שגיאה: Code.gs כותב לפני שהוא זורק (למשל מונה ניסיונות כניסה) */
    post(loaded: Store, body: string): { body: string; changes: Change[]; configChanged: string[]; configDeleted: string[]; config: Record<string, string> } {
      const r = run(loaded, () => sb.doPost({ postData: { contents: body } }).s);
      return { body: r.result, changes: r.changes, configChanged: r.configChanged, configDeleted: r.configDeleted, config: r.config };
    },
    /** קריאה ישירה לפונקציה ב-Code.gs (לבדיקות ולזריעה), עם אותו חישוב שינויים */
    invoke(loaded: Store, name: string, args: unknown[] = []) {
      return run(loaded, () => {
        const f = sb.__fn(name);
        return typeof f === "function" ? (f as (...a: unknown[]) => unknown)(...args) : f;
      });
    },
    get: () => sb.doGet().s,
    /** אחרי שמירה מוצלחת: ה-Store של הבקשה הבאה (לבדיקות) */
    apply(loaded: Store, changes: Change[], config: Record<string, string>): Store {
      const tables = clone(loaded.tables);
      for (const c of changes) {
        const list = (tables[c.table] ??= []);
        const i = list.findIndex((r) => String(r.id) === c.id);
        if (c.op === "delete") i >= 0 && list.splice(i, 1);
        else if (c.op === "insert") list.push({ ...c.values });
        else if (i >= 0) for (const [k, v] of Object.entries(c.values!)) v === null ? delete list[i][k] : (list[i][k] = v);
      }
      return { tables, config: { ...loaded.config, ...config } };
    },
  };
}
