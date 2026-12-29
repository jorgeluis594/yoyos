import type { ContentSlug } from "@landing/src/content/pages/registry";
import type { PagePath } from "@landing/src/lib/seo";

export type BlogSlug = "vender-por-tiktok-en-peru-sin-tiktok-shop" | "por-que-tiktok-bloquea-tu-live";

export type BlogPost = Readonly<{
  slug: BlogSlug;
  title: string;
  description: string;
  heading: string;
  /** Short name: breadcrumb and links between pages. */
  label: string;
  /** ISO days. */
  publishedOn: string;
  updatedOn: string;
  /** Content pages linked from the post; each of them links back to it. */
  relatedPages: readonly ContentSlug[];
  /** The post carries its own WhatsApp button, so the shared closing block is left out. */
  ownCta?: boolean;
}>;

/** Newest first: the index lists them in this order. */
export const blogPosts: readonly BlogPost[] = [
  {
    slug: "vender-por-tiktok-en-peru-sin-tiktok-shop",
    title: "Cómo vender por TikTok en Perú sin TikTok Shop | Yoyos",
    description:
      "En Perú no hay TikTok Shop, pero sí puedes vender. Paso a paso: del live al WhatsApp, el adelanto por Yape, el envío y la boleta.",
    heading: "Cómo vender por TikTok en Perú sin TikTok Shop",
    label: "Vender por TikTok sin TikTok Shop",
    publishedOn: "2026-12-29",
    updatedOn: "2026-12-29",
    relatedPages: ["plantilla-control-de-pedidos", "sistema-de-pedidos-por-whatsapp"],
    ownCta: true,
  },
  {
    slug: "por-que-tiktok-bloquea-tu-live",
    title: "Por qué TikTok bloquea tu live de ventas y cómo evitarlo",
    description: "Qué puede cortar tu live si vendes por TikTok, qué dicen las normas oficiales y qué hacer si ya te bloquearon.",
    heading: "Por qué TikTok bloquea tu live cuando vendes y cómo evitarlo",
    label: "Bloqueos del live en TikTok",
    publishedOn: "2026-12-29",
    updatedOn: "2026-12-29",
    relatedPages: ["plantilla-control-de-pedidos"],
  },
];

export const blogIndex = {
  path: "/blog",
  title: "Blog para vender por redes | Yoyos",
  description: "Artículos de Yoyos para emprendedores que venden por redes sociales.",
  heading: "Blog",
  label: "Blog",
} as const;

export const postPath = (post: Pick<BlogPost, "slug">): PagePath => `/blog/${post.slug}`;
