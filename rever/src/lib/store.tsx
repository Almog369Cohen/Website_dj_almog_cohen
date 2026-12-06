"use client";
import { ack, overlay, type Unsent } from "./unsent";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Activity, ActivityKind, DB, EventPlan, Lead, LeadStatus, Member, Perm, Settings, Table } from "./types";
import { useAuth } from "./auth";
import { memberCan, statusLabel, TABLES } from "./types";
import { errorCode, makeRepo, type Repo } from "./repo";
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
  /** מסך שבו עובדים יחד (כרטיס אירוע): רענון מהיר (15 שניות) כל עוד הוא פתוח. מחזיר פונקציית ביטול */
  watch(): () => void;
  /** false = השמירה נכשלה (כבר הוצגה הודעה והנתונים נטענו מחדש) */
  save<T extends Table>(table: T, row: DB[T][number]): Promise<boolean | void>;
  remove(table: Table, id: string): Promise<void>;
  /** המשימות של הזוג: נשמרות במסלול נפרד עם גרסה */
  saveTasks(planId: string, tasks: ClientTask[], dismissed: string[]): Promise<void>;
  /** מוזמנים באצווה אחת. שגיאה עוברת למסך (לא נבלעת), והנתונים נטענים מחדש בכל מקרה */
  saveGuests(leadId: string, input: { upserts: unknown[]; deletes: string[] }): Promise<void>;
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
  toast(msg: string): void;
  toastMsg: string | null;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { staffId } = useAuth();
  const repoRef = useRef<Repo | null>(null);
  const [db, setDb] = useState<DB>(emptyDB());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toastMsg, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const toast = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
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
      if (!unsent.current.size) return;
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
        loadAll: () => repo.loadAll(),
        waitWrites: () => writes.current.catch(() => {}),
        seq: () => writeSeq.current,
        pending: () => pending.current,
        background,
      });
      if (!data) return; // השמירות לא נגמרות: נשאר עם מה שעל המסך, הרענון הבא יביא את העדכני
      for (const t of TABLES) if (!Array.isArray(data[t])) (data as unknown as Record<string, unknown[]>)[t] = [];
      if (!data.settings?.length) data.settings = emptyDB().settings;
      if (!data.templates?.length) data.templates = emptyDB().templates;
      setDb(overlay(data, unsent.current.values())); // מה שהשרת החזיר + שינויים שלי שעוד לא נשמרו (לא נזרקים ברענון)
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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

  /** שולח את מה שממתין לשורה (העדכני ביותר, עם הבסיס הישן ביותר). התנגשות: עד 6 ניסיונות עם המתנה אקראית */
  const sendUnsent = useCallback(
    async (key: string) => {
      const u = unsent.current.get(key);
      if (!u) return; // כבר נשלח יחד עם שמירה קודמת
      let r;
      for (let attempt = 1; ; attempt++) {
        try {
          r = await repoRef.current!.upsert(u.table as Table, u.row as never, u.base as never);
          break;
        } catch (e) {
          if (errorCode(e) !== "conflict" || attempt >= 6) throw e;
          await new Promise((res) => setTimeout(res, 50 + Math.random() * 350)); // מישהו שמר בדיוק עכשיו: השרת ימזג מול מה שנשמר
        }
      }
      ack(unsent.current, key, u);
      if (r && r.notice) {
        toast(r.notice); // שניים שינו את אותו פרט: השינוי שלי נשמר, ומתעדכנים במה שהשני עשה
        load();
      }
    },
    [load, toast],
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
        return true;
      } catch (e) {
        const code = errorCode(e);
        const u = unsent.current.get(key);
        if ((code === "net" || code === "conflict") && u) {
          // אין חיבור / עומס: השינוי לא נזרק. נשאר על המסך ונשלח שוב לבד
          u.tries++;
          toast(u.tries === 1 ? "עוד לא נשמר (חיבור). השינוי שמור כאן ונשלח שוב אוטומטית" : "עדיין מנסים לשמור…");
          if (u.tries < 30) setTimeout(() => unsent.current.has(key) && enqueue(key), Math.min(20000, 2000 * u.tries));
          return false;
        }
        // השרת דחה את השינוי (הרשאה / ערך לא תקין): הוא לא יעבור גם בניסיון נוסף. מודיעים וחוזרים למה שבשרת
        unsent.current.delete(key);
        toast("השמירה נכשלה: " + (e instanceof Error ? e.message : e));
        load();
        return false;
      }
    },
    [load, toast, sendUnsent],
  );

  const save = useCallback(
    async <T extends Table>(table: T, row: DB[T][number]) => {
      // הבסיס: השורה כפי שהמסך מכיר אותה לפני השינוי. השרת כותב רק את מה שהשתנה מולו
      const id = (row as { id: string }).id;
      // שורה שהמסך עוד לא מכיר (כרטיס אירוע חדש): בסיס ריק {id}, לא "בלי בסיס". אחרת השרת דורס במקום למזג,
      // ושני עובדים שמוסיפים שורה ראשונה לכרטיס חדש באותו זמן מוחקים זה לזה
      const base = ((dbRef.current[table] as { id: string }[]).find((r) => r.id === id) ?? { id }) as DB[T][number];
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
      unsent.current.set(key, { table, row: row as never, base: (prevU ? prevU.base : base) as never, seq: ++unsentSeq.current, tries: 0 });
      return enqueue(key);
    },
    [enqueue],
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
        toast("המחיקה נכשלה: " + (e instanceof Error ? e.message : e));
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
          toast("המשימות לא נשמרו: " + (e instanceof Error ? e.message : e));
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
  const can = useCallback((perm: Perm) => memberCan(me, perm), [me]);

  const log = useCallback(
    (lead_id: string, kind: ActivityKind, text: string) =>
      save("activities", { id: uid(), lead_id, kind, text, at: new Date().toISOString(), by: me?.id } as Activity),
    [save, me?.id],
  );

  const updateLead = useCallback((lead: Lead, patch: Partial<Lead>) => save("leads", { ...lead, ...patch }), [save]);

  const setStatus = useCallback(
    async (lead: Lead, status: LeadStatus) => {
      if (lead.status === status) return;
      await updateLead(lead, { status });
      await log(lead.id, "status", `סטטוס שונה ל"${statusLabel(status)}"`);
    },
    [updateLead, log],
  );

  // ארכיון: ליד שהועבר לארכיון לא מופיע באף רשימה (לידים, אירועים, יומן, היום, כספים, ספקים)
  const visible = useMemo(() => (db.leads.some((l) => l.archived_at) ? { ...db, leads: db.leads.filter((l) => !l.archived_at) } : db), [db]);
  const archived = useMemo(() => db.leads.filter((l) => l.archived_at), [db]);
  const value = useMemo<Store>(
    () => ({
      me,
      can,
      reload: () => load(),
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
    }),
    [db, visible, archived, ready, error, save, remove, saveTasks, saveGuests, log, setStatus, updateLead, toast, toastMsg, me, can, load, watch],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside provider");
  return s;
};
