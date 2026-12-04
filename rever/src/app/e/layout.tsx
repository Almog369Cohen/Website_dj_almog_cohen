import type { Metadata, Viewport } from "next";
import { Rubik } from "next/font/google";
import "./portal.css";

const rubik = Rubik({ subsets: ["hebrew", "latin"], weight: ["300", "400", "500", "600", "700"], variable: "--font-rubik" });
const BASE = process.env.REVER_BASE_PATH || "";

// לזוג אפליקציה משלו: "הוספה למסך הבית" פותחת את /e בצבעי שמנת, לא את מערכת הצוות
export const metadata: Metadata = {
  title: "האירוע שלכם",
  robots: { index: false, follow: false },
  manifest: `${BASE}/e.webmanifest`,
  appleWebApp: { capable: true, title: "האירוע שלנו", statusBarStyle: "default" },
};
export const viewport: Viewport = { themeColor: "#faf6ef" };

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return <div className={`portal ${rubik.variable}`}>{children}</div>;
}
