import { imageResponseSchema } from "@shared/contracts/images";
import { photoUploadSettings } from "@shared/product-photos";
import { requestJson } from "@core/app/lib/request";

/** The upload of one image, for product photos and the store logo. */
export const imageUpload = {
  mutationFn: ({ file, signal }: Readonly<{ file: File; signal?: AbortSignal }>) => {
    const body = new FormData();
    body.set("file", file);
    return requestJson("/api/images", imageResponseSchema, { method: "POST", body, signal, timeoutMs: photoUploadSettings.timeoutMs });
  },
};
