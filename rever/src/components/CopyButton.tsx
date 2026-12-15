"use client";
import { useStore } from "@/lib/store";
import { copyText } from "@/lib/format";

/** 📋 העתקה ללוח (טלפון / מייל / קישור לזוג) + הודעה "הועתק". what = מה מעתיקים (לקורא מסך ולכותרת) */
export function CopyButton({ text, what, big, className }: { text: string; what: string; big?: boolean; className?: string }) {
  const { toast } = useStore();
  if (!text) return null;
  return (
    <button
      type="button"
      className={"ib copy-btn" + (big ? "" : " sm") + (className ? " " + className : "")}
      aria-label={`העתקת ${what}`}
      title={`העתקת ${what}`}
      data-testid="copy-btn"
      onClick={async (e) => {
        e.stopPropagation();
        toast((await copyText(text)) ? "הועתק" : "לא הצלחנו להעתיק. אפשר לסמן ולהעתיק ידנית");
      }}
    >
      <span aria-hidden="true">📋</span>
    </button>
  );
}
