// לקוח "supabase-js" מעל Postgres אמיתי (pglite): רק מה ששרת ה-Edge משתמש בו. כך ה-handler רץ בבדיקות מול
// Postgres עם הטרנזקציות, הנעילות והטיפוסים האמיתיים (rever_patch, CAS, מפתח ראשי), לא מול מערכים בזיכרון.
/** pglite, או Pool של node-postgres (Postgres אמיתי עם חיבורים במקביל) */
export interface PgLike {
  query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

type Row = Record<string, unknown>;
const q = (s: string) => '"' + s.replace(/"/g, '""') + '"';

/** maxRows: כמו PostgREST בייצור (max-rows = 1000): כל select מחזיר לכל היותר כך, גם בלי limit */
export function pgSupabase(pg: PgLike, o: { maxRows?: number } = {}) {
  // pglite מריץ שאילתה אחת בכל רגע; בקשות במקביל משתלבות ביניהן ברמת השאילתה, כמו חיבורים שונים
  const objects = new Set<string>();
  const storage = {
    objects,
    createBucket: async () => ({ data: {}, error: null }),
    from: () => ({
      createSignedUploadUrl: async (path: string) => (objects.add(path), { data: { signedUrl: "https://storage.test/" + path, path, token: "t" }, error: null }),
      createSignedUrl: async (path: string) => ({ data: { signedUrl: "https://storage.test/" + path }, error: null }),
      remove: async (paths: string[]) => (paths.forEach((p) => objects.delete(p)), { data: null, error: null }),
    }),
  };
  const run = async (sql: string, params: unknown[]): Promise<{ rows: Row[]; error: { message: string; code?: string } | null }> => {
    try {
      return { rows: (await pg.query<{ r: Row }>(sql, params)).rows.map((x) => x.r), error: null };
    } catch (e) {
      const x = e as { message: string; code?: string };
      // מפתח מספרי (bigserial): בלי collate, השוואה וסדר לפי המספר (כמו PostgREST)
      if (/collations are not supported/.test(x.message) && sql.includes(' collate "C"')) return run(sql.replaceAll(' collate "C"', ""), params);
      return { rows: [] as Row[], error: { message: x.message, code: x.code } };
    }
  };
  return {
    storage,
    rpc: async (fn: string, args: Row) => {
      const names = Object.keys(args);
      const sql = `select to_jsonb(${q(fn)}(${names.map((k, i) => `${q(k)} => $${i + 1}`).join(", ")})) as r`;
      // רשימת מחרוזות = מערך text[] (כמו ש-PostgREST ממיר), כל אובייקט אחר = jsonb
      const params = names.map((k) => (Array.isArray(args[k]) && (args[k] as unknown[]).every((x) => typeof x === "string") ? args[k] : args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
      const r = await run(sql, params);
      return { data: r.error ? null : r.rows[0], error: r.error };
    },
    from(table: string) {
      const where: string[] = [];
      const params: unknown[] = [];
      let op = "select", cols = "*", values: Row | Row[] | undefined, order: string | null = null, desc = false, limit: number | null = null, offset = 0, single = false, returning = false;
      let up: { onConflict?: string; ignoreDuplicates?: boolean } = {};
      const p = (v: unknown) => (params.push(v), `$${params.length}`);
      const filt = () => (where.length ? " where " + where.join(" and ") : "");
      const exec = async () => {
        const T = q(table);
        if (op === "select") {
          const list = cols === "*" ? null : cols.split(",").map((c) => c.trim());
          // jsonb_build_object: עד 100 ארגומנטים, אז בחלקים של 40 עמודות מחוברים ב-||
          const parts: string[] = [];
          for (let i = 0; list && i < list.length; i += 40) parts.push(`jsonb_build_object(${list.slice(i, i + 40).map((c) => `'${c}', t.${q(c)}`).join(", ")})`);
          const proj = list ? parts.join(" || ") : "to_jsonb(t)";
          const r = await run(`select ${proj} as r from ${T} t${filt()}${order ? (desc ? ` order by t.${q(order)} desc` : ` order by t.${q(order)} collate "C"`) : ""}${limit !== null || o.maxRows ? ` limit ${Math.min(limit ?? Infinity, o.maxRows ?? Infinity)}` : ""}${offset ? ` offset ${offset}` : ""}`, params);
          return { data: single ? (r.rows[0] ?? null) : r.rows, error: r.error };
        }
        if (op === "insert" || op === "upsert") {
          const rows = (Array.isArray(values) ? values : [values]) as Row[];
          for (const row of rows) {
            const c = Object.keys(row);
            const conflict = op === "upsert" ? ` on conflict (${q(up.onConflict ?? "id")}) ${up.ignoreDuplicates ? "do nothing" : `do update set ${c.map((k) => `${q(k)} = excluded.${q(k)}`).join(", ")}`}` : "";
            const r = await run(`insert into ${T} (${c.map(q).join(", ")}) select ${c.map((k) => "s." + q(k)).join(", ")} from jsonb_populate_record(null::${T}, $1) s${conflict} returning 1 as r`, [JSON.stringify(row)]);
            if (r.error) return { data: null, error: r.error };
          }
          return { data: null, error: null };
        }
        if (op === "update") {
          const c = Object.keys(values as Row);
          const vi = p(JSON.stringify(values));
          const r = await run(`update ${T} t set ${c.map((k) => `${q(k)} = s.${q(k)}`).join(", ")} from jsonb_populate_record(null::${T}, ${vi}) s${filt()} returning to_jsonb(t) - array(select k from jsonb_object_keys(to_jsonb(t)) k where k <> 'id') as r`, params);
          return { data: returning ? r.rows : null, error: r.error };
        }
        const r = await run(`delete from ${T} t${filt()} returning 1 as r`, params);
        return { data: null, error: r.error };
      };
      const b = {
        select(c = "*") {
          if (op === "select") cols = c;
          else returning = true;
          return b;
        },
        insert(v: Row | Row[]) { op = "insert"; values = v; return b; },
        upsert(v: Row, o: typeof up = {}) { op = "upsert"; values = v; up = o; return b; },
        update(v: Row) { op = "update"; values = v; return b; },
        delete() { op = "delete"; return b; },
        eq(k: string, v: unknown) { where.push(`t.${q(k)}::text = ${p(String(v))}`); return b; },
        is(k: string, _v: null) { where.push(`t.${q(k)} is null`); return b; },
        in(k: string, vs: unknown[]) { where.push(vs.length ? `t.${q(k)}::text = any(${p(vs.map(String) as never)}::text[])` : "false"); return b; },
        like(k: string, pat: string) { where.push(`t.${q(k)}::text like ${p(pat)}`); return b; },
        not(k: string, op: string, _v: null) { if (op !== "is") throw new Error("not: רק is null"); where.push(`t.${q(k)} is not null`); return b; },
        // זמנים (sync_at / at) כזמן, כל השאר כטקסט בסדר בתים (כמו מזהים ב-PostgREST)
        gt(k: string, v: unknown) { where.push(/(^|_)at$/.test(k) ? `t.${q(k)} > ${p(String(v))}::timestamptz` : `t.${q(k)} collate "C" > ${p(String(v))}`); return b; },
        order(k: string, o?: { ascending?: boolean }) { order = k; desc = o?.ascending === false; return b; },
        limit(n: number) { limit = n; return b; },
        range(from: number, to: number) { offset = from; limit = to - from + 1; return b; },
        lte(k: string, v: unknown) { where.push(typeof v === "number" ? `t.${q(k)} <= ${p(v)}` : `t.${q(k)}::text <= ${p(String(v))}`); return b; },
        maybeSingle() { single = true; return b; },
        then(res: (x: unknown) => void, rej: (e: unknown) => void) { exec().then(res, rej); },
      };
      return b;
    },
  };
}
