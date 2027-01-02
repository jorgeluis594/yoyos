import { err, ok } from "./functional.js";
import type { Result } from "./result.js";

/** The word that hands a chat over: 3 to 30 letters or numbers, one word. */
export type Keyword = string & { readonly __brand: "Keyword" };
/** What each screen shows while no keyword is saved. Both hand a chat over until one is, whatever the interface language. */
export const defaultKeywords = { es: "asistente" as Keyword, pt: "assistente" as Keyword } as const;

export type KeywordError = Readonly<{ code: "empty" | "format"; message: string }>;

export function parseKeyword(value: string): Result<Keyword, KeywordError> {
  const word = value.normalize("NFC").trim();
  if (word === "") return err({ code: "empty", message: "Write a word" });
  return /^[\p{L}\p{N}]{3,30}$/u.test(word) ? ok(word as Keyword) : err({ code: "format", message: "One word of 3 to 30 letters or numbers" });
}
