import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeReplySettingsRequest, ReplyMessageCountResponse, ReplySettingsResponse } from "@shared/contracts/automatic-replies";
import { replySettings } from "@mobile/features/automatic-replies/composition";
import { useAccess } from "@mobile/features/users/ui-composition";

/** The pause before the next try to read what an unanswered save left (initial value, adjustable). */
export const rereadPauseMs = 3000;

export type ReplyChange = ChangeReplySettingsRequest["change"];
type Phase = "idle" | "saving" | "in_doubt";

const applied = (change: ReplyChange, settings: ReplySettingsResponse) =>
  change.kind === "mode" ? settings.mode === change.mode
    : change.kind === "keyword" ? settings.keyword === change.keyword : settings.pauseMinutes === change.minutes;

/** `read` with null: there is no connected number, so no counter. */
export type MessageCountState =
  | Readonly<{ status: "loading" | "failed" }>
  | Readonly<{ status: "read"; count: ReplyMessageCountResponse["count"] }>;

/** This month's messages, read apart so that its failure does not hide the setting. */
export function useMessageCount() {
  const [state, setState] = useState<MessageCountState>({ status: "loading" });
  const latest = useRef(0);
  const load = useCallback(async () => {
    const turn = ++latest.current;
    // A count already on screen stays while it is read again, also when that read fails.
    setState((current) => current.status === "read" ? current : { status: "loading" });
    const result = await replySettings.getCount();
    // A newer read is under way or already answered.
    if (turn !== latest.current) return;
    setState((current) => result.success ? { status: "read", count: result.data }
      : current.status === "read" ? current : { status: "failed" });
  }, []);
  return { state, load };
}

/** What core holds, and the one save under way: an unanswered one blocks the controls until the state is read. */
export function useReplySettings(onSaved: (change: ReplyChange) => void) {
  const [settings, setSettings] = useState<ReplySettingsResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [sending, setSending] = useState<ReplyChange | null>(null);
  const [failed, setFailed] = useState(false);
  // «Atiende solo» was taken from the business while the screen showed it.
  const [featureOff, setFeatureOff] = useState(false);
  const alive = useRef(true);
  const { refresh } = useAccess();
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const load = useCallback(async () => {
    const result = await replySettings.get();
    if (!alive.current) return;
    if (result.success) setSettings(result.data);
    setLoadFailed(!result.success);
  }, []);

  const conclude = (change: ReplyChange, read: ReplySettingsResponse) => {
    setSettings(read);
    setPhase("idle");
    if (applied(change, read)) onSaved(change);
    else setFailed(true);
  };

  /** The save may have committed: reading is the only way to find out. */
  async function reread(change: ReplyChange) {
    setPhase("in_doubt");
    while (alive.current) {
      const read = await replySettings.get();
      if (!alive.current) return;
      if (read.success) { conclude(change, read.data); return; }
      // An expired session would be refused forever: the access check takes the person to sign in.
      if (read.error.code === "UNAUTHENTICATED") await refresh();
      await new Promise((resolve) => setTimeout(resolve, rereadPauseMs));
    }
  }

  async function change(next: ReplyChange) {
    setSending(next);
    setPhase("saving");
    setFailed(false);
    setFeatureOff(false);
    const result = await replySettings.change(next);
    if (!alive.current) return;
    if (result.success) { conclude(next, result.data); return; }
    if (result.error === "no_response") { await reread(next); return; }
    setPhase("idle");
    // The access check takes the person to sign in. If they stay, the save is told as not made.
    if (result.error === "signed_out") {
      await refresh();
      if (alive.current) setFailed(true);
      return;
    }
    if (result.error === "feature_off") setFeatureOff(true);
    else setFailed(true);
    // A refusal means the screen is behind what core holds.
    if (result.error === "refused" || result.error === "feature_off") await load();
  }

  return { settings, loadFailed, phase, failed, featureOff, sending: phase === "idle" ? null : sending, load, change: (next: ReplyChange) => void change(next) };
}
