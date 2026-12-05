import type { CompanyId } from "@shared/identity";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";

/** A connected account's videos should be imported; published after connecting and by the daily run. */
export type SocialAccountImportRequested = Readonly<{ companyId: CompanyId; connectionId: SocialAccountConnectionId }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { social_account_import_requested: SocialAccountImportRequested }
}
