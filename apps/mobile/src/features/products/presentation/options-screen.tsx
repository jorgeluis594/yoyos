/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, findNodeHandle, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import * as Crypto from "expo-crypto";
import { SafeAreaView } from "react-native-safe-area-context";
import { productOptionLimits } from "@shared/contracts/products";
import {
  addOption, addValue, clearOptions, moveOption, moveValue, orderedRows, removalOf, removeOption, removeValue, renameOption, renameValue, setValueForExistingVariants,
  undoRemoveOption, undoRemoveValue, type EditorDraft, type EditorOption,
} from "@shared/product-variants";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useTheme } from "@mobile/hooks/use-theme";
import { ProductTopBar } from "./product-top-bar";
import { ReorderHandle } from "./reorder-handle";
import { editFailureMessage } from "./product-editor-messages";
import { editorSummary } from "./product-editor-summary";
import { hasIssues, optionIssues, savedOptionIssues, type OptionIssues } from "./option-validation";
import { formEdges } from "./form-edges";
import { valuePhotosHref } from "./product-routes";
import { ValuePhotoButton, valuePhotoLine } from "./value-photo-button";
import { useProductEditor } from "./product-editor-state";
import tokens from "../../../../../../docs/design-tokens.json";

type Slot = Readonly<{ id: string; text: string }>;
type NewOption = Readonly<{ id: string; name: string; slots: readonly Slot[]; existing: string | null }>;

const newId = () => Crypto.randomUUID();
const blankOption = (): NewOption => ({ id: newId(), name: "", slots: [{ id: newId(), text: "" }], existing: null });
const filled = (slots: readonly Slot[]) => slots.filter((slot) => slot.text.trim());

export default function OptionsScreen() {
  const { draft } = useProductEditor();
  return draft ? <OptionsEditor initial={draft} /> : null;
}

function OptionsEditor({ initial }: { initial: EditorDraft }) {
  const router = useRouter();
  const navigation = useNavigation();
  const { t } = useTranslation();
  const theme = useTheme();
  const editor = useProductEditor();
  const { productId } = useLocalSearchParams<{ productId?: string }>();
  const { photos } = editor;
  const [working, setWorking] = useState(initial);
  const [editing, setEditing] = useState<string | null>(initial.options.length === 0 ? "new" : null);
  const [card, setCard] = useState<NewOption>(blankOption);
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  const [trailing, setTrailing] = useState<Readonly<Record<string, string>>>({});
  // The field that adds a value keeps its React key when it becomes that value, so typing there never loses focus.
  const [serial, setSerial] = useState<Readonly<Record<string, number>>>({});
  const [aliases, setAliases] = useState<Readonly<Record<string, string>>>({});
  const leaving = useRef(false);
  /** Header Listo was pressed while a value photo was still uploading or failed: the message stays until the photos settle. */
  const [warned, setWarned] = useState(false);
  const buttons = useRef(new Map<string, View>());
  const scroll = useRef<ScrollView>(null);
  const cards = useRef(new Map<string, number>());
  // The option editor works on a copy of the value photos: Listo applies it, leaving drops it with the uploads only it holds.
  const { openWorking, discardWorking } = photos;
  useEffect(() => { openWorking(); return () => discardWorking(); }, [openWorking, discardWorking]);
  const changed = working !== initial || photos.hasWorkingChanges;
  const fieldOf = (valueId: string) => photos.session.working?.[valueId];
  const hasPhotos = (valueId: string) => (fieldOf(valueId)?.photos.length ?? 0) > 0;
  const nameOf = (valueId: string) => working.options.flatMap((option) => option.values).find((value) => value.id === valueId)?.name.trim() || card.slots.find((slot) => slot.id === valueId)?.text.trim() || t("thisValue");
  /** A rejection of the last save goes away once the seller touches or undoes what it points at. */
  const clearRejection = (kind: "options" | "values", key: string) => {
    if (!editor.errors[kind][key]) return;
    const { [key]: _gone, ...rest } = editor.errors[kind];
    editor.setErrors({ ...editor.errors, [kind]: rest });
  };
  const note = (key: string, text: string | null) => setNotes((current) => ({ ...current, [key]: text ?? "" }));
  const trailingKey = (optionId: string) => `${optionId}:add:${serial[optionId] ?? 0}`;

  const confirmDiscard = (onDiscard: () => void) => showConfirmation({
    title: t("discardChanges"), description: t("discardDescription"), confirmLabel: t("discard"), cancelLabel: t("keepEditing"), destructive: true, onConfirm: onDiscard,
  });
  usePreventRemove(changed, ({ data }) => {
    if (leaving.current) { navigation.dispatch(data.action); return; }
    confirmDiscard(() => { leaving.current = true; discardWorking(); navigation.dispatch(data.action); });
  });
  const close = () => router.back();

  const names = (except: string) => working.options.filter((option) => option.id !== except && !option.marked).map((option) => option.name);
  const issuesOf = (option: EditorOption): OptionIssues => savedOptionIssues(option, names(option.id));
  const typedIssues = optionIssues(card.name, card.slots, names(card.id));
  // A value whose name was cleared keeps its photos, so it stays a value with an error until it is named again or removed.
  const unnamedWithPhotos = card.slots.slice(0, -1).filter((slot) => !slot.text.trim() && hasPhotos(slot.id));
  const cardIssues: OptionIssues = { ...typedIssues, values: { ...typedIssues.values, ...Object.fromEntries(unnamedWithPhotos.map((slot) => [slot.id, t("valueRequired")])) } };
  const cardPreview = editing === "new" && !hasIssues(cardIssues)
    ? addOption(working, { id: card.id, name: card.name.trim(), values: filled(card.slots).map((slot) => ({ id: slot.id, name: slot.text.trim() })), ...(card.existing ? { valueForExistingVariants: card.existing } : {}) })
    : null;
  const cardLimit = cardPreview && !cardPreview.success ? editFailureMessage(cardPreview.error, { draft: working, added: { name: card.name.trim(), values: filled(card.slots).length } }) : null;
  const blocked = working.options.some((option) => !option.marked && hasIssues(issuesOf(option))) || (editing === "new" && (hasIssues(cardIssues) || !!cardLimit)) ||
    Object.values(trailing).some((text) => text.trim());

  const commitCard = (): EditorDraft | null => {
    if (!cardPreview || !cardPreview.success) return null;
    setWorking(cardPreview.data);
    setEditing(null);
    setCard(blankOption());
    return cardPreview.data;
  };
  const valueOrder = [...working.options.flatMap((option) => option.values.map((value) => value.id)), ...card.slots.slice(0, -1).map((slot) => slot.id)];
  const blocker = photos.workingBlocker(valueOrder);
  /** Accessibility focus goes to a value's photo button once the screen has drawn it. */
  const focusPhotoButton = useCallback((valueId: string) => {
    setTimeout(() => {
      const node = buttons.current.get(valueId);
      const tag = node && Platform.OS !== "web" ? findNodeHandle(node) : null;
      if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
    }, 250);
  }, []);
  /** The value whose «Fotos de X» was opened: focus returns to its button when «Opciones» is shown again. */
  const returnTo = useRef<string | null>(null);
  useFocusEffect(useCallback(() => {
    const valueId = returnTo.current;
    if (!valueId) return;
    returnTo.current = null;
    focusPhotoButton(valueId);
  }, [focusPhotoButton]));
  /** Pressing Listo with a value photo uploading or failed applies nothing and points at that value. */
  const pointAtBlocker = (found: NonNullable<typeof blocker>) => {
    setWarned(true);
    const owner = working.options.find((option) => option.values.some((value) => value.id === found.valueId));
    if (owner && !owner.marked) {
      // The option being typed is kept: it joins the draft before another option opens.
      if (editing === "new" && !commitCard()) return;
      setEditing(owner.id);
    }
    const y = owner ? cards.current.get(owner.id) : undefined;
    if (y !== undefined) scroll.current?.scrollTo({ y, animated: true });
    focusPhotoButton(found.valueId);
  };
  const blockerMessage = warned && blocker ? t(blocker.kind === "failed" ? "valuePhotosFailedMessage" : "valuePhotosUploadingMessage", { name: nameOf(blocker.valueId) }) : null;
  const openValuePhotos = (valueId: string, name: string) => { returnTo.current = valueId; router.push(valuePhotosHref(productId, valueId, name)); };
  const photoButton = (valueId: string, name: string, disabled = false) => <ValuePhotoButton key={`${valueId}:photos`} ref={(node) => { if (node) buttons.current.set(valueId, node); else buttons.current.delete(valueId); }}
    name={name.trim() || t("thisValue")} field={fieldOf(valueId)} previewOf={photos.value(valueId).previewOf} disabled={disabled} onPress={() => openValuePhotos(valueId, name)} />;
  const photoLine = (valueId: string) => valuePhotoLine(fieldOf(valueId), t);
  const withPhotos = (text: string, has: boolean) => has ? `${text}. ${t("alsoItsPhotos")}` : text;

  const apply = () => {
    if (blocker) { pointAtBlocker(blocker); return; }
    const committed = editing === "new" ? commitCard() : working;
    if (!committed) return;
    const trimmed = committed.options.reduce((draft, option) => {
      const named = option.name === option.name.trim() ? draft : renameOption(draft, option.id, option.name.trim());
      return option.values.reduce((inner, value) => value.name === value.name.trim() ? inner : renameValue(inner, value.id, value.name.trim()), named);
    }, committed);
    photos.applyWorking();
    editor.setDraft(trimmed);
    leaving.current = true;
    router.back();
  };

  const edit = (next: (draft: EditorDraft) => ReturnType<typeof addValue>, key: string, name?: string) => {
    const result = next(working);
    if (result.success) { setWorking(result.data); note(key, null); return true; }
    note(key, editFailureMessage(result.error, { draft: working, ...(name === undefined ? {} : { name }) }));
    return false;
  };

  const removeOptionAt = (option: EditorOption) => {
    if (!working.saved && working.options.filter((candidate) => !candidate.marked).length === 1) {
      showConfirmation({
        title: t("removeOptionsTitle"), description: t("removeOptionsDescription", { count: editorSummary(working).count }),
        confirmLabel: t("removeOptions"), cancelLabel: t("keepOptions"), destructive: true,
        onConfirm: () => { photos.dropWorkingValues(valueOrder); setWorking(clearOptions(working)); setEditing("new"); setCard(blankOption()); },
      });
      return;
    }
    if (edit((draft) => removeOption(draft, option.id), option.id, option.name)) setEditing(null);
  };

  // While the first option is being typed, the footer counts what Listo would create.
  const shown = cardPreview?.success ? cardPreview.data : working;
  const summary = editorSummary(shown);
  const created = orderedRows(shown).filter((row) => row.id === null && removalOf(shown, row) === null).length;
  const optionCount = working.options.length;
  const atMaximum = optionCount >= productOptionLimits.options;
  const original = (id: string) => (editor.baseline ?? initial).options.flatMap((option) => option.values).find((value) => value.id === id)?.name;

  return <ThemedView style={styles.page}><SafeAreaView edges={formEdges} style={styles.safe}>
    <ProductTopBar title={t("options")} onClose={close}>
      <Button onPress={apply} disabled={blocked}>{t("done")}</Button>
    </ProductTopBar>
    <ScrollView ref={scroll} style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {blockerMessage ? <ThemedText type="small" accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: theme.error }}>{blockerMessage}</ThemedText> : null}
      {working.options.map((option, index) => {
        if (option.marked) {
          const withValuePhotos = option.values.some((value) => hasPhotos(value.id));
          return <View key={option.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <ThemedText style={styles.struck}>{option.name}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {option.saved ? t(withValuePhotos ? "optionWillBeDeletedPhotos" : "optionWillBeDeleted", { name: option.name, kept: option.values[0]?.name ?? "" }) : t(withValuePhotos ? "optionWillBeRemovedPhotos" : "optionWillBeRemoved", { name: option.name, kept: (option.valueForExistingVariants ? option.values.find((value) => value.id === option.valueForExistingVariants) : option.values.find((value) => !value.marked))?.name ?? "" })}
          </ThemedText>
          {editor.errors.options[option.id] ? <FieldError>{editor.errors.options[option.id]}</FieldError> : null}
          <Button variant="ghost" onPress={() => { clearRejection("options", option.id); setWorking(undoRemoveOption(working, option.id)); }}>{t("undo")}</Button>
        </View>;
        }
        if (editing !== option.id) return <View key={option.id} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <View style={styles.row}>
            <ReorderHandle name={option.name} position={index + 1} total={optionCount} onMove={(to) => setWorking(moveOption(working, option.id, to))} />
            <ThemedText type="smallBold" style={styles.grow}>{option.name}</ThemedText>
            <Button variant="ghost" onPress={() => setEditing(option.id)} accessibilityLabel={`${t("edit")} ${option.name}`}>{t("edit")}</Button>
          </View>
          <View style={styles.chips}>
            {option.values.filter((value) => !value.marked).map((value) => <View key={value.id} style={[styles.chip, { backgroundColor: theme.secondary }]}><ThemedText type="small">{value.name}</ThemedText></View>)}
          </View>
          {option.values.filter((value) => editor.errors.values[value.id]).map((value) => <FieldError key={value.id}>{editor.errors.values[value.id]}</FieldError>)}
          {editor.errors.options[option.id] ? <FieldError>{editor.errors.options[option.id]}</FieldError> : null}
        </View>;
        const issues = issuesOf(option);
        return <View key={option.id} onLayout={(event) => { cards.current.set(option.id, event.nativeEvent.layout.y); }} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
          <Field style={styles.nameField} invalid={!!issues.name}>
            <FieldLabel>{t("optionName")}</FieldLabel>
            <Input value={option.name} onChangeText={(text) => { clearRejection("options", option.id); setWorking(renameOption(working, option.id, text)); }} placeholder={t("optionNamePlaceholder")} accessibilityLabel={t("optionName")} />
            {issues.name ? <FieldError>{issues.name}</FieldError> : editor.errors.options[option.id] ? <FieldError>{editor.errors.options[option.id]}</FieldError> : null}
          </Field>
          <ThemedText type="small" style={styles.heading}>{t("optionValues")}</ThemedText>
          {/* The field that adds a value shares the array with the values: its key moves to the value it creates, so the Input keeps its text and focus. */}
          {[...option.values.map((value, position) => value.marked
            ? <View key={value.id} style={styles.marked}>
              <View style={styles.row}>
                {hasPhotos(value.id) ? photoButton(value.id, value.name, true) : null}
                <ThemedText style={[styles.struck, styles.grow]}>{value.name}</ThemedText>
              </View>
              <ThemedText type="small" themeColor="textSecondary">
                {withPhotos(option.saved && value.saved
                  ? t("valueWillBeDeleted", { name: value.name, count: working.rows.filter((row) => row.id !== null && row.combination[option.id] === value.id).length })
                  : t("valueWillBeRemoved", { name: value.name }), hasPhotos(value.id))}
              </ThemedText>
              {editor.errors.values[value.id] ? <FieldError>{editor.errors.values[value.id]}</FieldError> : null}
              <Button variant="ghost" onPress={() => { clearRejection("values", value.id); setWorking(undoRemoveValue(working, value.id)); }}>{t("undo")}</Button>
            </View>
            : <ValueRow key={aliases[value.id] ?? value.id} name={value.name} position={position + 1} total={option.values.length}
              photo={photoButton(value.id, value.name)} photoLine={photoLine(value.id)}
              error={issues.values[value.id] ?? (notes[value.id] || editor.errors.values[value.id] || undefined)}
              before={value.saved && original(value.id) !== undefined && original(value.id) !== value.name ? t("valueRenamedFrom", { name: original(value.id) }) : undefined}
              onChange={(text) => { clearRejection("values", value.id); setWorking(renameValue(working, value.id, text)); }}
              onMove={(to) => setWorking(moveValue(working, option.id, value.id, to))}
              onRemove={() => edit((draft) => removeValue(draft, value.id), value.id, value.name)} />),
          <ValueRow key={trailingKey(option.id)} name={trailing[option.id] ?? ""} position={0} total={0} placeholder={t("addAnotherValue")}
            error={notes[`${option.id}:new`] || undefined}
            onChange={(text) => {
              if (!text.trim()) { setTrailing({ ...trailing, [option.id]: text }); note(`${option.id}:new`, null); return; }
              const id = newId();
              const result = addValue(working, option.id, { id, name: text });
              if (result.success) {
                setWorking(result.data);
                setAliases({ ...aliases, [id]: trailingKey(option.id) });
                setSerial({ ...serial, [option.id]: (serial[option.id] ?? 0) + 1 });
                setTrailing({ ...trailing, [option.id]: "" });
                note(`${option.id}:new`, null);
              } else {
                setTrailing({ ...trailing, [option.id]: text });
                note(`${option.id}:new`, editFailureMessage(result.error, { draft: working }));
              }
            }} />]}
          {issues.general ? <FieldError>{issues.general}</FieldError> : null}
          {!option.saved && working.saved && option.valueForExistingVariants !== null
            ? <ExistingValue option={option} count={working.rows.filter((row) => row.id !== null).length} onChange={(valueId) => edit((draft) => setValueForExistingVariants(draft, option.id, valueId), option.id)} /> : null}
          {notes[option.id] ? <FieldError>{notes[option.id]}</FieldError> : null}
          <View style={styles.actions}>
            <Button variant="ghost" onPress={() => removeOptionAt(option)}>{t("deleteOption")}</Button>
            <Button onPress={() => setEditing(null)} disabled={hasIssues(issues) || !!trailing[option.id]?.trim()}>{t("confirmOption")}</Button>
          </View>
        </View>;
      })}
      {editing === "new" ? <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Field style={styles.nameField} invalid={!!cardIssues.name && !!card.name}>
          <FieldLabel>{t("optionName")}</FieldLabel>
          <Input value={card.name} onChangeText={(text) => setCard({ ...card, name: text })} placeholder={t("optionNamePlaceholder")} accessibilityLabel={t("optionName")} />
          {cardIssues.name && card.name ? <FieldError>{cardIssues.name}</FieldError> : null}
        </Field>
        <ThemedText type="small" style={styles.heading}>{t("optionValues")}</ThemedText>
        {card.slots.map((slot, position) => <ValueRow key={slot.id} name={slot.text} position={position + 1} total={card.slots.length - 1}
          placeholder={position !== card.slots.length - 1 ? undefined : card.slots.length === 1 ? t("firstValuePlaceholder") : t("addAnotherValue")}
          label={position === card.slots.length - 1 ? t("addAnotherValue") : undefined}
          photo={position !== card.slots.length - 1 ? photoButton(slot.id, slot.text) : undefined} photoLine={photoLine(slot.id)}
          error={cardIssues.values[slot.id]} isTrailing={position === card.slots.length - 1}
          onChange={(text) => setCard({ ...card, slots: card.slots.map((candidate) => candidate.id === slot.id ? { ...candidate, text } : candidate).concat(position === card.slots.length - 1 && text.trim() ? [{ id: newId(), text: "" }] : []) })}
          onMove={(to) => setCard({ ...card, slots: moveSlot(card.slots, position, to) })}
          onRemove={() => {
            const remove = () => { photos.dropWorkingValues([slot.id]); setCard({ ...card, slots: card.slots.filter((candidate) => candidate.id !== slot.id) }); };
            if (hasPhotos(slot.id)) confirmDiscard(remove); else remove();
          }} />)}
        {card.name && cardIssues.general ? <FieldError>{cardIssues.general}</FieldError> : null}
        {cardLimit ? <FieldError>{cardLimit}</FieldError> : null}
        {working.saved && working.rows.some((row) => row.id !== null) && filled(card.slots).length > 0 ? <ExistingValue
          option={{ id: card.id, name: card.name.trim(), saved: false, marked: false, valueForExistingVariants: card.existing ?? filled(card.slots)[0].id, values: filled(card.slots).map((slot) => ({ id: slot.id, name: slot.text.trim(), saved: false, marked: false })) }}
          count={working.rows.filter((row) => row.id !== null).length} onChange={(valueId) => setCard({ ...card, existing: valueId })} /> : null}
        <View style={styles.actions}>
          <Button variant="ghost" onPress={() => {
            const close = () => { photos.dropWorkingValues(card.slots.map((slot) => slot.id)); setEditing(null); setCard(blankOption()); };
            if (card.slots.some((slot) => hasPhotos(slot.id))) confirmDiscard(close); else close();
          }}>{t("deleteOption")}</Button>
          <Button onPress={() => { commitCard(); }} disabled={hasIssues(cardIssues) || !!cardLimit}>{t("confirmOption")}</Button>
        </View>
      </View> : atMaximum ? <ThemedText type="small" themeColor="textSecondary" style={styles.center}>{t("maxOptionsReached")}</ThemedText>
        : <Button variant="secondary" onPress={() => { setEditing("new"); setCard(blankOption()); }}>{t("addAnotherOption")}</Button>}
      <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
        {working.saved ? t("optionsFooterSaved", { count: created, total: summary.count, max: productOptionLimits.variants })
          : t("optionsFooterNew", { count: summary.count, max: productOptionLimits.variants })}
      </ThemedText>
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

function moveSlot(slots: readonly Slot[], from: number, to: number): readonly Slot[] {
  const filledSlots = slots.slice(0, -1);
  const rest = filledSlots.filter((_, index) => index !== from);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, filledSlots[from]);
  return [...rest, slots[slots.length - 1]];
}

function ExistingValue({ option, count, onChange }: { option: EditorOption; count: number; onChange: (valueId: string) => void }) {
  const { t } = useTranslation();
  const chosen = option.valueForExistingVariants;
  const others = option.values.filter((value) => value.id !== chosen).map((value) => value.name).join(", ");
  return <View style={styles.existing}>
    <Field>
      <FieldLabel>{t("valueForExisting", { name: option.name, count })}</FieldLabel>
      <OptionSelector options={option.values.map((value) => ({ value: value.id, label: value.name }))} value={chosen} onValueChange={(value) => value && onChange(value)} />
    </Field>
    <ThemedText type="small" themeColor="textSecondary">{t("existingKeepHint", { others })}</ThemedText>
  </View>;
}

function ValueRow({ name, position, total, placeholder, label, error, before, photo, photoLine, isTrailing = false, onChange, onMove, onRemove }: {
  name: string;
  /** 1-based; 0 for the field that adds a value. */
  position: number;
  total: number;
  placeholder?: string;
  /** What a screen reader calls the field; the placeholder when absent. */
  label?: string;
  error?: string | undefined;
  before?: string | undefined;
  /** The photo button of a named value; the field that adds a value has none. */
  photo?: ReactNode;
  /** Why a photo of the value needs attention. */
  photoLine?: string | null;
  isTrailing?: boolean;
  onChange: (text: string) => void;
  onMove?: (to: number) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const adding = position === 0 || isTrailing;
  return <View style={styles.valueRow}>
    <View style={styles.row}>
      {adding || !onMove ? <View style={styles.handleSpace} /> : <ReorderHandle name={name || t("optionValues")} position={position} total={total} onMove={onMove} />}
      {photo}
      <View style={styles.grow}>
        <Input value={name} onChangeText={onChange} placeholder={placeholder} accessibilityLabel={label ?? placeholder ?? (name || t("optionValues"))} />
      </View>
      {adding || !onRemove ? <View style={styles.handleSpace} /> : <Pressable accessibilityRole="button" accessibilityLabel={t("deleteValue", { name })} onPress={onRemove}
        style={({ pressed }) => [styles.handleSpace, styles.center, { backgroundColor: pressed ? theme.accent : "transparent", borderRadius: tokens.sizing.touchTargetMinSize / 2 }]}>
        <SymbolView name={{ ios: "trash", android: "delete" }} size={tokens.sizing.iconAction} tintColor={theme.textSecondary} />
      </Pressable>}
    </View>
    {before ? <ThemedText type="small" themeColor="textSecondary" style={styles.indent}>{before}</ThemedText> : null}
    {error ? <ThemedText type="small" accessibilityRole="alert" style={[styles.indent, { color: theme.error }]}>{error}</ThemedText> : null}
    {photoLine ? <ThemedText type="small" accessibilityRole="alert" style={[styles.indent, { color: theme.error }]}>{photoLine}</ThemedText> : null}
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1 }, safe: { flex: 1 }, scroll: { flex: 1 },
  content: { gap: tokens.spacing["3"], padding: tokens.spacing["4"], paddingBottom: tokens.spacing["8"] },
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, padding: tokens.spacing["4"], gap: tokens.spacing["3"] },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  grow: { flex: 1, minWidth: 0 },
  // Same inset as the value fields, which sit between a reorder handle and a delete button.
  nameField: { paddingHorizontal: tokens.sizing.touchTargetMinSize + tokens.spacing["1"] },
  heading: { fontWeight: 600 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
  chip: { borderRadius: tokens.radius.control, paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["1"] },
  struck: { textDecorationLine: "line-through" },
  marked: { gap: tokens.spacing["1"], paddingLeft: tokens.sizing.touchTargetMinSize },
  valueRow: { gap: tokens.spacing["1"] },
  handleSpace: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize },
  indent: { paddingLeft: tokens.sizing.touchTargetMinSize },
  center: { alignItems: "center", justifyContent: "center", textAlign: "center" },
  actions: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: tokens.spacing["3"] },
  existing: { gap: tokens.spacing["2"] },
});
