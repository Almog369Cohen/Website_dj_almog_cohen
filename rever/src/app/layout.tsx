import type { Metadata, Viewport } from "next";
import { Frank_Ruhl_Libre, Heebo } from "next/font/google";
import "./globals.css";

// משתנה (variable): קובץ אחד לכל המשקלים במקום 5
const heebo = Heebo({ subsets: ["hebrew", "latin"], variable: "--font-heebo", display: "swap" });
const frank = Frank_Ruhl_Libre({ subsets: ["hebrew", "latin"], weight: ["500", "700"], variable: "--font-frank", display: "swap", preload: false }); // רק בדף הזוג ובמספר אחד במשימות

const BASE = process.env.REVER_BASE_PATH || "";
export const metadata: Metadata = {
  title: "רבר הפקות",
  description: "רבר הפקות",
  applicationName: "רבר הפקות",
  // קישורים יוצאים (וואטסאפ, Drive, אינסטגרם) לא מקבלים את כתובת הדף, שיש בה קישור אישי של זוג
  referrer: "no-referrer",
  // אייפון: "הוספה למסך הבית" נפתח כאפליקציה מלאה, עם האייקון והשם
  appleWebApp: { capable: true, title: "רבר", statusBarStyle: "black" },
  icons: {
    icon: [{ url: `${BASE}/icons/favicon-32.png`, sizes: "32x32", type: "image/png" }, { url: `${BASE}/icons/icon-192.png`, sizes: "192x192", type: "image/png" }],
    apple: [{ url: `${BASE}/icons/apple-touch-icon.png`, sizes: "180x180" }],
  },
  formatDetection: { telephone: false },
  other: { "apple-mobile-web-app-capable": "yes" }, // אייפונים ישנים (לפני iOS 16.4) מזהים רק את התג הזה
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#14171f" }; // cover: מסך מלא באייפון, הריווח לפי safe-area-inset

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he-IL" dir="rtl" className={`${heebo.variable} ${frank.variable}`}>
      <body>{children}</body>
    </html>
  );
}
