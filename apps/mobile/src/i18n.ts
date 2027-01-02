import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { Platform } from 'react-native';
import { translations as appTranslations } from '@mobile/home-translations';
import { translations as commonTranslations } from '@mobile/components/translations';
import { translations as accountDeletionTranslations } from '@mobile/features/account-deletion/presentation/translations';
import { translations as userTranslations } from '@mobile/features/users/presentation/translations';
import { translations as orderTranslations } from '@mobile/features/orders/presentation/translations';
import { orderDetailTranslations } from '@mobile/features/orders/presentation/order-detail-translations';
import { orderTaxDocumentTranslations } from '@mobile/features/orders/presentation/order-detail-tax-document-translations';
import { orderReviewTranslations } from '@mobile/features/orders/presentation/order-review-translations';
import { orderDiscountTranslations } from '@mobile/features/orders/presentation/order-discount-translations';
import { translations as customerTranslations } from '@mobile/features/customers/presentation/translations';
import { translations as productTranslations } from '@mobile/features/products/presentation/translations';
import { translations as deliverySettingsTranslations } from '@mobile/features/delivery-settings/presentation/translations';
import { translations as catalogTranslations } from '@mobile/features/catalog/presentation/translations';
import { translations as storeAppearanceTranslations } from '@mobile/features/store-appearance/presentation/translations';
import { translations as whatsappTranslations } from '@mobile/features/whatsapp/presentation/translations';
import { translations as noticeTranslations } from '@mobile/features/notifications/presentation/translations';
import { translations as paymentReaderTranslations } from '@mobile/features/payment-reader/presentation/translations';
import { translations as branchTranslations } from '@mobile/features/branches/presentation/translations';
import { translations as printTranslations } from '@mobile/features/printing/presentation/translations';
import { translations as appUpdateTranslations } from '@mobile/features/app-updates/presentation/translations';
import { translations as cashRegisterTranslations } from '@mobile/features/cash-register/presentation/translations';
import { translations as inStoreSaleTranslations } from '@mobile/features/in-store-sales/presentation/translations';
import { translations as inStoreScanTranslations } from '@mobile/features/in-store-sales/presentation/scan-translations';
import { translations as ticketTranslations } from '@mobile/features/tickets/presentation/translations';
import { translations as automaticReplyTranslations } from '@mobile/features/automatic-replies/presentation/translations';
import { translations as orderClosingTranslations } from '@mobile/features/order-closing/presentation/translations';

const i18n = createInstance();
export const languageForLocale = (locale: string) => locale.toLowerCase().startsWith('pt') ? 'pt-BR' : 'es';

const resources = {
  es: { translation: {
    ...commonTranslations.es,
    ...appTranslations.es,
    ...userTranslations.es,
    ...accountDeletionTranslations.es,
    ...orderTranslations.es,
    ...orderDetailTranslations.es,
    ...orderTaxDocumentTranslations.es,
    ...customerTranslations.es,
    ...orderReviewTranslations.es,
    ...orderDiscountTranslations.es,
    ...productTranslations.es,
    ...printTranslations.es,
    ...branchTranslations.es,
    ...deliverySettingsTranslations.es,
    ...catalogTranslations.es,
    ...storeAppearanceTranslations.es,
    ...whatsappTranslations.es,
    ...noticeTranslations.es,
    ...paymentReaderTranslations.es,
    ...appUpdateTranslations.es,
    ...cashRegisterTranslations.es,
    ...inStoreSaleTranslations.es,
    ...inStoreScanTranslations.es,
    ...ticketTranslations.es,
    ...automaticReplyTranslations.es,
    ...orderClosingTranslations.es,
  } },
  'pt-BR': { translation: {
    ...commonTranslations['pt-BR'],
    ...appTranslations['pt-BR'],
    ...userTranslations['pt-BR'],
    ...accountDeletionTranslations['pt-BR'],
    ...orderTranslations['pt-BR'],
    ...orderDetailTranslations['pt-BR'],
    ...orderTaxDocumentTranslations['pt-BR'],
    ...customerTranslations['pt-BR'],
    ...orderReviewTranslations['pt-BR'],
    ...orderDiscountTranslations['pt-BR'],
    ...productTranslations['pt-BR'],
    ...printTranslations['pt-BR'],
    ...branchTranslations['pt-BR'],
    ...deliverySettingsTranslations['pt-BR'],
    ...catalogTranslations['pt-BR'],
    ...storeAppearanceTranslations['pt-BR'],
    ...whatsappTranslations['pt-BR'],
    ...noticeTranslations['pt-BR'],
    ...paymentReaderTranslations['pt-BR'],
    ...appUpdateTranslations['pt-BR'],
    ...cashRegisterTranslations['pt-BR'],
    ...inStoreSaleTranslations['pt-BR'],
    ...inStoreScanTranslations['pt-BR'],
    ...ticketTranslations['pt-BR'],
    ...automaticReplyTranslations['pt-BR'],
    ...orderClosingTranslations['pt-BR'],
  } },
} as const;

void i18n.use(initReactI18next).init({
  resources,
  lng: Platform.OS === 'web' ? 'es' : languageForLocale(Intl.DateTimeFormat().resolvedOptions().locale),
  fallbackLng: 'es',
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

export default i18n;
