import { getImage, getImages, readImageBytes as readBytes, uploadImage, validateImage, type DownloadedImage } from "@core/src/shared/images/application/images";
import { importLinkImage, type ImportLinkImageDependencies } from "@core/src/shared/images/application/link-images";
import { createPublicLinkDownload } from "@core/src/shared/images/infrastructure/public-link-download";
import { deleteImageRecord, imageRepository } from "@core/src/shared/images/infrastructure/image-repository";
import { r2ImageStorageFromEnvironment } from "@core/src/shared/images/infrastructure/r2-image-storage";

const storage = r2ImageStorageFromEnvironment();

/** Stores a file that is not an image, as it comes and without an `Image` record: the caller keeps the key, which is the only way to it. */
export const storeFile = (file: DownloadedImage) => storage.upload({ bytes: file.bytes, filename: file.filename, contentType: file.declaredContentType });

/** Deleting a file that does not exist succeeds. */
export const deleteImageFile = (storageKey: string) => storage.delete(storageKey);

export async function findAvailablePublicImage(id: string) {
  const found = await imageRepository.find(id);
  return found.success ? { success: true as const, data: found.data?.id ?? null } : found;
}

export const resolvePublicImage = (id: string) => getImage(id, storage, imageRepository);

export const resolvePublicImages = (ids: readonly string[]) => getImages(ids, storage, imageRepository);

/** The public URL of a stored object computed from its storage key: no query and no network; null when storage is not configured. */
export async function publicImageUrl(storageKey: string): Promise<string | null> {
  const url = await storage.getUrl(storageKey);
  return url.success ? url.data : null;
}

export type StoredCompanyImage = Readonly<{ id: string; contentType: string; width: number; height: number }>;

/** Validates and stores an image of the company in the current tenant context; the caller logs what it needs from the answer. */
export async function storeCompanyImage(file: DownloadedImage) {
  const checked = await validateImage(file);
  if (!checked.success) return checked;
  const uploaded = await uploadImage({ bytes: file.bytes, filename: file.filename, contentType: checked.data.contentType }, storage, imageRepository);
  return uploaded.success ? { success: true as const, data: { id: uploaded.data.id, ...checked.data } satisfies StoredCompanyImage } : uploaded;
}

/** Removes an image of the company that nothing points to, record and file. A file that stays is an orphan like an abandoned upload. */
export async function deleteCompanyImage(id: string) {
  const deleted = await deleteImageRecord(id);
  if (!deleted.success) return deleted;
  return deleted.data === null ? { success: true as const, data: undefined } : storage.delete(deleted.data);
}

const downloadPublicLink = createPublicLinkDownload();

/** Downloads one public https link and stores it as an image of the company with the link as its source; the caller supplies the slots and the upload bound. */
export const importPublicLinkImage = (link: string, companyId: string, deadline: Date, limits: Pick<ImportLinkImageDependencies, "acquireImportSlot" | "withDecodeSlot" | "uploadTimeoutMs">) =>
  importLinkImage(link, companyId, deadline, { ...limits, download: downloadPublicLink, storage, repository: imageRepository });

export const readImageBytes = (imageId: string, options?: Readonly<{ signal: AbortSignal }>) => readBytes(imageId, storage, imageRepository, options);

export type { LinkImportError, PhotoLinkRefusal } from "@core/src/shared/images/application/link-images";
export type { ImageReadError } from "@core/src/shared/images/application/images";
export type { DownloadedImage } from "@core/src/shared/images/application/images";

export { readImageText } from "@core/src/shared/images/infrastructure/image-text-reader";
export type { ImageTextError, ReadImageText } from "@core/src/shared/images/infrastructure/image-text-reader";
