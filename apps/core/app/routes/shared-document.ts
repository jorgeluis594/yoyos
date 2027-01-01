import type { LoaderFunctionArgs } from "react-router";
import { clientIpContext } from "@core/app/client-ip-context";
import { createRateLimiter } from "@core/src/features/catalog/presentation/rate-limit";
import { sharedDocumentPageTexts } from "@core/src/features/invoicing/presentation/invoicing-texts";
import { sharedDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { orders } from "@core/src/features/orders/composition";
import { log } from "@core/src/shared/infrastructure/logger";

// Public: no session. The id of the link is the only credential, so nothing here logs it, its URL or what the document says.

const allowOpening = createRateLimiter(sharedDocuments.openingsPerMinute, 60_000);
const privacy = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Language = keyof typeof sharedDocumentPageTexts;
/** Before the company is known, the browser's language. */
const browserLanguage = (request: Request): Language => /^\s*pt\b/i.test(request.headers.get("Accept-Language") ?? "") ? "pt" : "es";
const escaped = (text: string) => text.replace(/[&<>"]/gu, (character) => `&#${character.charCodeAt(0)};`);

/** A page with one sentence: there is nothing to do on it but write to the store or try again. */
function page(status: number, language: Language, text: string): Response {
  return new Response(`<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Yoyos</title>`
    + `<style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;font:16px/1.5 system-ui,sans-serif;background:#fff;color:#18181b;text-align:center}p{max-width:28rem;margin:0}`
    + `@media (prefers-color-scheme:dark){body{background:#18181b;color:#fafafa}}</style></head><body><main><p>${escaped(text)}</p></main></body></html>`,
  { status, headers: { "Content-Type": "text/html; charset=utf-8", ...privacy } });
}

export async function loader(args: LoaderFunctionArgs): Promise<Response> {
  const language = browserLanguage(args.request);
  try {
    return await answer(args, language);
  } catch (cause) {
    // The generic error answer would leave without the privacy headers. Only the error's name: its message may carry the link's id.
    log.error({ event: "shared_document_failed", errorName: cause instanceof Error ? cause.name : typeof cause }, "shared_document_failed");
    return page(500, language, sharedDocumentPageTexts[language].unavailable);
  }
}

async function answer({ params, context }: LoaderFunctionArgs, language: Language): Promise<Response> {
  const texts = sharedDocumentPageTexts[language];
  if (!allowOpening(context.get(clientIpContext) ?? "unknown")) return page(429, language, texts.tooMany);
  const shareId = params.shareId ?? "";
  if (!uuid.test(shareId)) return page(404, language, texts.notFound);
  const opened = await sharedDocuments.open(shareId);
  if (opened.success) return new Response(new Uint8Array(opened.data.body),
    { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${opened.data.filename}"`, ...privacy } });
  const { error } = opened;
  if (error.code === "SHARED_DOCUMENT_NOT_FOUND") return page(404, language, texts.notFound);
  if (error.code !== "SHARED_DOCUMENT_WITHDRAWN" && error.code !== "PDF_RENDER_FAILED") return page(503, language, texts.unavailable);
  const buyer = orders.buyerLanguageOf(error.country);
  return error.code === "SHARED_DOCUMENT_WITHDRAWN"
    ? page(410, buyer, sharedDocumentPageTexts[buyer].withdrawn[error.kind])
    : page(503, buyer, sharedDocumentPageTexts[buyer].failed[error.kind]);
}
