import { File, Paths } from "expo-file-system";
import { err, ok } from "@shared/functional";
import { labelImagePrefix, type RenderedDocument } from "@mobile/features/printing/domain/printing";

// Earlier versions named the dispatch image this way and never deleted it; it holds the buyer's data.
const leftoverPrefix = "yoyos-dispatch-label-";

const isCachedImage = (file: File, prefix: string) => file.uri.startsWith(Paths.cache.uri) && file.name.startsWith(prefix) && file.name.endsWith(".png");
const belongsToPrinting = (file: File) => isCachedImage(file, labelImagePrefix);

export const temporaryDocuments = {
  async remove(document: RenderedDocument) {
    const file = new File(document.uri);
    if (!belongsToPrinting(file)) return err({ code: "CLEANUP_FAILED" as const, message: "Invalid temporary print document" });
    try { if (file.exists) file.delete(); return ok(undefined); }
    catch { return err({ code: "CLEANUP_FAILED" as const, message: "Could not remove temporary print document" }); }
  },
  async removeOrphans() {
    const failed = () => err({ code: "CLEANUP_FAILED" as const, message: "Could not remove old print documents" });
    try {
      let complete = true;
      for (const entry of Paths.cache.list()) {
        if (!(entry instanceof File) || !(belongsToPrinting(entry) || isCachedImage(entry, leftoverPrefix))) continue;
        // One file that cannot be deleted does not keep the others on the phone.
        try { entry.delete(); } catch { complete = false; }
      }
      return complete ? ok(undefined) : failed();
    } catch { return failed(); }
  },
};
