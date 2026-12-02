import { useRevalidator, useLoaderData, type LoaderFunctionArgs } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import { publicationWeeks } from "@core/src/composition/publication-weeks";
import { PublicationWeeksScreen } from "@core/src/features/social-publications/presentation/publication-weeks-screen";

/** The promise is streamed, never awaited: it never rejects in the route, and the screen still renders a rejected stream as the failed state, so the route error boundary never replaces the page title. */
export function loader({ context }: LoaderFunctionArgs) {
  const { company, user } = context.get(privateUserContext);
  return { weeks: publicationWeeks.read({ companyId: company.id, userId: user.id }) };
}

export default function SocialPublications() {
  const { weeks } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  return <PublicationWeeksScreen weeks={weeks} onRetry={() => { void revalidator.revalidate(); }} retrying={revalidator.state === "loading"} />;
}
