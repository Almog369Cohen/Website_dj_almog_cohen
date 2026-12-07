"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** "הכספת": כספים ומאזן (הרשאת "כספת" + מצב מנהל פתוח) */
export function VaultTabs() {
  const path = usePathname();
  const tabs = [{ href: "/finance", label: "💰 כספים" }, { href: "/balance", label: "📊 מאזן" }];
  return (
    <div className="vault-tabs" role="tablist" aria-label="כספת">
      <span className="vault-lock">🔒 כספת</span>
      {tabs.length > 1 &&
        tabs.map((t) => (
          <Link key={t.href} role="tab" aria-selected={path.startsWith(t.href)} className={path.startsWith(t.href) ? "on" : ""} href={t.href}>
            {t.label}
          </Link>
        ))}
    </div>
  );
}
