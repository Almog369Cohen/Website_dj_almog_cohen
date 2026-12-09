"use client";
/** הלוגו של רבר. tone="light": לבן (על התפריט הכהה). tone="dark": כהה (על רקע בהיר: כניסה, סרגל בטלפון) */
const BASE = process.env.NEXT_PUBLIC_REVER_BASE || "";

export function BrandLogo({ size = "md", tone = "dark" }: { size?: "sm" | "md" | "lg"; tone?: "light" | "dark" }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={"brand-logo " + size} src={`${BASE}/brand/rever-logo-${tone === "light" ? "white" : "dark"}.png`} alt="Rever Dream Productions" width={480} height={255} />;
}
