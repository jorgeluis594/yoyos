import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** An `https://` link to a photo, trimmed, at most `photoLinkMaxLength` characters. Links are compared exactly after trimming and stored in the audit. */
export type PhotoLink = string & { readonly __brand: "PhotoLink" };

export const photoLinkMaxLength = 2048;

export type PhotoLinkError = Readonly<{ code: "NOT_HTTPS" | "TOO_LONG"; message: string }>;

export function parsePhotoLink(text: string): Result<PhotoLink, PhotoLinkError> {
  const link = text.trim();
  if (!link.startsWith("https://") || link.length === "https://".length) return err({ code: "NOT_HTTPS", message: "A photo link starts with https://" });
  if (link.length > photoLinkMaxLength) return err({ code: "TOO_LONG", message: `A photo link has at most ${photoLinkMaxLength} characters` });
  return ok(link as PhotoLink);
}
