import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Currency } from "@shared/money";
import type { AssistantReadError } from "@core/src/features/products/application/assistant-read";

/** `productCount` counts every product, as the panel does; `catalogCount` the ones offered in the store currency, as the public catalog does. */
export type AssistantCategory = Readonly<{ name: string; productCount: number; catalogCount: number }>;
export type ListCategoriesForAssistantDependencies = Readonly<{
  readCategories: (currency: Currency) => Promise<Result<readonly AssistantCategory[], AssistantReadError>>;
}>;

const alphabetical = new Intl.Collator("es", { sensitivity: "base" });

/** Every category of the store A–Z with its counts, from one statement. */
export async function listCategoriesForAssistant(input: Readonly<{ currency: Currency }>, deps: ListCategoriesForAssistantDependencies): Promise<Result<readonly AssistantCategory[], AssistantReadError>> {
  const rows = await deps.readCategories(input.currency);
  if (!rows.success) return rows;
  return ok([...rows.data].sort((a, b) => alphabetical.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));
}
