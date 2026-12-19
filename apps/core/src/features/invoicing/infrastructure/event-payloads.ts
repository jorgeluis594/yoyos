import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { TaxSubmissionQueued } from "@core/src/features/invoicing/application/events";

const taxSubmissionQueuedSchema = z.strictObject({ companyId: z.uuid(), saleDocumentId: z.uuid() });

export function parseTaxSubmissionQueued(input: unknown): Result<TaxSubmissionQueued, EventBusError> {
  const parsed = taxSubmissionQueuedSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId, saleDocumentId: parsed.data.saleDocumentId as SaleDocumentId })
    : err({ code: "INVALID_EVENT", message: "Invalid tax submission queued payload" });
}
