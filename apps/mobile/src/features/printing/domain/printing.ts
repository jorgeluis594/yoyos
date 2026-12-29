import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type AdapterId = string & { readonly __brand: "AdapterId" };
export type PrinterId = string & { readonly __brand: "PrinterId" };
export type PrinterLocator = string & { readonly __brand: "PrinterLocator" };
export type PrintAttemptId = string & { readonly __brand: "PrintAttemptId" };
export type CopyCount = number & { readonly __brand: "CopyCount" };
export type Printer = Readonly<{ id: PrinterId; adapterId: AdapterId; displayName: string; model: string }>;
export type PrinterSelection = Readonly<{ printer: Printer; locator: PrinterLocator }>;
export type LabelFormat = Readonly<{ widthMm: 62; heightMm: 29 | 100 }> | Readonly<{ widthMm: 100; heightMm: 150 }>;
/** What is printed; the adapter of the chosen printer decides the paper. */
export type LabelPurpose = "product" | "dispatch";
export type RenderProfile = Readonly<{ widthPx: number; heightPx: number; dpiX: number; dpiY: number }>;
export type LabelPaper = Readonly<{ format: LabelFormat; profile: RenderProfile }>;
export type PrinterConnection =
  | Readonly<{ kind: "wifi" | "network"; address: string }>
  | Readonly<{ kind: "bluetooth"; address: string; name: string | null }>;
/** What screens show, derived from the selection and never stored. */
export type PrinterDescription = Readonly<{
  /** Name of the model with its brand, such as "Brother QL-810W"; null when the printer did not report it. */
  model: string | null;
  connection: PrinterConnection;
  /** What the texts may claim after a successful send. */
  completion: "printed" | "sent";
}>;
export type RenderedDocument = Readonly<{ uri: string; widthPx: number; heightPx: number }>;
export type ResolvedPrinter = Readonly<{ selection: PrinterSelection; profile: RenderProfile }>;
export type PrintReceipt = Readonly<{ confirmation: "sdk" | "delivered" }>;
/** Only authority for the name of a temporary label image: printing accepts and deletes no other. */
export const labelImagePrefix = "yoyos-label-";
export const labelImageName = (id: string) => `${labelImagePrefix}${id}.png`;
export type InvalidCopiesError = Readonly<{ code: "INVALID_COPIES"; message: string }>;

export function makeCopyCount(value: number): Result<CopyCount, InvalidCopiesError> {
  return Number.isSafeInteger(value) && value > 0
    ? ok(value as CopyCount)
    : err({ code: "INVALID_COPIES", message: "Copies must be a positive safe integer" });
}
