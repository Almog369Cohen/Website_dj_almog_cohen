// Realtime: "נקישה" לערוץ של כרטיס אחרי שמירה, דרך ה-REST של Realtime באותו פרויקט Supabase (service role).
// בערוץ: גרסה ושם בלבד. הכתובת היחידה שנפנים אליה: SUPABASE_URL של הפרויקט.
import type { RealtimeOpts } from "./handler.ts";

export function makeRealtime(url: string, serviceKey: string, anonKey: string): RealtimeOpts {
  return {
    url,
    anonKey,
    broadcast: async (topic, event, payload) => {
      const r = await fetch(url + "/realtime/v1/api/broadcast", {
        method: "POST",
        headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [{ topic, event, payload }] }),
      });
      if (!r.ok) throw new Error("realtime broadcast " + r.status);
    },
  };
}
