import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { ReceiptId } from "@core/src/features/invoicing/domain/receipt";
import type { ElectronicReceiptCreated } from "@core/src/features/invoicing/application/events";

const electronicReceiptCreatedSchema = z.strictObject({ companyId: z.uuid(), receiptId: z.uuid() });

export function parseElectronicReceiptCreated(input: unknown): Result<ElectronicReceiptCreated, EventBusError> {
  const parsed = electronicReceiptCreatedSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId, receiptId: parsed.data.receiptId as ReceiptId })
    : err({ code: "INVALID_EVENT", message: "Invalid electronic receipt created payload" });
}
