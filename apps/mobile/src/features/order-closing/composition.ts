import { request } from "@mobile/composition/auth";
import { createOrderClosingApi } from "@mobile/features/order-closing/infrastructure/order-closing-api";

export const orderClosing = createOrderClosingApi(request);
