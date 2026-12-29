import type { TFunction } from "i18next";
import { personName } from "@core/src/features/users/domain/person-name";

export const deletedPersonTextsEs = { name: "Cuenta eliminada" };
export const deletedPersonTextsPt = { name: "Conta excluída" };

/** What a screen writes for a stored or received name, so that none prints an empty one. */
export function personNameText(t: TFunction, value: string): string {
  const person = personName(value);
  return person.kind === "known" ? person.name : t("deletedPerson.name");
}
