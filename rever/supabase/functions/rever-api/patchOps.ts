// פעולות לפי פריט (rever_patch): המסך הופך כל שמירה בכרטיס לפעולות קטנות, וה-Edge מריץ אותן בטרנזקציה.
// אותו קובץ משמש את המסך (src/lib) ואת ה-Edge. בלי imports: נכלל בפריסה כמו שהוא.
// applyOp כאן = אותה משמעות כמו בפונקציה rever_patch (supabase/migrations/007_rever_patch.sql). נבדק מולה.

export type Row = Record<string, unknown>;
type Item = Record<string, unknown> & { id: string };
export type Op =
  | { op: "add" | "restore"; col: string; item: Item }
  | { op: "set"; col: string; id: string; fields: Row; was?: Row }
  | { op: "del"; col: string; id: string; was_rev?: number }
  | { op: "replace"; col: string; value: unknown[]; base_ids?: string[] }
  | { op: "order"; col: string; ids: string[] }
  | { op: "padd" | "pdel"; col: string; value: unknown }
  | { op: "pset"; col: string; path: string[]; value: unknown; was?: unknown }
  | { op: "field"; col: string; value: unknown; was?: unknown };

export interface OpResult {
  status: "ok" | "overwrote" | "gone" | "deleted_edited" | "denied";
  prev?: Row;
  by?: string;
  id?: string;
  item?: Item;
  error?: string;
  /** replace: כמה פריטים שמישהו הוסיף בינתיים נשארו ברשימה */
  kept?: number;
}

/** עמודות שנשמרות בפעולות. השאר (קוד הזוג, משימות הזוג, גרסאות) ממשיכות בשמירה הרגילה */
export const PATCH_COLS: Record<string, string[]> = {
  event_plans: ["timeline", "suppliers", "checklist", "extra_checks", "check_meta", "client_steps", "payment_plan", "after", "contact_name", "contact_phone", "requests", "notes", "internal_notes", "contract_status", "partner_a", "partner_b", "suggested_suppliers", "portal_sections", "gantt_rows"],
  leads: ["name", "phone", "email", "event_type", "event_date", "guests", "venue", "source", "status", "price", "next_followup", "followup_note", "pending_message", "last_contact", "notes", "assigned_to", "lost_reason", "contacts", "money_items", "money_plan", "archived_at", "inquiry_at", "handling_status", "call_notes", "event_file_url", "preferred_date", "guests_text", "regions", "location_types", "guest_list_status", "liked_locations", "attractions", "venue_closed", "venue_min", "fb_status", "questionnaire_status", "khalif_notes", "rever_pct", "fee_type", "fee_value", "fee_vat", "exp_fee_type", "exp_fee_value", "exp_fee_vat", "fee_show_client", "guests_commit"],
};

const isObj = (x: unknown): x is Row => !!x && typeof x === "object" && !Array.isArray(x);
const isItems = (x: unknown): x is Item[] => Array.isArray(x) && x.every((i) => isObj(i) && typeof i.id === "string");
const isPrims = (x: unknown): x is unknown[] => Array.isArray(x) && x.every((i) => i === null || typeof i !== "object");
const empty = (v: unknown) => v === undefined || v === null || v === "";
/** ערך זהה: "" = null = חסר, ומספר/מחרוזת/JSON לפי התוכן */
export const same = (a: unknown, b: unknown) => (empty(a) && empty(b)) || canon(a) === canon(b);
function canon(v: unknown): string {
  if (empty(v)) return "";
  if (typeof v === "string") {
    const t = v.trim();
    if (t.startsWith("[") || t.startsWith("{")) {
      try {
        return canon(JSON.parse(t));
      } catch {
        return v;
      }
    }
    return v;
  }
  // רשימה / אובייקט ריקים = אין ערך (כמו "" ו-null)
  if (Array.isArray(v)) return v.length ? "[" + v.map(canon).join(",") + "]" : "";
  if (isObj(v)) {
    const keys = Object.keys(v).filter((k) => canon(v[k]) !== "").sort();
    return keys.length ? "{" + keys.map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}" : "";
  }
  return String(v);
}
/** עמודת JSON (טקסט) → ערך. לא JSON = undefined */
export function parseJson(v: unknown): unknown {
  if (Array.isArray(v) || isObj(v)) return v;
  if (typeof v !== "string" || !v.trim()) return undefined;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
}
const strip = (it: Row) => {
  const o: Row = {};
  for (const [k, v] of Object.entries(it)) if (k !== "_rev") o[k] = v;
  return o;
};

/** מפעיל פעולה על שורה (עמודות JSON כטקסט). אותה משמעות כמו rever_patch, בלי _rev */
export function applyOp(row: Row, op: Op): { row: Row; result: OpResult } {
  const out: Row = { ...row };
  let result: OpResult = { status: "ok" };
  if (op.op === "field") {
    out[op.col] = empty(op.value) ? null : op.value;
    return { row: out, result };
  }
  let cur = parseJson(row[op.col]);
  if (op.op === "padd" || op.op === "pdel") {
    const list = Array.isArray(cur) ? [...cur] : [];
    const has = list.some((x) => same(x, op.value));
    out[op.col] = JSON.stringify(op.op === "padd" ? (has ? list : [...list, op.value]) : list.filter((x) => !same(x, op.value)));
    return { row: out, result };
  }
  if (op.op === "pset") {
    const obj: Row = isObj(cur) ? JSON.parse(JSON.stringify(cur)) : {};
    const [a, b] = op.path;
    if (op.path.length > 1) {
      if (!isObj(obj[a])) obj[a] = {};
      if (op.value === null || op.value === undefined) delete (obj[a] as Row)[b];
      else (obj[a] as Row)[b] = op.value;
    } else if (op.value === null || op.value === undefined) delete obj[a];
    else obj[a] = op.value;
    out[op.col] = JSON.stringify(obj);
    return { row: out, result };
  }
  let list: Item[] = isItems(cur) ? cur.map((x) => ({ ...x })) : [];
  if (op.op === "replace") {
    // base_ids = מה שהמשתמש ראה. פריט שנוסף בינתיים (לא בבסיס ולא בחדש) נשאר, בסוף (חייב להתאים ל-rever_patch, מיגרציה 046)
    const next = (op.value as Item[]) ?? [];
    if (Array.isArray(op.base_ids)) {
      const base = new Set(op.base_ids), ids = new Set(next.map((x) => x.id));
      const extras = list.filter((x) => !base.has(x.id) && !ids.has(x.id));
      const have = new Set(list.map((x) => x.id));
      if (extras.length || op.base_ids.some((id) => !have.has(id))) result = { status: "overwrote", prev: { [op.col]: list }, kept: extras.length };
      list = [...next, ...extras];
    } else list = next;
  } else if (op.op === "order") {
    const pos = (id: string) => {
      const i = op.ids.indexOf(id);
      return i < 0 ? 1e6 : i;
    };
    list = list.map((x, n) => ({ x, n })).sort((p, q) => pos(p.x.id) - pos(q.x.id) || p.n - q.n).map((p) => p.x);
  } else {
    const id = "item" in op ? op.item.id : (op as { id: string }).id;
    const i = list.findIndex((x) => x.id === id);
    if (op.op === "add" || op.op === "restore") {
      if (i < 0) list.push({ ...op.item });
      else list[i] = { ...list[i], ...op.item };
    } else if (op.op === "set") {
      if (i < 0) result = { status: "gone" };
      else {
        const next: Item = { ...list[i], ...op.fields };
        for (const k of Object.keys(next)) if (next[k] === null) delete next[k];
        list[i] = next;
      }
    } else if (op.op === "del" && i >= 0) list.splice(i, 1);
  }
  out[op.col] = JSON.stringify(list);
  cur = undefined;
  return { row: out, result };
}

/**
 * מה השתנה בשורה מאז הבסיס, כפעולות. רשימת פריטים → add/set/del (+ order אם רק הסדר זז). רשימת ערכים → padd/pdel.
 * אובייקט → pset לפי מפתח (עד עומק 2). שדה רגיל → field. רק עמודות מ-PATCH_COLS; השאר חוזרות ב-rest.
 */
export function diffOps(table: string, base: Row, next: Row): { ops: Op[]; rest: string[] } {
  const ops: Op[] = [];
  const rest: string[] = [];
  const allowed = PATCH_COLS[table] ?? [];
  for (const col of Object.keys(next)) {
    if (col === "id" || same(base[col], next[col])) continue;
    if (!allowed.includes(col)) {
      rest.push(col);
      continue;
    }
    const b = parseJson(base[col]), n = parseJson(next[col]);
    const listLike = (x: unknown) => x === undefined || isItems(x);
    if ((isItems(b) || isItems(n)) && listLike(b) && listLike(n)) {
      const B = (b as Item[] | undefined) ?? [], N = (n as Item[] | undefined) ?? [];
      const bm = new Map(B.map((x) => [x.id, x]));
      const nm = new Map(N.map((x) => [x.id, x]));
      // החלפה מלאה (תבנית): אין אף פריט משותף, והיו פריטים לפני. base_ids: השרת לא מוחק מה שמישהו הוסיף בינתיים
      if (B.length && N.length && !N.some((x) => bm.has(x.id))) {
        ops.push({ op: "replace", col, value: N.map(strip), base_ids: B.map((x) => x.id) });
        continue;
      }
      for (const x of B) if (!nm.has(x.id)) ops.push({ op: "del", col, id: x.id, was_rev: Number(x._rev) || 0 });
      for (const x of N) {
        const o = bm.get(x.id);
        if (!o) {
          ops.push({ op: "add", col, item: strip(x) as Item });
          continue;
        }
        const fields: Row = {}, was: Row = {};
        for (const k of new Set([...Object.keys(o), ...Object.keys(x)])) {
          if (k === "id" || k === "_rev" || same(o[k], x[k])) continue;
          fields[k] = x[k] === undefined ? null : x[k];
          was[k] = o[k] === undefined ? null : o[k];
        }
        if (Object.keys(fields).length) ops.push({ op: "set", col, id: x.id, fields, was });
      }
      const common = (L: Item[], other: Map<string, Item>) => L.filter((x) => other.has(x.id)).map((x) => x.id);
      const cb = common(B, nm), cn = common(N, bm);
      if (cb.join("\u0000") !== cn.join("\u0000")) ops.push({ op: "order", col, ids: N.map((x) => x.id) });
      continue;
    }
    if ((isPrims(b) || isPrims(n)) && (b === undefined || isPrims(b)) && (n === undefined || isPrims(n))) {
      const B = (b as unknown[] | undefined) ?? [], N = (n as unknown[] | undefined) ?? [];
      for (const x of B) if (!N.some((y) => same(x, y))) ops.push({ op: "pdel", col, value: x });
      for (const x of N) if (!B.some((y) => same(x, y))) ops.push({ op: "padd", col, value: x });
      continue;
    }
    if ((isObj(b) || isObj(n)) && (b === undefined || isObj(b)) && (n === undefined || isObj(n))) {
      const B = (b as Row | undefined) ?? {}, N = (n as Row | undefined) ?? {};
      for (const k of new Set([...Object.keys(B), ...Object.keys(N)])) {
        if (same(B[k], N[k])) continue;
        if (isObj(B[k]) && isObj(N[k])) {
          const bb = B[k] as Row, nn = N[k] as Row;
          for (const k2 of new Set([...Object.keys(bb), ...Object.keys(nn)])) {
            if (!same(bb[k2], nn[k2])) ops.push({ op: "pset", col, path: [k, k2], value: nn[k2] ?? null, was: bb[k2] ?? null });
          }
        } else ops.push({ op: "pset", col, path: [k], value: N[k] ?? null, was: B[k] ?? null });
      }
      continue;
    }
    ops.push({ op: "field", col, value: empty(next[col]) ? null : next[col], was: empty(base[col]) ? null : base[col] });
  }
  return { ops, rest };
}
