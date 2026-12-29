import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@mobile/components/ui/button';
import { DeleteAccountScreen, type DeletingPerson } from './delete-account-screen';
import { PrivacyPolicyButton } from './privacy-policy-button';

/**
 * For the screens before the app is ready, where there are no routes: the deletion takes the place of the screen.
 * `children` receives the two entries to put under **Cerrar sesión**.
 */
export function AccountOptions({ person, children }: Readonly<{ person: DeletingPerson | null; children: (options: ReactNode) => ReactNode }>) {
  const { t } = useTranslation();
  const [deleting, setDeleting] = useState(false);
  if (deleting && person) return <DeleteAccountScreen person={person} closesOnBack onClose={() => setDeleting(false)} />;
  return children(<>
    {person ? <Button variant="ghost" onPress={() => setDeleting(true)}>{t('deletionDelete')}</Button> : null}
    <PrivacyPolicyButton />
  </>);
}
