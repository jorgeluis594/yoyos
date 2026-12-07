import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { fileTypeFromBuffer } from "file-type";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { storeCompanyImage } from "@core/src/shared/images";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { heroBudget, isOverHeroBudget, parseContentCommand } from "@core/src/features/catalog/presentation/storefront-content-command";

// Run by hand by operations, never on deploy, with the application role:
//   pnpm exec tsx scripts/storefront-content.ts upload-image --company <id> --file hero.jpg
//   pnpm exec tsx scripts/storefront-content.ts set --company <id> [--announcement T] [--hero-image <id> --hero-alt T | --no-hero]
//     [--sections on|off] [--chat-phone 51987654321 | --no-chat-phone] [--no-announcement]
// Never logged: the announcement, the hero description or the chat number.
const command = parseContentCommand(process.argv.slice(2));
if (!command.success) {
  const fields = "invalidFields" in command.error ? command.error.invalidFields : undefined;
  log.warn({ event: "storefront_content_rejected", errorCode: command.error.code, ...fields ? { invalidFields: fields } : {} }, "storefront_content_rejected");
  console.error(command.error.message);
  process.exitCode = 1;
} else if (command.data.kind === "upload-image") {
  const { companyId, file } = command.data;
  const bytes = new Uint8Array(await readFile(file));
  const declaredContentType = (await fileTypeFromBuffer(bytes))?.mime ?? "";
  const stored = await withTenantIsolation(companyId, () => storeCompanyImage({ bytes, filename: basename(file), declaredContentType }));
  if (!stored.success) {
    log.warn({ event: "storefront_content_rejected", companyId, errorCode: stored.error.code, invalidFields: [] }, "storefront_content_rejected");
    console.error(stored.error.message);
    process.exitCode = 1;
  } else {
    const { id, contentType, width, height } = stored.data;
    log.info({ event: "storefront_image_uploaded", companyId, imageId: id, bytes: bytes.length, contentType, width, height }, "storefront_image_uploaded");
    if (isOverHeroBudget({ bytes: bytes.length, width })) {
      log.warn({ event: "storefront_hero_over_budget", companyId, imageId: id, bytes: bytes.length, width,
        budgetBytes: heroBudget.bytes, budgetWidth: heroBudget.width }, "storefront_hero_over_budget");
    }
    console.log(id);
  }
} else {
  const { companyId, change } = command.data;
  const saved = await storefrontContent.set(companyId, change);
  if (!saved.success) {
    const invalidFields = "invalidFields" in saved.error ? saved.error.invalidFields : [];
    log.warn({ event: "storefront_content_rejected", companyId, errorCode: saved.error.code, invalidFields }, "storefront_content_rejected");
    console.error(saved.error.message);
    process.exitCode = 1;
  } else {
    const read = await storefrontContent.read(companyId);
    const content = read.kind === "loaded" ? read.content : null;
    log.info({ event: "storefront_content_saved", companyId, change: saved.data.change, changedFields: saved.data.changedFields,
      hasAnnouncement: content?.announcement != null, hasHero: content?.hero != null, homeSections: content?.homeSections ?? false,
      hasChatPhone: content?.chatPhone != null }, "storefront_content_saved");
  }
}
await prisma.$disconnect();
