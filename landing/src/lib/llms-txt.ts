import type { SiteConfig } from "@landing/src/config/site-config";
import { pillarSentence, type Pillar } from "@landing/src/content/pillars";
import { whatsappUrl } from "@landing/src/lib/contact";

export type LlmsTxtContent = Readonly<{
  name: string;
  summary: string;
  audience: Readonly<{ title: string; text: string }>;
  includes: Readonly<{ title: string; pillars: readonly Pillar[] }>;
  price: Readonly<{ title: string; text: string }>;
  contact: Readonly<{ title: string; whatsapp: string; phone: string; email: string; tiktok: string; instagram: string }>;
  guides: Readonly<{ title: string; pages: readonly Readonly<{ label: string; path: string; summary: string }>[] }>;
  blog: Readonly<{ title: string; pages: readonly Readonly<{ label: string; path: string; summary: string }>[] }>;
  links: Readonly<{ title: string; home: string; faq: string; terms: string; privacy: string }>;
}>;

/** /llms.txt: a plain-text summary of Yoyos for language models, in the llmstxt.org layout (title, quote, sections). */
export function buildLlmsTxt(config: SiteConfig, content: LlmsTxtContent): string {
  const { contact, links } = content;
  const contactLines = [
    `- ${contact.whatsapp}: ${whatsappUrl({ ...config.whatsapp, demoText: null })}`,
    `- ${contact.phone}: ${config.phone.display}`,
    ...(config.contactEmail === null ? [] : [`- ${contact.email}: ${config.contactEmail}`]),
    ...(config.social.tiktok === null ? [] : [`- ${contact.tiktok}: ${config.social.tiktok}`]),
    ...(config.social.instagram === null ? [] : [`- ${contact.instagram}: ${config.social.instagram}`]),
  ];
  const pageList = (pages: LlmsTxtContent["guides"]["pages"]) =>
    pages.map((page) => `- [${page.label}](${config.siteUrl}${page.path}): ${page.summary}`).join("\n");
  const sections = [
    `# ${content.name}`,
    `> ${content.summary}`,
    `## ${content.audience.title}\n\n${content.audience.text}`,
    `## ${content.includes.title}\n\n${content.includes.pillars.map((pillar) => `- ${pillarSentence(pillar)}.`).join("\n")}`,
    `## ${content.price.title}\n\n${content.price.text}`,
    `## ${content.guides.title}\n\n${pageList(content.guides.pages)}`,
    `## ${content.blog.title}\n\n${pageList(content.blog.pages)}`,
    `## ${contact.title}\n\n${contactLines.join("\n")}`,
    `## ${links.title}\n\n${[
      `- [${links.home}](${config.siteUrl}/)`,
      `- [${links.faq}](${config.siteUrl}/#preguntas)`,
      `- [${links.terms}](${config.siteUrl}/terminos)`,
      `- [${links.privacy}](${config.siteUrl}/privacidad)`,
    ].join("\n")}`,
  ];
  return `${sections.join("\n\n")}\n`;
}
