import type { MetadataRoute } from "next";

export const dynamic = "force-static";
const BASE = process.env.REVER_BASE_PATH || "";

/** התקנה למסך הבית (אייפון ואנדרואיד): נפתח כמו אפליקציה, בלי שורת כתובת */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "רבר הפקות",
    short_name: "רבר",
    description: "מערכת הניהול של רבר הפקות",
    lang: "he",
    dir: "rtl",
    start_url: `${BASE}/today`,
    scope: `${BASE}/`,
    display: "standalone",
    background_color: "#14171f",
    theme_color: "#14171f",
    icons: [
      { src: `${BASE}/icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${BASE}/icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${BASE}/icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
