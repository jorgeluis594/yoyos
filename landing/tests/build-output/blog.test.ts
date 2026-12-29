import { describe, expect, test } from "vitest";
import { blogIndex, blogPosts, postPath } from "@landing/src/content/blog/registry";
import { contentPath } from "@landing/src/content/pages/registry";
import { meta, readDist, readPage, type PageFile } from "./html";
import { siteUrl } from "./variants";

const fileOf = (path: string) => `${path.slice(1)}.html` as PageFile;
const nodes = (file: PageFile) =>
  (JSON.parse(readPage("full", file).querySelector('script[type="application/ld+json"]')?.text ?? "") as {
    "@graph": { "@type": string; itemListElement?: { item: string }[]; author?: unknown; publisher?: unknown }[];
  })["@graph"];

describe("blog", () => {
  test("the index lists every post", () => {
    for (const post of blogPosts) {
      expect(readPage("full", fileOf(blogIndex.path)).querySelector(`.prose a[href="${postPath(post)}"]`)).not.toBeNull();
    }
  });

  test("each post serves its metadata, date and BlogPosting by Yoyos with the breadcrumb trail", () => {
    for (const post of blogPosts) {
      const html = readPage("full", fileOf(postPath(post)));
      expect(html.querySelector("title")?.text).toBe(post.title);
      expect(meta(html, "name", "description")).toBe(post.description);
      expect(meta(html, "property", "og:title")).toBe(post.title);
      expect(html.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(`${siteUrl}${postPath(post)}`);
      expect(html.querySelector("h1")?.text).toBe(post.heading);
      expect(html.querySelector(".reviewed")?.text).toContain("Publicado el");

      const [organization, breadcrumbs, article] = nodes(fileOf(postPath(post)));
      expect([organization["@type"], breadcrumbs["@type"], article["@type"]]).toEqual(["Organization", "BreadcrumbList", "BlogPosting"]);
      expect(breadcrumbs.itemListElement?.map((item) => item.item)).toEqual([
        `${siteUrl}/`,
        `${siteUrl}${blogIndex.path}`,
        `${siteUrl}${postPath(post)}`,
      ]);
      expect(article.author).toEqual({ "@id": `${siteUrl}/#organization` });
      expect(article.publisher).toEqual({ "@id": `${siteUrl}/#organization` });
    }
  });

  test("a post and its related pages link to each other", () => {
    for (const post of blogPosts) {
      for (const slug of post.relatedPages) {
        const path = contentPath({ slug });
        expect(readPage("full", fileOf(postPath(post))).querySelector(`.related a[href="${path}"]`)).not.toBeNull();
        expect(readPage("full", fileOf(path)).querySelector(`.related a[href="${postPath(post)}"]`)).not.toBeNull();
      }
    }
  });

  test("the home footer links the blog and /llms.txt lists the index and every post", () => {
    expect(readPage("full", "index.html").querySelector(`.site-footer a[href="${blogIndex.path}"]`)).not.toBeNull();
    for (const path of [blogIndex.path, ...blogPosts.map(postPath)]) {
      expect(readDist("full", "llms.txt")).toContain(`(${siteUrl}${path})`);
    }
  });
});
