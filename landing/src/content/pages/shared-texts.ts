const dateFormat = new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export const contentTexts = {
  breadcrumbLabel: "Migas de pan",
  home: "Inicio",
  reviewed: (isoDay: string) => `Información revisada el ${dateFormat.format(new Date(`${isoDay}T00:00:00Z`))}.`,
  draft: "Borrador sin publicar: falta la revisión de un contador.",
  related: "También te puede servir",
  ctaTitle: "¿Quieres dejar de anotar pedido por pedido?",
  ctaText:
    "Yoyos es el sistema para emprendedores que venden por redes sociales. Sabes qué vendiste, quién te pagó y qué falta entregar. Gratis hasta 50 pedidos al mes; al pasar de 50, S/ 50 al mes + IGV.",
} as const;
