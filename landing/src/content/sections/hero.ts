import { getImage } from "astro:assets";
import type { ImageMetadata } from "astro";
import type { PreloadImage } from "@landing/src/lib/seo";

/** One order row of the app screen drawn in the hero; `tone` picks the color of its status pill. */
export type HeroOrder = Readonly<{ number: string; product: string; status: string; tone: "paid" | "unpaid" | "pending" }>;

export const heroContent = {
  heading: { lead: "El sistema para emprendedores que venden por", marked: "redes sociales" },
  lead: "Lleva el control de tu negocio y vende más por redes, sin cuaderno ni Excel.",
  proof: "Sabes qué vendiste, quién te pagó y qué falta entregar.",
  pillarsLabel: "Lo que incluye Yoyos",
  price: { amount: "Gratis", period: "hasta 50 pedidos al mes" },
  commission: "Al pasar de 50, S/ 50 al mes + IGV. Sin comisión por pedido.",
  callLink: "¿Prefieres hablar? Llámanos",
  stamp: "Pedido listo",
  /** The Yoyos screen on the phone: an illustration built in HTML with the app's colors, not a capture. */
  screen: {
    label: "Pantalla de Yoyos con el resumen de la semana",
    store: "Zapatillas Lima Store",
    period: "Esta semana",
    stats: [
      { id: "sold", label: "Vendido", value: "S/ 1,250" },
      { id: "paid", label: "Pagado", value: "S/ 980" },
      { id: "pending", label: "Por entregar", value: "6", unit: "pedidos" },
    ],
    ordersTitle: "Pedidos",
    orders: [
      { number: "#1001", product: "Zapatilla Negra Clásica", status: "Pagado", tone: "paid" },
      { number: "#1002", product: "Zapatilla Blanca Urbana", status: "Por cobrar", tone: "unpaid" },
      { number: "#1003", product: "Zapatilla Gris Running", status: "Por entregar", tone: "pending" },
    ],
  },
  boxAlt: "La zapatilla ya empacada en su caja, con el rótulo de Yoyos del pedido #1001: Zapatilla Negra Clásica, talla 42, S/ 179.00",
} as const satisfies Readonly<Record<string, unknown> & { screen: Readonly<{ orders: readonly HeroOrder[] }> & Record<string, unknown> }>;

/** Responsive candidates of the hero LCP image (the packed box); the preload and the rendered <Picture> share them. */
export const heroImageSizing = {
  widths: [360, 560, 820, 1100],
  sizes: "(min-width: 64em) 30vw, 62vw",
  preloadWidth: 560,
} as const;

/** Preload of the hero LCP image: AVIF only, so browsers without AVIF skip it, with `href` taken from `imagesrcset`. */
export async function buildHeroPreload(image: ImageMetadata): Promise<PreloadImage> {
  const { widths, sizes, preloadWidth } = heroImageSizing;
  const avif = await getImage({ src: image, format: "avif", widths: [...widths], sizes });
  const candidates = avif.srcSet.attribute.split(",").map((candidate) => candidate.trim().split(" "));
  const fallback = candidates.find(([, descriptor]) => descriptor === `${preloadWidth}w`);
  if (!fallback?.[0]) throw new Error(`Hero preload: no ${preloadWidth}w candidate in the AVIF srcset`);
  return { href: fallback[0], type: "image/avif", imagesrcset: avif.srcSet.attribute, imagesizes: sizes };
}
