import { useTranslation } from "react-i18next";
import { Field, FieldDescription, FieldLabel } from "@core/app/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";

export type WarehouseOption = Readonly<{ id: string; name: string }>;

/** «Almacén»: the design system's select over the person's warehouses. */
export function WarehouseSelect({ id, options, value, onChange, disabled, help }: Readonly<{
  id: string; options: readonly WarehouseOption[]; value: string | null; onChange: (warehouseId: string) => void; disabled?: boolean; help?: string;
}>) {
  const { t } = useTranslation();
  const items = options.map((option) => ({ value: option.id, label: option.name }));
  return <Field className="sm:w-72">
    <FieldLabel htmlFor={id}>{t("warehouseStock.warehouse")}</FieldLabel>
    <Select items={items} value={value} disabled={disabled} onValueChange={(next) => { if (typeof next === "string") onChange(next); }}>
      <SelectTrigger id={id}><SelectValue placeholder={t("warehouseStock.choose")} /></SelectTrigger>
      <SelectContent>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
    </Select>
    {help && <FieldDescription>{help}</FieldDescription>}
  </Field>;
}
