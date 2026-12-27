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

/** A refusal with what the client says about it: `{ code, error, …details }`. */
export function apiRefusal(response: Response, status: number, refusal: Readonly<{ code: ApiErrorCode } & Record<string, unknown>>, message: string) {
  const { code, ...details } = refusal;
  return response.status(status).json({ ...details, ...apiErrorResponseSchema.parse({ code, error: message }) });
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

/** What a private route asks for. The route coverage test fails for a route without one. */
export type RoutePermission = Permission | "any_active_person";

/** After `requireApiCompany`: refuses a person whose role does not grant the permission. */
export function requireApiPermission(permission: Permission) {
  // `any` leaves each route to type its own path parameters from its path.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const guard = (_request: Request<any>, response: Response<unknown, PrivateLocals>, next: NextFunction) => {
    // A router mounted without the access load answers as without a session.
    if (!response.locals.auth) return apiError(response, 401, "UNAUTHENTICATED", "Unauthorized");
    const { permissions, company, user } = response.locals.auth;
    if (permissions.includes(permission)) return next();
    log.info({ event: "access_refused", companyId: company.id, userId: user.id, permission }, "access_refused");
    return apiError(response, 403, "PERMISSION_DENIED", "Permission denied");
  };
  return Object.assign(guard, { permission: permission as RoutePermission });
}

/** Declares that any active person of the company may use what follows. */
export const anyActivePerson = Object.assign((_request: Request, _response: Response, next: NextFunction) => next(),
  { permission: "any_active_person" as RoutePermission });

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
