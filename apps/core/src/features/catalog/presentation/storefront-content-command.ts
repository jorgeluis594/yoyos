import { parseArgs } from "node:util";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import { parseStorefrontContentChange, type StorefrontContentChange, type StorefrontContentError } from "@core/src/features/catalog/domain/storefront-content";

export type ContentCommandError = Readonly<{ code: "INVALID_COMMAND"; message: string }> | StorefrontContentError;
export type ContentCommand =
  | Readonly<{ kind: "upload-image"; companyId: CompanyId; file: string }>
  | Readonly<{ kind: "set"; companyId: CompanyId; change: StorefrontContentChange }>;

/** Over this, a hero costs the first paint of a phone on mobile data (product rule: ≤ 150 KB, ≤ 1600 px wide). */
export const heroBudget = { bytes: 153_600, width: 1600 } as const;
export const isOverHeroBudget = (image: Readonly<{ bytes: number; width: number }>) => image.bytes > heroBudget.bytes || image.width > heroBudget.width;

const invalid = (message: string): Result<never, ContentCommandError> => err({ code: "INVALID_COMMAND", message });
const options = {
  company: { type: "string" }, file: { type: "string" },
  announcement: { type: "string" }, "no-announcement": { type: "boolean" },
  "hero-image": { type: "string" }, "hero-alt": { type: "string" }, "no-hero": { type: "boolean" },
  sections: { type: "string" }, "chat-phone": { type: "string" }, "no-chat-phone": { type: "boolean" },
} as const;

export function parseContentCommand(argv: readonly string[]): Result<ContentCommand, ContentCommandError> {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], options, allowPositionals: true, strict: true });
  } catch (cause) {
    return invalid(cause instanceof Error ? cause.message : "Invalid arguments");
  }
  const [subcommand, ...extra] = parsed.positionals;
  const values = parsed.values;
  const company = z.uuid().safeParse(values.company);
  if (!company.success) return invalid("--company must be the company id (a UUID)");
  const companyId = company.data as CompanyId;
  if (extra.length > 0) return invalid("Unexpected arguments");
  if (subcommand === "upload-image") {
    return typeof values.file === "string" && values.file !== "" ? ok({ kind: "upload-image", companyId, file: values.file }) : invalid("--file is required");
  }
  if (subcommand !== "set") return invalid("Use upload-image or set");
  const conflicts = [
    values.announcement !== undefined && values["no-announcement"], values["no-hero"] && (values["hero-image"] !== undefined || values["hero-alt"] !== undefined),
    values["chat-phone"] !== undefined && values["no-chat-phone"],
  ];
  if (conflicts.some(Boolean)) return invalid("Conflicting options: a value and its removal were both given");
  if (values.sections !== undefined && values.sections !== "on" && values.sections !== "off") return invalid("--sections must be on or off");
  const change = parseStorefrontContentChange({
    ...values["no-announcement"] ? { announcement: null } : values.announcement === undefined ? {} : { announcement: values.announcement },
    ...values["no-hero"] ? { heroImageId: null, heroAlt: null } : {
      ...values["hero-image"] === undefined ? {} : { heroImageId: values["hero-image"] },
      ...values["hero-alt"] === undefined ? {} : { heroAlt: values["hero-alt"] } },
    ...values.sections === undefined ? {} : { homeSections: values.sections === "on" },
    ...values["no-chat-phone"] ? { chatPhone: null } : values["chat-phone"] === undefined ? {} : { chatPhone: values["chat-phone"] },
  });
  return change.success ? ok({ kind: "set", companyId, change: change.data }) : change;
}
