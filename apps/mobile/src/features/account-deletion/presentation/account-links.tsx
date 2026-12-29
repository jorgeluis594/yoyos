import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { Button } from '@mobile/components/ui/button';
import { FieldError } from '@mobile/components/ui/field';
import { isOnline } from '@mobile/shared/infrastructure/is-online';

/** Opens a public page of Yoyos in the browser. Nothing is sent and nothing on the phone changes. */
function PublicPageButton({ url, label }: Readonly<{ url: string | undefined; label: string }>) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const open = async () => {
    setFailed(false);
    // Without connection the browser would open an error page of its own.
    if (!url || !await isOnline()) return setFailed(true);
    try { await Linking.openURL(url); }
    catch { setFailed(true); }
  };
  return <View>
    <Button variant="ghost" onPress={() => void open()}>{label}</Button>
    {failed ? <FieldError>{t('deletionPageFailed')}</FieldError> : null}
  </View>;
}

export function PrivacyPolicyButton() {
  const { t } = useTranslation();
  return <PublicPageButton url={process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL} label={t('deletionPrivacyPolicy')} />;
}

/** The deletion is asked from Yoyos on that page: the app deletes nothing. */
export function AccountDeletionRequestButton() {
  const { t } = useTranslation();
  return <PublicPageButton url={process.env.EXPO_PUBLIC_ACCOUNT_DELETION_URL} label={t('deletionRequest')} />;
}
