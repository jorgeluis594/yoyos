import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { Button } from '@mobile/components/ui/button';
import { FieldError } from '@mobile/components/ui/field';
import { isOnline } from '@mobile/shared/infrastructure/is-online';

/** Opens the public policy in the browser. */
export function PrivacyPolicyButton() {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const open = async () => {
    setFailed(false);
    const url = process.env.EXPO_PUBLIC_PRIVACY_POLICY_URL;
    // Without connection the browser would open an error page of its own.
    if (!url || !await isOnline()) return setFailed(true);
    try { await Linking.openURL(url); }
    catch { setFailed(true); }
  };
  return <View>
    <Button variant="ghost" onPress={() => void open()}>{t('deletionPrivacyPolicy')}</Button>
    {failed ? <FieldError>{t('deletionPolicyFailed')}</FieldError> : null}
  </View>;
}
