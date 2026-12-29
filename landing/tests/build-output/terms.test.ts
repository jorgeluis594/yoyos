import { describe, expect, test } from "vitest";
import { legalOwner } from "../../src/content/legal-owner";
import { readPage } from "./html";
import { phoneDisplay, whatsappNumber, type VariantName } from "./variants";

const sectionTitles = [
  "1. ¿Quiénes somos y cuándo aplican estos términos?",
  "2. ¿Qué es Yoyos?",
  "3. Tu cuenta y tus responsabilidades",
  "4. Precio y pagos",
  "5. Uso aceptable",
  "6. Contenido y datos",
  "7. Limitación de responsabilidad",
  "8. Suspensión y terminación",
  "9. Cambios en el servicio y en estos términos",
  "10. Ley aplicable y jurisdicción",
  "11. Contacto",
];

const email = legalOwner.privacyEmail;
const minimalPhone = `+${whatsappNumber}`;
const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

function readTerms(variant: VariantName) {
  const page = readPage(variant, "terminos.html");
  const article = page.querySelector("article");
  const sections = (article?.innerHTML ?? "")
    .split("<h2")
    .slice(1)
    .map((html) => normalize(html.replace(/<[^>]+>/g, " ")));
  return { page, text: normalize(article?.text ?? ""), sections };
}

const minimal = readTerms("minimal");
const full = readTerms("full");

describe("terms of use", () => {
  test("/terminos renders one H1 and the numbered sections as H2", () => {
    expect(full.page.querySelectorAll("h1").map((h1) => normalize(h1.text))).toEqual(["Términos de uso"]);
    expect(full.page.querySelectorAll("article h2").map((h2) => normalize(h2.text))).toEqual(sectionTitles);
  });

  test("/terminos shows the privacy email and the configured phone", () => {
    const contact = sectionTitles.length;
    expect(full.sections[contact - 1]).toContain(email);
    expect(full.sections[contact - 1]).toContain(phoneDisplay);
    expect(minimal.sections[contact - 1]).toContain(email);
    expect(minimal.sections[contact - 1]).toContain(minimalPhone);
    expect(full.page.querySelector(`article a[href="mailto:${email}"]`)).not.toBeNull();
    expect(minimal.page.querySelector(`article a[href="mailto:${email}"]`)).not.toBeNull();
  });

  test("/terminos names the natural person, without RUC, and shows the update date, without placeholders", () => {
    for (const { text } of [minimal, full]) {
      expect(text).toContain(legalOwner.name);
      expect(text).toContain(legalOwner.address);
      expect(text).not.toMatch(/RUC|Razón social/);
      expect(text).toContain("Última actualización: 28 de diciembre de 2026");
      expect(text).not.toMatch(/\[[^\]]*\]/);
    }
  });

  test("/terminos states the free tier and the price and links the privacy policy, without a free trial", () => {
    for (const { text, page } of [minimal, full]) {
      expect(text).toContain("gratis hasta 50 pedidos al mes. Al pasar de 50, cuesta S/ 50 al mes + IGV");
      expect(text).toContain("sin comisión por pedido");
      expect(text).toContain("Para los 50 cuentan todos los pedidos que creas en el mes, también los que después canceles.");
      expect(page.querySelector('article a[href="/privacidad"]')).not.toBeNull();
      expect(text.replace(/gratis hasta 50 pedidos al mes/g, "")).not.toMatch(/gratis|prueba|piloto/i);
    }
  });

  test("the terms no longer limit the policy to the web", () => {
    for (const variant of ["minimal", "full"] as const) {
      const text = readPage(variant, "terminos.html").querySelector("article")?.text.replace(/\s+/g, " ");
      expect(text).toContain("y a la app de Yoyos para Android y su versión web");
    }
  });

  test("the footer of every page links /terminos next to /privacidad", () => {
    for (const file of ["index.html", "privacidad.html", "terminos.html", "404.html"] as const) {
      for (const variant of ["minimal", "full"] as const) {
        const hrefs = readPage(variant, file).querySelectorAll("footer .legal a").map((a) => a.getAttribute("href"));
        expect(hrefs, `${variant}/${file}`).toEqual(["/privacidad", "/terminos"]);
      }
    }
  });
});
