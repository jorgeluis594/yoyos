import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CreateCourierUploadFileRequest } from "@core/src/features/courier-upload-files/presentation/schemas";
import { privateFetch } from "@core/app/lib/private-fetch";

/** Initial value, adjustable. */
export const courierUploadFilesTimeoutMs = 30_000;

export type CourierUploadFile = Readonly<{ blob: Blob; fileName: string }>;
/** `code` is the API error code when the server answered one, otherwise `REQUEST_FAILED`. */
export type CourierUploadRequestError = Readonly<{ code: string; message: string }>;

const defaultFileName = "CargaMasiva.xlsx";

export function fileNameFromDisposition(header: string | null): string {
  const match = header?.match(/filename="?([^";]+)"?/i);
  return match?.[1]?.trim() || defaultFileName;
}

const errorBodySchema = z.object({ code: z.string() });

/** The API answers the usual `{ error, code }`; anything else is a generic failure. */
async function errorCode(response: Response): Promise<string> {
  try {
    const body = errorBodySchema.safeParse(await response.json());
    return body.success ? body.data.code : "REQUEST_FAILED";
  } catch {
    return "REQUEST_FAILED";
  }
}

/** A plain same-origin fetch with the session cookie; the endpoint only reads, so a retry is always safe. */
export async function requestCourierUploadFile(request: CreateCourierUploadFileRequest, signal?: AbortSignal): Promise<Result<CourierUploadFile, CourierUploadRequestError>> {
  const timeout = AbortSignal.timeout(courierUploadFilesTimeoutMs);
  try {
    const response = await privateFetch("/api/courier-upload-files", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) return err({ code: await errorCode(response), message: `Courier upload files answered ${response.status}` });
    return ok({ blob: await response.blob(), fileName: fileNameFromDisposition(response.headers.get("Content-Disposition")) });
  } catch {
    return err({ code: "REQUEST_FAILED", message: "Courier upload file could not be requested" });
  }
}
