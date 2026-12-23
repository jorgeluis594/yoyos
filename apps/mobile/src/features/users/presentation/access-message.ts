import i18n from '@mobile/i18n';

export function accessMessage(code: string): string {
  if (code === 'INVALID_INPUT') return i18n.t('invalidInput');
  if (code === 'INVALID_CREDENTIALS') return i18n.t('invalidCredentials');
  if (code === 'EMAIL_NOT_VERIFIED') return i18n.t('emailNotVerified');
  if (code === 'RATE_LIMITED') return i18n.t('rateLimited');
  if (code === 'NETWORK_ERROR') return i18n.t('networkError');
  if (code === 'SECURE_STORAGE_ERROR') return i18n.t('secureStorageError');
  return i18n.t('operationError');
}
