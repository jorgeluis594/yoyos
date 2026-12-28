import { useEffect, useRef, useState } from "react";
import { Linking, Platform, ScrollView } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { printing, type PrinterSelection } from "@mobile/features/printing/composition";
import { parseLocalPrinterAddress } from "@mobile/features/printing/domain/printer-address";
import { selectionFailureText, type PrinterFailureText } from "@mobile/features/printing/presentation/printer-text";
import { chooserContentStyle } from "@mobile/features/printing/presentation/chooser-layout";
import translations from "@mobile/i18n";

/** True for a printer that reported its model, or once the seller accepts that it is one of the supported ones. */
export function confirmUnidentified(candidate: PrinterSelection): Promise<boolean> {
  if (printing.describe(candidate)?.model !== null) return Promise.resolve(true);
  return new Promise((resolve) => showConfirmation({
    title: translations.t("printerUnidentified"),
    description: translations.t("unidentifiedPrinterQuestion"),
    confirmLabel: translations.t("useThisPrinter"),
    cancelLabel: translations.t("chooseAnotherPrinter"),
    onConfirm: () => resolve(true),
    onCancel: () => resolve(false),
  }));
}

export function PrinterAddressForm({ embedded, found, known, choose, saving, onBack }: Readonly<{
  embedded: boolean;
  /** Printers of the last search: the address of one of another kind is refused. */
  found: readonly PrinterSelection[];
  known: PrinterSelection | null;
  /** Takes the printer found at the address; answers why it was not accepted. `isCurrent` turns false on leaving. */
  choose: (located: PrinterSelection, isCurrent: () => boolean) => Promise<PrinterFailureText | null>;
  /** While its printer is saved, the screen cannot be left. */
  saving: boolean;
  onBack: () => void;
}>) {
  const { t } = useTranslation();
  const mounted = useRef(true);
  const [address, setAddress] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<PrinterFailureText | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const connect = async () => {
    const located = await printing.findPrinterAt({ address, found, known });
    if (!mounted.current) return;
    if (!located.success) {
      const parsed = parseLocalPrinterAddress(address);
      setError(selectionFailureText(located.error, parsed.success ? parsed.data : address));
      return;
    }
    const failure = await choose(located.data, () => mounted.current);
    if (mounted.current) setError(failure);
  };
  const submit = () => {
    setChecking(true);
    setError(null);
    void connect()
      .catch(() => { if (mounted.current) setError(selectionFailureText({ code: "UNEXPECTED" })); })
      .finally(() => { if (mounted.current) setChecking(false); });
  };

  return <ScrollView contentContainerStyle={chooserContentStyle(embedded)} keyboardShouldPersistTaps="handled">
    <ThemedText type="subtitle">{t("enterPrinterAddress")}</ThemedText>
    <Field invalid={error !== null}>
      <FieldLabel>{t("printerAddressLabel")}</FieldLabel>
      {/* Android's decimal keyboard allows a single dot; the phone one allows the three of an address. */}
      <Input value={address} onChangeText={(value) => { setAddress(value); setError(null); }}
        keyboardType={Platform.OS === "ios" ? "decimal-pad" : "phone-pad"} autoCorrect={false} />
      {error ? <FieldError accessibilityRole="alert">{error.text}</FieldError> : null}
    </Field>
    {error?.offersSettings ? <Button variant="secondary" onPress={() => void Linking.openSettings()}>{t("printerOpenSettings")}</Button> : null}
    {checking ? <ThemedText accessibilityLiveRegion="polite">{t("printerConnecting")}</ThemedText> : null}
    <Button onPress={submit} loading={checking}>{t("useThisPrinter")}</Button>
    <Button variant="ghost" onPress={onBack} disabled={saving}>{t("printerListBack")}</Button>
  </ScrollView>;
}
