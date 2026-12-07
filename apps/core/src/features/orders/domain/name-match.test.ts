import { expect, test } from "vitest";
import { namesMatch, nameWords, wordsMatch, type NameMatchRules } from "@core/src/features/orders/domain/name-match";

const rules: NameMatchRules = { particles: new Set(["de", "del", "la", "las", "los", "y", "e"]) };
const match = (buyer: string, sender: string) => namesMatch(buyer, sender, rules);

test("Lucia Quispe matches Lucía Quispe Mamani", () => {
  expect(match("Lucia Quispe", "Lucía Quispe Mamani")).toBe(true);
});

test("Carlos Gonzales matches Carlos Alberto Gonzalez Ríos by one letter", () => {
  expect(match("Carlos Gonzales", "Carlos Alberto Gonzalez Ríos")).toBe(true);
});

test("Lucía Quispe matches the cut sender Lucía Quis*", () => {
  expect(match("Lucía Quispe", "Lucía Quis*")).toBe(true);
});

test("Pérez María matches María Torres Pérez in any order", () => {
  expect(match("Pérez María", "María Torres Pérez")).toBe(true);
});

test("Ana Rojas does not match Anabel Rojas Paz because ana is not cut", () => {
  expect(match("Ana Rojas", "Anabel Rojas Paz")).toBe(false);
});

test("Rosa does not match Rosa Huamán because one word never matches", () => {
  expect(match("Rosa", "Rosa Huamán")).toBe(false);
  expect(match("Rosa Huamán", "Rosa")).toBe(false);
});

test("Ana María Rojas does not match Ana Lucía Torres with one shared word", () => {
  expect(match("Ana María Rojas", "Ana Lucía Torres")).toBe(false);
});

test("Lucía Quispe does not match the relative Pedro Quispe Mamani with only the surname shared", () => {
  expect(match("Lucía Quispe", "Pedro Quispe Mamani")).toBe(false);
});

test("María de la Cruz does not match Rosa de la Torre because particles never count", () => {
  expect(match("María de la Cruz", "Rosa de la Torre")).toBe(false);
});

test("Ana María de la Cruz does not match Ana Lucía de la Torre", () => {
  expect(match("Ana María de la Cruz", "Ana Lucía de la Torre")).toBe(false);
});

test("Mario Rojas matches María Rosas with one letter apart in each word", () => {
  expect(match("Mario Rojas", "María Rosas")).toBe(true);
});

test("Ana Ruiz does not match Ana Ruis Paz because four-letter words must be equal", () => {
  expect(match("Ana Ruiz", "Ana Ruis Paz")).toBe(false);
});

test("a swap of two letters is two edits and does not match", () => {
  expect(wordsMatch({ text: "gonzales", cut: false }, { text: "gonzlaes", cut: false })).toBe(false);
  expect(match("Carlos Gonzales", "Carlos Gonzlaes")).toBe(false);
});

test("one buyer word never counts twice against two sender words", () => {
  expect(match("Carlos Perez", "Carlos Carlo Torres")).toBe(false);
});

test("ñ, accents, case, hyphens and extra spaces are normalized on both sides", () => {
  expect(match("  NÚÑEZ   maría ", "Maria-Nuñez")).toBe(true);
  expect(nameWords("Ana  De-La Cruz*", rules)).toEqual([{ text: "ana", cut: false }, { text: "cruz", cut: true }]);
});

test("an empty or blank name never matches", () => {
  expect(match("", "Lucía Quispe")).toBe(false);
  expect(match("   ", "Lucía Quispe")).toBe(false);
  expect(match("Lucía Quispe", " * ")).toBe(false);
});

test("a buyer word is never treated as cut", () => {
  expect(match("Lucía Quis*", "Lucía Quispe")).toBe(false);
});

test("keeps at most the first eight words of each side", () => {
  expect(nameWords("aa bb cc dd ee ff gg hh ii jj", rules)).toHaveLength(8);
});

test("Juan A. Lopez does not match Pedro A. Lopez because an initial never counts", () => {
  expect(match("Juan A. Lopez", "Pedro A. Lopez")).toBe(false);
  expect(match("Juan A Lopez", "Pedro A Lopez")).toBe(false);
});

test("Ana M. Rojas Paz matches Ana Rojas because the initial is ignored", () => {
  expect(match("Ana M. Rojas Paz", "Ana Rojas")).toBe(true);
});
