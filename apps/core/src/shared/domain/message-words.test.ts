import { expect, test } from "vitest";
import { messageWords } from "@core/src/shared/domain/message-words";

test("splits a text into its words without accents or case, keeping one-letter ones", () => {
  expect(messageWords("¡Polo básico, talla M!")).toEqual(["polo", "basico", "talla", "m"]);
  expect(messageWords("32/34 azul-marino")).toEqual(["32", "34", "azul", "marino"]);
  expect(messageWords(" .. ")).toEqual([]);
});
