import { request } from "@mobile/composition/auth";
import { createCustomerApi } from "@mobile/features/customers/infrastructure/customer-api";

export const customers = createCustomerApi(request);
