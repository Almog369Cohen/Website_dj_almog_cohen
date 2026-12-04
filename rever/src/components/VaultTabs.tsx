"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** "הכספת" (גל וליאל בלבד): כספים ומאזן, כשתי לשוניות של אותו מקום */
export function VaultTabs() {
  const path = usePathname();
  const tabs = [
    { href: "/finance", label: "💰 כספים" },
    { href: "/balance", label: "📊 מאזן" },
  ];
  return (
    <div className="vault-tabs" role="tablist" aria-label="כספת">
      <span className="vault-lock">🔒 כספת · גל וליאל בלבד</span>
      {tabs.map((t) => (
        <Link key={t.href} role="tab" aria-selected={path.startsWith(t.href)} className={path.startsWith(t.href) ? "on" : ""} href={t.href}>
          {t.label}
        </Link>
      ))}
    </div>
  );
}
