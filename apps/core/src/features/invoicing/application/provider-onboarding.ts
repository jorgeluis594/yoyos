import type { Result } from "@shared/result";
import type { SealedToken, TokenSealUnavailable, ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { TaxDocumentKind, DocumentNumber, Series } from "@core/src/features/invoicing/domain/sale-document";

export type OnboardingIssuer = ValidFiscalProfile["issuer"];
export type OnboardingSeries = Readonly<{ kind: TaxDocumentKind; series: Series; nextNumber: DocumentNumber }>;

/** `already_registered`: the provider already has a company for that tax id. `unavailable`: any other refusal, a deadline, a connection failure or a missing account credential. */
export type OnboardingFailure = Readonly<{ code: "ONBOARDING_FAILED"; reason: "already_registered" | "unavailable"; message: string }>;

/**
 * What the save needs to set a business up at the electronic-invoicing provider, one step per call. No call throws and none logs a body or a token.
 * The company's token never leaves the adapter in the clear: `createCompany` answers it sealed, and the later steps open the stored one.
 */
export type ProviderOnboarding = Readonly<{
  /** Creates the company with the platform's own account credential. */
  createCompany: (issuer: OnboardingIssuer) => Promise<Result<SealedToken, OnboardingFailure | TokenSealUnavailable>>;
  /** Sends the company's legal and trade name. It never touches the tax environment or the tax authority credentials: those are set by hand at the provider. */
  updateCompany: (token: SealedToken, issuer: OnboardingIssuer) => Promise<Result<null, OnboardingFailure>>;
  createEstablishment: (token: SealedToken, issuer: OnboardingIssuer) => Promise<Result<null, OnboardingFailure>>;
  /** Creates one series in the establishment of the issuer's code. */
  createSeries: (token: SealedToken, issuer: OnboardingIssuer, series: OnboardingSeries) => Promise<Result<null, OnboardingFailure>>;
}>;

/** The onboarding steps already done for the company: the minimum that tells a retry what is missing. */
export type ProviderSetup = Readonly<{
  token: SealedToken | null;
  dataSent: boolean;
  establishmentCreated: boolean;
  seriesCreated: Readonly<Record<TaxDocumentKind, boolean>>;
}>;

/** A step that finished at the provider, to be recorded. The company step carries the sealed token the provider answered. */
export type SetupStep =
  | Readonly<{ kind: "company"; token: SealedToken }>
  | Readonly<{ kind: "data" }>
  | Readonly<{ kind: "establishment" }>
  | Readonly<{ kind: "series"; documentKind: TaxDocumentKind; series: Series }>;

export const isSetupComplete = (setup: ProviderSetup) =>
  setup.token !== null && setup.dataSent && setup.establishmentCreated && setup.seriesCreated.consumer && setup.seriesCreated.business;
