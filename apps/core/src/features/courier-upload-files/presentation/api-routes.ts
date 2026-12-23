import express, { type Response } from "express";
import { apiError, type PrivateLocals, requireApiPermission } from "@core/src/shared/infrastructure/api-auth-middleware";
import { courierUploadFiles } from "@core/src/features/courier-upload-files/composition";
import { createCourierUploadFileRequestSchema } from "@core/src/features/courier-upload-files/presentation/schemas";

export const courierUploadFileRoutes = express.Router();

const xlsxContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Web panel only. Read-only: the orders are never changed and nothing about the export is stored. */
courierUploadFileRoutes.post("/", requireApiPermission("orders.dispatch"), async (request, response: Response<unknown, PrivateLocals>) => {
  if (!request.is("application/json")) return apiError(response, 415, "UNSUPPORTED_MEDIA_TYPE", "JSON body required");
  const input = createCourierUploadFileRequestSchema.safeParse(request.body);
  if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid courier upload file request");
  const { company } = response.locals.auth;
  const result = await courierUploadFiles.create({ id: company.id, country: company.country }, input.data);
  if (result.success) return response.status(200).set({ "Content-Type": xlsxContentType, "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${result.data.fileName}"` }).send(result.data.bytes);
  switch (result.error.code) {
    case "FORMAT_NOT_AVAILABLE": return apiError(response, 400, "FORMAT_NOT_AVAILABLE", "Format not available");
    case "ORDERS_NOT_FOUND": return apiError(response, 404, "ORDERS_NOT_FOUND", "Orders not found");
    case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    default: return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
});
