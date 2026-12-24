import { request } from "@mobile/composition/auth";
import { createDeliverySettingsApi } from "@mobile/features/delivery-settings/infrastructure/delivery-settings-api";
import { createQuotationApi } from "@mobile/features/delivery-settings/infrastructure/quotation-api";

const api = createDeliverySettingsApi(request);
export const deliverySettings = { get: api.get, getOptions: api.getOptions, saveZone: api.saveZone, createOption: api.createOption, saveOption: api.saveOption, createQuotation: createQuotationApi(request), save: api.save };
