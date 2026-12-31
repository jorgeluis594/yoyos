import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { MessagePhotoDue } from "@core/src/features/chats/application/events";
import type { FetchPhoto } from "@core/src/features/chats/application/fetch-photo";
import type { DownloadedImage } from "@core/src/shared/images";

export type BringPhotoError = Readonly<{ code: string; message: string }>;

/** Failures that asking again cannot fix. */
const permanent = new Set(["PHOTO_GONE", "CONNECTION_ENDED", "INVALID_IMAGE", "IMAGE_TOO_LARGE"]);

/** `paired`: the phone had already stored the same photo, and the pending row was removed. */
export type SettleResult = Readonly<{ kind: "stored" }> | Readonly<{ kind: "paired"; messageId: string; deltaMs: number | null }> | Readonly<{ kind: "not_pending" }>;

export type BringMessagePhotoDependencies = Readonly<{
  isPending: (messageId: string) => Promise<Result<boolean, BringPhotoError>>;
  fetchPhoto: FetchPhoto;
  storeImage: (file: DownloadedImage) => Promise<Result<Readonly<{ id: string }>, Readonly<{ code?: string; message: string }>>>;
  deleteImage: (imageId: string) => Promise<unknown>;
  /** One transaction under the contact lock, reading the row again. */
  settlePhoto: (input: Readonly<{ chatId: string; messageId: string; imageId: string }>) => Promise<Result<SettleResult, BringPhotoError>>;
  /** Under the same lock and only while pending: a new photo becomes unavailable, a history one is removed. False when nothing was pending. */
  giveUpPhoto: (input: Readonly<{ chatId: string; messageId: string }>) => Promise<Result<boolean, BringPhotoError>>;
  release: (input: Readonly<{ chatId: string }>) => Promise<Result<unknown, BringPhotoError>>;
  reportStored: (payload: MessagePhotoDue, settled: SettleResult) => void;
  reportFailed: (payload: MessagePhotoDue, errorCode: string) => void;
}>;

async function released(payload: MessagePhotoDue, dependencies: BringMessagePhotoDependencies): Promise<Result<null, BringPhotoError>> {
  const result = await dependencies.release({ chatId: payload.chatId });
  return result.success ? ok(null) : result;
}

/** Ends a photo that will never be brought and lets the chat go on. */
export async function giveUpMessagePhoto(payload: MessagePhotoDue, errorCode: string, dependencies: BringMessagePhotoDependencies): Promise<Result<null, BringPhotoError>> {
  const given = await dependencies.giveUpPhoto({ chatId: payload.chatId, messageId: payload.messageId });
  if (!given.success) return given;
  if (given.data) dependencies.reportFailed(payload, errorCode);
  return released(payload, dependencies);
}

/** Brings the bytes of a provider photo and gives them to its message. A returned error is worth retrying. Runs in the company's context. */
export async function bringMessagePhoto(payload: MessagePhotoDue, signal: AbortSignal, dependencies: BringMessagePhotoDependencies): Promise<Result<null, BringPhotoError>> {
  const pending = await dependencies.isPending(payload.messageId);
  if (!pending.success) return pending;
  // The phone's copy may have given the row its image, or the row is gone.
  if (!pending.data) return released(payload, dependencies);
  const file = await dependencies.fetchPhoto(payload.mediaId, signal);
  if (!file.success) return permanent.has(file.error.code) ? giveUpMessagePhoto(payload, file.error.code, dependencies)
    : err({ code: file.error.code, message: file.error.message });
  const image = await dependencies.storeImage(file.data);
  if (!image.success) {
    const code = image.error.code ?? "IMAGE_STORAGE_UNAVAILABLE";
    return permanent.has(code) ? giveUpMessagePhoto(payload, code, dependencies) : err({ code, message: image.error.message });
  }
  const settled = await dependencies.settlePhoto({ chatId: payload.chatId, messageId: payload.messageId, imageId: image.data.id });
  if (!settled.success) return settled;
  // Only a stored image stays: in the other cases the message already has the phone's.
  if (settled.data.kind !== "stored") await dependencies.deleteImage(image.data.id);
  if (settled.data.kind !== "not_pending") dependencies.reportStored(payload, settled.data);
  return released(payload, dependencies);
}
