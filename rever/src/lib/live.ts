"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { useStore } from "./store";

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
    (async () => {
      const r = await refreshCard(leadId);
      const s = self.current;
      if (!alive || !r?.rt || !s) return;
      client = rtClient(r.rt.url, r.rt.key);
      const c = client.channel(r.rt.topic, { config: { presence: { key: s.id + ":" + Math.random().toString(36).slice(2, 8) }, broadcast: { self: false } } });
      ch.current = c;
      const sync = () => setPeers(readPeers(c.presenceState() as Record<string, unknown[]>, s.id));
      c.on("broadcast", { event: "changed" }, () => refreshCard(leadId));
      c.on("presence", { event: "sync" }, sync);
      c.subscribe((status) => {
        if (!alive) return;
        setConnected(status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") {
          track();
          refreshCard(leadId); // מה שקרה בזמן שלא היינו מחוברים
        }
      });
      timers.push(setInterval(track, 10_000), setInterval(sync, 5_000)); // "עדיין כאן" + ניקוי מי שיצא בלי להודיע
    })();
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
        client?.removeChannel(c);
      }
      setPeers([]);
      setConnected(false);
    };
  }, [leadId, refreshCard, track]);

  /** "אני מקליד כאן" (נשלח לכל היותר פעם ב-1.5 שניות; נמחק אחרי 4 שניות בלי הקלדה). null = הפסקתי */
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

  return { peers, connected, setTyping };
}

/** הקשר של הכרטיס החי: לשדות (מי מקליד כאן, "אני מקליד") */
export interface LiveCtx {
  peers: Peer[];
  setTyping(at: string | null): void;
  /** מי שמר אחרון (להודעה "גל שינה ל-…") */
  by?: string;
}
export const CardLive = createContext<LiveCtx | null>(null);
export const useLive = () => useContext(CardLive);

const AREA: Record<string, string> = { timeline: "בלו״ז", suppliers: "בספקים", checks: "בצ'קליסט", requests: "בבקשות", notes: "בהערות", internal_notes: "בהערות הפנימיות", contacts: "באנשי הקשר", money: "בכספים" };
/** מי מחזיק את הנעילה על שדה: מי שהתחיל להקליד בו ראשון (לא אני) */
export const lockHolder = (peers: Peer[], at: string) => peers.filter((p) => p.at === at).sort((a, b) => a.since - b.since || a.id.localeCompare(b.id))[0];

/** "גל מקליד בלו״ז…" */
export const typingText = (p: Peer) => (p.at ? `${p.name} מקליד ${AREA[p.at.split(":")[0]] ?? ""}…` : "");
