import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { parseKeyword, type Keyword } from "@shared/reply-keyword";
import { defaultPauseMinutes, parsePauseMinutes, type PauseMinutes, type ReplyMode, type ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";

export type ReplySettingsAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type Persistence = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ModeAvailability = "available" | "not_connected" | "store_link_required";
export type ModeAvailabilities = Readonly<Record<Exclude<ReplyMode, "off">, ModeAvailability>>;
export type ReplySettingsView = Readonly<{ mode: ReplyMode; modes: ModeAvailabilities; keyword: Keyword | null; pauseMinutes: PauseMinutes }>;
export type ChangeReplySettingsInput =
  | Readonly<{ kind: "mode"; mode: "takes_order"; keyword: string }>
  | Readonly<{ kind: "mode"; mode: "off" | "attends" }>
  | Readonly<{ kind: "keyword"; keyword: string }>
  | Readonly<{ kind: "pause"; minutes: number }>;
export type ChangeReplySettingsError =
  | Persistence
  | Readonly<{ code: "INVALID_PAUSE" | "INVALID_KEYWORD" | "REPLY_CONNECTION_REQUIRED" | "SUBDOMAIN_REQUIRED"; message: string }>;

export type ReplySettingsDependencies = Readonly<{
  /** Null: never saved. */
  findSettings: () => Promise<Result<ReplySettings | null, Persistence>>;
  /** Without a keyword the stored one stays. */
  saveMode: (mode: ReplyMode, switchedOnAt: Date | null, keyword?: Keyword) => Promise<Result<null, Persistence>>;
  saveKeyword: (keyword: Keyword) => Promise<Result<null, Persistence>>;
  savePause: (minutes: PauseMinutes) => Promise<Result<null, Persistence>>;
  connectionState: (companyId: CompanyId) => Promise<Result<"connected" | "not_connected", Persistence>>;
  findStoreSubdomain: () => Promise<Result<CatalogSubdomain | null, Persistence>>;
  /** Makes every unfinished turn of the company due now. */
  wakeTurns: (at: Date) => Promise<Result<null, Persistence>>;
  clock: () => Date;
}>;

/** Only «Atiende solo» sends the store link. The connection is judged before it: without it there is nothing to choose a link for. */
async function availabilitiesOf(access: ReplySettingsAccess, deps: ReplySettingsDependencies): Promise<Result<ModeAvailabilities, Persistence>> {
  const connection = await deps.connectionState(access.companyId);
  if (!connection.success) return connection;
  if (connection.data !== "connected") return ok({ takes_order: "not_connected", attends: "not_connected" });
  const subdomain = await deps.findStoreSubdomain();
  if (!subdomain.success) return subdomain;
  return ok({ takes_order: "available", attends: subdomain.data === null ? "store_link_required" : "available" });
}

export async function getReplySettings(access: ReplySettingsAccess, deps: ReplySettingsDependencies): Promise<Result<ReplySettingsView, Persistence>> {
  const settings = await deps.findSettings();
  if (!settings.success) return settings;
  const modes = await availabilitiesOf(access, deps);
  if (!modes.success) return modes;
  return ok({ mode: settings.data?.mode ?? "off", modes: modes.data, keyword: settings.data?.keyword ?? null,
    pauseMinutes: settings.data?.pauseMinutes ?? defaultPauseMinutes });
}

/** Run inside one transaction: a new mode or a new pause reaches the waiting turns together with the setting. */
export async function changeReplySettings(input: ChangeReplySettingsInput, access: ReplySettingsAccess,
  deps: ReplySettingsDependencies): Promise<Result<ReplySettingsView, ChangeReplySettingsError>> {
  const saved = input.kind === "mode" ? await changeMode(input, access, deps)
    : input.kind === "keyword" ? await changeKeyword(input.keyword, deps) : await changePause(input.minutes, deps);
  if (!saved.success) return saved;
  return getReplySettings(access, deps);
}

const invalidKeyword = () => err({ code: "INVALID_KEYWORD" as const, message: "The keyword is one word of 3 to 30 letters or numbers" });

async function changeMode(input: Extract<ChangeReplySettingsInput, { kind: "mode" }>, access: ReplySettingsAccess,
  deps: ReplySettingsDependencies): Promise<Result<null, ChangeReplySettingsError>> {
  let keyword: Keyword | undefined;
  if (input.mode === "takes_order") {
    const parsed = parseKeyword(input.keyword);
    if (!parsed.success) return invalidKeyword();
    keyword = parsed.data;
  }
  if (input.mode !== "off") {
    const modes = await availabilitiesOf(access, deps);
    if (!modes.success) return modes;
    const availability = modes.data[input.mode];
    if (availability === "not_connected") return err({ code: "REPLY_CONNECTION_REQUIRED", message: "Replies cannot be switched on without a connection" });
    if (availability === "store_link_required") return err({ code: "SUBDOMAIN_REQUIRED", message: "Choose the store link before switching replies on" });
  }
  const settings = await deps.findSettings();
  if (!settings.success) return settings;
  // Choosing the one in force keeps the time: nothing that arrived since then stops counting.
  if (input.mode === (settings.data?.mode ?? "off")) return ok(null);
  const now = deps.clock();
  const saved = await deps.saveMode(input.mode, input.mode === "off" ? null : now, keyword);
  // What waits is no longer answered, so it is closed now.
  return saved.success && input.mode !== "attends" ? deps.wakeTurns(now) : saved;
}

async function changeKeyword(value: string, deps: ReplySettingsDependencies): Promise<Result<null, ChangeReplySettingsError>> {
  const keyword = parseKeyword(value);
  return keyword.success ? deps.saveKeyword(keyword.data) : invalidKeyword();
}

async function changePause(minutes: number, deps: ReplySettingsDependencies): Promise<Result<null, ChangeReplySettingsError>> {
  const pause = parsePauseMinutes(minutes);
  if (!pause.success) return pause;
  const saved = await deps.savePause(pause.data);
  return saved.success ? deps.wakeTurns(deps.clock()) : saved;
}
