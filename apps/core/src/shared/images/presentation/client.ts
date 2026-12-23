import { imageResponseSchema, type ImageResponse } from "@shared/contracts/images";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { privateFetch } from "@core/app/lib/private-fetch";

export type UploadImageError = Readonly<{ code: string; message: string; status?: number }>;
export type UploadImageOptions = Readonly<{ signal?: AbortSignal }>;

function failureCode(payload: unknown, fallback: string): string {
  if (typeof payload === "object" && payload !== null && "code" in payload && typeof payload.code === "string") return payload.code;
  return fallback;
}

export async function uploadImageFile(file: File, options: UploadImageOptions = {}): Promise<Result<ImageResponse, UploadImageError>> {
  const body = new FormData();
  body.set("file", file);
  let response: Response;
  try {
    response = await privateFetch("/api/images", { method: "POST", body, signal: options.signal });
  } catch {
    if (options.signal?.aborted) return err({ code: "ABORTED", message: "Image upload was aborted" });
    return err({ code: "IMAGE_UPLOAD_UNAVAILABLE", message: "Unable to reach the image service" });
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return err({ code: "INVALID_IMAGE_RESPONSE", message: "Invalid image response", status: response.status });
  }
  if (!response.ok) return err({ code: failureCode(payload, "IMAGE_UPLOAD_REJECTED"), message: "Image upload was rejected", status: response.status });
  const parsed = imageResponseSchema.safeParse(payload);
  return parsed.success ? ok(parsed.data) : err({ code: "INVALID_IMAGE_RESPONSE", message: "Invalid image response" });
}
