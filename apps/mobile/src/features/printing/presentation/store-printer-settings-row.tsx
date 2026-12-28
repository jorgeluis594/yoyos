import { useFocusEffect } from "expo-router";
import { useTranslation } from "react-i18next";
import { ListRow } from "@mobile/components/ui/list-row";
import { printing } from "@mobile/features/printing/composition";
import { printerSummary } from "@mobile/features/printing/presentation/printer-text";
import { useStorePrinter } from "@mobile/features/printing/presentation/use-store-printer";

/** The Settings row that opens the printer screen, described by the printer of the store. */
export function StorePrinterSettingsRow({ onPress }: Readonly<{ onPress: () => void }>) {
  const { t } = useTranslation();
  const { view, reload } = useStorePrinter();
  useFocusEffect(reload);
  const description = view.status !== "ready" ? undefined : view.printer ? printing.describe(view.printer) : null;
  return <ListRow title={t("storePrinter")} onPress={onPress}
    description={description ? printerSummary(description) : description === null ? t("storePrinterNone") : undefined} />;
}
