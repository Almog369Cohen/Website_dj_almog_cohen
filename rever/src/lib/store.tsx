"use client";
import { setCheckTemplate } from "./events";
import { friendlyError } from "./errors";
import { handlingOf } from "./leadSheet";
import type { BulkItem, BulkResult } from "./leadBulk";
import { ack, outboxKey, overlay, rebaseRow, type Restorable, type Unsent } from "./unsent";
import { sameValue } from "./merge";
import { applyOp, diffOps, type Op, type Row } from "../../supabase/functions/rever-api/patchOps";
import { draftCount } from "./drafts";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Activity, ActivityKind, DB, EventPlan, Lead, LeadStatus, Member, Perm, Settings, Table, TaskView } from "./types";
import { useAuth } from "./auth";
import { memberCan, statusLabel, TABLES } from "./types";
import { deletedOf, errorCode, makeRepo, partialOf, type CardLoad, type Repo } from "./repo";
import { emptyDB } from "./seed";
import { uid } from "./format";
import { freshLoad } from "./freshLoad";
import type { ClientTask } from "./tasks";

interface Store {
  db: DB;
  ready: boolean;
  error: string | null;
  mode: Repo["mode"];
  settings: Settings;
  /** המשתמש המחובר (undefined = אין לו גישה) */
  me?: Member;
  can(perm: Perm): boolean;
  reload(): Promise<void>;
  /** רענון ברקע (לא מחכה, לא דורס שמירות): אחרי נקישה בערוץ המשרד */
  refreshAll(): void;
  /** מסך שבו עובדים יחד (כרטיס אירוע): רענון מהיר (15 שניות) כל עוד הוא פתוח. מחזיר פונקציית ביטול */
  watch(): () => void;
  /** false = השמירה נכשלה (כבר הוצגה הודעה והנתונים נטענו מחדש) */
  /**
   * from = השורה כפי שהייתה כשהמשתמש התחיל לערוך (חלון עריכה). אז נשלחים רק השדות שהוא שינה מאז, על גבי
   * השורה העדכנית, ו"מה שראיתי" לכל שדה הוא מה שהיה בחלון: שדה שמישהו אחר שינה בינתיים לא נדרס בשקט
   */
  save<T extends Table>(table: T, row: DB[T][number], from?: DB[T][number]): Promise<boolean | void>;
  remove(table: Table, id: string): Promise<void>;
  /** המשימות של הזוג: נשמרות במסלול נפרד עם גרסה */
  saveTasks(planId: string, tasks: ClientTask[], dismissed: string[]): Promise<void>;
  /** מוזמנים באצווה אחת. שגיאה עוברת למסך (לא נבלעת), והנתונים נטענים מחדש בכל מקרה */
  saveGuests(leadId: string, input: { upserts: unknown[]; deletes: string[] }): Promise<void>;
  /** "אולי כפול" (undefined = לא זמין בשרת הזה). שגיאה עוברת למסך */
  leadDup?: (op: "merge" | "dismiss", input: { keep: string; other: string; role?: string }) => Promise<void>;
  recatCal?: (from: string, to: string) => Promise<{ moved: number }>;
  /** "איחוד ספקים" / ביטול (undefined = לא זמין בשרת הזה). שגיאה עוברת למסך */
  supplierMerge?: (op: "merge" | "unmerge", input: { keep?: string; other: string }) => Promise<void>;
  /** "משימות שוטפות": התצוגה שלי (נשמרת אצלי בשרת, עוברת בין מכשירים). "" = ברירת המחדל של הצוות */
  setMyTaskView(v: TaskView | ""): Promise<void>;
  calDone?: (id: string, done: boolean) => Promise<void>;
  /** קישור פגישה ביומן לזוג (רק במערכת, גם פריט מגוגל). null = ביטול */
  calLink?: (id: string, leadId: string | null, prev?: string | null) => Promise<void>;
  /** כמה לידים בבת אחת; מחזיר את הערכים הקודמים (לביטול). undefined = לא זמין במצב הזה */
  leadsBulk?: (items: BulkItem[], note: string) => Promise<BulkResult>;
  log(lead_id: string, kind: ActivityKind, text: string): Promise<boolean | void>;
  setStatus(lead: Lead, status: LeadStatus): Promise<void>;
  updateLead(lead: Lead, patch: Partial<Lead>): Promise<boolean | void>;
  /** כולל לידים בארכיון (לכרטיס הליד, לשחזור) */
  lead(id?: string): Lead | undefined;
  /** לידים שהועברו לארכיון: מוסתרים מכל הרשימות (db.leads בלעדיהם), רק במסך הארכיון */
  archived: Lead[];
  /** כל הנתונים כולל הארכיון: לגיבוי */
  allDb: DB;
  resetDemo?: () => Promise<void>;
  setPin?: (staffId: string, pin: string, oldPin?: string) => Promise<void>;
  cleanDemo?: () => Promise<void>;
  restoreDemo?: (db: DB) => Promise<void>;
  /** הודעה קצרה בתחתית. undo: כפתור "ביטול" (5 שניות) — למשל אחרי "בוצע" או קביעת פולואפ */
  toast(msg: string, opts?: { undo?: () => void; ms?: number }): void;
  toastMsg: string | null;
  toastUndo: (() => void) | null;
  dismissToast(): void;
  /** מחוון שמירה: ממתינים, ומה שהשרת דחה */
  /** stuck: נכשל פעמיים ברצף (אין חיבור / שרת לא עונה): המחוון מציג "ממתין לחיבור" במקום "שומר…" */
  outbox: { waiting: number; stuck: boolean; failed: { key: string; error: string; table: string }[] };
  retryFailed(key: string): void;
  discardFailed(key: string): void;
  /** טוען מחדש רק כרטיס אחד (ליד + כרטיס אירוע). מחזיר גם את פרטי הערוץ החי. null = אין שרת שתומך */
  refreshCard(id: string): Promise<CardLoad | null>;
  /** סל מחזור (מנהלים, רק מול השרת). null = לא זמין */
  recycle: Repo["recycle"] | null;
  /** פריט שמחקתי בזמן שמישהו ערך אותו: "שחזר" */
  restorable: Restorable | null;
  restore(): void;
  dismissRestore(): void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { staffId } = useAuth();
  const repoRef = useRef<Repo | null>(null);
  const [db, setDb] = useState<DB>(emptyDB());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMsg, setToast] = useState<string | null>(null);
  const [toastUndo, setToastUndo] = useState<(() => void) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const dismissToast = useCallback(() => {
    clearTimeout(toastTimer.current);
    setToast(null);
    setToastUndo(null);
  }, []);
  const toast = useCallback((msg: string, opts?: { undo?: () => void; ms?: number }) => {
    setToast(msg);
    setToastUndo(() => opts?.undo ?? null);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => (setToast(null), setToastUndo(null)), opts?.ms ?? (opts?.undo ? 5000 : 3200));
  }, []);

  // כמה שמירות באוויר, ומונה שמתקדם בכל שמירה: רענון ברקע לא דורס שמירה שעוד לא הסתיימה
  const dbRef = useRef(db);
  dbRef.current = db;
  const pending = useRef(0);
  const writeSeq = useRef(0);
  const writes = useRef<Promise<unknown>>(Promise.resolve()); // השמירות שעוד באוויר
  const unsent = useRef(new Map<string, Unsent>()); // שינויים שהשרת עוד לא אישר, לפי שורה
  const unsentSeq = useRef(0);
  // סגירת החלון כשיש שינוי שעוד לא נשמר: הדפדפן שואל לפני שיוצאים
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!unsent.current.size && !draftCount()) return; // גם טקסט שהוקלד ועוד לא נשמר (טיוטות, drafts.ts)
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const load = useCallback(async (background = false) => {
    const repo = repoRef.current!;
    if (background && pending.current) return;
    try {
      const data = await freshLoad({
        loadAll: () => repo.loadAll({ delta: background }),
        waitWrites: () => writes.current.catch(() => {}),
        seq: () => writeSeq.current,
        pending: () => pending.current,
        background,
      });
      if (!data) return; // השמירות לא נגמרות: נשאר עם מה שעל המסך, הרענון הבא יביא את העדכני
      for (const t of TABLES) if (!Array.isArray(data[t])) (data as unknown as Record<string, unknown[]>)[t] = [];
      const partial = partialOf(data) as Table[], deleted = deletedOf(data);
      if (!partial.includes("settings") && !data.settings?.length) data.settings = emptyDB().settings;
      if (!partial.includes("templates") && !data.templates?.length) data.templates = emptyDB().templates;
      // נשמר ואושר, והטעינה כבר כוללת את הגרסה הזאת: לא צריך יותר להציג מעל.
      // ברענון מצטבר: שורה שלא באה = לא השתנתה מאז, נשארת מעל עד שתגיע (או שנמחקה)
      for (const [k, c] of confirm.current) {
        const srv = (data[c.table as Table] as { id: string; row_rev?: number }[]).find((r) => r.id === c.row.id);
        const gone = deleted[c.table]?.includes(c.row.id);
        if (srv ? (Number(srv.row_rev) || 0) >= c.rev : gone || !partial.includes(c.table as Table)) confirm.current.delete(k);
      }
      // מה שהשרת החזיר + שינויים שלי שעוד לא נשמרו (לא נזרקים ברענון) + מה שנשמר ועוד לא הגיע בטעינה.
      // טבלה חלקית (מוזמנים / היסטוריה שבאות לכל כרטיס, או הכל ברענון מצטבר): מה שכבר על המסך נשאר, מה שבא מעדכן, מה שנמחק יוצא
      setDb((prev) => {
        const next = { ...data } as DB;
        for (const t of partial) {
          const fresh = data[t] as { id: string }[];
          const drop = new Set([...fresh.map((r) => r.id), ...(deleted[t] ?? [])]);
          (next as unknown as Record<string, unknown[]>)[t] = [...((prev[t] ?? []) as { id: string }[]).filter((r) => !drop.has(r.id)), ...fresh];
        }
        // ליד שנמחק / עבר ל"נמחקו לאחרונה": גם מה ששייך לו יורד מהמסך
        const goneLeads = new Set(deleted.leads ?? []);
        if (goneLeads.size)
          for (const t of TABLES) {
            const rows = (next as unknown as Record<string, { id: string; lead_id?: string }[]>)[t];
            if (Array.isArray(rows)) (next as unknown as Record<string, unknown[]>)[t] = rows.filter((r) => !goneLeads.has(t === "event_plans" ? r.id : (r.lead_id ?? "")));
          }
        return overlay(overlay(next, confirm.current.values()), unsent.current.values());
      });
      repo.synced?.(data);
      setError(null);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    repoRef.current = makeRepo();
    load();
  }, [load]);

  // גוגל שיטס / Supabase: רענון אוטומטי כדי לראות שינויים של שאר הצוות
  // (כל דקה, כל 15 שניות כשכרטיס אירוע פתוח, + כשחוזרים לחלון)
  const [watchers, setWatchers] = useState(0);
  const watch = useCallback(() => {
    setWatchers((n) => n + 1);
    return () => setWatchers((n) => n - 1);
  }, []);
  useEffect(() => {
    if (!repoRef.current || repoRef.current.mode === "demo") return;
    const tick = () => document.visibilityState === "visible" && load(true);
    const id = setInterval(tick, watchers > 0 ? 15_000 : 60_000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", tick);
    };
  }, [load, ready, watchers]);

  const queues = useRef(new Map<string, Promise<unknown>>());
  const confirm = useRef(new Map<string, Unsent & { rev: number }>()); // נשמר, אבל הטעינה האחרונה עוד מלפני השמירה
  const [outboxVer, setOutboxVer] = useState(0);
  const [restorable, setRestorable] = useState<Restorable | null>(null);
  // התור נשמר במכשיר (שורד רענון / סגירה / ניתוק), לכל עובד ולכל טאב. טאב שנסגר: טאב אחר של אותו עובד ממשיך את התור שלו
  const tabId = useRef("");
  const persistOutbox = useCallback(() => {
    setOutboxVer((v) => v + 1);
    if (!staffId || !tabId.current) return;
    try {
      const k = outboxKey(staffId, tabId.current);
      if (unsent.current.size) localStorage.setItem(k, JSON.stringify([...unsent.current.entries()]));
      else localStorage.removeItem(k);
    } catch {}
  }, [staffId]);

  /** שולח את מה שממתין לשורה. ליד / כרטיס אירוע: פעולות לפי פריט (patch). השאר: השורה עם בסיס, עד 6 ניסיונות בהתנגשות */
  const sendUnsent = useCallback(
    async (key: string) => {
      const u = unsent.current.get(key);
      if (!u || u.error) return; // כבר נשלח, או שהשרת דחה ומחכה להחלטה ("נסה שוב" / "בטל")
      const repo = repoRef.current!;
      const send = async () => {
        let base = u.base as Row;
        const errors: string[] = [];
        // ליד חדש (השרת עוד לא מכיר אותו): שמירה רגילה. כרטיס אירוע חדש: rever_patch יוצר את השורה בעצמו
        const byOps = !!repo.patch && (u.table === "event_plans" || (u.table === "leads" && Object.keys(base).length > 1));
        const { ops, rest } = byOps ? diffOps(u.table, base, u.row) : { ops: [] as Op[], rest: null };
        let rev = 0;
        if (ops.length) {
          const r = await repo.patch!(u.table, u.row.id, ops);
          rev = Number(r.row_rev) || 0;
          let refresh = false;
          r.results.forEach((res, i) => {
            const op = ops[i];
            if (res.status === "denied") return void errors.push(res.error || "אין הרשאה");
            base = applyOp(base, op).row; // מה שהשרת קיבל = הבסיס החדש
            if (res.status === "overwrote" && res.by && res.by !== r.by) (refresh = true), toast(`${res.by} עדכן את זה עכשיו. השינוי שלך נשמר`);
            if (res.status === "gone") (refresh = true), toast(`${res.by || "מישהו"} מחק את הפריט הזה. השינוי לא נשמר`);
            if (res.status === "deleted_edited" && res.item && "col" in op) {
              setRestorable({ table: u.table, id: u.row.id, col: op.col, item: res.item, by: res.by });
              refresh = true;
            }
          });
          if (refresh) setTimeout(() => load(), 0);
        }
        const restCols = rest === null ? null : rest;
        if (restCols === null || restCols.length) {
          // שמירה רגילה: כל השורה (או רק העמודות שלא בפעולות), עם הבסיס. התנגשות: השרת ממזג, עד 6 ניסיונות
          const row = restCols === null ? u.row : ({ ...base, ...Object.fromEntries(restCols.map((c) => [c, u.row[c]])) } as Row);
          let r;
          for (let attempt = 1; ; attempt++) {
            try {
              r = await repo.upsert(u.table as Table, row as never, base as never);
              break;
            } catch (e) {
              if (errorCode(e) !== "conflict" || attempt >= 6) throw e;
              await new Promise((res) => setTimeout(res, 50 + Math.random() * 350));
            }
          }
          base = row;
          if (r && r.notice) {
            toast(r.notice);
            load();
          }
        }
        if (errors.length) {
          // חלק נדחה: מה שעבר כבר בבסיס, ומה שנדחה נשאר מסומן באדום עם הסבר (לא נזרק בשקט)
          const cur = unsent.current.get(key);
          if (cur) unsent.current.set(key, { ...cur, base: base as never, error: [...new Set(errors)].join(" · ") });
          persistOutbox();
          throw Object.assign(new Error(errors[0]), { code: "rejected" });
        }
        ack(unsent.current, key, u);
        if (rev) confirm.current.set(key, { ...u, rev }); // מוצג כמו שנשמר עד שהטעינה מהשרת מגיעה לגרסה הזאת
        persistOutbox();
      };
      // טאב אחד שולח בכל רגע (שני טאבים של אותו עובד לא שולחים את אותו שינוי במקביל)
      const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
      if (locks && staffId) await locks.request("rever-send:" + staffId, send);
      else await send();
    },
    [load, toast, staffId, persistOutbox],
  );

  const enqueue = useCallback(
    async (key: string): Promise<boolean> => {
      try {
        pending.current++;
        writeSeq.current++;
        const w = (queues.current.get(key) ?? Promise.resolve()).then(() => sendUnsent(key)).finally(() => pending.current--);
        queues.current.set(key, w.catch(() => {}));
        writes.current = Promise.allSettled([writes.current, w]);
        await w;
        return !unsent.current.get(key)?.error;
      } catch (e) {
        const code = errorCode(e);
        const u = unsent.current.get(key);
        if (!u) return false;
        if (code === "net" || code === "conflict") {
          // אין חיבור / עומס: לא מוותרים. השינוי נשאר על המסך ובמכשיר, ונשלח שוב (וגם כשחוזר החיבור / חוזרים לחלון)
          u.tries++;
          persistOutbox();
          setTimeout(() => unsent.current.has(key) && enqueue(key), Math.min(30000, 1500 * 2 ** Math.min(u.tries, 5)) * (0.7 + Math.random() * 0.6));
          return false;
        }
        if (code === "gone") {
          // נמחק בינתיים (במכשיר אחר): השמירה הישנה לא מחזירה אותו. יורד מהתור, עם הסבר
          unsent.current.delete(key);
          persistOutbox();
          toast("הפריט נמחק בינתיים (אולי במכשיר אחר), לכן השינוי לא נשמר");
          load();
          return false;
        }
        if (code !== "rejected") {
          // השרת דחה (הרשאה / ערך לא תקין): נשאר באדום עם הסבר, עד "נסה שוב" או "בטל"
          unsent.current.set(key, { ...u, error: friendlyError(e) });
          persistOutbox();
        }
        return false;
      }
    },
    [sendUnsent, persistOutbox, toast, load],
  );

  const refreshCard = useCallback(async (id: string): Promise<CardLoad | null> => {
    const repo = repoRef.current;
    if (!repo?.loadCard) return null;
    let r: CardLoad;
    try {
      r = await repo.loadCard(id);
    } catch {
      return null;
    }
    setDb((prev) => {
      const put = <T extends { id: string }>(list: T[], row: T | null) => (row ? [...list.filter((x) => x.id !== id), row] : list.filter((x) => x.id !== id));
      const next = { ...prev, leads: r.lead ? put(prev.leads, r.lead) : prev.leads, event_plans: put(prev.event_plans, r.plan) };
      // מוזמנים והיסטוריה של הכרטיס: מה שהשרת החזיר מחליף את מה שהיה לכרטיס הזה
      if (Array.isArray(r.guests)) next.guests = [...(prev.guests ?? []).filter((g) => g.lead_id !== id), ...r.guests];
      if (Array.isArray(r.activities)) next.activities = [...prev.activities.filter((a) => a.lead_id !== id), ...r.activities];
      for (const [k, c] of confirm.current) {
        if (c.row.id !== id) continue;
        const srv = (c.table === "leads" ? r.lead : r.plan) as { row_rev?: number } | null;
        if (!srv || (Number(srv.row_rev) || 0) >= c.rev) confirm.current.delete(k);
      }
      // כמו בטעינה מלאה: מה שאני שינתי ועוד לא אושר (או אושר ועוד לא הגיע) נשאר מעל
      return overlay(overlay(next, confirm.current.values()), unsent.current.values());
    });
    return r;
  }, []);

  /** שולח את כל מה שממתין (חזרה לחיבור / לחלון / לפני יציאה) */
  const flushAll = useCallback(() => {
    for (const [k, u] of unsent.current) if (!u.error) enqueue(k);
  }, [enqueue]);

  // התור של הטאב (שורד רענון) + תורים של טאבים של אותו עובד שנסגרו בלי לשלוח
  useEffect(() => {
    if (!staffId || !ready) return;
    let cancelled = false;
    (async () => {
      try {
        tabId.current = sessionStorage.getItem("rever-tab") || Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem("rever-tab", tabId.current);
      } catch {
        tabId.current = Math.random().toString(36).slice(2, 10);
      }
      const locks = (navigator as Navigator & { locks?: LockManager }).locks;
      locks?.request("rever-tab:" + tabId.current, () => new Promise(() => {})); // "הטאב הזה חי"
      const held = new Set(((await locks?.query())?.held ?? []).map((l) => l.name));
      if (cancelled) return;
      const keys: string[] = [];
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)!;
          const tab = k.startsWith(outboxKey(staffId, "")) ? k.slice(outboxKey(staffId, "").length) : null;
          if (tab !== null && (tab === tabId.current || (locks && !held.has("rever-tab:" + tab)))) keys.push(k);
        }
      } catch {}
      let found = false;
      for (const k of keys) {
        try {
          for (const [key, u] of JSON.parse(localStorage.getItem(k) || "[]") as [string, Unsent][]) {
            const mine = unsent.current.get(key);
            unsent.current.set(key, mine ? { ...mine, row: rebaseRow(mine.row, u.row, u.base) } : { ...u, seq: ++unsentSeq.current });
            found = true;
          }
          if (k !== outboxKey(staffId, tabId.current)) localStorage.removeItem(k);
        } catch {}
      }
      if (found) {
        persistOutbox();
        setDb((d) => overlay(d, unsent.current.values()));
        flushAll();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [staffId, ready, persistOutbox, flushAll]);

  useEffect(() => {
    const vis = () => document.visibilityState === "visible" && flushAll();
    const online = () => (flushAll(), load()); // חזר החיבור: שולחים מה שממתין, ומרעננים
    window.addEventListener("online", online);
    window.addEventListener("pagehide", flushAll);
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("pagehide", flushAll);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [flushAll, load]);

  const save = useCallback(
    async <T extends Table>(table: T, row0: DB[T][number], from?: DB[T][number]) => {
      // הבסיס: השורה כפי שהמסך מכיר אותה לפני השינוי. השרת כותב רק את מה שהשתנה מולו
      const id = (row0 as { id: string }).id;
      // שורה שהמסך עוד לא מכיר (כרטיס אירוע חדש): בסיס ריק {id}, לא "בלי בסיס". אחרת השרת דורס במקום למזג,
      // ושני עובדים שמוסיפים שורה ראשונה לכרטיס חדש באותו זמן מוחקים זה לזה
      const current = ((dbRef.current[table] as { id: string }[]).find((r) => r.id === id) ?? { id }) as Row;
      let base = current as unknown as DB[T][number];
      let row = row0;
      if (from) {
        // חלון עריכה: רק מה שהמשתמש שינה מאז שפתח, על גבי העדכני. "מה שראה" = מה שהיה בחלון
        const changed = Object.keys(row0 as unknown as Row).filter((k) => k !== "id" && !sameValue((row0 as unknown as Row)[k], (from as unknown as Row)[k]));
        row = { ...current, ...Object.fromEntries(changed.map((k) => [k, (row0 as unknown as Row)[k]])) } as unknown as DB[T][number];
        base = { ...current, ...Object.fromEntries(changed.map((k) => [k, (from as unknown as Row)[k]])) } as unknown as DB[T][number];
        if (!changed.length) return true; // לא שינו כלום
      }
      const others = (dbRef.current[table] as { id: string }[]).filter((r) => r.id !== id);
      dbRef.current = { ...dbRef.current, [table]: [...others, row] }; // שמירה נוספת לפני שהמסך התרענן תשתמש בזה כבסיס
      setDb((prev) => {
        const list = [...(prev[table] as { id: string }[])];
        const i = list.findIndex((r) => r.id === (row as { id: string }).id);
        if (i >= 0) list[i] = row as { id: string };
        else list.push(row as { id: string });
        return { ...prev, [table]: list };
      });
      // תור לכל שורה: שמירה מחכה לקודמת של אותה שורה (שתי עריכות מהירות לא מגיעות בסדר הפוך / כפולות)
      const key = table + ":" + id;
      // השינוי נכנס לתור "לא נשמר": הבסיס נשאר של השינוי הראשון שעוד לא אושר, כדי שהשרת יקבל את כל מה שלא הגיע
      const prevU = unsent.current.get(key);
      unsent.current.set(key, { table, row: row as never, base: (prevU ? prevU.base : base) as never, seq: ++unsentSeq.current, tries: 0, error: prevU?.error });
      persistOutbox();
      if (prevU?.error) return false; // מחכה להחלטה על מה שנדחה; השינוי החדש נשמר בתור יחד איתו
      return enqueue(key);
    },
    [enqueue, persistOutbox],
  );

  /** מחוון שמירה: כמה ממתינים, ומה נדחה (עם "נסה שוב" / "בטל") */
  const outbox = useMemo(() => {
    void outboxVer;
    const all = [...unsent.current.entries()];
    return {
      waiting: all.filter(([, u]) => !u.error).length,
      stuck: all.some(([, u]) => !u.error && (u.tries ?? 0) >= 2),
      failed: all.filter(([, u]) => u.error).map(([key, u]) => ({ key, error: u.error!, table: u.table })),
    };
  }, [outboxVer]);
  const retryFailed = useCallback(
    (key: string) => {
      const u = unsent.current.get(key);
      if (!u) return;
      unsent.current.set(key, { ...u, error: undefined, tries: 0 });
      persistOutbox();
      enqueue(key);
    },
    [enqueue, persistOutbox],
  );
  const discardFailed = useCallback(
    (key: string) => {
      unsent.current.delete(key);
      persistOutbox();
      load();
    },
    [load, persistOutbox],
  );

  const remove = useCallback(
    async (table: Table, id: string) => {
      unsent.current.delete(table + ":" + id); // מה שחיכה לשמירה בשורה שנמחקה כבר לא רלוונטי
      setDb((prev) => ({ ...prev, [table]: (prev[table] as { id: string }[]).filter((r) => r.id !== id) }));
      // כמו שמירה: רענון ברקע לא מחזיר את השורה שנמחקה לפני שהמחיקה הגיעה לשרת
      pending.current++;
      writeSeq.current++;
      try {
        const w = repoRef.current!.remove(table, id).finally(() => pending.current--);
        writes.current = Promise.allSettled([writes.current, w]);
        await w;
      } catch (e) {
        toast("המחיקה נכשלה: " + friendlyError(e));
        load();
      }
    },
    [load, toast],
  );

  // שמירות משימות יוצאות אחת-אחת. הגרסה נלקחת רק ממה שהשרת אישר (לא מניחוש מקומי),
  // ואחרי כישלון כל השמירות שחיכו בתור נזרקות וטוענים מחדש, כדי לא לדרוס שינוי של הזוג.
  const tasksQueue = useRef(Promise.resolve());
  const tasksGen = useRef(0);
  const saveTasks = useCallback(
    (planId: string, tasks: ClientTask[], dismissed: string[]) => {
      const gen = tasksGen.current;
      const patchLocal = (p: Partial<EventPlan>) => {
        const cur = dbRef.current.event_plans.find((x) => x.id === planId) ?? { id: planId };
        const next = { ...cur, ...p };
        dbRef.current = { ...dbRef.current, event_plans: [...dbRef.current.event_plans.filter((x) => x.id !== planId), next] };
        setDb((prev) => ({ ...prev, event_plans: [...prev.event_plans.filter((x) => x.id !== planId), { ...(prev.event_plans.find((x) => x.id === planId) ?? { id: planId }), ...p }] }));
      };
      patchLocal({ client_tasks: JSON.stringify(tasks), dismissed_suggestions: JSON.stringify(dismissed) }); // המסך מתעדכן מיד
      const run = async () => {
        if (gen !== tasksGen.current) return; // שמירה ישנה מלפני כישלון
        const rev = Number(dbRef.current.event_plans.find((x) => x.id === planId)?.client_tasks_rev) || 0;
        pending.current++;
        writeSeq.current++;
        try {
          const r = await repoRef.current!.saveTasks(planId, { tasks, dismissed, rev }).finally(() => pending.current--);
          patchLocal({ client_tasks_rev: r.rev });
        } catch (e) {
          tasksGen.current++;
          toast("המשימות לא נשמרו: " + friendlyError(e));
          await load();
        }
      };
      return (tasksQueue.current = tasksQueue.current.then(run, run));
    },
    [load, toast],
  );

  const me = db.members.find((m) => m.id === staffId && m.active);
  const saveGuests = useCallback(
    async (leadId: string, input: { upserts: unknown[]; deletes: string[] }) => {
      pending.current++;
      writeSeq.current++;
      try {
        await repoRef.current!.saveGuests(leadId, input, me?.name ?? "");
      } finally {
        pending.current--;
        await load();
      }
    },
    [load, me?.name],
  );
  const leadDupFn = useCallback(
    async (op: "merge" | "dismiss", input: { keep: string; other: string; role?: string }) => {
      pending.current++;
      writeSeq.current++;
      try {
        await repoRef.current!.leadDup!(op, input, { id: me?.id ?? "", name: me?.name ?? "" });
      } finally {
        pending.current--;
        await load();
      }
    },
    [load, me?.id, me?.name],
  );
  const supMergeFn = useCallback(
    async (op: "merge" | "unmerge", input: { keep?: string; other: string }) => {
      pending.current++;
      writeSeq.current++;
      try {
        await repoRef.current!.supplierMerge!(op, input);
      } finally {
        pending.current--;
        await load();
      }
    },
    [load],
  );
  const recatFn = useCallback(
    async (from: string, to: string) => {
      pending.current++;
      writeSeq.current++;
      try {
        return await repoRef.current!.recatCal!(from, to);
      } finally {
        pending.current--;
        await load();
      }
    },
    [load],
  );
  const leadsBulkFn = useCallback(
    async (items: BulkItem[], note: string) => {
      pending.current++;
      writeSeq.current++;
      try {
        return await repoRef.current!.leadsBulk!(items, note, { id: me?.id ?? "", canDelete: memberCan(me, "delete") });
      } finally {
        pending.current--;
        await load();
      }
    },
    [load, me],
  );
  const calDoneFn = useCallback(
    async (id: string, done: boolean) => {
      pending.current++;
      writeSeq.current++;
      try {
        await repoRef.current!.calDone!(id, done);
      } finally {
        pending.current--;
        await load();
      }
    },
    [load],
  );
  const calLinkFn = useCallback(
    async (id: string, leadId: string | null, prev?: string | null) => {
      pending.current++;
      writeSeq.current++;
      try {
        await repoRef.current!.calLink!(id, leadId, prev);
      } finally {
        pending.current--;
        await load();
      }
    },
    [load],
  );
  const can = useCallback((perm: Perm) => memberCan(me, perm), [me]);
  const setMyTaskView = useCallback(
    async (v: TaskView | "") => {
      if (!staffId) return;
      const put = (d: DB): DB => ({ ...d, members: d.members.map((m) => (m.id === staffId ? { ...m, task_view: v || undefined } : m)) });
      dbRef.current = put(dbRef.current);
      setDb(put); // מיד על המסך
      if (!repoRef.current?.setPrefs) return;
      // כמו שמירה: רענון ברקע לא מחזיר את הערך הישן לפני שהשמירה הגיעה לשרת
      pending.current++;
      writeSeq.current++;
      try {
        const w = repoRef.current.setPrefs(staffId, { task_view: v }).finally(() => pending.current--);
        writes.current = Promise.allSettled([writes.current, w]);
        await w;
      } catch (e) {
        toast("התצוגה לא נשמרה: " + friendlyError(e));
      }
    },
    [staffId, toast],
  );

  const log = useCallback(
    (lead_id: string, kind: ActivityKind, text: string) =>
      save("activities", { id: uid(), lead_id, kind, text, at: new Date().toISOString(), by: me?.id } as Activity),
    [save, me?.id],
  );

  const updateLead = useCallback((lead: Lead, patch: Partial<Lead>) => save("leads", { ...lead, ...patch }), [save]);

  const setStatus = useCallback(
    async (lead: Lead, status: LeadStatus) => {
      if (lead.status === status) return;
      // מצב הטיפול (כמו בגיליון) הולך יחד: פגישה ביומן = "נקבעה פגישה" וכו'
      await updateLead(lead, { status, handling_status: handlingOf({ status }) || undefined });
      await log(lead.id, "status", `שלב שונה ל"${statusLabel(status)}"`);
    },
    [updateLead, log],
  );

  // ארכיון: ליד שהועבר לארכיון לא מופיע באף רשימה (לידים, אירועים, יומן, היום, כספים, ספקים)
  // משימת צוות בארכיון (מיגרציה 047): מוסתרת מכל הרשימות (לוח, יומן, היום, חיפוש). רק "גאנט ומשימות" רואה אותה (allDb), לשחזור
  const visible = useMemo(() => {
    const lArch = db.leads.some((l) => l.archived_at), tArch = db.tasks.some((t) => t.archived_at);
    return lArch || tArch ? { ...db, ...(lArch ? { leads: db.leads.filter((l) => !l.archived_at) } : {}), ...(tArch ? { tasks: db.tasks.filter((t) => !t.archived_at) } : {}) } : db;
  }, [db]);
  const archived = useMemo(() => db.leads.filter((l) => l.archived_at), [db]);
  // תבנית הצ'קליסט של העסק: לפני כל חישוב של צ'קליסט / מוכנות במסכים (src/lib/eventTemplates.ts)
  setCheckTemplate(db.settings[0]?.check_template);
  const value = useMemo<Store>(
    () => ({
      me,
      can,
      reload: () => load(),
      refreshAll: () => void load(true),
      watch,
      db: visible,
      allDb: db,
      archived,
      ready,
      error,
      mode: repoRef.current?.mode ?? "demo",
      // בהודעות: השם של מי ששולח
      settings: { ...(db.settings[0] ?? emptyDB().settings[0]), owner_name: me?.name || db.settings[0]?.owner_name || "" },
      save,
      remove,
      saveTasks,
      saveGuests,
      leadDup: repoRef.current?.leadDup ? leadDupFn : undefined,
      recatCal: repoRef.current?.recatCal ? recatFn : undefined,
      supplierMerge: repoRef.current?.supplierMerge ? supMergeFn : undefined,
      setMyTaskView,
      calDone: repoRef.current?.calDone ? calDoneFn : undefined,
      calLink: repoRef.current?.calLink ? calLinkFn : undefined,
      leadsBulk: repoRef.current?.leadsBulk ? leadsBulkFn : undefined,
      log,
      setStatus,
      updateLead,
      lead: (id?: string) => db.leads.find((l) => l.id === id),
      resetDemo: repoRef.current?.reset
        ? async () => {
            const d = await repoRef.current!.reset!();
            setDb(d);
            toast("נתוני הדמו אופסו");
          }
        : undefined,
      setPin: repoRef.current?.setPin ? (id: string, pin: string, oldPin?: string) => repoRef.current!.setPin!(id, pin, oldPin) : undefined,
      cleanDemo: repoRef.current?.clean
        ? async () => {
            setDb(await repoRef.current!.clean!());
            toast("נתוני הדוגמה נמחקו. אפשר להתחיל לעבוד ✓");
          }
        : undefined,
      restoreDemo: repoRef.current?.restore
        ? async (d: DB) => {
            setDb(await repoRef.current!.restore!(d));
            toast("הגיבוי שוחזר ✓");
          }
        : undefined,
      toast,
      toastMsg,
      toastUndo,
      dismissToast,
      outbox,
      refreshCard,
      recycle: repoRef.current?.recycle ?? null,
      retryFailed,
      discardFailed,
      restorable,
      restore: () => {
        const r = restorable;
        setRestorable(null);
        if (!r) return;
        const row = (dbRef.current[r.table as Table] as unknown as Row[]).find((x) => x.id === r.id);
        if (!row) return;
        let list: Row[] = [];
        try {
          list = JSON.parse(String(row[r.col] || "[]"));
        } catch {}
        if (list.some((x) => x.id === r.item.id)) return;
        const { _rev: _x, ...item } = r.item;
        save(r.table as Table, { ...row, [r.col]: JSON.stringify([...list, item]) } as never);
      },
      dismissRestore: () => setRestorable(null),
    }),
    [db, visible, archived, ready, error, save, remove, saveTasks, saveGuests, leadDupFn, supMergeFn, recatFn, calDoneFn, calLinkFn, leadsBulkFn, log, setStatus, updateLead, toast, toastMsg, toastUndo, dismissToast, me, can, setMyTaskView, load, watch, outbox, refreshCard, retryFailed, discardFailed, restorable],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside provider");
  return s;
};
