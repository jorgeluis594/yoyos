/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Keyboard, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { attributeNames, initialValues, ProductSearchSheet, searchPickerCatalog, variantLabel, VariantChoice } from "@mobile/features/orders/chat-action-composition";
import type { WhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import type { CurrentPending } from "@mobile/features/whatsapp/domain/chat-pendings";
import type { CompanyId, NativeMessageId } from "@mobile/features/whatsapp/domain/ids";
import { askToSave, type PendingChoice } from "@mobile/features/whatsapp/domain/pending-choice";
import { formatMoney, moneyLocale } from "@mobile/features/whatsapp/presentation/money";
import { BuyerRequest, PendingOptions } from "@mobile/features/whatsapp/presentation/pending-options";
import { usePendingAction, type PendingSender } from "@mobile/features/whatsapp/presentation/use-pending-action";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** The share of the screen the action takes at most; past it, its content scrolls inside. */
const maxHeightShare = 0.55;

/**
 * Shrunk while the keyboard of the text box is open, unless the seller expands it; otherwise as the seller left it. The keyboard of
 * the quantity or of the search leaves it as it is.
 */
function useShrink(writing: boolean) {
  const [keyboard, setKeyboard] = useState(false);
  const [bySeller, setBySeller] = useState(false);
  const [overKeyboard, setOverKeyboard] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setKeyboard(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => { setKeyboard(false); setOverKeyboard(false); });
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const forTextBox = keyboard && writing;
  const shrunk = forTextBox ? !overKeyboard : bySeller;
  return {
    keyboard, shrunk,
    toggle: () => {
      if (shrunk) setBySeller(false);
      else if (!forTextBox) setBySeller(true);
      if (forTextBox) setOverKeyboard(shrunk);
    },
  };
}

/** The attributes the buyer has to say for the chosen product: what names the step. */
const missingOf = (choice: PendingChoice) => {
  if (choice.product === null) return [];
  const marked = initialValues(choice.product, choice.pending.known);
  return attributeNames(choice.product).filter((name) => marked[name] === undefined);
};

type Props = Readonly<{
  runtime: WhatsAppRuntime;
  companyId: CompanyId;
  current: CurrentPending | null;
  /** The pending could not be read: nothing is offered, but a write in doubt stays. */
  unread: boolean;
  /** The text box has the focus. */
  writing: boolean;
  /** The buyer's first name, or null without one. */
  buyer: string | null;
  onResolved: (pendingId: string) => void;
  onChanged: () => Promise<unknown>;
  /** Puts the question in the text box, or copies it where the app cannot send. */
  onQuestion: (question: string) => void;
  /** Set when the message of the shown pending is not on screen. */
  onShowMessage: (() => void) | undefined;
  /** The action is expanded over a keyboard, so the screen around it has to give it room. */
  onOverKeyboard: (over: boolean) => void;
}>;

/** The action above the text box: it resolves one product, that of the oldest buyer message. */
export function PendingAction({ runtime, companyId, current, unread, writing, buyer, onResolved, onChanged, onQuestion, onShowMessage, onOverKeyboard }: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { height, fontScale } = useWindowDimensions();
  const { keyboard, shrunk, toggle } = useShrink(writing);
  // The request of the search and a bubble share the downloaded file, so it is deleted only when the chat is left.
  const downloaded = useRef(new Set<NativeMessageId>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const files = downloaded.current;
    return () => { mounted.current = false; for (const id of files) void runtime.releaseImage(id); };
  }, [runtime]);
  const keepImage = (id: NativeMessageId) => { if (mounted.current) downloaded.current.add(id); else void runtime.releaseImage(id); };
  const send: PendingSender = (...args) => runtime.resolvePending(...args);
  const action = usePendingAction(current, unread, { send, onResolved, onChanged, onQuestion });
  const { choice, write, failure } = action;
  const format = (value: Money) => formatMoney(value, moneyLocale(i18n.language));
  const pendingId = choice?.pending.id;

  const title = (short: boolean) => {
    if (!choice) return "";
    if (choice.product === null) {
      const { kind } = choice.pending;
      if (kind === "unrecognized") return t(short ? "pending.shortUnrecognized" : "pending.unrecognized");
      if (kind === "unavailable") return t("pending.unavailable");
      return t(short ? "pending.shortProduct" : "pending.which");
    }
    const [first, second, third] = missingOf(choice);
    if (first === undefined) return t(short ? "pending.shortQuantity" : "pending.howMany");
    if (third !== undefined) return t(short ? "pending.shortOptions" : "pending.options");
    const words = { first: short ? first.toLocaleLowerCase() : first, second: second?.toLocaleLowerCase() };
    if (second === undefined) return t(short ? "pending.shortOne" : "pending.askOne", words);
    return t(short ? "pending.shortTwo" : "pending.askTwo", words);
  };
  const heading = title(false);

  useEffect(() => {
    if (pendingId !== undefined) AccessibilityInfo.announceForAccessibility(heading);
    // Only a new pending is announced, not each step of the same one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingId]);

  const overKeyboard = keyboard && !shrunk && choice !== null && !(unread && write === null);
  useEffect(() => {
    onOverKeyboard(overKeyboard);
    return () => onOverKeyboard(false);
  }, [overKeyboard, onOverKeyboard]);

  // The messages are the first of what scrolls: a new one brings the scroll back to them.
  const scroll = useRef<ScrollView>(null);
  const news = [write?.phase === "saving" ? "" : write?.phase, choice?.conflict && write === null && !action.held ? "conflict" : "", failure?.kind].filter(Boolean).join(" ");
  const shown = useRef("");
  useEffect(() => {
    const before = shown.current.split(" ");
    shown.current = news;
    if (news.split(" ").some((key) => key !== "" && !before.includes(key))) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [news]);

  const closed = action.closedOrder === null ? null
    : <ThemedText type="small" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.closed}>{t("pending.closedOrder", { number: action.closedOrder })}</ThemedText>;
  if (!choice || (unread && write === null)) return closed;

  const blocked = write !== null || action.held;
  const saving = write?.phase === "saving" ? write.request.kind : null;
  const line = <Pressable accessibilityRole="button" accessibilityLabel={title(true)} accessibilityHint={t("pending.expand")} onPress={toggle}
      style={[styles.line, { backgroundColor: theme.warningSurface, borderTopColor: theme.border }]}>
      <ThemedText type="smallBold" style={[styles.flex, { color: theme.warning }]}>{title(true)}</ThemedText>
      <ScaledSymbol name={{ ios: "chevron.up", android: "keyboard_arrow_up" }} size={tokens.sizing.iconNavigation} tintColor={theme.warning} />
    </Pressable>;

  const ask = () => {
    const save = askToSave(choice);
    if (save === undefined) onQuestion(choice.pending.question);
    else action.ask(save.productId);
  };
  // Another product is a new question: Preguntar comes back.
  const asked = choice.pending.askedByYoyos && askToSave(choice) === undefined
    ? <ThemedText type="small" themeColor="textSecondary" style={styles.askedText}>{t("whatsappAskedByYoyos")}</ThemedText> : null;
  const messages: ReactNode[] = [];
  const say = (key: string, text: string, alert = true) => messages.push(
    <ThemedText key={key} type="small" accessibilityRole={alert ? "alert" : undefined} accessibilityLiveRegion="polite" style={alert ? { color: theme.error } : undefined}>{text}</ThemedText>);
  if (write?.phase === "verifying") say("doubt", t("productSearch.verifying"), false);
  if (write?.phase === "doubt") say("doubt", t("productSearch.inDoubt"));
  if (choice.conflict && !blocked) say("conflict", t("pending.conflict"));
  if (failure?.kind === "not_sent") say("failure", t("productSearch.notSaved"));
  if (failure?.kind === "refused") say("failure", t(failure.action === "add" ? "productSearch.refused" : failure.action === "ask" ? "pending.askRefused" : "pending.declineRefused"));
  if (failure?.kind === "quantity") say("failure", t("productSearch.aboveLimit", { max: maxOrderLineQuantity }));
  if (failure?.kind === "unavailable") say("failure", t("productSearch.unavailable", { variant: failure.label }));
  if (write?.phase === "doubt") messages.push(<Button key="check" variant="secondary" onPress={action.check}>{t("pending.checkAgain")}</Button>);

  // Three fit side by side at 360 wide; with large fonts they take more rows.
  const cell = [styles.cell, { minWidth: 96 * fontScale }];
  const linkRow = <View style={styles.row}>
    <View style={[cell, styles.centered, asked && styles.middle]}>{asked ?? <Button variant="link" disabled={blocked} loading={saving === "ask"} onPress={ask}>{t("pending.ask")}</Button>}</View>
    <View style={[cell, styles.centered]}><Button variant="link" disabled={blocked} loading={saving === "decline"} onPress={action.decline}>{t("pending.decline")}</Button></View>
  </View>;

  // With the keyboard open there is room only for the title, the messages and the row that adds; the rest scrolls with the values.
  const showMessage = onShowMessage ? <View style={styles.showMessage}><Button variant="link" onPress={onShowMessage}>{t("pending.showMessage")}</Button></View> : null;

  // With the keyboard open on a short screen the action is barely taller than a button, so the title scrolls with the rest.
  const header = <View style={styles.header}>
    <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{heading}</ThemedText>
    <Pressable accessibilityRole="button" accessibilityLabel={t("pending.shrink")} onPress={toggle} style={styles.arrow}>
      <ScaledSymbol name={{ ios: "chevron.down", android: "keyboard_arrow_down" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
    </Pressable>
  </View>;

  let body: ReactNode;
  if (choice.product !== null) {
    const product = choice.product;
    const change = () => {
      // Back to the options when the pending has them; the search otherwise.
      if (choice.pending.kind === "product") action.drop();
      else action.openSearch();
    };
    body = <VariantChoice product={product} values={choice.values} quantity={choice.quantity} onChange={action.edit} unavailable={action.unavailable}
      blocked={blocked} saving={saving === "add"} format={format} onAdd={(variant, quantity) => action.add(variant.id, quantity, variantLabel(product, variant))}
      headerAction={<Button variant="link" disabled={blocked} onPress={change}>{t("pending.change")}</Button>}
      layout={({ values, quantity, button }) => <>
        <ScrollView ref={scroll} style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {messages}
          {keyboard ? header : null}
          {keyboard ? showMessage : null}
          {values}
          {keyboard ? linkRow : null}
        </ScrollView>
        <View style={styles.addRow}>
          <View style={styles.stepper}>{quantity}</View>
          <View style={[styles.cell, styles.add]}>{button}</View>
        </View>
        {keyboard ? null : linkRow}
      </>} />;
  } else {
    const unmatched = choice.pending.kind === "unrecognized" || choice.pending.kind === "unavailable";
    const controls = <View style={styles.row}>
      <View style={cell}><Button compact variant={unmatched ? "default" : "secondary"} disabled={blocked} onPress={action.openSearch}>{t(unmatched ? "pending.search" : "pending.searchOther")}</Button></View>
      <View style={[cell, asked && styles.centered, asked && styles.middle]}>{asked ?? <Button compact variant="secondary" disabled={blocked} loading={saving === "ask"} onPress={ask}>{t("pending.ask")}</Button>}</View>
      <View style={cell}><Button compact variant="secondary" disabled={blocked} loading={saving === "decline"} onPress={action.decline}>{t("pending.decline")}</Button></View>
    </View>;
    body = <>
      <ScrollView ref={scroll} style={[styles.scroll, styles.bleed]} contentContainerStyle={[styles.content, styles.bled]} keyboardShouldPersistTaps="handled">
        {messages}
        {keyboard ? header : null}
        {keyboard ? showMessage : null}
        {choice.pending.name ? <ThemedText>{choice.pending.name}</ThemedText> : null}
        {choice.pending.kind === "product" ? <PendingOptions products={choice.pending.options} disabled={blocked} format={format} onSelect={action.pick} /> : null}
        {keyboard ? controls : null}
      </ScrollView>
      {keyboard ? null : controls}
    </>;
  }

  // The search stays in the same place whatever the action looks like, so it is never remounted.
  return <>
    {closed}
    {shrunk ? line : <View testID="pending-action" style={[styles.action, { maxHeight: height * maxHeightShare, backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      {keyboard ? null : header}
      {keyboard ? null : showMessage}
      {body}
    </View>}
    {action.searching ? <ProductSearchSheet place={choice.seen ? { orderId: choice.seen.orderId } : { newChatOrder: true }} search={searchPickerCatalog} format={format}
      request={<BuyerRequest runtime={runtime} companyId={companyId} messageId={choice.pending.messageId} buyer={buyer} onDownloaded={keepImage} />}
      said={choice.pending.known} initialQuantity={choice.pending.quantity} blocked={false} saving={false} onAdd={() => undefined}
      onPick={action.pick}
      onClose={action.closeSearch} /> : null}
  </>;
}

const styles = StyleSheet.create({
  action: { flexShrink: 1, overflow: "hidden", borderTopWidth: tokens.sizing.borderWidth, borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay,
    paddingHorizontal: tokens.spacing["4"], paddingBottom: tokens.spacing["2"], gap: tokens.spacing["2"] },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingTop: tokens.spacing["1"] },
  arrow: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, alignItems: "flex-end", justifyContent: "center" },
  showMessage: { alignSelf: "flex-start" },
  line: { flexDirection: "row", alignItems: "center", minHeight: tokens.sizing.touchTargetMinSize, paddingHorizontal: tokens.spacing["4"], borderTopWidth: tokens.sizing.borderWidth },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: tokens.spacing["2"] },
  // The options slide up to the edges of the action.
  bleed: { marginHorizontal: -tokens.spacing["4"] },
  bled: { paddingHorizontal: tokens.spacing["4"] },
  row: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
  addRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: tokens.spacing["2"] },
  cell: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  centered: { alignItems: "center" },
  // The cell is as tall as the button beside it: a text in its place sits in the middle.
  middle: { justifyContent: "center" },
  // It wraps in a narrow cell: its lines center too.
  askedText: { textAlign: "center" },
  add: { minWidth: 160 },
  stepper: { width: 144 },
  flex: { flex: 1 },
  closed: { paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
});
