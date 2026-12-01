import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, useLoaderData, useRouteError, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { invoicing } from "@core/src/features/invoicing/composition";
import { InvoicingSettingsForm, type SaveAnswer } from "@core/src/features/invoicing/presentation/invoicing-settings-form";
import { saveFiscalProfileRequestSchema, toFiscalProfileResponse } from "@core/src/features/invoicing/presentation/schemas";

const sellerOf = (context: LoaderFunctionArgs["context"]) => {
  const { company, user } = context.get(privateUserContext);
  return { companyId: company.id, userId: user.id, country: company.country };
};

export async function loader({ context }: LoaderFunctionArgs) {
  const result = await invoicing.getFiscalProfile(sellerOf(context));
  if (result.success) return toFiscalProfileResponse(result.data);
  // A company outside Peru has no such page: the app's usual not-found.
  if (result.error.code === "INVOICING_UNAVAILABLE") throw new Response("Not found", { status: 404 });
  throw new Response("Unable to load the fiscal profile", { status: 503 });
}

export async function action({ context, request }: ActionFunctionArgs): Promise<SaveAnswer> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = saveFiscalProfileRequestSchema.safeParse(raw);
  if (!parsed.success) return { error: "save_failed" };
  const saved = await invoicing.saveFiscalProfile(sellerOf(context), parsed.data);
  if (saved.success) return { saved: true };
  switch (saved.error.code) {
    case "INVALID_FISCAL_PROFILE": return { error: "invalid", issues: saved.error.issues };
    case "TOKEN_REQUIRED": return { error: "token_required" };
    case "INVOICING_UNAVAILABLE": throw new Response("Not found", { status: 404 });
    default: return { error: "save_failed" };
  }
}

// A lost response is in doubt, not failed: the save may have been applied (repeating it is harmless). Client errors keep their usual handling.
export async function clientAction({ serverAction }: ClientActionFunctionArgs): Promise<SaveAnswer> {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if ((cause instanceof Response && cause.status < 500) || isRouteErrorResponse(cause)) throw cause;
    return { error: "in_doubt" };
  }
}

// A failed or doubtful save leaves the form as typed; the form asks for the reload itself when it needs it.
export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult?: unknown; defaultShouldRevalidate: boolean }) {
  return actionResult && typeof actionResult === "object" && "error" in actionResult ? false : defaultShouldRevalidate;
}

export default function InvoicingSettings() {
  const { t } = useTranslation();
  const { profile } = useLoaderData<typeof loader>();
  return <PageContainer width="form" className="flex flex-col gap-6"><PageHeader><PageHeader.Heading>
    <PageHeader.Title>{t("invoicingSettings.title")}</PageHeader.Title><PageHeader.Description>{t("invoicingSettings.description")}</PageHeader.Description>
  </PageHeader.Heading></PageHeader><InvoicingSettingsForm profile={profile} /></PageContainer>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  // The app's not-found, drawn here: rethrowing from a boundary makes the server render fail.
  if (isRouteErrorResponse(error) && error.status === 404) return <main className="p-6"><ErrorState title={t("notFoundPage.title")} description={t("notFoundPage.hint")} /></main>;
  return <ErrorState title={t("invoicingSettings.loadError")} description={t("common.retry")} action={<Button asChild variant="outline"><a href="">{t("invoicingSettings.retry")}</a></Button>} />;
}
