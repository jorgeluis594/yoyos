import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useActionData, useLoaderData, useNavigation, useSubmit, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { PageHeader } from "@core/app/components/ui/page-header";
import { socialPublications } from "@core/src/features/social-publications/composition";
import { newSocialPublicationSchema, recordSocialPublicationRequestSchema } from "@core/src/features/social-publications/presentation/schemas";
import { SocialPublicationForm } from "@core/src/features/social-publications/presentation/social-publication-form";
import { emptyDraft } from "@core/src/features/social-publications/presentation/social-publication-draft";
import { outcomeOf, type LostAnswer, type SocialPublicationActionError } from "@core/src/features/social-publications/presentation/social-publication-outcome";
import { accessOf, answerOf, basePathOf, invalidAnswer, pageOfSaved, pageParam, publicationField, redirectTo } from "@core/app/routes/social-publication-route.server";
import { clientActionOf, listPath } from "@core/app/routes/social-publication-route";

export function loader({ request, context }: LoaderFunctionArgs) {
  return { ...newSocialPublicationSchema.parse({ id: crypto.randomUUID(), now: socialPublications.now() }), base: basePathOf(context, request), page: pageParam(new URL(request.url)) ?? 1 };
}

export async function action({ request, context }: ActionFunctionArgs) {
  const access = accessOf(context);
  const parsed = recordSocialPublicationRequestSchema.safeParse(publicationField(await request.formData()));
  if (!parsed.success) return invalidAnswer();
  const result = await socialPublications.record(parsed.data, access);
  if (!result.success) return answerOf(result.error);
  const page = await pageOfSaved({ id: result.data.id, startedAt: result.data.startedAt }, access);
  return redirectTo(listPath(basePathOf(context, request), page, "created"));
}

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => clientActionOf(() => serverAction<typeof action>());

export default function SocialPublicationNew() {
  const { t } = useTranslation();
  const { id, now, base, page } = useLoaderData<typeof loader>();
  // The id belongs to the form, not to the loader: a loader run after an answer must not change what a repeat sends.
  const [publicationId] = useState(id);
  const answer = useActionData() as SocialPublicationActionError | LostAnswer | undefined;
  const navigation = useNavigation();
  const submit = useSubmit();
  // An answer is shown until the seller changes the start it is about, or sends again.
  const [dismissed, setDismissed] = useState<unknown>(undefined);
  const outcome = useMemo(() => answer === undefined || answer === dismissed ? null : outcomeOf("create", answer), [answer, dismissed]);
  const busy = navigation.state !== "idle" && navigation.formMethod?.toUpperCase() === "POST" ? "saving" : null;

  return <section className="grid gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("socialPublications.newTitle")}</PageHeader.Title></PageHeader.Heading></PageHeader>
    <SocialPublicationForm mode="create" publicationId={publicationId} initial={emptyDraft(now)} today={now.day} busy={busy} outcome={outcome}
      hrefs={{ list: listPath(base, page), publication: (publicationId) => `${base}/${publicationId}` }}
      onStartChange={() => { if (outcome?.kind === "notice" && outcome.target === "start") setDismissed(answer); }}
      onSubmit={(request) => { setDismissed(answer); submit({ publication: JSON.stringify(request) }, { method: "post", replace: true }); }} />
  </section>;
}
