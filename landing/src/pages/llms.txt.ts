import type { APIRoute } from "astro";
import { siteConfig } from "@landing/src/config/site";
import { llmsTxtContent } from "@landing/src/content/llms-txt";
import { buildLlmsTxt } from "@landing/src/lib/llms-txt";

export const GET: APIRoute = () =>
  new Response(buildLlmsTxt(siteConfig, llmsTxtContent), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
