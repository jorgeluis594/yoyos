import { describe, expect, test } from "vitest";
import type { CallNumber, SiteConfig, SiteUrl, WhatsappNumber } from "@landing/src/config/site-config";
import { pillars } from "@landing/src/content/pillars";
import { buildLlmsTxt, type LlmsTxtContent } from "@landing/src/lib/llms-txt";

const config: SiteConfig = {
  siteUrl: "https://landing.example.test" as SiteUrl,
  indexing: false,
  whatsapp: { number: "51912345678" as WhatsappNumber, demoText: "Hola, quiero una demo de Yoyos" },
  phone: { number: "+51912345678" as CallNumber, display: "+51 912 345 678" },
  appLoginUrl: null,
  demoForm: { kind: "disabled" },
  contactEmail: null,
  social: { tiktok: null, instagram: null },
  analyticsEnabled: false,
};

/** The real content module reads the hero's, which needs Astro's image service; the build-output suite covers it. */
const llmsTxtContent: LlmsTxtContent = {
  name: "Yoyos",
  summary: "El sistema para emprendedores que venden por redes sociales.",
  audience: { title: "Para quién es", text: "Emprendedores de Perú." },
  includes: { title: "Qué incluye", pillars },
  guides: { title: "Guías", pages: [{ label: "Guía de prueba", path: "/guia", summary: "Resumen." }] },
  blog: { title: "Blog", pages: [{ label: "Entrada de prueba", path: "/blog/entrada", summary: "Resumen." }] },
  price: { title: "Precio", text: "Gratis hasta 50 pedidos al mes. Al pasar de 50, S/ 50 al mes + IGV." },
  contact: { title: "Contacto", whatsapp: "WhatsApp", phone: "Teléfono", email: "Correo", tiktok: "TikTok", instagram: "Instagram" },
  links: { title: "Enlaces", home: "Sitio web", faq: "Preguntas frecuentes", terms: "Términos de uso", privacy: "Política de privacidad" },
};

describe("buildLlmsTxt", () => {
  test("opens with the name and the summary as a quote", () => {
    expect(buildLlmsTxt(config, llmsTxtContent).split("\n\n").slice(0, 2)).toEqual([
      "# Yoyos",
      "> El sistema para emprendedores que venden por redes sociales.",
    ]);
  });

  test("lists the five pillars, the price and the WhatsApp link without the prefilled text", () => {
    const text = buildLlmsTxt(config, llmsTxtContent);
    expect(text).toContain(
      [
        "## Qué incluye",
        "",
        "- Pedidos: desde la foto que te mandan por WhatsApp.",
        "- Cobros: Yape, Plin o transferencia, y sabes quién te pagó.",
        "- Envíos: Shalom, Olva o recojo, con rótulos impresos.",
        "- Facturación: boletas y facturas electrónicas con tu RUC.",
        "- Publicaciones: qué publicación te vende más.",
      ].join("\n"),
    );
    expect(text).toContain("Gratis hasta 50 pedidos al mes. Al pasar de 50, S/ 50 al mes + IGV.");
    expect(text).toContain("- WhatsApp: https://wa.me/51912345678\n- Teléfono: +51 912 345 678\n");
    expect(text).toContain("- [Sitio web](https://landing.example.test/)");
  });

  test("adds the email and the social profiles only when they are configured", () => {
    expect(buildLlmsTxt(config, llmsTxtContent)).not.toMatch(/Correo|TikTok:|Instagram:/);
    const full = buildLlmsTxt(
      { ...config, contactEmail: "hola@example.test", social: { tiktok: "https://www.tiktok.com/@example", instagram: "https://www.instagram.com/example" } },
      llmsTxtContent,
    );
    expect(full).toContain("- Correo: hola@example.test\n- TikTok: https://www.tiktok.com/@example\n- Instagram: https://www.instagram.com/example\n");
  });
});
