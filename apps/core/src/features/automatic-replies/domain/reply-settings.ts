import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Keyword } from "@shared/reply-keyword";

/** Minutes Yoyos stays quiet after the seller's last message: a whole number from 1 to 1,440. */
export type PauseMinutes = number & { readonly __brand: "PauseMinutes" };

const pauseMinutes = z.number().int().min(1).max(1440);

export function parsePauseMinutes(value: unknown): Result<PauseMinutes, Readonly<{ code: "INVALID_PAUSE"; message: string }>> {
  const parsed = pauseMinutes.safeParse(value);
  return parsed.success ? ok(parsed.data as PauseMinutes) : err({ code: "INVALID_PAUSE", message: "The pause is a whole number of minutes from 1 to 1440" });
}

export const defaultPauseMinutes = 30 as PauseMinutes;

/** `takes_order` answers nothing to the buyer's messages: only `attends` is «Atiende solo». */
export type ReplyMode = "off" | "takes_order" | "attends";

/**
 * `switchedOnAt` is when the mode was chosen. It is null for `off`, and for a `takes_order` nobody chose, which counts since the beginning;
 * `attends` always has one. A business that never saved has no settings.
 */
export type ReplySettings = Readonly<{ mode: ReplyMode; switchedOnAt: Date | null; keyword: Keyword | null; pauseMinutes: PauseMinutes }>;

/**
 * The settings that act, from what is saved and since when the business has «Atiende solo» (null without it). Nothing saved takes the order,
 * and so does a saved «Atiende solo» without the feature; the saved one stays, so the feature brings it back.
 */
export function settingsInForce(saved: ReplySettings | null, attendsSince: Date | null): ReplySettings {
  if (!saved) return { mode: "takes_order", switchedOnAt: null, keyword: null, pauseMinutes: defaultPauseMinutes };
  if (saved.mode !== "attends") return saved;
  if (!attendsSince) return { ...saved, mode: "takes_order" };
  // A message that arrived without the feature is never answered.
  return saved.switchedOnAt && saved.switchedOnAt >= attendsSince ? saved : { ...saved, switchedOnAt: attendsSince };
}
