"use client";
/** הלוגו של רבר. tone="light": לבן (על התפריט הכהה). tone="dark": כהה (על רקע בהיר: כניסה, סרגל בטלפון) */
const BASE = process.env.NEXT_PUBLIC_REVER_BASE || "";

export function BrandLogo({ size = "side", tone = "dark" }: { size?: "bar" | "side" | "login"; tone?: "light" | "dark" }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={"brand-logo bl-" + size} src={`${BASE}/brand/rever-logo-${tone === "light" ? "white" : "dark"}.png`} alt="Rever Dream Productions" width={480} height={255} />;
}
