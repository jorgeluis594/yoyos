import type { PagePath } from "@landing/src/lib/seo";

export type ContentSlug = "plantilla-control-de-pedidos" | "enviar-por-shalom-y-olva" | "boleta-electronica-celular" | "sistema-de-pedidos-por-whatsapp";

export type ContentPage = Readonly<{
  slug: ContentSlug;
  /** A draft is rendered only by `astro dev`: it is not built, linked, listed in the sitemap or in /llms.txt.
      To publish it, change this to "published". */
  status: "published" | "draft";
  /** "article" adds the Article node to the JSON-LD. */
  kind: "article" | "page";
  title: string;
  description: string;
  heading: string;
  /** Short name: breadcrumb, footer and links between pages. */
  label: string;
  summary: string;
  /** ISO days. `updatedOn` is also the day the sources were last checked. */
  publishedOn: string;
  updatedOn: string;
  /** Pages without checked sources show no review date. */
  undated?: boolean;
  /** Replaces the closing call to action shared by the guides. */
  cta?: Readonly<{ title: string; text: string }>;
}>;

export const contentPages: readonly ContentPage[] = [
  {
    slug: "plantilla-control-de-pedidos",
    status: "published",
    kind: "page",
    title: "Plantilla de control de pedidos en Excel gratis | Yoyos",
    description:
      "Plantilla gratis de control de pedidos y ventas diarias para Excel y Google Sheets: adelantos, Yape y Plin, saldo, envío y boleta. Sin registrarte.",
    heading: "Plantilla gratis de control de pedidos en Excel y Google Sheets",
    label: "Plantilla de pedidos",
    summary: "Excel para anotar pedidos, adelantos, saldos y envíos.",
    publishedOn: "2026-12-23",
    updatedOn: "2026-12-23",
  },
  {
    slug: "enviar-por-shalom-y-olva",
    status: "published",
    kind: "article",
    title: "Cómo enviar por Shalom y Olva a provincia | Yoyos",
    description:
      "Cómo embalar, rotular y enviar tu pedido a provincia por Shalom u Olva: pasos, costos, plazos de recojo y pago en destino, con enlaces a cada courier.",
    heading: "Cómo enviar por Shalom y Olva a provincia",
    label: "Envíos por Shalom y Olva",
    summary: "Embalaje, rotulado, costos y pago en destino.",
    publishedOn: "2026-12-23",
    updatedOn: "2026-12-23",
  },
  {
    slug: "boleta-electronica-celular",
    status: "published",
    kind: "article",
    title: "Cómo emitir boleta electrónica desde el celular | Yoyos",
    description:
      "Cómo emitir boleta electrónica desde tu celular si vendes por redes: app Emprender SUNAT, Nuevo RUS, RUC 10 y la regla de 2026 para nuevos inscritos.",
    heading: "Cómo emitir boleta electrónica desde el celular si vendes por redes",
    label: "Boleta desde el celular",
    summary: "Con la app de SUNAT, paso a paso.",
    publishedOn: "2026-12-29",
    updatedOn: "2026-12-29",
  },
  {
    slug: "sistema-de-pedidos-por-whatsapp",
    status: "published",
    kind: "page",
    title: "Sistema de pedidos por WhatsApp para emprendedores | Yoyos",
    description:
      "Ordena los pedidos que te llegan por WhatsApp: quién pidió, quién pagó con Yape o Plin y qué falta enviar. Gratis hasta 50 pedidos al mes.",
    heading: "Sistema de pedidos por WhatsApp para emprendedores en Perú",
    label: "Sistema de pedidos",
    summary: "Pedidos, pagos y envíos de tus chats en un solo lugar.",
    publishedOn: "2026-12-29",
    updatedOn: "2026-12-29",
    undated: true,
    cta: { title: "Tu próximo pedido, ya en orden", text: "En la demo te ayudamos a dejar Yoyos listo con tus productos." },
  },
];

export const contentPath = (page: Pick<ContentPage, "slug">): PagePath => `/${page.slug}`;

export const publishedPages = contentPages.filter((page) => page.status === "published");

export const visiblePages = (includeDrafts: boolean): readonly ContentPage[] =>
  includeDrafts ? contentPages : publishedPages;
