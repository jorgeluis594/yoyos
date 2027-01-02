import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import { chatSendUrl } from "@core/src/features/orders/tax-document-recipient-composition";
import { documentSendMessage } from "@core/src/features/invoicing/presentation/invoicing-texts";
import type { TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";

export type DocumentSendUrlInput = Readonly<{ phone: string; kind: TaxDocumentKind; number: string; orderNumber: number; shareId: string }>;

/** The public address of a document, on the app's own host: a business may have no store subdomain. */
export const sharedDocumentUrl = (shareId: string): string => new URL(`/documents/${shareId}`, process.env.BETTER_AUTH_URL ?? "http://localhost:3000").toString();

/** The address that opens the buyer's chat with the message and the document's link, in the buyer's language (the business's country). */
export const documentSendUrlOf = (store: Readonly<{ name: string; language: BuyerLanguage }>) => ({ phone, kind, number, orderNumber, shareId }: DocumentSendUrlInput): string =>
  chatSendUrl(phone, documentSendMessage(store.language, { kind, number, orderNumber, store: store.name, link: sharedDocumentUrl(shareId) }));
