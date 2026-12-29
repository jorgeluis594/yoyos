import { z } from "zod";
import { log } from "@core/src/shared/infrastructure/logger";
import type { Result } from "@shared/result";
import type { AccountToDelete, DeleteAccountError } from "@core/src/features/account-deletion/application/delete-account";
import type { BusinessEraser, BusinessToDelete } from "@core/src/features/account-deletion/infrastructure/business-eraser";

const argumentsSchema = z.union([z.tuple([z.literal("account"), z.email()]), z.tuple([z.literal("business"), z.uuid()])]);

export type DeletionCommand = Readonly<{
  args: readonly string[];
  accounts: Readonly<{
    find: (email: string) => Promise<Result<AccountToDelete, DeleteAccountError>>;
    delete: (account: AccountToDelete) => Promise<Result<null, DeleteAccountError>>;
  }>;
  /** `null` without the administrator connection. */
  businesses: BusinessEraser | null;
  /** The person's answer; empty when nobody can answer. */
  ask: (question: string) => Promise<string>;
  print: (text: string) => void;
  fail: (text: string) => void;
}>;

const usage = "Uso: account:delete account <correo> | business <companyId>";
const cancelled = "No coincide. No se eliminó nada.";

function accountError(error: DeleteAccountError): string {
  if (error.code === "ACCOUNT_NOT_FOUND") return "No existe una cuenta con ese correo. No se eliminó nada.";
  if (error.code === "SOLE_ADMINISTRATOR") return `Es la única persona que administra su negocio. Para eliminarlo: account:delete business ${error.companyId}. No se eliminó nada.`;
  return "No se pudo acceder a la base de datos. No se eliminó nada.";
}

const describeAccount = ({ name, email, company }: AccountToDelete) => [
  `Cuenta: ${name} <${email}>`,
  company
    ? `Negocio: ${company.name} (${company.id}), que continúa. Pierde su acceso y sus datos personales; los pedidos y montos quedan sin su nombre.`
    : "Sin negocio: se elimina toda la cuenta.",
  "No se puede deshacer.",
].join("\n");

const describeBusiness = (companyId: string, business: BusinessToDelete) => [
  `Negocio: ${business.name} (${business.country}), ${companyId}`,
  `Cuentas (${business.people.length}):`,
  ...business.people.map((person) => `  ${person.name} <${person.email}> ${person.role ?? ""}, alta ${person.createdOn}${person.active ? "" : ", desactivada"}`),
  "Filas por tabla:",
  ...business.rows.map((row) => `  ${row.table}: ${row.count}`),
  `Archivos: ${business.files}`,
  "Antes de eliminarlo avisa a todas las personas administradoras, incluidas las desactivadas.",
  "Se elimina todo, incluidas las cuentas. No se puede deshacer.",
].join("\n");

async function runAccount(email: string, command: DeletionCommand): Promise<number> {
  const found = await command.accounts.find(email);
  if (!found.success) { command.fail(accountError(found.error)); return 1; }
  command.print(describeAccount(found.data));
  if ((await command.ask(`Para eliminarla escribe su correo (${found.data.email}): `)).trim() !== found.data.email) { command.fail(cancelled); return 1; }
  const deleted = await command.accounts.delete(found.data);
  if (!deleted.success) { command.fail(accountError(deleted.error)); return 1; }
  log.info({ event: "account_deleted", userId: found.data.userId, companyId: found.data.company?.id ?? null }, "account_deleted");
  command.print("Cuenta eliminada.");
  return 0;
}

async function runBusiness(companyId: string, command: DeletionCommand): Promise<number> {
  const { businesses } = command;
  if (!businesses) { command.fail("Falta MIGRATION_DATABASE_URL. No se eliminó nada."); return 1; }
  const found = await businesses.preview(companyId);
  if (!found.success) {
    command.fail(found.error.code === "BUSINESS_NOT_FOUND" ? "No existe ese negocio. No se eliminó nada." : `No se pudo leer el negocio: ${found.error.message}. No se eliminó nada.`);
    return 1;
  }
  command.print(describeBusiness(companyId, found.data));
  if ((await command.ask(`Para eliminarlo escribe el nombre del negocio (${found.data.name}): `)).trim() !== found.data.name.trim()) { command.fail(cancelled); return 1; }
  const erased = await businesses.erase(companyId);
  if (!erased.success) { command.fail(`Falló: ${erased.error.message}. La base no cambió; algunos archivos o tareas pueden haberse borrado. Vuelve a ejecutarlo.`); return 1; }
  log.info({ event: "business_deleted", companyId }, "business_deleted");
  command.print("Negocio eliminado.");
  return 0;
}

/** Shows what will be deleted, asks to type it back and only then deletes. Exit codes: 0 done, 1 refused, cancelled or failed, 2 bad usage. */
export async function runDeletionCommand(command: DeletionCommand): Promise<number> {
  const parsed = argumentsSchema.safeParse(command.args);
  if (!parsed.success) { command.fail(usage); return 2; }
  const [target, value] = parsed.data;
  return target === "account" ? runAccount(value, command) : runBusiness(value, command);
}
