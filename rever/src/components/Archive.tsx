"use client";
import { friendlyError } from "@/lib/errors";
import { useCallback, useEffect, useState } from "react";
import { askConfirm } from "@/lib/confirm";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import type { RecycleItem } from "@/lib/repo";
import type { Lead } from "@/lib/types";
import { shortDate } from "@/lib/format";

/**
 * ארכיון במקום מחיקה: "העבר לארכיון" מסתיר את הליד מכל הרשימות (מי שיש לו הרשאת מחיקה).
 * משחזרים ממסך הארכיון בלידים. מחיקה סופית: רק מנהל, רק מהארכיון, עם פירוט מה נמחק.
 */
export function useArchive() {
  const { allDb, updateLead, remove, log, can, me, toast, recycle } = useStore();
  const canArchive = can("delete");
  const isAdmin = me?.role === "admin";
  const archive = async (l: Lead) => {
    if (!(await askConfirm({ title: `להעביר את ${l.name} לארכיון?`, body: "הליד ייעלם מכל הרשימות (לידים, אירועים, יומן). אפשר לשחזר מהארכיון בכל רגע, ושום דבר לא נמחק.", verb: "העברה לארכיון" }))) return false;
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
    // מול השרת: ל"נמחקו לאחרונה" ל-30 יום (מנהל משחזר). במצב מקומי: מחיקה מיידית
    const body = recycle
      ? `הליד יעבור ל"נמחקו לאחרונה" ל-30 יום, ואז יימחק לצמיתות עם:\n${what}\n\nעד אז מנהל יכול לשחזר מסל המחזור (בארכיון).`
      : `יימחקו לצמיתות:\n${what}\n\nאין דרך לשחזר.`;
    if (!(await askConfirm({ title: recycle ? `למחוק את ${l.name}?` : `מחיקה סופית של ${l.name}?`, body, verb: recycle ? "מחיקה" : "מחיקה סופית" }))) return false;
    await remove("leads", l.id);
    if (recycle) toast(`${l.name} עבר ל"נמחקו לאחרונה"`);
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
          🗑️ מחיקה
        </button>
      )}
    </div>
  );
}

/** סל מחזור (מנהלים, מול השרת): לידים שנמחקו או אוחדו ב-30 הימים האחרונים. שחזור / מחיקה לצמיתות */
export function RecycleBin() {
  const { recycle, me, reload, toast, allDb } = useStore();
  const [items, setItems] = useState<RecycleItem[] | null>(null);
  const [days, setDays] = useState(30);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!recycle) return;
    try {
      const r = await recycle.list();
      setItems(r.items);
      setDays(r.days);
      setErr(null);
    } catch (e) {
      setErr(friendlyError(e));
    }
  }, [recycle]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  if (!recycle || me?.role !== "admin") return null;
  const act = async (it: RecycleItem, what: "restore" | "purge") => {
    if (what === "purge" && !(await askConfirm({ title: `למחוק את ${it.name} לצמיתות עכשיו?`, body: "הליד וכל מה ששייך לו יימחקו. אין דרך לשחזר.", verb: "מחיקה סופית" }))) return;
    setBusy(it.id);
    try {
      await (what === "restore" ? recycle.restore(it.id) : recycle.purge(it.id));
      toast(what === "restore" ? `${it.name} שוחזר ✓` : `${it.name} נמחק לצמיתות`);
      await refresh();
      if (what === "restore") await reload(); // הליד ומה ששייך לו חוזרים למסך
    } catch (e) {
      toast(friendlyError(e));
    } finally {
      setBusy(null);
    }
  };
  const left = (at: string) => Math.max(0, days - Math.floor((Date.now() - new Date(at).getTime()) / 864e5));
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <h2>🗑️ נמחקו לאחרונה (30 יום)</h2>
      <p className="muted" style={{ fontSize: 13.5, marginBottom: 8 }}>
        לידים שנמחקו או אוחדו עם ליד כפול. נשמרים {days} יום ואז נמחקים לצמיתות. רק מנהלים רואים את הסל.
      </p>
      {err && <div className="empty">{err}</div>}
      {(items ?? []).map((it) => {
        const into = it.merged_into ? allDb.leads.find((l) => l.id === it.merged_into)?.name : null;
        return (
          <div key={it.id} className="row" style={{ justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid var(--line2)", flexWrap: "wrap", gap: 8 }}>
            <span>
              <b>{it.name}</b>
              <small className="muted">
                {" "}
                · {it.merged_into ? `אוחד${into ? ` לתוך ${into}` : ""}` : "נמחק"} ב-{shortDate(it.deleted_at.slice(0, 10))}
                {it.deleted_by ? ` · ${it.deleted_by}` : ""} · עוד {left(it.deleted_at)} ימים
              </small>
            </span>
            <span className="row" style={{ gap: 6 }}>
              <button className="btn sm pri" disabled={busy === it.id} onClick={() => act(it, "restore")}>
                ♻️ {it.merged_into ? "ביטול איחוד" : "שחזור"}
              </button>
              <button className="btn sm danger" disabled={busy === it.id} onClick={() => act(it, "purge")}>
                מחיקה לצמיתות
              </button>
            </span>
          </div>
        );
      })}
      {items && items.length === 0 && <div className="empty">הסל ריק</div>}
    </div>
  );
}
