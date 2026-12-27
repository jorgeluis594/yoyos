import { request } from "@mobile/composition/auth";
import { createSaleApi } from "@mobile/features/in-store-sales/infrastructure/sale-api";

export const saleApi = createSaleApi(request);
