/** @type {import('next').NextConfig} */
// REVER_STATIC=1 → גרסת דמו סטטית (בלי שרת), למשל לכתובת /demo/rever באתר אחר
const isStatic = process.env.REVER_STATIC === "1";
const nextConfig = isStatic
  ? { reactStrictMode: true, output: "export", basePath: process.env.REVER_BASE_PATH || "", images: { unoptimized: true } }
  : {
      reactStrictMode: true,
      output: "standalone",
      // כותרות אבטחה: בלי הטמעה במסגרת של אתר אחר, בלי להעביר את הכתובת (בדף הזוג יש בה את הקישור האישי) לאתרים אחרים
      async headers() {
        return [
          {
            source: "/:path*",
            headers: [
              { key: "X-Frame-Options", value: "DENY" },
              { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
              { key: "Referrer-Policy", value: "no-referrer" },
              { key: "X-Content-Type-Options", value: "nosniff" },
            ],
          },
        ];
      },
    };
export default nextConfig;
