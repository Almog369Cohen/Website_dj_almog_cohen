"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Lead } from "@/lib/types";
import { WonModal } from "./forms";
import { NewLeadForm } from "./NewLeadForm";

/**
 * "➕ אירוע חדש" (ידני, בלי קמפיין): הטופס של ליד חדש במצב asEvent. אחרי שמירה: כרטיס האירוע
 * (שם הבאנר "להתחיל מתבנית"). ליד קיים עם אותו טלפון: "להפוך אותו לאירוע" = WonModal הקיים על הליד.
 */
export function NewEventFlow({ onClose }: { onClose(): void }) {
  const router = useRouter();
  const [won, setWon] = useState<Lead | null>(null);
  if (won) return <WonModal lead={won} onClose={onClose} />;
  return <NewLeadForm asEvent onClose={onClose} onMakeEvent={setWon} onSaved={(l) => router.push(`/events/view?id=${encodeURIComponent(l.id)}`)} />;
}

/** כפתור בראש עמוד האירועים (כל איש צוות, כמו "ליד חדש") */
export function NewEventButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn pri ev-new" data-testid="ev-new" onClick={() => setOpen(true)}>
        ➕ אירוע חדש
      </button>
      {open && <NewEventFlow onClose={() => setOpen(false)} />}
    </>
  );
}
