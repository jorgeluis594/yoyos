import type { CompanyId } from "@shared/identity";

/** A company was created and linked to its first user; published after the creation commits. */
export type CompanyCreated = Readonly<{ companyId: CompanyId }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { company_created: CompanyCreated }
}
