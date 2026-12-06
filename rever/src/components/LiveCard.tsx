"use client";
import { useStore } from "@/lib/store";
import { CardLive, typingText, useCardLive, useLive } from "@/lib/live";

/**
 * רשומה משותפת "חיה" (כרטיס ליד / כרטיס אירוע: אותו ערוץ, לפי מזהה הליד): מי עוד כאן, מי מקליד ואיפה,
 * נעילת שדה, ונקישה כשמישהו שמר. by = מי שמר אחרון (להודעה "גל שינה ל-…")
 */
export function LiveCard({ leadId, by, children }: { leadId: string; by?: string; children: React.ReactNode }) {
  const { log, toast, me } = useStore();
  const live = useCardLive(leadId);
  return (
    <CardLive.Provider
      value={{
        peers: live.peers,
        setTyping: live.setTyping,
        myClaim: live.myClaim,
        by,
        overwrote: (_at, theirs) => {
          const who = by && by !== me?.name ? by : "מישהו";
          log(leadId, "note", `שינוי במקביל: ${me?.name ?? ""} שמר על הערך של ${who}. הערך הקודם: "${theirs}"`);
          toast(`${who} שינה את זה בזמן שכתבת. השינוי שלך נשמר, והערך שלו בהיסטוריה`);
        },
      }}
    >
      {children}
    </CardLive.Provider>
  );
}

/** בועות "מי כאן" + "✎ גל מקליד ב…" (בראש הכרטיס) */
export function LivePeers() {
  const ctx = useLive();
  if (!ctx || !ctx.peers.length) return null;
  const typing = ctx.peers.filter((p) => p.at);
  return (
    <>
      <div className="peers" aria-label="מחוברים">
        {ctx.peers.map((p) => (
          <span key={p.id} className={"peer" + (p.at ? " typing" : "")} title={p.name}>
            {p.name.slice(0, 1)}
          </span>
        ))}
        <small className="muted">{ctx.peers.map((p) => p.name).join(", ")} כאן עכשיו</small>
      </div>
      {typing.length > 0 && <div className="typing-line">✎ {typing.map(typingText).join(" · ")}</div>}
    </>
  );
}
