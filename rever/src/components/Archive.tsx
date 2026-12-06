"use client";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import type { Lead } from "@/lib/types";

/**
 * ארכיון במקום מחיקה: "העבר לארכיון" מסתיר את הליד מכל הרשימות (מי שיש לו הרשאת מחיקה).
 * משחזרים ממסך הארכיון בלידים. מחיקה סופית: רק מנהל, רק מהארכיון, עם פירוט מה נמחק.
 */
export function useArchive() {
  const { allDb, updateLead, remove, log, can, me, toast } = useStore();
  const canArchive = can("delete");
  const isAdmin = me?.role === "admin";
  const archive = async (l: Lead) => {
    if (!confirm(`להעביר את ${l.name} לארכיון?\n\nהליד ייעלם מכל הרשימות (לידים, אירועים, יומן). אפשר לשחזר מהארכיון בכל רגע, ושום דבר לא נמחק.`)) return false;
    const ok = await updateLead(l, { archived_at: new Date().toISOString() });
    if (ok === false) return false;
    await log(l.id, "status", "הועבר לארכיון");
    toast(`${l.name} הועבר לארכיון`);
    return true;
  };
  const restore = async (l: Lead) => {
    const ok = await updateLead(l, { archived_at: undefined });
    if (ok === false) return false;
    await log(l.id, "status", "שוחזר מהארכיון");
    toast(`${l.name} שוחזר ✓`);
    return true;
  };
  const deleteForever = async (l: Lead) => {
    const plan = allDb.event_plans.find((p) => p.id === l.id);
    const guests = (allDb.guests ?? []).filter((g) => g.lead_id === l.id).length;
    const files = allDb.files.filter((f) => f.lead_id === l.id).length;
    const acts = allDb.activities.filter((a) => a.lead_id === l.id).length;
    const what = [
      "פרטי הליד",
      plan && "כרטיס האירוע (לו״ז, ספקים, הכנה, קישור לזוג)",
      guests && `${guests} מוזמנים`,
      files && `${files} מסמכים`,
      acts && `${acts} רשומות היסטוריה`,
      "הסכומים והתשלומים",
    ]
      .filter(Boolean)
      .map((x) => "• " + x)
      .join("\n");
    if (!confirm(`מחיקה סופית של ${l.name}\n\nיימחקו לצמיתות:\n${what}\n\nאין דרך לשחזר.`)) return false;
    await remove("leads", l.id);
    return true;
  };
  return { canArchive, isAdmin, archive, restore, deleteForever };
}

/** בכרטיס הליד: "העבר לארכיון", או (כשהוא בארכיון) שחזור + מחיקה סופית למנהל */
export function ArchiveActions({ l }: { l: Lead }) {
  const router = useRouter();
  const { canArchive, isAdmin, archive, restore, deleteForever } = useArchive();
  if (!canArchive) return null;
  if (!l.archived_at)
    return (
      <button className="btn sm" style={{ marginTop: 14 }} onClick={async () => (await archive(l)) && router.push("/leads")}>
        🗄️ העבר לארכיון
      </button>
    );
  return (
    <div className="row" style={{ gap: 8, marginTop: 14, flexWrap: "wrap" }}>
      <button className="btn sm pri" onClick={() => restore(l)}>
        ↩️ שחזור מהארכיון
      </button>
      {isAdmin && (
        <button className="btn sm danger" onClick={async () => (await deleteForever(l)) && router.push("/leads?view=archive")}>
          מחיקה סופית
        </button>
      )}
    </div>
  );
}
