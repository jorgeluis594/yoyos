import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";

/** A person with no warehouse sees products without any stock. */
export function NoWarehouseNotice() {
  const { t } = useTranslation();
  return <Alert variant="warning" className="mt-4"><AlertDescription>{t("warehouseStock.noWarehouse")} {t("warehouseStock.askAdministrator")}</AlertDescription></Alert>;
}
