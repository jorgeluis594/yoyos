import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** Minutes Yoyos stays quiet after the seller's last message: a whole number from 1 to 1,440. */
export type PauseMinutes = number & { readonly __brand: "PauseMinutes" };

const pauseMinutes = z.number().int().min(1).max(1440);

export function parsePauseMinutes(value: unknown): Result<PauseMinutes, Readonly<{ code: "INVALID_PAUSE"; message: string }>> {
  const parsed = pauseMinutes.safeParse(value);
  return parsed.success ? ok(parsed.data as PauseMinutes) : err({ code: "INVALID_PAUSE", message: "The pause is a whole number of minutes from 1 to 1440" });
}

export const defaultPauseMinutes = 30 as PauseMinutes;

/** On means `switchedOnAt` is not null. A business that never saved has no settings: off, with the default pause. */
export type ReplySettings = Readonly<{ switchedOnAt: Date | null; pauseMinutes: PauseMinutes }>;
