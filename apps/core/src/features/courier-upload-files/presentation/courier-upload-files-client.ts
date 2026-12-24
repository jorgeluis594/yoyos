import type { CreateCourierUploadFileRequest } from "@core/src/features/courier-upload-files/presentation/schemas";
import { jsonBody, requestFile } from "@core/app/lib/request";

export type CourierUploadFile = Readonly<{ blob: Blob; fileName: string }>;

const defaultFileName = "CargaMasiva.xlsx";

export function fileNameFromDisposition(header: string | null): string {
  const match = header?.match(/filename="?([^";]+)"?/i);
  return match?.[1]?.trim() || defaultFileName;
}

/** `POST /api/courier-upload-files` only reads, so asking again is always safe. Asked only on **Descargar**. */
export const courierUploadFile = ({ format, orderIds }: CreateCourierUploadFileRequest) => ({
  queryKey: ["courier-upload-file", format, orderIds],
  enabled: false,
  queryFn: async ({ signal }: Readonly<{ signal: AbortSignal }>): Promise<CourierUploadFile> => {
    const { blob, headers } = await requestFile("/api/courier-upload-files", { ...jsonBody("POST", { format, orderIds }), signal, timeoutMs: 30_000 });
    return { blob, fileName: fileNameFromDisposition(headers.get("Content-Disposition")) };
  },
});
