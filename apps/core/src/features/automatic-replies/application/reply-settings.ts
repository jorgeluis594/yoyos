import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { defaultPauseMinutes, parsePauseMinutes, type PauseMinutes, type ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";

export type ReplySettingsAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type Persistence = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ReplySettingsView = Readonly<{ on: boolean; availability: "available" | "not_connected" | "store_link_required"; pauseMinutes: PauseMinutes }>;
export type ChangeReplySettingsInput = Readonly<{ kind: "switch"; on: boolean }> | Readonly<{ kind: "pause"; minutes: number }>;
export type ChangeReplySettingsError =
  | Persistence
  | Readonly<{ code: "INVALID_PAUSE" | "REPLY_CONNECTION_REQUIRED" | "SUBDOMAIN_REQUIRED"; message: string }>;

export type ReplySettingsDependencies = Readonly<{
  /** Null: never saved. */
  findSettings: () => Promise<Result<ReplySettings | null, Persistence>>;
  saveSwitch: (switchedOnAt: Date | null) => Promise<Result<null, Persistence>>;
  savePause: (minutes: PauseMinutes) => Promise<Result<null, Persistence>>;
  connectionState: (companyId: CompanyId) => Promise<Result<"connected" | "not_connected", Persistence>>;
  findStoreSubdomain: () => Promise<Result<CatalogSubdomain | null, Persistence>>;
  /** Makes every unfinished turn of the company due now. */
  wakeTurns: (at: Date) => Promise<Result<null, Persistence>>;
  clock: () => Date;
}>;

/** The connection is judged before the store link: without it there is nothing to choose a link for. */
async function availabilityOf(access: ReplySettingsAccess, deps: ReplySettingsDependencies): Promise<Result<ReplySettingsView["availability"], Persistence>> {
  const connection = await deps.connectionState(access.companyId);
  if (!connection.success) return connection;
  if (connection.data !== "connected") return ok("not_connected");
  const subdomain = await deps.findStoreSubdomain();
  if (!subdomain.success) return subdomain;
  return ok(subdomain.data === null ? "store_link_required" : "available");
}

export async function getReplySettings(access: ReplySettingsAccess, deps: ReplySettingsDependencies): Promise<Result<ReplySettingsView, Persistence>> {
  const settings = await deps.findSettings();
  if (!settings.success) return settings;
  const availability = await availabilityOf(access, deps);
  if (!availability.success) return availability;
  return ok({ on: Boolean(settings.data?.switchedOnAt), availability: availability.data, pauseMinutes: settings.data?.pauseMinutes ?? defaultPauseMinutes });
}

/** Run inside one transaction: a switch-off or a new pause reaches the waiting turns together with the setting. */
export async function changeReplySettings(input: ChangeReplySettingsInput, access: ReplySettingsAccess,
  deps: ReplySettingsDependencies): Promise<Result<ReplySettingsView, ChangeReplySettingsError>> {
  const saved = input.kind === "switch" ? await changeSwitch(input.on, access, deps) : await changePause(input.minutes, deps);
  if (!saved.success) return saved;
  return getReplySettings(access, deps);
}

async function changeSwitch(on: boolean, access: ReplySettingsAccess, deps: ReplySettingsDependencies): Promise<Result<null, ChangeReplySettingsError>> {
  if (!on) {
    const saved = await deps.saveSwitch(null);
    return saved.success ? deps.wakeTurns(deps.clock()) : saved;
  }
  const availability = await availabilityOf(access, deps);
  if (!availability.success) return availability;
  if (availability.data === "not_connected") return err({ code: "REPLY_CONNECTION_REQUIRED", message: "Replies cannot be switched on without a connection" });
  if (availability.data === "store_link_required") return err({ code: "SUBDOMAIN_REQUIRED", message: "Choose the store link before switching replies on" });
  const settings = await deps.findSettings();
  if (!settings.success) return settings;
  // Switching on what is already on keeps the time: nothing that arrived since then stops counting.
  return settings.data?.switchedOnAt ? ok(null) : deps.saveSwitch(deps.clock());
}

async function changePause(minutes: number, deps: ReplySettingsDependencies): Promise<Result<null, ChangeReplySettingsError>> {
  const pause = parsePauseMinutes(minutes);
  if (!pause.success) return pause;
  const saved = await deps.savePause(pause.data);
  return saved.success ? deps.wakeTurns(deps.clock()) : saved;
}
