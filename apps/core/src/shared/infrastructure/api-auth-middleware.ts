import type { NextFunction, Request, Response } from "express";
import { apiErrorResponseSchema, type ApiErrorCode } from "@shared/contracts/registration";
import { requireCompany, type Permission, type ReadyAccess } from "@core/src/features/users";
import { resolveCurrentAccess, type CurrentAccess } from "@core/src/shared/infrastructure/current-user";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { bindCompanyToRequest, log } from "@core/src/shared/infrastructure/logger";

export type AuthenticatedLocals = { auth: CurrentAccess };
export type PrivateLocals = { auth: ReadyAccess & Readonly<{ sessionId: string }> };

export function apiError(response: Response, status: number, code: ApiErrorCode, message: string, issues?: readonly unknown[]) {
  return response.status(status).json(apiErrorResponseSchema.parse({ code, error: message, ...(issues ? { issues } : {}) }));
}

export async function loadApiAccess(request: Request, response: Response<unknown, AuthenticatedLocals>, next: NextFunction) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  const result = await resolveCurrentAccess(headers);
  if (!result.success) {
    switch (result.error.code) {
      case "UNAUTHENTICATED": return apiError(response, 401, "UNAUTHENTICATED", "Unauthorized");
      case "AUTH_SERVICE_UNAVAILABLE":
      case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
      default: return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    }
  }
  response.locals.auth = result.data;
  if (result.data.status === "ready") {
    bindCompanyToRequest(result.data.company.id);
    return withTenantIsolation(result.data.company.id, next);
  }
  return next();
}

/** After `requireApiCompany`: refuses a person whose role does not grant the permission. */
export function requireApiPermission(permission: Permission) {
  return (_request: Request, response: Response<unknown, PrivateLocals>, next: NextFunction) => {
    const { permissions, company, user } = response.locals.auth;
    if (permissions.includes(permission)) return next();
    log.info({ event: "access_refused", companyId: company.id, userId: user.id, permission }, "access_refused");
    return apiError(response, 403, "PERMISSION_DENIED", "Permission denied");
  };
}

export function requireApiCompany(_request: Request, response: Response<unknown, AuthenticatedLocals>, next: NextFunction) {
  const result = requireCompany(response.locals.auth);
  if (!result.success) {
    switch (result.error.code) {
      case "EMAIL_VERIFICATION_REQUIRED": return apiError(response, 403, "EMAIL_VERIFICATION_REQUIRED", "Email verification required");
      case "ACCESS_DEACTIVATED": return apiError(response, 403, "ACCESS_DEACTIVATED", "Access deactivated");
      default: return apiError(response, 409, "COMPANY_REQUIRED", "Company required");
    }
  }
  response.locals.auth = { ...result.data, sessionId: response.locals.auth.sessionId };
  return next();
}
