import { log } from "@core/src/shared/infrastructure/logger";
import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import type { Result } from "@shared/result";
import type { ImageStorage } from "@core/src/shared/images/application/images";
import { sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";

type Config = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
};
const failed = <T>(code: "IMAGE_STORAGE_UNAVAILABLE" | "IMAGE_STORAGE_CONFIG_ERROR" | "IMAGE_NOT_FOUND", message: string): Result<T> => ({ success: false, error: { code, message } });
// S3 error codes (AccessDenied, NoSuchBucket...) are fixed identifiers; safeError drops them.
const providerFailure = (error: unknown) => error instanceof S3ServiceException
  ? { providerErrorCode: error.name, providerStatusCode: error.$metadata.httpStatusCode }
  : {};
const configurationFailed = <T>(message: string): Result<T> => {
  log.error({ event: "image_storage_configuration_invalid", errorCode: "IMAGE_STORAGE_CONFIG_ERROR" }, "image_storage_configuration_invalid");
  return failed("IMAGE_STORAGE_CONFIG_ERROR", message);
};

function storageUrl(value: string, allowPath: boolean): URL | null {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol)
      || (process.env.NODE_ENV === "production" && url.protocol !== "https:")
      || url.username || url.password || value.includes("?") || value.includes("#")
      || (!allowPath && url.pathname !== "/")
    ) return null;
    return url;
  } catch {
    return null;
  }
}

export function createR2ImageStorage(config: Config): ImageStorage {
  const publicUrl = storageUrl(config.publicBaseUrl, true);
  const endpoint = storageUrl(config.endpoint, false);
  const writable = endpoint && [config.bucket, config.accessKeyId, config.secretAccessKey].every((value) => value.trim().length > 0);
  const client = writable ? new S3Client({
    region: "auto",
    endpoint: endpoint.href,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  }) : null;

  const getUrl: ImageStorage["getUrl"] = async (key) => {
    if (!publicUrl) return configurationFailed("Image storage is not configured");
    return { success: true, data: `${publicUrl.href.replace(/\/+$/, "")}/${encodeURIComponent(key)}` };
  };

  return {
    async upload({ bytes, contentType }, options) {
      if (!client) return configurationFailed("Image storage is not configured");
      const key = randomUUID();
      try {
        const command = new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: bytes, ContentType: contentType });
        await (options ? client.send(command, { abortSignal: options.signal }) : client.send(command));
        return { success: true, data: { key } };
      } catch (error) {
        // An aborted upload is the caller's bound, not a storage failure; the caller decides what to log.
        if (options?.signal.aborted) return failed("IMAGE_STORAGE_UNAVAILABLE", "Image upload failed");
        log.error({ event: "r2_image_upload_failed", err: error, ...providerFailure(error) }, "r2_image_upload_failed");
        return failed("IMAGE_STORAGE_UNAVAILABLE", "Image upload failed");
      }
    },
    async read(key, options) {
      if (!client) return configurationFailed("Image storage is not configured");
      try {
        const object = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }), options ? { abortSignal: options.signal } : undefined);
        if (!object.Body) return failed("IMAGE_STORAGE_UNAVAILABLE", "Image is unavailable");
        return { success: true, data: { bytes: await object.Body.transformToByteArray(), contentType: object.ContentType ?? "application/octet-stream" } };
      } catch (error) {
        if (error instanceof NoSuchKey) return failed("IMAGE_NOT_FOUND", "Image object not found");
        // An aborted read is the caller's deadline; the caller logs it as a warning.
        if (options?.signal.aborted) return failed("IMAGE_STORAGE_UNAVAILABLE", "Image is unavailable");
        log.error({ event: "r2_image_read_failed", err: error, ...providerFailure(error) }, "r2_image_read_failed");
        return failed("IMAGE_STORAGE_UNAVAILABLE", "Image is unavailable");
      }
    },
    getUrl,
    async getSizedUrl(key, size) {
      const original = await getUrl(key);
      // Only the production host resizes; development and test hosts answer 404 to the resize path.
      if (!original.success || process.env.NODE_ENV !== "production") return original;
      return { success: true, data: sizedPhotoUrl(original.data, size) };
    },
    async delete(key) {
      if (!client) return configurationFailed("Image storage is not configured");
      try {
        await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
        return { success: true, data: undefined };
      } catch (error) {
        log.error({ event: "r2_image_deletion_failed", err: error, ...providerFailure(error) }, "r2_image_deletion_failed");
        return failed("IMAGE_STORAGE_UNAVAILABLE", "Image deletion failed");
      }
    },
  };
}

export function r2ImageStorageFromEnvironment(): ImageStorage {
  return createR2ImageStorage({
    endpoint: process.env.R2_ENDPOINT ?? "", bucket: process.env.R2_BUCKET ?? "",
    accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "", secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
    publicBaseUrl: process.env.R2_PUBLIC_BASE_URL ?? "",
  });
}
