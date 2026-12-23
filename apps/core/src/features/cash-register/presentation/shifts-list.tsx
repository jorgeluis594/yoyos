import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Button } from "@core/app/components/ui/button";
import { DataTable, type TableColumn } from "@core/app/components/ui/data-table";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from "@core/app/components/ui/pagination";
import { TextLink } from "@core/app/components/ui/text-link";
import { differenceText, momentOf, money } from "@core/src/features/cash-register/presentation/register-format";
import type { ShiftListJson } from "@core/src/features/cash-register/presentation/schemas";

type Row = ShiftListJson["shifts"][number];

/** «Turnos anteriores»: closed shifts, newest first, numbered pages. `base` is the address of the list and `registerHref` of «Caja». */
export function ShiftsList({ list, base, registerHref }: Readonly<{ list: ShiftListJson; base: string; registerHref: string }>) {
  const { t, i18n } = useTranslation();
  const who = (at: string, name: string) => <span className="flex flex-col"><span className="tabular-nums">{momentOf(at, i18n.language)}</span><span className="text-muted-foreground">{name}</span></span>;
  const columns: TableColumn<Row>[] = [
    { id: "opening", header: t("cashRegister.shifts.opening"), mobile: "title", cell: (shift) => who(shift.openedAt, shift.openedByName) },
    { id: "closing", header: t("cashRegister.shifts.closing"), mobile: "description", cell: (shift) => who(shift.closedAt, shift.closedByName) },
    { id: "sold", header: t("cashRegister.shifts.sold"), mobile: "value", align: "right", cell: (shift) => money(shift.soldAmount, i18n.language) },
    { id: "difference", header: t("cashRegister.shifts.difference"), mobile: "description", align: "right", cell: (shift) => differenceText(t, shift.difference, i18n.language) },
    { id: "view", header: "", mobile: "description", cell: (shift) => <TextLink asChild>
      <Link to={`${base}/${shift.id}`} aria-label={t("cashRegister.shifts.viewNamed", { date: momentOf(shift.openedAt, i18n.language) })}>{t("cashRegister.shifts.view")}</Link></TextLink> },
  ];
  const pages = Math.ceil(list.total / list.pageSize);

  return <section className="flex flex-col gap-6">
    <PageHeader>
      <PageHeader.Heading><PageHeader.Title>{t("cashRegister.shifts.title")}<PageHeader.Count>{list.total}</PageHeader.Count></PageHeader.Title></PageHeader.Heading>
      <PageHeader.Actions><Button asChild variant="outline"><Link to={registerHref}>{t("cashRegister.shifts.back")}</Link></Button></PageHeader.Actions>
    </PageHeader>
    <DataTable columns={columns} caption={t("cashRegister.shifts.caption")} getRowId={(shift) => shift.id} data={list.shifts} emptyMessage={<p>{t("cashRegister.shifts.empty")}</p>} />
    {pages > 1 && <Pagination aria-label={t("cashRegister.shifts.pages")}><PaginationContent>
      {Array.from({ length: pages }, (_, index) => index + 1).map((page) => <PaginationItem key={page}>
        <PaginationLink asChild isActive={page === list.page}><Link to={page > 1 ? `${base}?page=${page}` : base} aria-label={t("cashRegister.shifts.page", { page })}>{page}</Link></PaginationLink>
      </PaginationItem>)}
    </PaginationContent></Pagination>}
  </section>;
}
