import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { getPeruDepartment, getPeruDistrict, getPeruProvince } from "@shared/peru-geography";
import type { ProviderToken, SealedToken, TokenSealUnavailable } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { InvoicingLog } from "@core/src/features/invoicing/application/provider-outcomes";
import type { OnboardingFailure, OnboardingIssuer, OnboardingSeries, ProviderOnboarding } from "@core/src/features/invoicing/application/provider-onboarding";
import { transportOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-gateway";
import type { FactproTransport } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-response";

export type FactproOnboardingConfig = Readonly<{
  /** `https://…/api/v2`: the adapter adds `/empresas`, `/establecimientos` and `/series/{id}`. */
  baseUrl: string;
  /**
   * The platform's own Factpro account (user) token, from the environment. It is read only here: it is never stored, returned or logged,
   * and only `POST /empresas` carries it. Null (not configured) makes the company step fail as unavailable.
   */
  accountToken: string | null;
  timeoutMs: number;
  seal: (token: ProviderToken) => Result<SealedToken, TokenSealUnavailable>;
  open: (sealed: SealedToken) => Result<ProviderToken, Readonly<{ code: string; message: string }>>;
  log: InvoicingLog;
}>;

/**
 * ASSUMPTIONS. The archived Factpro API v2 docs (configuracion-de-empresa: crear-empresas, actualizar-datos-de-empresa, crear-sede, listar-sedes, nueva-serie, listar-series)
 * document the request bodies and, for the company, the answer `{success, message, token}`; they do not document the following, which this adapter assumes:
 *  - A tax id that already has a company answers `success: false` (any status but 401/403/5xx): the company step reads it as `already_registered`.
 *  - The establishment's creation does not need to answer an id: `GET /establecimientos` is read for it, as `{success, data: [{id, codigo}]}`, and the one whose `codigo` is the issuer's is used.
 *  - `telefono` and `correo_electronico` are sent empty (Yoyos does not ask for them).
 *  - A `success: false` whose message says the establishment or series «ya existe» counts as done (a series the business had before and took back).
 *  - The series answer is only read for `success`.
 * Checked against the real API (2026-12-13): `numero` of a series is its code («B001»), not a document number, and the boleta's `tipo_documento` is «BOLETA DE VENTA ELECTRÓNICA» («BOLETA ELECTRÓNICA» answers 400).
 * Every answer is kept as data (nothing throws); the body and the tokens are never logged, only the step and the status.
 */
export function createFactproOnboarding(config: FactproOnboardingConfig): ProviderOnboarding {
  const base = config.baseUrl.replace(/\/+$/, "");

  const unavailable = (step: string, transport: FactproTransport | null): Result<never, OnboardingFailure> => {
    config.log.error({ event: "invoicing_provider_setup_failed", step, providerStatusCode: transport?.kind === "http" ? transport.status : null, transport: transport?.kind ?? "none" }, "invoicing_provider_setup_failed");
    return err({ code: "ONBOARDING_FAILED", reason: "unavailable", message: "The provider setup is unavailable" });
  };
  const call = (token: string, method: "GET" | "POST" | "PUT", path: string, body?: unknown) =>
    transportOf(`${base}${path}`, { method, token, body, signal: AbortSignal.timeout(config.timeoutMs) });

  const answerSchema = z.object({ success: z.boolean(), message: z.string().nullish(), token: z.string().nullish(), data: z.unknown().optional() });
  type Answer = z.infer<typeof answerSchema>;
  /** The answer when the provider could be read as a Factpro answer: a 401/403, a server error or a body that is not one is not. */
  const answerOf = (transport: FactproTransport): Answer | null => {
    if (transport.kind !== "http" || transport.status === 401 || transport.status === 403 || transport.status >= 500) return null;
    try { const parsed = answerSchema.safeParse(JSON.parse(transport.body)); return parsed.success ? parsed.data : null; } catch { return null; }
  };
  const alreadyThere = (answer: Answer) => /ya existe|already exists/i.test(answer.message ?? "");

  async function simpleStep(step: string, token: string, method: "POST" | "PUT", path: string, body: unknown, tolerateDuplicate: boolean): Promise<Result<null, OnboardingFailure>> {
    const transport = await call(token, method, path, body);
    const answer = answerOf(transport);
    if (answer?.success || (answer && tolerateDuplicate && alreadyThere(answer))) return ok(null);
    return unavailable(step, transport);
  }
  const open = (sealed: SealedToken, step: string): Result<ProviderToken, OnboardingFailure> => {
    const opened = config.open(sealed);
    return opened.success ? opened : unavailable(step, null);
  };

  async function createCompany(issuer: OnboardingIssuer): Promise<Result<SealedToken, OnboardingFailure | TokenSealUnavailable>> {
    if (!config.accountToken) return unavailable("company", null);
    const transport = await call(config.accountToken, "POST", "/empresas", { ruc: issuer.taxId, nombre_empresa: issuer.legalName, tipo_api: "1" });
    const answer = answerOf(transport);
    if (!answer) return unavailable("company", transport);
    if (!answer.success) {
      config.log.warn({ event: "invoicing_provider_company_refused", providerStatusCode: transport.kind === "http" ? transport.status : null }, "invoicing_provider_company_refused");
      return err({ code: "ONBOARDING_FAILED", reason: "already_registered", message: "The tax id already has a company at the provider" });
    }
    const companyToken = answer.token?.trim();
    if (!companyToken) return unavailable("company", transport);
    return config.seal(companyToken as ProviderToken);
  }

  async function updateCompany(sealed: SealedToken, issuer: OnboardingIssuer): Promise<Result<null, OnboardingFailure>> {
    const token = open(sealed, "company_data");
    if (!token.success) return token;
    // The environment stays «Demo» and the tax authority credentials empty: the founder sets both by hand in the provider's panel. This is sent once.
    return simpleStep("company_data", token.data, "PUT", "/empresas", {
      razon_social: issuer.legalName, nombre_comercial: issuer.tradeName ?? issuer.legalName, entorno_sunat: "Demo", soap_usuario: "", soap_clave: "", cdr: "true",
    }, false);
  }

  async function createEstablishment(sealed: SealedToken, issuer: OnboardingIssuer): Promise<Result<null, OnboardingFailure>> {
    const token = open(sealed, "establishment");
    if (!token.success) return token;
    const district = getPeruDistrict(issuer.districtCode);
    const province = district && getPeruProvince(district.provinceCode);
    const department = district && getPeruDepartment(district.departmentCode);
    if (!district || !province || !department) return unavailable("establishment", null);
    return simpleStep("establishment", token.data, "POST", "/establecimientos", {
      codigo: issuer.establishmentCode, nombre_establecimiento: issuer.tradeName ?? issuer.legalName, telefono: "", correo_electronico: "",
      departamento: department.name, provincia: province.name, distrito: district.name, direccion: issuer.address,
    }, true);
  }

  const listSchema = z.object({ success: z.boolean(), data: z.array(z.object({ id: z.union([z.number(), z.string()]), codigo: z.union([z.string(), z.number()]) })) });
  async function createSeries(sealed: SealedToken, issuer: OnboardingIssuer, series: OnboardingSeries): Promise<Result<null, OnboardingFailure>> {
    const token = open(sealed, "series");
    if (!token.success) return token;
    const listed = await call(token.data, "GET", "/establecimientos");
    let establishmentId: string | number | null = null;
    if (listed.kind === "http" && listed.status < 400) {
      try {
        const parsed = listSchema.safeParse(JSON.parse(listed.body));
        establishmentId = parsed.success ? parsed.data.data.find((entry) => String(entry.codigo) === issuer.establishmentCode)?.id ?? null : null;
      } catch { establishmentId = null; }
    }
    if (establishmentId === null) return unavailable("series", listed);
    return simpleStep("series", token.data, "POST", `/series/${encodeURIComponent(String(establishmentId))}`, {
      tipo_documento: series.kind === "consumer" ? "BOLETA DE VENTA ELECTRÓNICA" : "FACTURA ELECTRÓNICA", numero: series.series,
    }, true);
  }

  return { createCompany, updateCompany, createEstablishment, createSeries };
}
