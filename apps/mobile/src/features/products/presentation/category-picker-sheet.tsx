import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { categoryLimits, searchCategories, type CategoryChip, type CategoryOption } from "@shared/product-categories";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import type { CategorySource } from "./use-category-source";
import tokens from "../../../../../../docs/design-tokens.json";

type Props = Readonly<{
  visible: boolean;
  chips: readonly CategoryChip[];
  source: CategorySource;
  onChoose: (chip: CategoryChip) => void;
  onClose: () => void;
}>;

const chipOf = (option: CategoryOption): CategoryChip => option.kind === "existing" ? { id: option.id, name: option.name } : { id: null, name: option.name };

/** Bottom sheet to add a category: the same search rules as the web card (shared/product-categories), over the list the form loaded once. Closing drops what was typed. */
export function CategoryPickerSheet(props: Props) {
  return props.visible ? <CategorySheet {...props} /> : null;
}

function CategorySheet({ visible, chips, source, onChoose, onClose }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [text, setText] = useState("");
  const { status, load } = source;
  useEffect(() => { if (visible) load(); }, [visible, load]);

  // After a failed load the list is empty but a typed name can still be created: the save resolves it by name.
  const search = status === "ready" || status === "error" ? searchCategories(text, chips, source.categories) : null;
  const options: readonly CategoryOption[] = search?.kind === "options" || search?.kind === "browse" ? search.options : [];
  // The first option is highlighted once something is typed; with nothing typed no option is, so return does nothing.
  const highlighted = text.trim() === "" ? undefined : options[0];
  const choose = (option: CategoryOption | undefined) => { if (option) onChoose(chipOf(option)); };
  const label = (option: CategoryOption) => option.kind === "create" ? t("createCategoryOption", { name: option.name }) : option.name;
  const message = status === "loading" || status === "idle" ? t("loadingCategories")
    : search?.kind === "assigned" ? t("categoryAlreadyAssigned")
    : search?.kind === "invalid" ? t("categoryNameTooLong", { max: categoryLimits.nameLength })
    : search?.kind === "options" && search.limit ? t("categoryCompanyLimit", { max: categoryLimits.perCompany })
    : status === "ready" && search?.kind === "browse" && options.length === 0 && source.categories.length > 0 ? t("allCategoriesAssigned")
    : status === "ready" && source.categories.length === 0 && text.trim() === "" ? t("firstCategory")
    : null;

  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Pressable style={styles.scrim} accessible={false} importantForAccessibility="no" accessibilityElementsHidden onPress={onClose} />
      <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <View style={[styles.grab, { backgroundColor: theme.input }]} />
        <View style={styles.header}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t("addCategory")}</ThemedText>
          <Button variant="ghost" onPress={onClose}>{t("detailClose")}</Button>
        </View>
        <View style={styles.search}>
          <Input autoFocus value={text} onChangeText={setText} onSubmitEditing={() => choose(highlighted)} returnKeyType="done" blurOnSubmit={false}
            accessibilityLabel={t("categorySearchPlaceholder")} placeholder={t("categorySearchPlaceholder")} />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
          {options.map((option) => {
            const selected = option === highlighted;
            return <Pressable key={option.kind === "existing" ? option.id : "create"} accessibilityRole="button" accessibilityLabel={label(option)} accessibilityState={{ selected }}
              onPress={() => choose(option)} style={[styles.row, selected && { backgroundColor: theme.accent }]}>
              <ThemedText>{label(option)}</ThemedText>
            </Pressable>;
          })}
          {message ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite" style={styles.message}>{message}</ThemedText> : null}
          {status === "error" ? <View style={styles.error}>
            <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite" style={styles.errorText}>{t("categoriesLoadError")}</ThemedText>
            <Button variant="secondary" onPress={source.reload}>{t("retry")}</Button>
          </View> : null}
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { height: "85%", borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderTopWidth: tokens.sizing.borderWidth },
  grab: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginTop: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  search: { paddingHorizontal: 16, paddingVertical: 8 },
  list: { paddingHorizontal: 8, paddingBottom: 16 },
  row: { minHeight: tokens.sizing.listRowMobileMinHeight, paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"], justifyContent: "center", borderRadius: tokens.radius.control },
  message: { paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
  error: { alignItems: "flex-start", paddingHorizontal: tokens.spacing["4"], gap: tokens.spacing["2"] },
  errorText: { paddingVertical: tokens.spacing["2"] },
});
