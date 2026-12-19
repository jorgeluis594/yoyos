import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { TextLink } from "@core/app/components/ui/text-link";
import { historyUrl } from "@core/src/features/products/presentation/stock-movements-table";

/** `/es-PE/products/ID/edit` → `/es-PE/products/stock-movements`: the history sits beside the product pages, under the same locale. */
export const stockMovementsBase = (pathname: string): string => pathname.replace(/\/products(\/.*)?$/, "/products/stock-movements");

/** **Ver movimientos**: opens «Movimientos de stock» filtered by the variant. Only saved variants have one. */
export function ViewMovementsLink({ variantId }: Readonly<{ variantId: string }>) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return <TextLink asChild className="w-fit text-sm"><Link to={historyUrl(stockMovementsBase(pathname), { variantId, kind: null, page: 1 })}>{t("stock.viewMovements")}</Link></TextLink>;
}
