import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ConnectionCut } from "@core/src/features/messaging-connection/application/cut-messaging-connection";

/** Meta's webhook: proves who sent a notice and reads the connection cuts in it. None of Meta's values leaves this file. */

export type SignatureRefusal = "unsigned" | "wrong_signature" | "unconfigured";

const sameBytes = (left: Buffer, right: Buffer) => left.length === right.length && timingSafeEqual(left, right);
const digest = (text: string) => createHash("sha256").update(text).digest();

/** `X-Hub-Signature-256` is `sha256=` and the HMAC of the raw bytes with the app secret. `null` means the body is proven. */
export function signatureRefusalOf(body: Buffer, signature: string | undefined, appSecret: string | null): SignatureRefusal | null {
  if (appSecret === null) return "unconfigured";
  if (!signature) return "unsigned";
  const expected = `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`;
  return sameBytes(Buffer.from(signature), Buffer.from(expected)) ? null : "wrong_signature";
}

/** The check of the notice address: the challenge to echo when the token is ours, otherwise `null`. */
export function addressChallengeOf(query: Readonly<Record<string, unknown>>, verifyToken: string | null): string | null {
  const { "hub.mode": mode, "hub.verify_token": token, "hub.challenge": challenge } = query;
  if (verifyToken === null || mode !== "subscribe" || typeof token !== "string" || typeof challenge !== "string") return null;
  return sameBytes(digest(token), digest(verifyToken)) ? challenge : null;
}

export type Notices = Readonly<{ cuts: readonly ConnectionCut[]; ignored: number; invalid: number }>;

const id = z.string().min(1).max(64);
const bodySchema = z.object({ entry: z.array(z.unknown()) });
const entrySchema = z.object({ id: z.unknown(), time: z.unknown(), changes: z.array(z.unknown()) });
const changeSchema = z.object({ field: z.string(), value: z.unknown() });
const eventSchema = z.object({ event: z.string() });
const banSchema = z.object({ ban_info: z.object({ waba_ban_state: z.string() }) });
const partnerSchema = z.object({ waba_info: z.object({ waba_id: id }) });
const uninstalledSchema = z.object({ waba_info: z.object({ waba_id: id, partner_app_id: z.string().min(1) }) });
/** Seconds since 1970. */
const timeSchema = z.number().int().positive().max(100_000_000_000);

type Entry = z.output<typeof entrySchema>;
type Reading = ConnectionCut | "ignored" | "invalid";

function cutOf(externalAccountId: unknown, time: unknown): Reading {
  const account = id.safeParse(externalAccountId);
  const seconds = timeSchema.safeParse(time);
  return account.success && seconds.success ? { externalAccountId: account.data, cutAt: new Date(seconds.data * 1000) } : "invalid";
}

/** An `account_update`. In the `PARTNER_*` events `entry.id` is another identifier, so the account comes from the value. */
function accountReading(value: unknown, entry: Entry, appId: string | null): Reading {
  const parsed = eventSchema.safeParse(value);
  if (!parsed.success) return "invalid";
  switch (parsed.data.event) {
    case "PARTNER_REMOVED": {
      const removed = partnerSchema.safeParse(value);
      return removed.success ? cutOf(removed.data.waba_info.waba_id, entry.time) : "invalid";
    }
    case "PARTNER_APP_UNINSTALLED": {
      const uninstalled = uninstalledSchema.safeParse(value);
      if (!uninstalled.success) return "invalid";
      const { waba_id, partner_app_id } = uninstalled.data.waba_info;
      return partner_app_id === appId ? cutOf(waba_id, entry.time) : "ignored";
    }
    case "ACCOUNT_OFFBOARDED":
    case "ACCOUNT_DELETED":
      return cutOf(entry.id, entry.time);
    case "DISABLED_UPDATE": {
      const ban = banSchema.safeParse(value);
      if (!ban.success) return "invalid";
      return ban.data.ban_info.waba_ban_state === "DISABLE" ? cutOf(entry.id, entry.time) : "ignored";
    }
    default:
      return "ignored";
  }
}

/** Any other notice type is ignored without reading its content: it can hold a buyer's messages. */
function changeReading(change: unknown, entry: Entry, appId: string | null): Reading {
  const parsed = changeSchema.safeParse(change);
  if (!parsed.success) return "invalid";
  return parsed.data.field === "account_update" ? accountReading(parsed.data.value, entry, appId) : "ignored";
}

function jsonOf(body: Buffer): unknown {
  try { return JSON.parse(body.toString("utf8")); } catch { return undefined; }
}

/** Reads each entry and change on its own, so an unreadable one does not drop the cuts of the others. */
export function noticesOf(body: Buffer, appId: string | null): Notices {
  const parsed = bodySchema.safeParse(jsonOf(body));
  const readings: Reading[] = !parsed.success ? ["invalid"] : parsed.data.entry.flatMap((item): Reading[] => {
    const entry = entrySchema.safeParse(item);
    return entry.success ? entry.data.changes.map((change) => changeReading(change, entry.data, appId)) : ["invalid"];
  });
  return {
    cuts: readings.filter((reading) => typeof reading !== "string"),
    ignored: readings.filter((reading) => reading === "ignored").length,
    invalid: readings.filter((reading) => reading === "invalid").length,
  };
}
