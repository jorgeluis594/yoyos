import { blogIndex, blogPosts, postPath } from "@landing/src/content/blog/registry";
import { contentPath, publishedPages } from "@landing/src/content/pages/registry";
import { pillars } from "@landing/src/content/pillars";
import { heroContent } from "@landing/src/content/sections/hero";
import { includesContent } from "@landing/src/content/sections/includes";
import { brandName, footerContent } from "@landing/src/content/site";
import type { LlmsTxtContent } from "@landing/src/lib/llms-txt";

export const llmsTxtContent: LlmsTxtContent = {
  name: brandName,
  summary: `${heroContent.heading.lead} ${heroContent.heading.marked}. ${heroContent.lead} ${heroContent.proof}`,
  audience: {
    title: "Para quién es",
    text: "Emprendedores de Perú que muestran sus productos en TikTok, Instagram o Facebook y cierran la venta por WhatsApp.",
  },
  includes: { title: includesContent.heading, pillars },
  price: {
    title: "Precio",
    text: `${heroContent.price.amount} ${heroContent.price.period}. ${heroContent.commission} App para Android (iPhone próximamente) y versión web.`,
  },
  contact: {
    title: footerContent.contact.title,
    whatsapp: footerContent.contact.whatsapp,
    phone: "Teléfono",
    email: "Correo",
    tiktok: footerContent.socialLabels.tiktok,
    instagram: footerContent.socialLabels.instagram,
  },
  guides: {
    title: footerContent.guides.title,
    pages: publishedPages.map((page) => ({ label: page.label, path: contentPath(page), summary: page.summary })),
  },
  blog: {
    title: blogIndex.label,
    pages: [
      { label: blogIndex.label, path: blogIndex.path, summary: blogIndex.description },
      ...blogPosts.map((post) => ({ label: post.heading, path: postPath(post), summary: post.description })),
    ],
  },
  links: {
    title: "Enlaces",
    home: "Sitio web",
    faq: "Preguntas frecuentes",
    terms: footerContent.legal.terms,
    privacy: footerContent.legal.privacy,
  },
};
