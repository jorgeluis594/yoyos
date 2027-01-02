import { CountryPlaces } from "@core/app/components/places";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { data, isRouteErrorResponse, useBlocker, useLoaderData, useRouteError, type ActionFunctionArgs, type ClientActionFunctionArgs, type ClientLoaderFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { ErrorState } from "@core/app/components/ui/error-state";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { invoicing, invoicingCountryOf } from "@core/src/features/invoicing/composition";
import { automaticIssue } from "@core/src/features/invoicing/sale-document-composition";
import type { AutomaticIssue } from "@core/src/features/invoicing/application/change-automatic-issue";
import { AutomaticIssueCard, type AutomaticIssueAnswer } from "@core/src/features/invoicing/presentation/automatic-issue-card";
import { InvoicingSettingsForm, type SaveAnswer } from "@core/src/features/invoicing/presentation/invoicing-settings-form";
import { SalesNoteSeriesForm } from "@core/src/features/invoicing/presentation/sales-note-series-form";
import { settingsActionRequestSchema, toFiscalProfileResponse, type FiscalProfileResponse } from "@core/src/features/invoicing/presentation/schemas";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

const sellerOf = (context: LoaderFunctionArgs["context"]) => {
  const { company, user } = context.get(privateUserContext);
  return { companyId: company.id, userId: user.id, country: company.country };
};

export async function loader({ context }: LoaderFunctionArgs) {
  requirePagePermission(context, "settings.manage");
  const seller = sellerOf(context);
  const result = await invoicing.getFiscalProfile(seller);
  // A company of a country without invoicing has no such page: the app's usual not-found.
  if (!result.success) throw result.error.code === "INVOICING_UNAVAILABLE" ? new Response("Not found", { status: 404 }) : new Response("Unable to load the fiscal profile", { status: 503 });
  const series = await invoicing.getSalesNoteSeries(seller);
  if (!series.success) throw new Response("Unable to load the sales note series", { status: 503 });
  const automatic = await automaticIssue.read(seller);
  if (!automatic.success) throw new Response("Unable to load the automatic issue setting", { status: 503 });
  return { ...toFiscalProfileResponse(result.data, series.data), automaticIssue: automatic.data, country: seller.country };
}

export async function action({ context, request }: ActionFunctionArgs): Promise<SaveAnswer | AutomaticIssueAnswer> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = settingsActionRequestSchema.safeParse(raw);
  // The switch is a call for data and is refused with a 403; the forms keep the return to the page.
  if (parsed.success && parsed.data.intent === "automatic_issue") requirePagePermission(context, "settings.manage");
  else requireActionPermission(context, request, "settings.manage");
  // Not available (a country without invoicing, or invoicing switched off): not found, whatever the body says.
  if (!invoicingCountryOf(sellerOf(context).country)) throw new Response("Not found", { status: 404 });
  if (!parsed.success) return { error: "save_failed" };
  if (parsed.data.intent === "sales_note_series") return saveSalesNoteSeries(sellerOf(context), parsed.data);
  if (parsed.data.intent === "automatic_issue") return switchAutomaticIssue(sellerOf(context), parsed.data.on);
  const saved = await invoicing.saveFiscalProfile(sellerOf(context), parsed.data);
  if (saved.success) return { saved: true };
  switch (saved.error.code) {
    case "INVALID_FISCAL_PROFILE": return { error: "invalid", issues: saved.error.issues };
    // The profile is saved in both: only the setup at the provider is missing, and the next save retries it.
    case "PROVIDER_SETUP_FAILED": return { error: saved.error.reason === "already_registered" ? "company_exists" : "setup_incomplete" };
    case "INVOICING_UNAVAILABLE": throw new Response("Not found", { status: 404 });
    default: return { error: "save_failed" };
  }
}

/** The switch applies when touched. */
async function switchAutomaticIssue(seller: ReturnType<typeof sellerOf>, on: boolean): Promise<AutomaticIssueAnswer> {
  const changed = await automaticIssue.change(seller, { on });
  if (!changed.success && changed.error.code === "INVOICING_UNAVAILABLE") throw new Response("Not found", { status: 404 });
  const current = await automaticIssue.read(seller);
  // The switch says why, and the page reads the profile again: what it showed is no longer true.
  if (!changed.success && changed.error.code === "AUTOMATIC_ISSUE_UNAVAILABLE") return { error: "unavailable", current: current.success ? current.data : { on: false, availability: changed.error.reason } };
  if (!changed.success) return { error: "save_failed", current: current.success ? current.data : null };
  // Saved and not read back: the page's next read tells the rest.
  return { saved: current.success ? current.data : { on, availability: "available" } };
}

/** The «Nota de venta» card: it needs no fiscal profile, so it never reaches the provider setup. */
async function saveSalesNoteSeries(seller: ReturnType<typeof sellerOf>, request: Extract<ReturnType<typeof settingsActionRequestSchema.parse>, { intent: "sales_note_series" }>): Promise<SaveAnswer> {
  const saved = await invoicing.saveSalesNoteSeries(seller, { series: request.series, nextNumber: request.nextNumber });
  if (saved.success) return { saved: true };
  switch (saved.error.code) {
    case "INVALID_SALES_NOTE_SERIES": return { error: "invalid", issues: saved.error.issues };
    case "INVOICING_UNAVAILABLE": throw new Response("Not found", { status: 404 });
    default: return { error: "save_failed" };
  }
}

// A lost response is in doubt, not failed: the save may have been applied (repeating it is harmless). The 503 keeps React Router from reloading the other loaders (the private layout would fail too, offline).
// Redirects and client errors keep their usual handling.
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (!lostResponse(cause)) throw cause;
    return data<SaveAnswer>({ error: "in_doubt" }, { status: lostResponseStatus });
  }
}

// A profile read that gets no answer (offline, a gateway failing) is not a load error once the page is open: the form keeps what was typed.
type Loaded = FiscalProfileResponse & Readonly<{ country: string; automaticIssue: AutomaticIssue }>;

export async function clientLoader({ serverLoader }: ClientLoaderFunctionArgs): Promise<Loaded | Readonly<{ reloadFailed: true }>> {
  try { return await serverLoader<typeof loader>(); }
  catch (cause) {
    if (lostResponse(cause) === undefined) throw cause;
    return { reloadFailed: true };
  }
}

// A failed or doubtful save leaves the form as typed; the form asks for the reload itself when it needs it. A save whose data was stored but whose setup at the provider
// did not finish is read again: the page then shows the stored profile, not yet active. So is a switch refused because the business cannot issue.
export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult?: unknown; defaultShouldRevalidate: boolean }) {
  if (!actionResult || typeof actionResult !== "object" || !("error" in actionResult)) return defaultShouldRevalidate;
  return actionResult.error === "company_exists" || actionResult.error === "setup_incomplete" || actionResult.error === "unavailable" ? defaultShouldRevalidate : false;
}

function LoadError() {
  const { t } = useTranslation();
  return <ErrorState title={t("invoicingSettings.loadError")} description={t("common.retry")} action={<Button asChild variant="outline"><a href="">{t("invoicingSettings.retry")}</a></Button>} />;
}

export default function InvoicingSettings() {
  const { t } = useTranslation();
  const data = useLoaderData<Loaded | Readonly<{ reloadFailed: true }>>();
  const loaded = "reloadFailed" in data ? null : data;
  // The last profile read that worked stays on the page while a later read fails.
  const [kept, setKept] = useState(loaded);
  if (loaded && loaded !== kept) setKept(loaded);
  const shown = loaded ?? kept;
  // One guard for the page (a router supports one blocker): each card reports whether it holds typed data that is not saved.
  const [profileUnsaved, setProfileUnsaved] = useState(false);
  const [salesNoteUnsaved, setSalesNoteUnsaved] = useState(false);
  const blocker = useBlocker(profileUnsaved || salesNoteUnsaved);
  return <PageContainer width="form" className="flex flex-col gap-6"><PageHeader><PageHeader.Heading>
    <PageHeader.Title>{t("invoicingSettings.title")}</PageHeader.Title><PageHeader.Description>{t("invoicingSettings.description")}</PageHeader.Description>
  </PageHeader.Heading></PageHeader>{shown ? <><AutomaticIssueCard loaded={shown.automaticIssue} /><CountryPlaces country={shown.country}><InvoicingSettingsForm profile={shown.profile} onUnsavedChange={setProfileUnsaved} /></CountryPlaces><SalesNoteSeriesForm series={shown.salesNoteSeries} onUnsavedChange={setSalesNoteUnsaved} /></> : <LoadError />}
    <Dialog open={blocker.state === "blocked"} onOpenChange={(open) => { if (!open && blocker.state === "blocked") blocker.reset(); }}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("invoicingSettings.leaveTitle")}</DialogTitle></DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => blocker.state === "blocked" && blocker.proceed()}>{t("invoicingSettings.leaveConfirm")}</Button>
          <Button onClick={() => blocker.state === "blocked" && blocker.reset()}>{t("invoicingSettings.leaveStay")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </PageContainer>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  // The app's not-found, drawn here: rethrowing from a boundary makes the server render fail.
  if (isRouteErrorResponse(error) && error.status === 404) return <main className="p-6"><ErrorState title={t("notFoundPage.title")} description={t("notFoundPage.hint")} /></main>;
  return <LoadError />;
}
