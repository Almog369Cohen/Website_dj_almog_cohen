// לקוח supabase-js מדומה בזיכרון: רק מה ששרת ה-Edge משתמש בו (select+range, insert, upsert, update/delete עם eq/is)
type Row = Record<string, unknown>;
export function fakeSupabase(tables: Record<string, Row[]> = {}, opts0: { unordered?: boolean } = {}) {
  let calls = 0; // כמו Postgres בלי ORDER BY: כל שאילתה יכולה להחזיר סדר אחר (כאן: כל קריאה שנייה הפוכה)
  const ops: { op: string; table: string; values?: Row }[] = [];
  // Storage מדומה: buckets ו"קבצים" (נתיב → true). כתובות חתומות מזויפות לבדיקה
  const buckets = new Set<string>();
  const objects = new Set<string>();
  const bucketOpts = new Map<string, { fileSizeLimit?: number; allowedMimeTypes?: string[] }>();
  const storage = {
    buckets,
    objects,
    bucketOpts,
    createBucket: async (b: string, o?: { fileSizeLimit?: number; allowedMimeTypes?: string[] }) => (buckets.add(b), bucketOpts.set(b, o ?? {}), { data: { name: b }, error: null }),
    from: (b: string) => ({
      createSignedUploadUrl: async (path: string) =>
        buckets.has(b) ? (objects.add(path), { data: { signedUrl: `https://storage.test/upload/${b}/${path}?token=t`, path, token: "t" }, error: null }) : { data: null, error: { message: "Bucket not found" } },
      createSignedUrl: async (path: string, exp: number, o?: { download?: string }) =>
        objects.has(path) ? { data: { signedUrl: `https://storage.test/sign/${b}/${path}?exp=${exp}&download=${encodeURIComponent(o?.download ?? "")}` }, error: null } : { data: null, error: { message: "Object not found" } },
      remove: async (paths: string[]) => (paths.forEach((p) => objects.delete(p)), { data: null, error: null }),
    }),
  };
  const hits = new Map<string, number>();
  return {
    tables,
    ops,
    storage,
    hits,
    /** rever_hit: מונה לכל מפתח, כמו הפונקציה במיגרציה */
    rpc: async (fn: string, args: { p_key: string; p_limit: number }) => {
      if (fn === "rever_peek") return { data: hits.get(args.p_key) ?? 0, error: null };
      if (fn !== "rever_hit") return { data: null, error: { message: "unknown rpc" } };
      const n = (hits.get(args.p_key) ?? 0) + 1;
      hits.set(args.p_key, n);
      return { data: n <= args.p_limit, error: null };
    },
    from(table: string) {
      const filters: [string, unknown][] = [];
      let op = "select", values: Row | undefined, cols: string[] | null = null, range: [number, number] | null = null, opts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
      let order: string | null = null, gt: [string, string] | null = null, limit: number | null = null;
      const rows = () => (tables[table] ??= []);
      const preds: ((r: Row) => boolean)[] = [];
      const hit = () => rows().filter((r) => filters.every(([k, v]) => (v === null ? r[k] == null : r[k] === v)) && preds.every((f) => f(r)));
      const exec = () => {
        if (op !== "select") ops.push({ op, table, values });
        if (op === "select") {
          let base = hit();
          if (gt) base = base.filter((r) => String(r[gt![0]]) > gt![1]);
          if (order) base = [...base].sort((a, z) => (String(a[order!]) < String(z[order!]) ? -1 : 1));
          else if (opts0.unordered && calls++ % 2) base = [...base].reverse();
          let out = base.map((r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c] ?? null])) : { ...r }));
          if (range) out = out.slice(range[0], range[1] + 1);
          if (limit !== null) out = out.slice(0, limit);
          return { data: out, error: null };
        }
        if (op === "insert") {
          const list = (Array.isArray(values) ? values : [values]) as Row[];
          if (list.some((v) => rows().some((r) => r.id === v.id))) return { data: null, error: { message: "duplicate key", code: "23505" } };
          list.forEach((v) => rows().push({ ...v }));
          return { data: null, error: null };
        }
        if (op === "upsert") {
          const key = opts.onConflict ?? "id";
          const cur = rows().find((r) => r[key] === values![key]);
          if (cur && !opts.ignoreDuplicates) Object.assign(cur, values);
          else if (!cur) rows().push({ ...values });
          return { data: null, error: null };
        }
        if (op === "delete") {
          const gone = hit();
          tables[table] = rows().filter((r) => !gone.includes(r));
          return { data: null, error: null };
        }
        const h = hit();
        h.forEach((r) => Object.assign(r, values));
        return { data: h.map((r) => ({ id: r.id })), error: null };
      };
      const b = {
        select(c?: string) { if (op === "select" && c) cols = c.split(","); return b; },
        range(a: number, z: number) { range = [a, z]; return b; },
        order(c: string) { order = c; return b; },
        gt(k: string, v: string) { gt = [k, v]; return b; },
        limit(n: number) { limit = n; return b; },
        insert(v: Row) { op = "insert"; values = v; return b; },
        upsert(v: Row, o: typeof opts = {}) { op = "upsert"; values = v; opts = o; return b; },
        update(v: Row) { op = "update"; values = v; return b; },
        delete() { op = "delete"; return b; },
        eq(k: string, v: unknown) { filters.push([k, v]); return b; },
        is(k: string, _v: null) { filters.push([k, null]); return b; },
        in(k: string, vs: unknown[]) { preds.push((r) => vs.map(String).includes(String(r[k]))); return b; },
        like(k: string, pat: string) { const re = new RegExp("^" + pat.split("%").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$"); preds.push((r) => re.test(String(r[k] ?? ""))); return b; },
        not(k: string, _op: string, _v: null) { preds.push((r) => r[k] !== null && r[k] !== undefined && r[k] !== ""); return b; },
        then(res: (x: unknown) => void, rej: (e: unknown) => void) { try { res(exec()); } catch (e) { rej(e); } },
      };
      return b;
    },
  };
}
