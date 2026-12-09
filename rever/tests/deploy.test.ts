// חבילות הפריסה (scripts/build-deploy.mjs): עצמאיות (כל ייבוא בתוך החבילה), אותו Code.gs בכל הפונקציות,
// בלי הפניה ל-GitHub, והחבילה של rever-api באמת רצה (מתיקייה זמנית, מחוץ לריפו)
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
// @ts-expect-error סקריפט JS
import { build, verify, stripGs, FUNCTIONS } from "../scripts/build-deploy.mjs";
// @ts-expect-error סקריפט JS
import { headersFor, hashOf } from "../scripts/csp-headers.mjs";

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  await fn();
  console.log(`✓ ${++n}. ${name}`);
};
type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

(async () => {
  const { bundles, manifest } = await build({ write: false });
  await ok("שלוש חבילות, לכל אחת index.ts; כל ייבוא יחסי בתוך החבילה; בלי GitHub", () => {
    assert.deepEqual(Object.keys(bundles), FUNCTIONS);
    assert.deepEqual(verify(bundles), []);
    for (const fn of FUNCTIONS) assert.ok(bundles[fn]["index.ts"], fn);
    assert.deepEqual(verify({ x: { "index.ts": 'import a from "./missing.ts";\nfetch("https://raw.githubusercontent.com/a/b/main/apps-script/Code.gs")' } }).length, 2); // הבדיקה עצמה תופסת
  });
  await ok("אותו Code.gs בכל הפונקציות, ונבנה עכשיו מ-apps-script/Code.gs (rever-mcp לא עם עותק ישן)", () => {
    const codes = FUNCTIONS.map((fn: string) => Object.entries(bundles[fn] as R).find(([p]) => p.endsWith("code.ts"))![1] as string);
    assert.equal(new Set(codes).size, 1);
    const gs = readFileSync(new URL("../apps-script/Code.gs", import.meta.url), "utf8");
    assert.ok(codes[0].includes(JSON.stringify(stripGs(gs)).slice(1, 200)));
    assert.equal(manifest.code_gs_bytes.source, gs.length);
    assert.ok(manifest.code_gs_bytes.deployed < gs.length);
  });
  await ok("החבילה של rever-api רצה מתיקייה זמנית: מנהל ראשון, כניסה, שמירה וטעינה", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rever-deploy-"));
    for (const [p, s] of Object.entries(bundles["rever-api"] as Record<string, string>)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), s);
    }
    const { createRuntime } = await import(join(dir, "runtime.ts"));
    const { deps } = await import(join(dir, "deps.ts"));
    const source = (await import(join(dir, "code.ts"))).default;
    const rt = createRuntime(source, deps);
    let store: R = { tables: Object.fromEntries(rt.tables().map((t: string) => [t, []])), config: { SECRET: "s".repeat(64) } };
    const call = (b: object) => {
      const r = rt.post(store, JSON.stringify(b));
      store = rt.apply(store, r.changes, r.config);
      return JSON.parse(r.body);
    };
    const tok = call({ action: "setup_first", name: "גל", pin: "123456" }).token;
    assert.ok(tok);
    assert.ok(call({ action: "upsert", token: tok, table: "leads", row: { id: "L1", name: "בדיקה", phone: "050", status: "new", event_type: "חתונה", source: "x", created_at: new Date().toISOString() } }).ok);
    assert.equal(call({ action: "load", token: tok }).db.leads[0].name, "בדיקה");
  });
  await ok("CSP (_headers): לכל דף ה-sha256 של הסקריפטים המוטמעים שלו בלבד, בלי unsafe-inline; connect-src = האתר + השרת (https + wss); בלי CSP בכלל הכללי", () => {
    const dir = mkdtempSync(join(tmpdir(), "rever-csp-"));
    mkdirSync(join(dir, "leads"));
    writeFileSync(join(dir, "index.html"), '<html><script src="/a.js"></script><script>self.a=1</script></html>');
    writeFileSync(join(dir, "leads.html"), "<html><script>self.b=2</script><script>self.c=3</script></html>");
    const txt = headersFor(dir, "/demo/rever", "https://abc.supabase.co/functions/v1/rever-api");
    const rule = (path: string) => txt.split("\n").findIndex((l: string) => l === path);
    const cspAt = (path: string) => txt.split("\n")[rule(path) + 1];
    assert.ok(rule("/demo/rever/leads") >= 0 && rule("/demo/rever/leads.html") >= 0 && rule("/demo/rever/") >= 0 && rule("/demo/rever") >= 0);
    assert.ok(cspAt("/demo/rever/leads").includes(hashOf("self.b=2")) && cspAt("/demo/rever/leads").includes(hashOf("self.c=3")));
    assert.ok(!cspAt("/demo/rever/leads").includes(hashOf("self.a=1")));
    assert.ok(cspAt("/demo/rever/").includes(hashOf("self.a=1")));
    assert.ok(!txt.includes("unsafe-inline';") || !/script-src[^;]*unsafe-inline/.test(txt));
    assert.match(cspAt("/demo/rever/leads"), /connect-src 'self' https:\/\/abc\.supabase\.co wss:\/\/abc\.supabase\.co/);
    assert.match(cspAt("/demo/rever/leads"), /frame-ancestors 'none'/);
    const general = txt.split("\n/demo")[0];
    assert.ok(general.startsWith("/*") && !general.includes("Content-Security-Policy") && general.includes("X-Content-Type-Options: nosniff"));
    assert.ok(general.includes("Strict-Transport-Security: max-age=31536000; includeSubDomains") && general.includes("Cross-Origin-Opener-Policy: same-origin"), "HSTS + COOP");
  });
  console.log(`כל ${n} בדיקות חבילות הפריסה עברו`);
})().catch((e) => {
  console.error("✗", e);
  process.exit(1);
});
