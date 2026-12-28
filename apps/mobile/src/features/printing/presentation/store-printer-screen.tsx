import { useEffect, useRef, useState } from "react";
import { Modal, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { PlaceOptions, PlaceSheet } from "@mobile/features/branches/ui-composition";
import { printing, type PrinterSelection } from "@mobile/features/printing/composition";
import type { PrinterChooserHandle } from "@mobile/features/printing/presentation/printer-chooser";
import { printerConnectionText, printerLabelsText, printerName } from "@mobile/features/printing/presentation/printer-text";
import { StorePrinterPicker } from "@mobile/features/printing/presentation/store-printer-picker";
import { useStorePrinter } from "@mobile/features/printing/presentation/use-store-printer";
import tokens from "../../../../../../docs/design-tokens.json";

/** Sees and changes the printer of a store without printing anything. */
export function StorePrinterScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { view, reload, pickBranch, saved } = useStorePrinter();
  const [choosing, setChoosing] = useState(false);
  const [changingBranch, setChangingBranch] = useState(false);
  const chooser = useRef<PrinterChooserHandle>(null);
  useEffect(() => { reload(); }, [reload]);

  const content = () => {
    if (view.status === "loading") return <ScreenState status="loading" title={t("storePrinterReading")} />;
    if (view.status === "failed") return <ScreenState status="error" title={t("storePrinterUnreadable")} onRetry={reload} />;
    if (view.status === "no-branch") return <>
      <ThemedText accessibilityRole="alert">{t("saleBranch.none")}</ThemedText>
      <ThemedText themeColor="textSecondary">{t("saleBranch.noneHint")}</ThemedText>
    </>;
    if (view.status === "asking-branch") return <>
      <ThemedText type="subtitle">{t("storePrinterWhichBranch")}</ThemedText>
      <PlaceOptions options={view.options} value={null} onPress={pickBranch} />
    </>;
    const { branch, options, printer } = view;
    return <>
      {branch ? <View style={styles.line}>
        <ThemedText type="smallBold">{t("saleBranch.current", { branch: branch.name })}</ThemedText>
        {options.some((option) => option.id !== branch.id)
          ? <Button variant="link" onPress={() => setChangingBranch(true)}>{t("saleBranch.change")}</Button> : null}
      </View> : null}
      {printer ? <CurrentPrinter printer={printer} /> : <ThemedText>{t("storePrinterNone")}</ThemedText>}
      <Button onPress={() => setChoosing(true)}>{t(printer ? "storePrinterChange" : "storePrinterChoose")}</Button>
      <PlaceSheet visible={changingBranch} title={t("storePrinterWhichBranch")} options={options} value={branch?.id ?? null}
        onSelect={pickBranch} onClose={() => setChangingBranch(false)} />
      <Modal visible={choosing} animationType="slide" onRequestClose={() => { if (!chooser.current?.goBack()) setChoosing(false); }}>
        {choosing ? <StorePrinterPicker ref={chooser} branch={{ branchId: branch?.id ?? null, name: branch?.name ?? null }}
          current={printer} onSaved={saved} onClose={() => setChoosing(false)} /> : null}
      </Modal>
    </>;
  };

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <View style={styles.header}>
      <Button variant="ghost" onPress={() => router.back()}>{t("storePrinterBack")}</Button>
      <ThemedText type="subtitle" accessibilityRole="header" style={styles.title}>{t("storePrinter")}</ThemedText>
    </View>
    <ScrollView contentContainerStyle={styles.content}>{content()}</ScrollView>
  </SafeAreaView></ThemedView>;
}

function CurrentPrinter({ printer }: Readonly<{ printer: PrinterSelection }>) {
  const { t } = useTranslation();
  const description = printing.describe(printer);
  const labels = printerLabelsText(printing.paperFor(printer, "dispatch"));
  return <View style={styles.printer}>
    <ThemedText type="subtitle">{description ? printerName(description, "chosen") : printer.printer.displayName}</ThemedText>
    {description ? <ThemedText>{printerConnectionText(description)}</ThemedText> : null}
    {labels ? <ThemedText themeColor="textSecondary">{labels}</ThemedText> : null}
    {printing.usability(printer) === "not-on-this-phone" ? <ThemedText accessibilityRole="alert">{t("storePrinterUnusable")}</ThemedText> : null}
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["2"], minHeight: tokens.layout.appHeaderMinHeight },
  title: { flex: 1 },
  content: { flexGrow: 1, gap: tokens.spacing["4"], padding: tokens.spacing["4"], width: "100%", maxWidth: tokens.layout.formMaxWidth, alignSelf: "center" },
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: tokens.spacing["2"] },
  printer: { gap: tokens.spacing["1"] },
});
