/** Core refused what the app still offers: its access is out of date. */
export const accessRefusalCodes = ["ACCESS_DEACTIVATED", "PERMISSION_DENIED", "FEATURE_OFF"] as const;
export type AccessRefusalCode = (typeof accessRefusalCodes)[number];

export type TransportError = Readonly<{
  code:
    | "UNAUTHENTICATED"
    | "COMPANY_REQUIRED"
    | "INVALID_COMPANY"
    | "INVALID_IMAGE"
    | "IMAGE_TOO_LARGE"
    | "UNSUPPORTED_MEDIA_TYPE"
    | "IMAGE_STORAGE_UNAVAILABLE"
    | "NOT_FOUND"
    | "SERVICE_UNAVAILABLE"
    | "NETWORK_ERROR"
    | "RATE_LIMITED"
    | "ACCESS_DEACTIVATED"
    | "PERMISSION_DENIED"
    | "FEATURE_OFF"
    | "SERVER_ERROR"
    | "INVALID_RESPONSE"
    | "OPERATION_CANCELLED"
    | "SECURE_STORAGE_ERROR"
    | "API_ERROR";
  message: string;
  http?: Readonly<{ status: number; body: unknown }>;
}>;
