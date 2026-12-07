import { useTranslation } from "react-i18next";
import { ListRow } from "@mobile/components/ui/list-row";

/** The Settings row that opens the reader screen; only offered on Android for a country with a reader. */
export function PaymentReaderSettingsRow({ offered, onPress }: Readonly<{ offered: boolean; onPress: () => void }>) {
  const { t } = useTranslation();
  if (!offered) return null;
  return <ListRow title={t("paymentReaderTitle")} description={t("paymentReaderSettingsDescription")} onPress={onPress} />;
}
