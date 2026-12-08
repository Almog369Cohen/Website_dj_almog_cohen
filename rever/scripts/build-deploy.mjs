#!/usr/bin/env node
/**
 * חבילות פריסה עצמאיות לפונקציות ה-Edge (rever-api, rever-mcp, rever-gcal): כל קובץ שהפונקציה צריכה, בתיקייה אחת,
 * עם Code.gs בתוכה (code.ts). אין משיכה של קוד מ-GitHub או מכל מקום אחר בזמן ריצה.
 *
 *   node scripts/build-deploy.mjs            → dist/deploy/<function>/... + dist/deploy/manifest.json
 *   node scripts/build-deploy.mjs --check    → רק בדיקה (בלי לכתוב)
 *
 * לפריסה (deploy_edge_function / supabase functions deploy): entrypoint = index.ts, files = כל הקבצים בתיקייה של הפונקציה.
 * - Code.gs אחד לכל הפונקציות (אותו sha256 ב-manifest), נבנה עכשיו מ-apps-script/Code.gs (לא עותק ישן).
 * - הערות שורה מלאה ב-Code.gs יורדות (גודל), והקוד שנשאר נבדק שהוא רץ (createRuntime + פעולה בסיסית).
 * - ייבוא יחסי מחוץ לתיקיית הפונקציה (../_shared, ../rever-api) עובר ל-lib/ בתוך החבילה, והנתיבים מתוקנים.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FN = join(ROOT, "supabase/functions");
export const FUNCTIONS = ["rever-api", "rever-mcp", "rever-gcal", "rever-backup"];
const sha = (s) => createHash("sha256").update(s).digest("hex");

/** Code.gs בלי הערות שורה מלאה ובלי שורות ריקות (מחרוזות / קוד לא משתנים) */
export function stripGs(src) {
  return src
    .split("\n")
    .filter((l) => {
      const t = l.trim();
      return t && !t.startsWith("//") && !/^\/\*.*\*\/$/.test(t);
    })
    .join("\n");
}
export const codeModule = (gs) => `// נוצר ב-scripts/build-deploy.mjs מ-apps-script/Code.gs (sha256 ${sha(gs).slice(0, 16)}). לא לערוך\nexport default ${JSON.stringify(gs)};\n`;

const IMPORT_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.{1,2}\/[^"']+)\2/g;
/** כל הקבצים שהפונקציה מייבאת (יחסי), מקובץ הכניסה */
function graph(fn) {
  const start = `${fn}/index.ts`;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const f = queue.shift();
    const src = readFileSync(join(FN, f), "utf8");
    for (const m of src.matchAll(IMPORT_RE)) {
      const dep = normalize(join(dirname(f), m[3])).replace(/\\/g, "/");
      if (dep.startsWith("..")) throw new Error(`${f}: ייבוא מחוץ ל-supabase/functions (${m[3]})`);
      if (!existsSync(join(FN, dep))) throw new Error(`${f}: לא נמצא ${m[3]}`);
      if (!seen.has(dep)) seen.add(dep), queue.push(dep);
    }
  }
  return [...seen];
}

/** חבילה לפונקציה אחת: { path בתוך החבילה → תוכן } */
export function bundle(fn, gs) {
  const files = graph(fn);
  const place = (f) => (f.startsWith(fn + "/") ? f.slice(fn.length + 1) : "lib/" + f);
  const out = {};
  for (const f of files) {
    let src = f.endsWith("rever-api/code.ts") ? codeModule(gs) : readFileSync(join(FN, f), "utf8");
    src = src.replace(IMPORT_RE, (all, pre, q, spec) => {
      const target = place(normalize(join(dirname(f), spec)).replace(/\\/g, "/"));
      let rel = relative(dirname(place(f)), target).replace(/\\/g, "/");
      if (!rel.startsWith(".")) rel = "./" + rel;
      return `${pre}${q}${rel}${q}`;
    });
    out[place(f)] = src;
  }
  return out;
}

/** בדיקות לפני כתיבה: כל ייבוא יחסי נמצא בחבילה, אין fetch לקוד מבחוץ, אותו Code.gs בכולן */
export function verify(bundles) {
  const problems = [];
  const hashes = new Set();
  for (const [fn, files] of Object.entries(bundles)) {
    for (const [p, src] of Object.entries(files)) {
      for (const m of src.matchAll(IMPORT_RE)) {
        const t = normalize(join(dirname(p), m[3])).replace(/\\/g, "/");
        if (!(t in files)) problems.push(`${fn}/${p}: ${m[3]} לא בחבילה`);
      }
      if (/raw\.githubusercontent|api\.github\.com|github\.com\/[^"'\s]*\/Code\.gs/i.test(src)) problems.push(`${fn}/${p}: הפניה ל-GitHub`);
      if (p.endsWith("code.ts")) hashes.add(sha(src));
    }
    if (!files["index.ts"]) problems.push(`${fn}: אין index.ts`);
  }
  if (hashes.size > 1) problems.push("Code.gs שונה בין הפונקציות");
  return problems;
}

export async function build({ write = true } = {}) {
  const raw = readFileSync(join(ROOT, "apps-script/Code.gs"), "utf8");
  const gs = stripGs(raw);
  // הקוד המקוצר רץ ומתנהג כמו המקור (אותן טבלאות, אותה פעולה)
  const { createRuntime } = await import(join(ROOT, "supabase/functions/rever-api/runtime.ts"));
  const { deps } = await import(join(ROOT, "supabase/functions/rever-api/deps.ts"));
  const a = createRuntime(gs, deps), b = createRuntime(raw, deps);
  if (JSON.stringify(a.tables()) !== JSON.stringify(b.tables())) throw new Error("Code.gs המקוצר: טבלאות שונות מהמקור");
  const empty = { tables: Object.fromEntries(a.tables().map((t) => [t, []])), config: {} };
  if (a.post(empty, JSON.stringify({ action: "staff" })).body !== b.post(empty, JSON.stringify({ action: "staff" })).body) throw new Error("Code.gs המקוצר: תשובה שונה");
  const bundles = Object.fromEntries(FUNCTIONS.map((fn) => [fn, bundle(fn, gs)]));
  const problems = verify(bundles);
  if (problems.length) throw new Error("החבילה לא תקינה:\n" + problems.join("\n"));
  const manifest = {
    code_gs_sha256: sha(raw),
    code_gs_bytes: { source: raw.length, deployed: gs.length },
    functions: Object.fromEntries(Object.entries(bundles).map(([fn, files]) => [fn, { entrypoint: "index.ts", files: Object.fromEntries(Object.entries(files).map(([p, s]) => [p, { bytes: Buffer.byteLength(s), sha256: sha(s).slice(0, 16) }])), total_bytes: Object.values(files).reduce((n, s) => n + Buffer.byteLength(s), 0) }])),
  };
  if (write) {
    const dist = join(ROOT, "dist/deploy");
    rmSync(dist, { recursive: true, force: true });
    for (const [fn, files] of Object.entries(bundles))
      for (const [p, s] of Object.entries(files)) {
        mkdirSync(dirname(join(dist, fn, p)), { recursive: true });
        writeFileSync(join(dist, fn, p), s);
      }
    writeFileSync(join(dist, "manifest.json"), JSON.stringify(manifest, null, 2));
  }
  return { bundles, manifest };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  build({ write: !process.argv.includes("--check") })
    .then(({ manifest }) => {
      for (const [fn, m] of Object.entries(manifest.functions)) console.log(`✓ ${fn}: ${Object.keys(m.files).length} קבצים, ${(m.total_bytes / 1024).toFixed(0)}KB`);
      console.log(`  Code.gs ${manifest.code_gs_sha256.slice(0, 16)} (${(manifest.code_gs_bytes.deployed / 1024).toFixed(0)}KB מתוך ${(manifest.code_gs_bytes.source / 1024).toFixed(0)}KB)`);
      if (!process.argv.includes("--check")) console.log("  → dist/deploy/<function>/ (entrypoint index.ts) + dist/deploy/manifest.json");
    })
    .catch((e) => (console.error("✗", e.message), process.exit(1)));
}
