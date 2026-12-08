/** @type {import('next').NextConfig} */
// REVER_STATIC=1 → גרסת דמו סטטית (בלי שרת), למשל לכתובת /demo/rever באתר אחר
const isStatic = process.env.REVER_STATIC === "1";
// גרסה (בדיווח שגיאות ובעדכון האפליקציה): קומיט מה-CI, אחרת זמן הבנייה
const version = (process.env.GITHUB_SHA || "").slice(0, 7) || new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
const env = { NEXT_PUBLIC_REVER_VERSION: version, NEXT_PUBLIC_REVER_BASE: process.env.REVER_BASE_PATH || "" };
const nextConfig = isStatic
  ? { env, reactStrictMode: true, output: "export", basePath: process.env.REVER_BASE_PATH || "", images: { unoptimized: true } }
  : {
      env,
      reactStrictMode: true,
      output: "standalone",
      // כותרות אבטחה: בלי הטמעה במסגרת של אתר אחר, בלי להעביר את הכתובת (בדף הזוג יש בה את הקישור האישי) לאתרים אחרים
      async headers() {
        return [
          {
            source: "/:path*",
            headers: [
              // רק מסגרת מאותו מקור: התצוגה המקדימה בכרטיס האירוע טוענת את /e בתוך iframe
              { key: "X-Frame-Options", value: "SAMEORIGIN" },
              { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
              { key: "Referrer-Policy", value: "no-referrer" },
              { key: "X-Content-Type-Options", value: "nosniff" },
              { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
              { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
            ],
          },
        ];
      },
    };
export default nextConfig;
