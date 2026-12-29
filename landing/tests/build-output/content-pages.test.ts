import { describe, expect, test } from "vitest";
import { exampleOrders, templateColumns, templateFile } from "@landing/src/content/orders-template";
import { contentPages, contentPath, publishedPages } from "@landing/src/content/pages/registry";
import { distHas, meta, readDist, readPage, type PageFile } from "./html";
import { siteUrl, whatsappNumber } from "./variants";

const drafts = contentPages.filter((page) => page.status === "draft");
const fileOf = (slug: string) => `${slug}.html` as PageFile;

type Node = { "@type": string; itemListElement?: { item: string }[]; headline?: string };
const graph = (file: PageFile): Node[] =>
  (JSON.parse(readPage("full", file).querySelector('script[type="application/ld+json"]')?.text ?? "") as { "@graph": Node[] })["@graph"];

describe("content pages", () => {
  test("each published page serves its title, description, breadcrumb, WhatsApp button and links to the other ones", () => {
    for (const page of publishedPages) {
      const html = readPage("full", fileOf(page.slug));
      expect(html.querySelector("title")?.text).toBe(page.title);
      expect(meta(html, "name", "description")).toBe(page.description);
      expect(html.querySelector("h1")?.text).toBe(page.heading);
      expect(html.querySelector(".breadcrumbs a")?.getAttribute("href")).toBe("/");
      expect(html.querySelector(".cta a")?.getAttribute("href")).toContain(`https://wa.me/${whatsappNumber}`);
      for (const other of publishedPages.filter((item) => item.slug !== page.slug)) {
        expect(html.querySelector(`.related a[href="${contentPath(other)}"]`)).not.toBeNull();
      }
    }
  });

  test("the JSON-LD holds the breadcrumb trail, Article only on guides and no ratings", () => {
    for (const page of publishedPages) {
      const nodes = graph(fileOf(page.slug));
      const types = nodes.map((node) => node["@type"]);
      expect(types).toEqual(page.kind === "article" ? ["Organization", "BreadcrumbList", "Article"] : ["Organization", "BreadcrumbList"]);
      expect(nodes[1].itemListElement?.map((item) => item.item)).toEqual([`${siteUrl}/`, `${siteUrl}${contentPath(page)}`]);
      expect(JSON.stringify(nodes)).not.toMatch(/aggregateRating|"review"/);
    }
  });

  test("the home footer and /llms.txt link every published page", () => {
    for (const page of publishedPages) {
      expect(readPage("full", "index.html").querySelector(`.site-footer a[href="${contentPath(page)}"]`)).not.toBeNull();
      expect(readDist("full", "llms.txt")).toContain(`(${siteUrl}${contentPath(page)})`);
    }
  });

  test("a draft is not built, linked or listed", () => {
    for (const page of drafts) {
      expect(distHas("full", `${page.slug}.html`)).toBe(false);
      for (const file of ["index.html", "llms.txt", "sitemap-0.xml", ...publishedPages.map((item) => `${item.slug}.html`)]) {
        expect(readDist("full", file), file).not.toContain(page.slug);
      }
    }
  });

  test("the spreadsheet is downloadable without a form and its preview shows every column and example", () => {
    const html = readPage("full", "plantilla-control-de-pedidos.html");
    expect(html.querySelector(`a[href="${templateFile.path}"]`)).not.toBeNull();
    expect(html.querySelector("form")).toBeNull();
    expect(distHas("full", templateFile.path.slice(1))).toBe(true);
    expect(html.querySelectorAll("thead th")).toHaveLength(templateColumns.length);
    expect(html.querySelectorAll("tbody tr")).toHaveLength(exampleOrders.length);
  });
});

describe("WhatsApp orders page", () => {
  const path = "/sistema-de-pedidos-por-whatsapp";

  test("shows both app captures with alternative text and is linked from the template and the shipping guide", () => {
    const images = readPage("full", "sistema-de-pedidos-por-whatsapp.html").querySelectorAll(".screenshot img");
    expect(images).toHaveLength(2);
    for (const image of images) expect(image.getAttribute("alt")).toBeTruthy();
    for (const file of ["plantilla-control-de-pedidos.html", "enviar-por-shalom-y-olva.html"] as const) {
      expect(readPage("full", file).querySelector(`.prose a[href="${path}"]`)).not.toBeNull();
    }
  });
});
