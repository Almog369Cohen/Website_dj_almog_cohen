/* רבר: עבודה בלי רשת (service worker).
 * - מעטפת האפליקציה: כל דף שנפתח נשמר (רשת קודם, ואם אין רשת — העותק השמור; דף שלא נפתח מעולם → offline.html).
 * - _next/static: קבצים עם hash בשם, לא משתנים → מהמטמון קודם.
 * - לא נוגעים בקריאות לשרת (rever-api / Supabase / /api/): השמירות עוברות דרך תור השליחה (outbox) של האפליקציה.
 * - גרסה חדשה: ה-worker החדש מחכה, והאפליקציה מציגה "גרסה חדשה ↻". לחיצה → SKIP_WAITING → רענון.
 */
const VERSION = new URL(self.location.href).searchParams.get("v") || "0";
const SCOPE = new URL(self.registration.scope).pathname; // למשל /demo/rever/ או /
const SHELL = "rever-shell-" + VERSION;
const STATIC = "rever-static"; // קבצים עם hash: משותף לכל הגרסאות, מתנקה כשמתמלא
const OFFLINE = SCOPE + "offline.html";
const PRECACHE = [OFFLINE, SCOPE, ...["today", "leads", "calendar", "tasks", "events"].map((p) => SCOPE + p)];
/** מפתח לדף: בלי ?id= (הדף זהה, הנתונים נטענים בדפדפן) ובלי / בסוף */
const pageKey = (u) => u.origin + (u.pathname !== SCOPE && u.pathname.endsWith("/") ? u.pathname.slice(0, -1) : u.pathname);

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(SHELL).then((c) =>
      // דף אחד שנכשל לא מפיל את ההתקנה (חוץ מדף ה"אין רשת")
      Promise.all([
        c.add(new Request(OFFLINE, { cache: "reload" })),
        ...PRECACHE.slice(1).map((p) =>
          fetch(new Request(p, { cache: "reload" }))
            .then(async (r) => {
              if (!r.ok) return;
              await c.put(pageKey(new URL(p, self.location.href)), r.clone());
              await cacheAssets(await r.text()); // ה-JS / CSS של הדף, כדי שיעלה גם בלי רשת
            })
            .catch(() => {}),
        ),
      ]),
    ),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("rever-shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "SKIP_WAITING") self.skipWaiting();
});

const isStatic = (u) => u.pathname.startsWith(SCOPE + "_next/static/") || /\.(png|svg|ico|woff2?|webmanifest)$/.test(u.pathname);

/** הקבצים הסטטיים שדף HTML טוען (src= / href= ל-_next/static) → למטמון */
async function cacheAssets(html) {
  const c = await caches.open(STATIC);
  const urls = [...new Set([...html.matchAll(/(?:src|href)="([^"]*\/_next\/static\/[^"]+)"/g)].map((m) => new URL(m[1], self.location.href).href))];
  await Promise.all(urls.map(async (u) => (await c.match(u)) || c.add(u).catch(() => {})));
}

async function trimStatic() {
  const c = await caches.open(STATIC);
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - 400))) await c.delete(k);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  // רק מהאתר עצמו. השרת (Supabase, rever-api) ו-/api/ — תמיד ישר לרשת, בלי מטמון
  if (u.origin !== self.location.origin || !u.pathname.startsWith(SCOPE) || u.pathname.startsWith(SCOPE + "api/")) return;

  if (req.mode === "navigate") {
    e.respondWith(
      (async () => {
        const key = pageKey(u);
        try {
          const res = await fetch(req);
          if (res.ok && res.type === "basic") (await caches.open(SHELL)).put(key, res.clone());
          return res;
        } catch {
          const c = await caches.open(SHELL);
          return (await c.match(key)) || (await c.match(OFFLINE)) || Response.error();
        }
      })(),
    );
    return;
  }

  if (isStatic(u)) {
    e.respondWith(
      (async () => {
        const c = await caches.open(STATIC);
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && res.type === "basic") {
          c.put(req, res.clone());
          if (Math.random() < 0.05) trimStatic();
        }
        return res;
      })(),
    );
    return;
  }
  // RSC / txt של Next (מעבר בין דפים): רשת קודם, ובלי רשת — מה ששמור
  if (u.pathname.endsWith(".txt") || u.searchParams.has("_rsc")) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // עותק נלקח מיד (לפני שהדף קורא את התשובה). אחרת: "Response body is already used"
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(SHELL).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match(req)) || Response.error()),
    );
  }
});
