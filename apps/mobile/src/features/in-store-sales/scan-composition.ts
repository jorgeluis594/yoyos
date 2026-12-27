import { request } from "@mobile/composition/auth";
import { lookUpScannedCode } from "@mobile/features/in-store-sales/application/look-up-scanned-code";
import { createCodeApi } from "@mobile/features/in-store-sales/infrastructure/code-api";

export const lookUpCode = lookUpScannedCode(createCodeApi(request).find);
