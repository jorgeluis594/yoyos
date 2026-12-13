import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { socialChannels } from "@shared/social-publications";
import type { SocialAccountConnectionId, SocialAccountConnectionView } from "@core/src/features/social-publications/domain/social-account-connection";

/** The screen's columns: the sealed `access` is never one of them. */
const viewRowSchema = z.strictObject({
  id: z.uuid(),
  channel: z.enum(socialChannels),
  displayName: z.string().min(1).max(200),
  status: z.enum(["connected", "reconnect"]),
  firstImportCompletedAt: z.date().nullable(),
  lastImportSucceededAt: z.date().nullable(),
  lastImportFailedAt: z.date().nullable(),
});

export type InvalidStoredConnection = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

export function parseConnectionViewRow(row: unknown): Result<SocialAccountConnectionView, InvalidStoredConnection> {
  const parsed = viewRowSchema.safeParse(row);
  return parsed.success
    ? ok({ ...parsed.data, id: parsed.data.id as SocialAccountConnectionId })
    : err({ code: "INVALID_STORED_DATA", message: "The stored social account connection is invalid." });
}
