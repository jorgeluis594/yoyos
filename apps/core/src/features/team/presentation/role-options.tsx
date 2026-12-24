import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { TeamRole } from "@shared/contracts/team";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";

const usualRoles: readonly TeamRole[] = ["seller", "admin"];
const everyRole: readonly TeamRole[] = ["seller", "warehouse_keeper", "admin"];

/** The roles, each with the line that says what it does. Almacenero is offered with branches and warehouses, or to who already is one. */
export function RoleOptions({ value, disabled, offerKeeper, onChange }: Readonly<{ value: TeamRole; disabled: boolean; offerKeeper: boolean; onChange: (role: TeamRole) => void }>) {
  const roles = offerKeeper ? everyRole : usualRoles;
  const { t } = useTranslation();
  const id = useId();
  return <FieldSet>
    <FieldLegend variant="label">{t("team.role")}</FieldLegend>
    <RadioGroup value={value} disabled={disabled} aria-label={t("team.role")} onValueChange={(next) => onChange(next as TeamRole)}>
      {roles.map((role) => <Field key={role} orientation="horizontal">
        <RadioGroupItem id={`${id}-${role}`} value={role} aria-describedby={`${id}-${role}-hint`} />
        <FieldContent>
          <FieldLabel htmlFor={`${id}-${role}`}>{t(`team.roles.${role}`)}</FieldLabel>
          <FieldDescription id={`${id}-${role}-hint`}>{t(`team.roleHints.${role}`)}</FieldDescription>
        </FieldContent>
      </Field>)}
    </RadioGroup>
  </FieldSet>;
}
