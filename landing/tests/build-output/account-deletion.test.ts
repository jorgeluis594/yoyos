import { expect, test } from "vitest";
import { legalOwner } from "../../src/content/legal-owner";
import { readPage } from "./html";
import { phoneDisplay } from "./variants";

test("/eliminar-cuenta says how to ask Yoyos, what goes and by when, and has no form", () => {
  const page = readPage("full", "eliminar-cuenta.html");
  const text = page.querySelector("article")?.text.replace(/\s+/g, " ");

  for (const part of ["Yoyos", legalOwner.privacyEmail, phoneDisplay, "Cómo comprobamos que eres tú", "Qué se elimina de un negocio", "Qué se elimina de un vendedor", "10 días hábiles"]) {
    expect(text).toContain(part);
  }
  expect(page.querySelector("article form")).toBeNull();
});
