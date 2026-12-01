import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useActionData, useLoaderData, useNavigate, useNavigation, useSubmit, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from "react-router";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { socialPublications } from "@core/src/features/social-publications/composition";
import { editSocialPublicationRequestSchema } from "@core/src/features/social-publications/presentation/schemas";
import { SocialPublicationForm } from "@core/src/features/social-publications/presentation/social-publication-form";
import { draftOfDetail } from "@core/src/features/social-publications/presentation/social-publication-draft";
import { outcomeOf, type LostAnswer, type SocialPublicationActionError, type SocialPublicationFlow } from "@core/src/features/social-publications/presentation/social-publication-outcome";
import { accessOf, answerOf, basePathOf, invalidAnswer, logReadFailed, pageParam, publicationField, redirectTo, toDetail } from "@core/app/routes/social-publication-route.server";
import { clientActionOf, listPath } from "@core/app/routes/social-publication-route";

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const access = accessOf(context);
  const base = basePathOf(context, request);
  const page = pageParam(new URL(request.url)) ?? 1;
  let result;
  try {
    result = await socialPublications.get({ id: params.publicationId ?? "" }, access);
  } catch (cause) {
    logReadFailed(access, "get", "UNEXPECTED", cause);
    throw new Response("No se pudo cargar la publicación.", { status: 503 });
  }
  if (!result.success) {
    if (result.error.code === "PERSISTENCE_UNAVAILABLE") logReadFailed(access, "get", result.error.code, result.error.cause);
    throw new Response("No se pudo cargar la publicación.", { status: 503 });
  }
  return { publication: result.data === null ? null : toDetail(result.data), base, page, today: socialPublications.now().day };
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const access = accessOf(context);
  const base = basePathOf(context, request);
  const page = pageParam(new URL(request.url));
  const id = params.publicationId ?? "";
  const form = await request.formData();
  if (form.get("intent") === "delete") {
    const deleted = await socialPublications.delete({ id }, access);
    if (deleted.success) return redirectTo(listPath(base, page, "deleted"));
    // Already gone: the list says so instead of failing.
    return deleted.error.code === "SOCIAL_PUBLICATION_NOT_FOUND" ? redirectTo(listPath(base, page, "already-deleted")) : answerOf(deleted.error);
  }
  const parsed = editSocialPublicationRequestSchema.safeParse(publicationField(form));
  if (!parsed.success) return invalidAnswer();
  const saved = await socialPublications.edit({ ...parsed.data, id }, access);
  return saved.success ? redirectTo(listPath(base, page, "saved")) : answerOf(saved.error);
}

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => clientActionOf(() => serverAction<typeof action>());

/** An answer that came back as data (in doubt, not found, a rule) leaves the form as it is: the loader would fail with the database, and replace it with the load error. */
export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  return typeof actionResult === "object" && actionResult !== null && ("code" in actionResult || "lost" in actionResult) ? false : defaultShouldRevalidate;
}

export default function SocialPublicationEdit() {
  const { t } = useTranslation();
  const { publication, base, page, today } = useLoaderData<typeof loader>();
  const answer = useActionData() as SocialPublicationActionError | LostAnswer | undefined;
  const navigation = useNavigation();
  const navigate = useNavigate();
  const submit = useSubmit();
  const [flow, setFlow] = useState<SocialPublicationFlow>("edit");
  const [dismissed, setDismissed] = useState<unknown>(undefined);
  const list = listPath(base, page);
  const outcome = useMemo(() => answer === undefined || answer === dismissed ? null : outcomeOf(flow, answer), [answer, dismissed, flow]);
  const busy = navigation.state !== "idle" && navigation.formMethod?.toUpperCase() === "POST" ? (navigation.formData?.get("intent") === "delete" ? "deleting" : "saving") : null;
  useEffect(() => { if (outcome?.kind === "already-deleted") navigate(listPath(base, page, "already-deleted"), { replace: true }); }, [outcome, base, page, navigate]);

  if (publication === null) return <ErrorState title={t("socialPublications.outcome.notFound")}
    action={<Button asChild variant="outline"><Link to={list}>{t("socialPublications.outcome.backToList")}</Link></Button>} />;

  const send = (nextFlow: SocialPublicationFlow, body: Record<string, string>) => {
    setFlow(nextFlow);
    setDismissed(answer);
    submit(body, { method: "post", replace: true });
  };
  return <section className="grid gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("socialPublications.editTitle")}</PageHeader.Title></PageHeader.Heading></PageHeader>
    <SocialPublicationForm key={publication.id} mode="edit" publicationId={publication.id} initial={draftOfDetail(publication)} today={today} busy={busy}
      outcome={outcome?.kind === "notice" ? outcome : null} hrefs={{ list, publication: (id) => `${base}/${id}` }}
      onStartChange={() => { if (outcome?.kind === "notice" && outcome.target === "start") setDismissed(answer); }}
      onSubmit={(request) => send("edit", { publication: JSON.stringify(request) })} onDelete={() => send("delete", { intent: "delete" })} />
  </section>;
}

export function HydrateFallback() {
  const { t } = useTranslation();
  return <div role="status" className="grid gap-4"><span className="sr-only">{t("socialPublications.detail.loading")}</span><Skeleton className="h-8 w-64" /><Skeleton className="h-40 w-full" /></div>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  return <ErrorState title={t("socialPublications.detail.loadError")} description={t("common.retry")}
    action={<Button asChild variant="outline"><a href="">{t("socialPublications.detail.retry")}</a></Button>} />;
}
