import type { Result } from "@shared/result";
import type { DownloadedImage } from "@core/src/shared/images";

export type FetchPhotoError = Readonly<{
  code: "PHOTO_GONE" | "CONNECTION_ENDED" | "IMAGE_TOO_LARGE"
    | "PROVIDER_UNAVAILABLE" | "PROVIDER_REJECTED" | "PROVIDER_INVALID_RESPONSE" | "PROVIDER_UNCONFIGURED"
    | "TOKEN_SEAL_UNAVAILABLE" | "PERSISTENCE_UNAVAILABLE";
  message: string;
  /** Opaque, for logs only. */
  providerErrorCode?: string;
}>;

/** Brings a photo of the provider, in the company's context. Implemented by messaging-connection. */
export type FetchPhoto = (mediaId: string, signal: AbortSignal) => Promise<Result<DownloadedImage, FetchPhotoError>>;
