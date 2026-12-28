import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";
import { AccessibilityInfo, Linking, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { Result } from "@shared/result";
import { Button } from "@mobile/components/ui/button";
import { ThemedText } from "@mobile/components/themed-text";
import { ListRow } from "@mobile/components/ui/list-row";
import { printing, type LabelPurpose, type PrinterDiscovery, type PrinterSelection } from "@mobile/features/printing/composition";
import { discoveryProblemText, printerConnectionText, printerName, printerSummary, selectionFailureText, type PrinterFailureText } from "@mobile/features/printing/presentation/printer-text";
import { confirmUnidentified, PrinterAddressForm } from "@mobile/features/printing/presentation/printer-address-form";
import { chooserContentStyle } from "@mobile/features/printing/presentation/chooser-layout";
import type { PrinterId } from "@mobile/features/printing/domain/printing";

const empty: PrinterDiscovery = { printers: [], problems: [] };

/** For the screen that shows the chooser, which is the one that receives Android back. */
export type PrinterChooserHandle = Readonly<{
  /**
   * Returns from the address screen to the list, and holds the chooser open while a choice is being saved.
   * False when the screen may close it.
   */
  goBack: () => boolean;
}>;

/** What a chooser saves to and offers; it does not know whether that is the phone or the store. */
export type PrinterChooserTarget = Readonly<{
  /** The current printer of whoever chooses. */
  known: PrinterSelection | null;
  /** Saves a printer already checked. A failure keeps the chooser open and offers to save it again. */
  save: (prepared: PrinterSelection) => Promise<Result<PrinterSelection, Readonly<{ code: string; message: string }>>>;
  warning?: string | null;
}>;

export type PrinterChooserProps = PrinterChooserTarget & Readonly<{
  /** Only printers that can print it are searched. */
  purpose: LabelPurpose;
  allowsAddress: boolean;
  /** Receives the printer just saved, or null when the seller left. */
  onClose: (chosen: PrinterSelection | null) => void;
  title?: string;
  /** Said when the search finds nothing. */
  emptyText?: string;
  /** Read before choosing, above the list. Told whether a chosen printer is waiting to be saved. */
  intro?: (savePending: boolean) => ReactNode;
  /** A problem the screen that shows the chooser already tells, with its own button: the search does not repeat it. */
  said?: string | null;
  /** A printer offered first, without searching for it. */
  offered?: Readonly<{ selection: PrinterSelection; title: string; action: string }>;
  rowNote?: (selection: PrinterSelection) => string | null;
  /** Asked before preparing the printer; false leaves everything as it was. */
  confirmChoice?: (candidate: PrinterSelection) => Promise<boolean>;
  /** For a sheet that already has its own spacing, instead of a screen of its own. */
  embedded?: boolean;
  ref?: Ref<PrinterChooserHandle>;
}>;

/**
 * Content of the printer chooser, without a modal: the screen that shows it decides where.
 * It searches as soon as it appears.
 */
export function PrinterChooser({
  purpose, known, save, warning = null, allowsAddress, onClose, title, emptyText, intro, said = null, offered, rowNote, confirmChoice, embedded = false, ref,
}: PrinterChooserProps) {
  const { t } = useTranslation();
  const mounted = useRef(true);
  const searchRevision = useRef(0);
  // Blocks a second choice before the disabled rows are on screen.
  const choosing = useRef(false);
  const saving = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [discovery, setDiscovery] = useState<PrinterDiscovery>(empty);
  const [searching, setSearching] = useState(true);
  const [error, setError] = useState<PrinterFailureText | null>(null);
  const [connecting, setConnecting] = useState<PrinterId | null>(null);
  // A printer already checked that could not be saved: it is saved again without connecting to it.
  const [unsaved, setUnsaved] = useState<PrinterSelection | null>(null);
  const [typingAddress, setTypingAddress] = useState(false);
  useImperativeHandle(ref, () => ({
    goBack: () => {
      if (saving.current) return true;
      if (!typingAddress) return false;
      setTypingAddress(false);
      return true;
    },
  }), [typingAddress]);

  const runSearch = () => {
    const revision = ++searchRevision.current;
    const isLatest = () => mounted.current && searchRevision.current === revision;
    const show = (found: PrinterDiscovery) => { if (isLatest()) setDiscovery(found); };
    void printing.discoverPrinters({ purpose, known, onUpdate: show }).then(show)
      .catch(() => { if (isLatest()) setError({ text: t('printerSearchError'), offersSettings: false }); })
      .finally(() => { if (isLatest()) setSearching(false); });
  };
  const searchAgain = () => {
    setSearching(true);
    setError(null);
    setUnsaved(null);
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

  const saveChoice = async (prepared: PrinterSelection) => {
    saving.current = true;
    setIsSaving(true);
    setError(null);
    try {
      const saved = await save(prepared);
      if (!mounted.current) return;
      if (saved.success) return onClose(saved.data);
      setUnsaved(prepared);
      setTypingAddress(false);
      setError(selectionFailureText(saved.error));
    } finally {
      saving.current = false;
      if (mounted.current) setIsSaving(false);
    }
  };
  /** What the seller is asked before connecting; false once they said no or left. */
  const confirmed = async (candidate: PrinterSelection, isCurrent: () => boolean) => {
    if (!await confirmUnidentified(candidate) || !isCurrent()) return false;
    return !confirmChoice || (await confirmChoice(candidate) && isCurrent());
  };
  /** Answers why the printer was not accepted; null when it was saved, left unsaved or abandoned. */
  const prepareAndSave = async (candidate: PrinterSelection, isCurrent: () => boolean): Promise<PrinterFailureText | null> => {
    setError(null);
    setUnsaved(null);
    const prepared = await printing.prepareChoice(candidate, isCurrent);
    if (!isCurrent()) return null;
    if (!prepared.success) return selectionFailureText(prepared.error);
    await saveChoice(prepared.data);
    return null;
  };
  /** The choice of the address screen, which shows its own progress and can be left meanwhile. */
  const acceptTyped = async (located: PrinterSelection, isCurrent: () => boolean) =>
    await confirmed(located, isCurrent) ? prepareAndSave(located, isCurrent) : null;
  /** One choice at a time. */
  const exclusively = (run: () => Promise<void>) => {
    if (choosing.current) return;
    choosing.current = true;
    void run()
      .catch(() => { if (mounted.current) setError(selectionFailureText({ code: "UNEXPECTED" })); })
      .finally(() => {
        choosing.current = false;
        if (mounted.current) setConnecting(null);
      });
  };
  const isMounted = () => mounted.current;
  const choose = (candidate: PrinterSelection) => exclusively(async () => {
    if (!await confirmed(candidate, isMounted)) return;
    setConnecting(candidate.printer.id);
    const failure = await prepareAndSave(candidate, isMounted);
    if (failure && mounted.current) setError(failure);
  });
  const saveAgain = (prepared: PrinterSelection) => exclusively(async () => {
    setConnecting(prepared.printer.id);
    await saveChoice(prepared);
  });

  const { printers, problems } = discovery;
  const noneFound = !searching && !error && printers.length === 0 && problems.length === 0;
  const noneFoundText = emptyText ?? t(Platform.OS === "ios" ? 'noPrintersFoundIos' : 'noPrintersFoundAndroid');
  const problemTexts = problems.map((problem) => ({ code: problem.code, ...discoveryProblemText(problem) })).filter(({ text }) => text !== said);
  const searchResult = searching ? t('searchingPrinters')
    : [printers.length ? t('printersFound', { count: printers.length }) : noneFound ? noneFoundText : null, ...problemTexts.map(({ text }) => text)].filter(Boolean).join(' ');
  const announcement = error?.text ?? searchResult;
  useEffect(() => { if (announcement) AccessibilityInfo.announceForAccessibility(announcement); }, [announcement]);

  if (typingAddress) return <PrinterAddressForm embedded={embedded} found={printers} known={known} choose={acceptTyped} saving={isSaving} onBack={() => setTypingAddress(false)} />;

  const current = known ? printing.describe(known) : null;
  const rows = printers.flatMap((selection) => {
    const description = printing.describe(selection);
    return description && selection.printer.id !== offered?.selection.printer.id
      ? [{ selection, description, name: printerName(description, "list") }] : [];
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
  const busy = connecting !== null;
  const offeredNote = offered ? rowNote?.(offered.selection) : null;

  return <ScrollView contentContainerStyle={chooserContentStyle(embedded)}>
    <ThemedText type="subtitle">{title ?? t('labelPrinter')}</ThemedText>
    {intro?.(unsaved !== null)}
    {current ? <ThemedText>{t('currentPrinter', { name: printerSummary(current) })}</ThemedText> : null}
    {warning ? <ThemedText accessibilityRole="alert">{warning}</ThemedText> : null}
    {error ? <ThemedText accessibilityRole="alert">{error.text}</ThemedText> : null}
    {error?.offersSettings ? settingsButton : null}
    {unsaved ? <Button loading={busy} onPress={() => saveAgain(unsaved)}>{t('retry')}</Button> : null}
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
    {offered ? <View style={styles.problem}>
      <ThemedText>{offered.title}</ThemedText>
      {offeredNote ? <ThemedText type="small" themeColor="textSecondary">{offeredNote}</ThemedText> : null}
      <Button variant="secondary" disabled={busy} busy={connecting === offered.selection.printer.id} onPress={() => choose(offered.selection)}>
        {connecting === offered.selection.printer.id ? t('printerConnecting') : offered.action}
      </Button>
    </View> : null}
    <View>
      {rows.map((row) => {
        const { id } = row.selection.printer;
        const line = [connectionLine(row), rowNote?.(row.selection)].filter(Boolean).join(' · ');
        const isConnecting = connecting === id;
        const state = isConnecting ? t('printerConnecting') : known?.printer.id === id ? t('printerIsCurrent') : null;
        return <ListRow key={id} title={row.name} description={line} disabled={busy}
          accessibilityLabel={[row.name, line, state].filter(Boolean).join(', ')}
          trailing={isConnecting ? <ThemedText type="small">{t('printerConnecting')}</ThemedText> : undefined}
          onPress={() => choose(row.selection)} />;
      })}
    </View>
    <Button onPress={searchAgain} loading={searching} disabled={busy}>{t('searchAgain')}</Button>
    {allowsAddress ? <Button variant="secondary" onPress={() => setTypingAddress(true)} disabled={busy}>{t('enterPrinterAddress')}</Button> : null}
    <Button variant="ghost" onPress={() => onClose(null)} disabled={isSaving}>{t('cancel')}</Button>
  </ScrollView>;
}

const styles = StyleSheet.create({
  problem: { gap: 8 },
});
