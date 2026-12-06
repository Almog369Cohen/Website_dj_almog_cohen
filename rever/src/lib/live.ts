"use client";
import { FB_FIELDS, SHEET_FIELDS } from "./leadSheet";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { useStore } from "./store";
import { getOfficeRt } from "./repo";

/**
 * כרטיס אירוע "חי": מי עוד בכרטיס, מי מקליד ואיפה, ונקישה כשמישהו שמר (ואז טוענים רק את הכרטיס הזה).
 * בערוץ עוברים רק מזהה ושם עובד ואיפה הוא מקליד (למשל "timeline:<id>:title"), ו"השתנה". אף פעם לא נתונים.
 * הערוץ: שם סודי לכל כרטיס שהשרת נותן רק לעובד מחובר (load_card). בלי Realtime: הרענון כל 15 שניות נשאר.
 */
export interface Peer {
  id: string;
  name: string;
  at: string | null;
  /** מתי התחיל להקליד בשדה הזה (מי שהתחיל ראשון מחזיק את הנעילה) */
  since: number;
  ts: number;
}

const clients = new Map<string, SupabaseClient>();
function rtClient(url: string, key: string) {
  const k = url + "|" + key;
  if (!clients.has(k)) clients.set(k, createClient(url, key, { realtime: { vsn: "1.0.0" } as never, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }));
  return clients.get(k)!;
}

const STALE = 30_000; // נוכחות שלא התעדכנה 30 שניות = יצא (טאב שנסגר בלי untrack)
const TYPING_IDLE = 5_000; // בלי הקלדה 5 שניות = השדה משתחרר

function readPeers(state: Record<string, unknown[]>, myId: string): Peer[] {
  const by = new Map<string, Peer>();
  const now = Date.now();
  for (const metas of Object.values(state)) {
    for (const m of metas as Partial<Peer>[]) {
      if (!m || typeof m.id !== "string" || m.id === myId || typeof m.name !== "string") continue;
      const ts = Number(m.ts) || 0;
      if (now - ts > STALE) continue;
      const prev = by.get(m.id);
      if (!prev || ts > prev.ts) by.set(m.id, { id: m.id, name: m.name, at: typeof m.at === "string" ? m.at : null, since: Number(m.since) || ts, ts });
    }
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name, "he"));
}

export function useCardLive(leadId: string) {
  const { refreshCard, me } = useStore();
  const [peers, setPeers] = useState<Peer[]>([]);
  const [connected, setConnected] = useState(false);
  const ch = useRef<RealtimeChannel | null>(null);
  const mine = useRef<{ at: string | null; since: number; sent: number; idle?: ReturnType<typeof setTimeout> }>({ at: null, since: 0, sent: 0 });
  const self = useRef<{ id: string; name: string } | null>(null);
  self.current = me ? { id: me.id, name: me.name } : null;

  const track = useCallback(() => {
    const s = self.current;
    if (!ch.current || !s) return;
    mine.current.sent = Date.now();
    ch.current.track({ id: s.id, name: s.name, at: mine.current.at, since: mine.current.since, ts: Date.now() }).catch(() => {});
  }, []);

  useEffect(() => {
    let alive = true;
    let client: SupabaseClient | null = null;
    const timers: ReturnType<typeof setInterval>[] = [];
    let removing: Promise<unknown> = Promise.resolve();
    const join = async (attempt: number) => {
      const r = await refreshCard(leadId);
      const s = self.current;
      if (!alive || !r?.rt || !s) return;
      client = rtClient(r.rt.url, r.rt.key);
      // ערוץ קודם לאותו כרטיס (כניסה חוזרת / ניווט בתוך האפליקציה) עדיין נסגר: מחכים שייסגר.
      // אחרת supabase-js מחזיר את אותו ערוץ שנסגר, והנוכחות נשארת אבל "מקליד" לא יוצא לאף אחד
      await removing;
      const old = client.getChannels().find((x) => x.topic === "realtime:" + r.rt!.topic);
      if (old) await client.removeChannel(old);
      if (!alive) return;
      const c = client.channel(r.rt.topic, { config: { presence: { key: s.id + ":" + Math.random().toString(36).slice(2, 8) }, broadcast: { self: false } } });
      ch.current = c;
      const sync = () => setPeers(readPeers(c.presenceState() as Record<string, unknown[]>, s.id));
      c.on("broadcast", { event: "changed" }, () => refreshCard(leadId));
      c.on("presence", { event: "sync" }, sync);
      c.subscribe((status) => {
        if (!alive || ch.current !== c) return;
        setConnected(status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") {
          track();
          refreshCard(leadId); // מה שקרה בזמן שלא היינו מחוברים
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          // הערוץ נפל: מתחברים מחדש לבד (עם המתנה שגדלה). בינתיים הרענון הרגיל ממשיך
          ch.current = null;
          removing = client!.removeChannel(c).catch(() => {});
          setTimeout(() => alive && join(attempt + 1), Math.min(15000, 1000 * 2 ** Math.min(attempt, 4)));
        }
      });
      timers.push(setInterval(track, 10_000), setInterval(sync, 5_000)); // "עדיין כאן" + ניקוי מי שיצא בלי להודיע
    };
    join(0);
    const refresh = () => refreshCard(leadId);
    const vis = () => document.visibilityState === "visible" && refresh();
    const leave = () => ch.current?.untrack().catch(() => {});
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", refresh);
    window.addEventListener("pagehide", leave);
    return () => {
      alive = false;
      timers.forEach(clearInterval);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pagehide", leave);
      const c = ch.current;
      ch.current = null;
      if (c) {
        c.untrack().catch(() => {});
        client?.removeChannel(c).catch(() => {});
      }
      setPeers([]);
      setConnected(false);
    };
  }, [leadId, refreshCard, track]);

  /** "אני מקליד כאן" (נשלח לכל היותר פעם ב-1.5 שניות; נמחק אחרי 5 שניות בלי הקלדה). null = הפסקתי */
  const setTyping = useCallback(
    (at: string | null) => {
      const m = mine.current;
      clearTimeout(m.idle);
      if (at) m.idle = setTimeout(() => setTyping(null), TYPING_IDLE);
      if (at === m.at && Date.now() - m.sent < 1500) return;
      if (at !== m.at) m.since = at ? Date.now() : 0;
      m.at = at;
      track();
    },
    [track],
  );

  /** איפה אני מקליד ומאז מתי (כדי לדעת מי התחיל ראשון בשדה) */
  const myClaim = useCallback(() => ({ at: mine.current.at, since: mine.current.since }), []);
  return { peers, connected, setTyping, myClaim };
}

/**
 * ערוץ "המשרד": מישהו שמר ברשימה שאינה כרטיס (לידים, ספקים, יומן, משימות, הגדרות) = רענון ברקע אצל כל מי שפתוח.
 * בערוץ רק שמות טבלאות. בלי Realtime: הרענון הרגיל (כל דקה / חזרה לחלון) נשאר
 */
export function useOfficeLive() {
  const { refreshAll, ready, db } = useStore();
  const topic = useRef<string | null>(null);
  const ch = useRef<{ c: RealtimeChannel; client: SupabaseClient } | null>(null);
  useEffect(() => {
    const rt = getOfficeRt();
    if (!rt || topic.current === rt.topic) return;
    topic.current = rt.topic;
    const client = rtClient(rt.url, rt.key);
    if (ch.current) ch.current.client.removeChannel(ch.current.c).catch(() => {});
    const c = client.channel(rt.topic, { config: { broadcast: { self: false } } });
    let t: ReturnType<typeof setTimeout> | undefined;
    c.on("broadcast", { event: "changed" }, () => {
      clearTimeout(t);
      t = setTimeout(refreshAll, 300); // כמה שמירות ברצף = רענון אחד
    });
    c.subscribe();
    ch.current = { c, client };
  }, [ready, db, refreshAll]);
  useEffect(
    () => () => {
      if (ch.current) ch.current.client.removeChannel(ch.current.c).catch(() => {});
    },
    [],
  );
}

/** הקשר של הכרטיס החי: לשדות (מי מקליד כאן, "אני מקליד") */
export interface LiveCtx {
  peers: Peer[];
  setTyping(at: string | null): void;
  myClaim?(): { at: string | null; since: number };
  /** מי שמר אחרון (להודעה "גל שינה ל-…") */
  by?: string;
  /** שמרתי על ערך שמישהו אחר שינה בזמן שכתבתי: הערך שלו נשמר בהיסטוריה (אפשר לשחזר) */
  overwrote?(at: string, theirs: string): void;
}
export const CardLive = createContext<LiveCtx | null>(null);
export const useLive = () => useContext(CardLive);

const AREA: Record<string, string> = {
  timeline: "בלו״ז", suppliers: "בספקים", checks: "בצ'קליסט", money: "בכספים", pay: "בתוכנית התשלומים",
  "plan:requests": "במה שסיכמנו", "plan:internal_notes": "בהערות הפנימיות", "plan:contact_name": "באיש הקשר", "plan:contact_phone": "באיש הקשר",
  "plan:partner_a": "בשמות בני הזוג", "plan:partner_b": "בשמות בני הזוג", lead: "בפרטי הליד", contacts: "באנשי הקשר",
};
/** מי מחזיק את הנעילה על שדה: מי שהתחיל להקליד בו ראשון (לא אני) */
export const lockHolder = (peers: Peer[], at: string) => peers.filter((p) => p.at === at).sort((a, b) => a.since - b.since || a.id.localeCompare(b.id))[0];

/** "גל מקליד בלו״ז…" */
export const typingText = (p: Peer) => {
  if (!p.at) return "";
  const parts = p.at.split(":");
  const field = parts[0] === "lead" ? [...SHEET_FIELDS, ...FB_FIELDS].find((f) => f.key === parts[2]) : undefined; // "גל מקליד בהערות שיחה…"
  return `${p.name} מקליד ${field ? "ב" + field.label : AREA[parts[0] + ":" + parts[1]] ?? AREA[parts[0]] ?? ""}…`;
};
