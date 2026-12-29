import { pillars, pillarSentence } from "@landing/src/content/pillars";

export const pricingContent = {
  heading: "Gratis hasta 50 pedidos al mes. Al pasar de 50, S/\u00a050 al mes\u00a0+\u00a0IGV.",
  planName: "Yoyos",
  price: "Gratis",
  period: "hasta 50 pedidos al mes",
  overLimit: "Al pasar de 50: S/\u00a050 al mes\u00a0+\u00a0IGV",
  vatNote: "Sin comisión por pedido. Los precios no incluyen IGV.",
  includesLabel: "Qué hace Yoyos",
  includes: [...pillars.map(pillarSentence), "App para Android (iPhone próximamente) y versión web"],
  stamp: "Sin comisión",
} as const;
