import { useCallback, useEffect, useRef, useState } from "react";
import type { OrderClosingSettings } from "@shared/contracts/order-closing";
import { orderClosing } from "@mobile/features/order-closing/composition";
import { useAccess } from "@mobile/features/users/ui-composition";

/** The pause before the next try to read what an unanswered save left (initial value, adjustable). */
export const rereadPauseMs = 3000;

type Closing = OrderClosingSettings["closing"];
type Phase = "idle" | "saving" | "in_doubt";

/** What core holds, and the one save under way: an unanswered one blocks the controls until the stored value is read. */
export function useOrderClosing(onSaved: () => void) {
  const [stored, setStored] = useState<Closing | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  const { refresh } = useAccess();
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async () => {
    const result = await orderClosing.get();
    if (!alive.current) return;
    if (result.success) setStored(result.data.closing);
    setLoadFailed(!result.success);
  }, []);

  const conclude = (chosen: Closing, read: Closing) => {
    setStored(read);
    setPhase("idle");
    if (read === chosen) onSaved();
    else setFailed(true);
  };

  /** The save may have committed: reading is the only way to find out. */
  async function reread(chosen: Closing) {
    setPhase("in_doubt");
    while (alive.current) {
      const read = await orderClosing.get();
      if (!alive.current) return;
      if (read.success) { conclude(chosen, read.data.closing); return; }
      // An expired session would be refused forever: the access check takes the person to sign in.
      if (read.error.code === "UNAUTHENTICATED") await refresh();
      await new Promise((resolve) => setTimeout(resolve, rereadPauseMs));
    }
  }

  async function change(chosen: Closing) {
    setPhase("saving");
    setFailed(false);
    const result = await orderClosing.change(chosen);
    if (!alive.current) return;
    if (result.success) { conclude(chosen, result.data.closing); return; }
    if (result.error === "no_response") { await reread(chosen); return; }
    setPhase("idle");
    // The access check takes the person to sign in. If they stay, the save is told as not made.
    if (result.error === "signed_out") {
      await refresh();
      if (alive.current) setFailed(true);
      return;
    }
    setFailed(true);
    // A refusal means the screen is behind what core holds.
    if (result.error === "refused") await load();
  }

  return { stored, loadFailed, phase, failed, load, change: (chosen: Closing) => void change(chosen) };
}
