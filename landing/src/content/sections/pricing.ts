import { pillars, pillarSentence } from "@landing/src/content/pillars";

export const pricingContent = {
  heading: "Un solo precio: S/\u00a050 al mes\u00a0+\u00a0IGV. Sin comisión por venta.",
  planName: "Yoyos",
  price: "S/ 50",
  period: "/ mes + IGV",
  vatNote: "Los precios no incluyen IGV.",
  includesLabel: "Incluye",
  includes: [...pillars.map(pillarSentence), "App para Android (iPhone próximamente) y versión web"],
  stamp: "Sin comisión",
} as const;
