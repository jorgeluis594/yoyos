import { useContext, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { AccessibilityInfo, Linking, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { Button } from "@mobile/components/ui/button";
import { ThemedText } from "@mobile/components/themed-text";
import { ListRow } from "@mobile/components/ui/list-row";
import { printing, type PrinterDiscovery, type PrinterSelection } from "@mobile/features/printing/composition";
import { discoveryProblemText, printerConnectionText, printerName, printerSummary, selectionFailureText, type PrinterFailureText } from "@mobile/features/printing/presentation/printer-text";
import { confirmUnidentified, PrinterAddressForm } from "@mobile/features/printing/presentation/printer-address-form";
import { ChooserSessionContext } from "@mobile/features/printing/presentation/chooser-session";
import { chooserContentStyle } from "@mobile/features/printing/presentation/chooser-layout";
import type { PrinterId } from "@mobile/features/printing/domain/printing";

const empty: PrinterDiscovery = { printers: [], problems: [] };

/** For the screen that shows the chooser, which is the one that receives Android back. */
export type PrinterChooserHandle = Readonly<{
  /** Returns from the address screen to the list; false when the list is already shown. */
  goBack: () => boolean;
}>;

/**
 * Content of the printer chooser, without a modal: the screen that shows it decides where.
 * It searches as soon as it appears. `onClose` receives the printer just chosen, or null when the seller left.
 * `embedded` is for a sheet that already has its own spacing, instead of a screen of its own.
 */
export function PrinterChooser({ onClose, embedded = false, ref }: Readonly<{
  onClose: (chosen: PrinterSelection | null) => void;
  embedded?: boolean;
  ref?: Ref<PrinterChooserHandle>;
}>) {
  const { t } = useTranslation();
  const session = useContext(ChooserSessionContext);
  if (!session) throw new Error("PrintProvider is required");
  const mounted = useRef(true);
  const searchRevision = useRef(0);
  // Blocks a second choice before the disabled rows are on screen.
  const choosing = useRef(false);
  const [discovery, setDiscovery] = useState<PrinterDiscovery>(empty);
  const [searching, setSearching] = useState(true);
  const [error, setError] = useState<PrinterFailureText | null>(null);
  const [connecting, setConnecting] = useState<PrinterId | null>(null);
  const [typingAddress, setTypingAddress] = useState(false);
  useImperativeHandle(ref, () => ({
    goBack: () => {
      if (!typingAddress) return false;
      setTypingAddress(false);
      return true;
    },
  }), [typingAddress]);

  const runSearch = () => {
    const revision = ++searchRevision.current;
    const isLatest = () => mounted.current && searchRevision.current === revision;
    const show = (found: PrinterDiscovery) => { if (isLatest()) setDiscovery(found); };
    void printing.discoverPrinters(show).then(show)
      .catch(() => { if (isLatest()) setError({ text: t('printerSearchError'), offersSettings: false }); })
      .finally(() => { if (isLatest()) setSearching(false); });
  };
  const searchAgain = () => {
    setSearching(true);
    setError(null);
    setDiscovery(empty);
    runSearch();
  };
  useEffect(() => {
    mounted.current = true;
    runSearch();
    return () => { mounted.current = false; };
    // The search starts once per appearance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const connect = async (candidate: PrinterSelection) => {
    if (!await confirmUnidentified(candidate) || !mounted.current) return;
    setConnecting(candidate.printer.id);
    setError(null);
    const result = await session.choose(candidate, () => mounted.current);
    if (!mounted.current) return;
    if (result.success) onClose(result.data);
    else setError(selectionFailureText(result.error));
  };
  const choose = (candidate: PrinterSelection) => {
    if (choosing.current) return;
    choosing.current = true;
    void connect(candidate)
      .catch(() => { if (mounted.current) setError(selectionFailureText({ code: "UNEXPECTED" })); })
      .finally(() => {
        choosing.current = false;
        if (mounted.current) setConnecting(null);
      });
  };

  const { printers, problems } = discovery;
  const noneFound = !searching && !error && printers.length === 0 && problems.length === 0;
  const noneFoundText = t(Platform.OS === "ios" ? 'noPrintersFoundIos' : 'noPrintersFoundAndroid');
  const problemTexts = problems.map((problem) => ({ code: problem.code, ...discoveryProblemText(problem) }));
  const searchResult = searching ? t('searchingPrinters')
    : [printers.length ? t('printersFound', { count: printers.length }) : noneFound ? noneFoundText : null, ...problemTexts.map(({ text }) => text)].filter(Boolean).join(' ');
  const announcement = error?.text ?? searchResult;
  useEffect(() => { if (announcement) AccessibilityInfo.announceForAccessibility(announcement); }, [announcement]);

  if (typingAddress) return <PrinterAddressForm embedded={embedded} found={printers} choose={session.choose} onChosen={onClose} onBack={() => setTypingAddress(false)} />;

  const current = session.selection ? printing.describe(session.selection) : null;
  const rows = printers.flatMap((selection) => {
    const description = printing.describe(selection);
    return description ? [{ selection, description, name: printerName(description, "list") }] : [];
  });
  /** Tells apart two Bluetooth printers that would read the same. */
  const addressSuffix = ({ description: { connection }, name }: typeof rows[number]) =>
    connection.kind === "bluetooth" && rows.filter((row) => row.name === name && row.description.connection.kind === "bluetooth").length > 1
      ? connection.address.replaceAll(":", "").slice(-4) : null;
  const connectionLine = (row: typeof rows[number]) => {
    const { description } = row;
    // The announced name only helps to tell apart a printer that reports no model.
    const shown = description.model && description.connection.kind === "bluetooth" ? { ...description, connection: { ...description.connection, name: null } } : description;
    return [printerConnectionText(shown), addressSuffix(row)].filter(Boolean).join(' · ');
  };
  const settingsButton = <Button variant="secondary" onPress={() => void Linking.openSettings()}>{t('printerOpenSettings')}</Button>;

  return <ScrollView contentContainerStyle={chooserContentStyle(embedded)}>
    <ThemedText type="subtitle">{t('labelPrinter')}</ThemedText>
    {current ? <ThemedText>{t('currentPrinter', { name: printerSummary(current) })}</ThemedText> : null}
    {session.preferenceWarning ? <ThemedText accessibilityRole="alert">{session.preferenceWarning}</ThemedText> : null}
    {error ? <ThemedText accessibilityRole="alert">{error.text}</ThemedText> : null}
    {error?.offersSettings ? settingsButton : null}
    {problemTexts.map((problem) => <View key={problem.code} style={styles.problem}>
      <ThemedText accessibilityRole="alert">{problem.text}</ThemedText>
      {problem.offersSettings ? settingsButton : null}
    </View>)}
    {searching ? <ThemedText>{t('searchingPrinters')}</ThemedText> : null}
    {noneFound ? <View style={styles.problem}>
      <ThemedText>{noneFoundText}</ThemedText>
      {Platform.OS === "ios" ? <>
        <ThemedText>{t('printerCheckLocalNetwork')}</ThemedText>
        {settingsButton}
      </> : null}
    </View> : null}
    <View>
      {rows.map((row) => {
        const { id } = row.selection.printer;
        const line = connectionLine(row);
        const isConnecting = connecting === id;
        const state = isConnecting ? t('printerConnecting') : session.selection?.printer.id === id ? t('printerIsCurrent') : null;
        return <ListRow key={id} title={row.name} description={line} disabled={connecting !== null}
          accessibilityLabel={[row.name, line, state].filter(Boolean).join(', ')}
          trailing={isConnecting ? <ThemedText type="small">{t('printerConnecting')}</ThemedText> : undefined}
          onPress={() => choose(row.selection)} />;
      })}
    </View>
    <Button onPress={searchAgain} loading={searching} disabled={connecting !== null}>{t('searchAgain')}</Button>
    <Button variant="secondary" onPress={() => setTypingAddress(true)} disabled={connecting !== null}>{t('enterPrinterAddress')}</Button>
    <Button variant="ghost" onPress={() => onClose(null)}>{t('cancel')}</Button>
  </ScrollView>;
}

const styles = StyleSheet.create({
  problem: { gap: 8 },
});
