import { useTranslation } from "react-i18next";
import { Link, useLoaderData, useLocation, useNavigation, type LoaderFunctionArgs } from "react-router";
import { Button } from "@core/app/components/ui/button";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { DataTable, DataTableSkeleton, type TableColumn } from "@core/app/components/ui/data-table";
import { ErrorState } from "@core/app/components/ui/error-state";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from "@core/app/components/ui/pagination";
import { TextLink } from "@core/app/components/ui/text-link";
import { socialPublications } from "@core/src/features/social-publications/composition";
import { socialPublicationListSchema, type SocialPublicationListItemWire } from "@core/src/features/social-publications/presentation/schemas";
import { SocialNetworkIcon } from "@core/src/features/social-publications/presentation/social-network-icon";
import { formatDuration, formatFormat, formatMetrics, formatShownProducts, formatStart, rowAccessibleName } from "@core/src/features/social-publications/presentation/social-publication-display";
import { accessOf, basePathOf, logReadFailed, pageParam, redirectTo, toListItem } from "@core/app/routes/social-publication-route.server";
import { listNotices, listPath, type ListNotice } from "@core/app/routes/social-publication-route";

const noticeOf = (value: string | null): ListNotice | null => listNotices.find((notice) => notice === value) ?? null;

export async function loader({ request, context }: LoaderFunctionArgs) {
  const access = accessOf(context);
  const url = new URL(request.url);
  const base = basePathOf(context, request);
  const notice = noticeOf(url.searchParams.get("notice"));
  const asked = pageParam(url);
  // A page that is not a positive whole number opens the list itself.
  if (url.searchParams.has("page") && asked === undefined) throw redirectTo(listPath(base, undefined, notice ?? undefined));
  let result;
  try {
    result = await socialPublications.list({ page: asked }, access);
  } catch (cause) {
    logReadFailed(access, "list", "UNEXPECTED", cause);
    throw new Response("No se pudieron cargar las publicaciones.", { status: 503 });
  }
  if (!result.success) {
    if (result.error.code === "INVALID_PAGE") throw redirectTo(listPath(base, undefined, notice ?? undefined));
    if (result.error.code === "PERSISTENCE_UNAVAILABLE") logReadFailed(access, "list", result.error.code, result.error.cause);
    throw new Response("No se pudieron cargar las publicaciones.", { status: 503 });
  }
  const { page, lastPage } = result.data;
  if (page > lastPage) throw redirectTo(listPath(base, lastPage, notice ?? undefined));
  return {
    list: socialPublicationListSchema.parse({
      items: result.data.items.map(toListItem), page, pageSize: result.data.pageSize, total: result.data.total, today: socialPublications.now().day,
    }),
    base, notice,
  };
}

/** A line with nothing to say renders no element, so the mobile row shows no label for it. */
const lineOf = (id: string, text: string) => (text === "" ? null : <span id={id}>{text}</span>);

export default function SocialPublicationList() {
  const { t } = useTranslation();
  const { list, base, notice } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const location = useLocation();
  const loading = navigation.state === "loading" && navigation.location.pathname === location.pathname;
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const pageUrl = (page: number) => listPath(base, page);
  const empty = list.total === 0;

  const columns: TableColumn<SocialPublicationListItemWire>[] = [
    {
      id: "publication", header: t("socialPublications.columns.publication"), mobile: "title",
      cell: (item) => <TextLink asChild>
        <Link to={listPath(`${base}/${item.id}`, list.page)} aria-label={rowAccessibleName(item, list.today, t)}
          aria-describedby={[`${item.id}-start`, `${item.id}-duration`, `${item.id}-products`, `${item.id}-metrics`].join(" ")} className="inline-flex items-center gap-2">
          <SocialNetworkIcon channel={item.channel} className="size-4 shrink-0" />{formatFormat(item.channel, item.contentType, t)}
        </Link>
      </TextLink>,
    },
    { id: "start", header: t("socialPublications.columns.start"), mobile: "description", cell: (item) => <span id={`${item.id}-start`}>{formatStart(item.startedOn, item.startedTime, list.today, t)}</span> },
    { id: "duration", header: t("socialPublications.columns.duration"), mobile: "description", cell: (item) => lineOf(`${item.id}-duration`, formatDuration(item.durationMinutes, item.contentType, t)) },
    { id: "products", header: t("socialPublications.columns.products"), mobile: "description", cell: (item) => lineOf(`${item.id}-products`, formatShownProducts(item.shownProducts, t)) },
    { id: "metrics", header: t("socialPublications.columns.metrics"), mobile: "description", cell: (item) => <span id={`${item.id}-metrics`}>{formatMetrics({ viewCount: item.viewCount, saveCount: item.saveCount, shareCount: item.shareCount }, t)}</span> },
  ];
  const caption = t("socialPublications.title");
  const register = <Button asChild><Link to={listPath(`${base}/new`, list.page)}>{t("socialPublications.register")}</Link></Button>;

  return <section aria-busy={loading}>
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>{t("socialPublications.title")}</PageHeader.Title>
        <PageHeader.Description>{t("socialPublications.subtitle")}</PageHeader.Description>
      </PageHeader.Heading>
      {!empty && <PageHeader.Actions className="max-sm:w-full [&>*]:max-sm:w-full">{register}</PageHeader.Actions>}
    </PageHeader>
    {notice && <Alert variant="success" className="mt-6"><AlertDescription>{t(`socialPublications.list.${notice === "already-deleted" ? "alreadyDeleted" : notice === "created" ? "created" : notice === "saved" ? "saved" : "deleted"}`)}</AlertDescription></Alert>}
    {empty
      ? <div className="mt-6 grid justify-items-start gap-4 rounded-[var(--radius-card)] border border-dashed p-6">
        <p className="max-w-prose text-sm text-muted-foreground">{t("socialPublications.list.empty")}</p>
        {register}
      </div>
      : loading
        ? <DataTableSkeleton className="mt-6" columns={columns} caption={caption} />
        : <DataTable className="mt-6" columns={columns} caption={caption} getRowId={(item) => item.id} data={list.items} />}
    {pages > 1 && <Pagination aria-label={t("socialPublications.pages")} className="mt-6">
      <PaginationContent>
        {Array.from({ length: pages }, (_, index) => index + 1).map((page) => <PaginationItem key={page}>
          <PaginationLink asChild isActive={page === list.page}><Link to={pageUrl(page)} aria-label={t("socialPublications.pageNumber", { page })}>{page}</Link></PaginationLink>
        </PaginationItem>)}
      </PaginationContent>
    </Pagination>}
  </section>;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  return <ErrorState title={t("socialPublications.list.loadError")} description={t("common.retry")}
    action={<Button asChild variant="outline"><a href="">{t("socialPublications.list.retry")}</a></Button>} />;
}
