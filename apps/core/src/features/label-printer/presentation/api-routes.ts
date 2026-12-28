import express, { type Response } from "express";
import {
  labelPrinterQuerySchema, labelPrinterResponseSchema, refreshLabelPrinterAddressResponseSchema, refreshLabelPrinterAddressSchema,
  saveLabelPrinterSchema,
} from "@shared/contracts/label-printer";
import type { CompanyId, UserId } from "@shared/identity";
import { isPlaceRefusal, reportPlaceRefused } from "@core/src/features/branches/http-composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import type { InvalidStorePrinter, LabelPrinterAccess, LabelPrinterFailure, LabelPrinterState } from "@core/src/features/label-printer/application/label-printer";
import { labelPrinters } from "@core/src/features/label-printer/composition";
import { apiError, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { readsBranches } from "@core/src/shared/presentation/reads-branches";

type Reply = Response<unknown, PrivateLocals>;

const accessOf = (response: Reply): LabelPrinterAccess => {
  const { company, user, permissions, features } = response.locals.auth;
  return { companyId: company.id as CompanyId, userId: user.id as UserId, permissions, features };
};

const invalidInput = (response: Reply) => apiError(response, 400, "INVALID_INPUT", "Invalid label printer input");

function failure(response: Reply, operation: string, error: LabelPrinterFailure | InvalidStorePrinter) {
  if (isPlaceRefusal(error.code)) {
    const { company, user } = response.locals.auth;
    reportPlaceRefused({ companyId: company.id, userId: user.id, operation, code: error.code, readsBranches: readsBranches(response.req) });
    return error.code === "BRANCH_REQUIRED" ? apiError(response, 400, error.code, "Choose the branch")
      : apiError(response, 409, error.code, "The branch is not one of yours");
  }
  switch (error.code) {
    case "INVALID_LABEL_PRINTER": return invalidInput(response);
    case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    default: return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}

function send<T>(response: Reply, schema: { safeParse: (value: unknown) => { success: boolean; data?: T } }, value: T) {
  const body = schema.safeParse(value);
  if (body.success) return response.json(body.data);
  log.error({ event: "label_printer_response_invalid", errorCode: "INVALID_STORED_DATA" }, "label_printer_response_invalid");
  return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
}

const sendState = (response: Reply, state: LabelPrinterState) => send(response, labelPrinterResponseSchema, state);

export const labelPrinterRoutes = express.Router();

labelPrinterRoutes.get("/", requireApiPermission("orders.dispatch"), async (request, response: Reply) => {
  const query = labelPrinterQuerySchema.safeParse(request.query);
  if (!query.success) return invalidInput(response);
  const result = await labelPrinters.read((query.data.branchId ?? null) as BranchId | null, accessOf(response));
  return result.success ? sendState(response, result.data) : failure(response, "read_label_printer", result.error);
});

labelPrinterRoutes.put("/", requireApiPermission("orders.dispatch"), async (request, response: Reply) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = saveLabelPrinterSchema.safeParse(request.body);
  if (!input.success) return invalidInput(response);
  const result = await labelPrinters.save(input.data.branchId as BranchId | null, input.data.printer, accessOf(response));
  return result.success ? sendState(response, result.data) : failure(response, "save_label_printer", result.error);
});

labelPrinterRoutes.patch("/address", requireApiPermission("orders.dispatch"), async (request, response: Reply) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = refreshLabelPrinterAddressSchema.safeParse(request.body);
  if (!input.success) return invalidInput(response);
  const { branchId, identity, address } = input.data;
  const result = await labelPrinters.refreshAddress(branchId as BranchId | null, identity, address, accessOf(response));
  return result.success ? send(response, refreshLabelPrinterAddressResponseSchema, result.data)
    : failure(response, "refresh_label_printer_address", result.error);
});
