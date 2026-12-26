import { useTranslation } from "react-i18next";
import { Field, FieldDescription, FieldLabel } from "@mobile/components/ui/field";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import type { StockWarehouse } from "./use-stock-places";

/** The «Almacén» select of the product form and of the adjustment. */
export function WarehouseField({ warehouses, value, onChange, disabled = false, help }: {
  warehouses: readonly StockWarehouse[]; value: string | null; onChange: (warehouseId: string) => void; disabled?: boolean; help?: string | undefined;
}) {
  const { t } = useTranslation();
  return <Field disabled={disabled}>
    <FieldLabel>{t("stockWarehouse")}</FieldLabel>
    <OptionSelector testID="warehouse-select" allowEmpty={false} placeholder={t("stockWarehouseChoose")} value={value}
      options={warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }))} onValueChange={(next) => { if (next) onChange(next); }} />
    {help ? <FieldDescription>{help}</FieldDescription> : null}
  </Field>;
}
