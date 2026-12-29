import type { SiteConfig } from "@landing/src/config/site-config";
import { blogIndex, postPath, type BlogPost } from "@landing/src/content/blog/registry";
import type { FaqEntry } from "@landing/src/content/faq";
import { contentPath, type ContentPage } from "@landing/src/content/pages/registry";
import { contentTexts } from "@landing/src/content/pages/shared-texts";
import { pillars, pillarSentence } from "@landing/src/content/pillars";
import { pricingContent } from "@landing/src/content/sections/pricing";

export type JsonLdGraph = Readonly<{ "@context": "https://schema.org"; "@graph": readonly Record<string, unknown>[] }>;

const appDescription =
  "El sistema para emprendedores que venden por redes sociales en Perú. Lleva el control de tu negocio sin cuaderno ni Excel: pedidos desde las fotos que te mandan por WhatsApp, cobros con Yape, Plin o transferencia, envíos por Shalom, Olva o recojo con rótulos impresos, boletas y facturas electrónicas con tu RUC, y qué publicación te vende más.";

function organization(config: SiteConfig): Record<string, unknown> {
  const sameAs = [config.social.tiktok, config.social.instagram].filter((url): url is string => url !== null);
  return {
    "@type": "Organization",
    "@id": `${config.siteUrl}/#organization`,
    name: "Yoyos",
    url: `${config.siteUrl}/`,
    logo: `${config.siteUrl}/logo-512.png`,
    contactPoint: {
      "@type": "ContactPoint",
      contactType: "sales",
      telephone: config.phone.number,
      areaServed: "PE",
      availableLanguage: "es",
    },
    ...(config.contactEmail === null ? {} : { email: config.contactEmail }),
    ...(sameAs.length === 0 ? {} : { sameAs }),
  };
}

function website(config: SiteConfig): Record<string, unknown> {
  return {
    "@type": "WebSite",
    "@id": `${config.siteUrl}/#website`,
    url: `${config.siteUrl}/`,
    name: "Yoyos",
    inLanguage: "es-PE",
    publisher: { "@id": `${config.siteUrl}/#organization` },
  };
}

function softwareApplication(config: SiteConfig): Record<string, unknown> {
  return {
    "@type": "SoftwareApplication",
    "@id": `${config.siteUrl}/#app`,
    name: "Yoyos",
    url: `${config.siteUrl}/`,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Android",
    description: appDescription,
    featureList: pillars.map(pillarSentence),
    inLanguage: "es-PE",
    areaServed: "PE",
    publisher: { "@id": `${config.siteUrl}/#organization` },
    offers: offers(config),
  };
}

/** The free tier up to 50 orders a month, and the monthly subscription above it. */
function offers(config: SiteConfig): readonly Record<string, unknown>[] {
  const common = {
    "@type": "Offer",
    priceCurrency: "PEN",
    availability: "https://schema.org/InStock",
    url: `${config.siteUrl}/#precio`,
  };
  return [
    { ...common, price: "0", description: `${pricingContent.price} ${pricingContent.period}` },
    {
      ...common,
      price: "50.00",
      description: pricingContent.overLimit,
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: "50.00",
        priceCurrency: "PEN",
        billingDuration: "P1M",
        valueAddedTaxIncluded: false,
        referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode: "MON" },
      },
    },
  ];
}

function faqPage(config: SiteConfig, faq: readonly FaqEntry[]): Record<string, unknown> {
  return {
    "@type": "FAQPage",
    "@id": `${config.siteUrl}/#preguntas`,
    mainEntity: faq.flatMap((entry) =>
      entry.visibility === "published"
        ? [{ "@type": "Question", name: entry.question, acceptedAnswer: { "@type": "Answer", text: entry.answer } }]
        : [],
    ),
  };
}

export function buildHomeStructuredData(config: SiteConfig, faq: readonly FaqEntry[]): JsonLdGraph {
  return {
    "@context": "https://schema.org",
    "@graph": [organization(config), website(config), softwareApplication(config), faqPage(config, faq)],
  };
}

function breadcrumbList(
  config: SiteConfig,
  trail: readonly Readonly<{ name: string; path: string }>[],
): Record<string, unknown> {
  const steps = [{ name: contentTexts.home, path: "/" }, ...trail];
  return {
    "@type": "BreadcrumbList",
    "@id": `${config.siteUrl}${steps[steps.length - 1].path}#breadcrumbs`,
    itemListElement: steps.map((step, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: step.name,
      item: `${config.siteUrl}${step.path}`,
    })),
  };
}

function article(
  config: SiteConfig,
  type: "Article" | "BlogPosting",
  entry: Readonly<{ path: string; heading: string; description: string; publishedOn: string; updatedOn: string }>,
): Record<string, unknown> {
  const url = `${config.siteUrl}${entry.path}`;
  const publisher = { "@id": `${config.siteUrl}/#organization` };
  return {
    "@type": type,
    "@id": `${url}#article`,
    headline: entry.heading,
    description: entry.description,
    inLanguage: "es-PE",
    mainEntityOfPage: url,
    image: `${config.siteUrl}/og/yoyos-1200x630.png`,
    datePublished: entry.publishedOn,
    dateModified: entry.updatedOn,
    author: publisher,
    publisher,
  };
}

const graph = (...nodes: readonly Record<string, unknown>[]): JsonLdGraph => ({ "@context": "https://schema.org", "@graph": nodes });

/** Content pages: the breadcrumb trail shown on the page and, for guides, the Article. No ratings or reviews. */
export function buildContentStructuredData(config: SiteConfig, page: ContentPage): JsonLdGraph {
  const path = contentPath(page);
  return graph(
    organization(config),
    breadcrumbList(config, [{ name: page.label, path }]),
    ...(page.kind === "article" ? [article(config, "Article", { ...page, path })] : []),
  );
}

export function buildBlogIndexStructuredData(config: SiteConfig): JsonLdGraph {
  return graph(organization(config), breadcrumbList(config, [{ name: blogIndex.label, path: blogIndex.path }]));
}

export function buildBlogPostStructuredData(config: SiteConfig, post: BlogPost): JsonLdGraph {
  const path = postPath(post);
  return graph(
    organization(config),
    breadcrumbList(config, [
      { name: blogIndex.label, path: blogIndex.path },
      { name: post.label, path },
    ]),
    article(config, "BlogPosting", { ...post, path }),
  );
}

/** Serializes for an inline script element: `<` is escaped so the JSON cannot close the tag. */
export function serializeJsonLd(graph: JsonLdGraph): string {
  return JSON.stringify(graph).replaceAll("<", "\\u003c");
}
