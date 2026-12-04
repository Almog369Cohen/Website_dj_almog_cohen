"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useStore } from "@/lib/store";

/** "הכספת": כספים (הרשאת כספים) ומאזן (גל וליאל בלבד: הלשונית לא מופיעה לאחרים) */
export function VaultTabs() {
  const path = usePathname();
  const { me } = useStore();
  const admin = me?.role === "admin";
  const tabs = [{ href: "/finance", label: "💰 כספים" }, ...(admin ? [{ href: "/balance", label: "📊 מאזן" }] : [])];
  return (
    <div className="vault-tabs" role="tablist" aria-label="כספת">
      <span className="vault-lock">🔒 כספת{path.startsWith("/balance") ? " · גל וליאל בלבד" : ""}</span>
      {tabs.length > 1 &&
        tabs.map((t) => (
          <Link key={t.href} role="tab" aria-selected={path.startsWith(t.href)} className={path.startsWith(t.href) ? "on" : ""} href={t.href}>
            {t.label}
          </Link>
        ))}
    </div>
  );
}
