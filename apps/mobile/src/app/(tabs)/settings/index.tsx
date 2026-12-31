import { useRouter } from "expo-router";
import { ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { ListRow } from "@mobile/components/ui/list-row";
import { isPaymentReaderOffered } from "@mobile/composition/payment-reader-controller";
import { appUpdates } from "@mobile/features/app-updates/composition";
import { AppVersionLine } from "@mobile/features/app-updates/presentation/app-version-line";
import { PaymentReaderSettingsRow } from "@mobile/features/payment-reader/presentation/payment-reader-settings-row";
import { StorePrinterSettingsRow } from "@mobile/features/printing/presentation/store-printer-settings-row";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useFeature } from "@mobile/features/users/ui-composition";

export default function SettingsIndex() {
  const { t } = useTranslation();
  const router = useRouter();
  const { state } = useAccess();
  const answersByItself = useFeature("automatic_replies");
  const readerOffered = state.status === "ready" && isPaymentReaderOffered(state.company.country);
  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
    <ScrollView contentContainerStyle={styles.content}>
      <ThemedText type="title" accessibilityRole="header" style={styles.title}>{t("deliverySettingsNav")}</ThemedText>
      <ListRow title={t("deliverySettingsTitle")} onPress={() => router.push("/settings/delivery")} />
      <ListRow title={t("appearanceTitle")} description={t("appearanceMenuDescription")} onPress={() => router.push("/settings/appearance")} />
      <ListRow title={t("catalogSettingsTitle")} description={t("catalogSettingsDescription")} onPress={() => router.push("/settings/catalog")} />
      <ListRow title={t("closingTitle")} onPress={() => router.push("/settings/order-closing")} />
      {answersByItself ? <ListRow title={t("repliesTitle")} onPress={() => router.push("/settings/automatic-replies")} /> : null}
      <StorePrinterSettingsRow onPress={() => router.push("/label-printer")} />
      <PaymentReaderSettingsRow offered={readerOffered} onPress={() => router.push("/settings/payment-reader")} />
      <ListRow title={t("deletionAccount")} onPress={() => router.push("/account")} />
      <AppVersionLine version={appUpdates.currentVersion()} />
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({ page: { flex: 1 }, content: { paddingVertical: 16, width: "100%", maxWidth: 640, alignSelf: "center" }, title: { paddingHorizontal: 16, paddingBottom: 8 } });
