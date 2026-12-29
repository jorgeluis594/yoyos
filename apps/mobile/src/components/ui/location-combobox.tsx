import { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";
import { matchesPlaceName } from "@shared/place-name";

import { interStyle } from "@mobile/constants/typography";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../docs/design-tokens.json";
import { ThemedText } from "@mobile/components/themed-text";
import { useFieldContext } from "./field";
import { Input } from "./input";

export type LocationOption = Readonly<{ code: string; name: string }>;

/** Search and choose in the same control, inside a `Field`: a combobox over named places (codes travel only in `onChange`). */
export function LocationCombobox({ options, value, onChange, emptyText, testID }: Readonly<{
  options: readonly LocationOption[]; value: string | null; onChange: (code: string | null) => void; emptyText: string; testID?: string;
}>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const disabled = useFieldContext()?.disabled ?? false;
  const input = useRef<TextInput>(null);
  const [open, setOpen] = useState(false);
  // What is being typed; null shows the chosen name and lists every option.
  const [typed, setTyped] = useState<string | null>(null);
  const selected = options.find(option => option.code === value);
  const expanded = open && !disabled;
  const results = typed ? options.filter(option => matchesPlaceName(option.name, typed)) : options;

  const show = () => { if (!disabled) setOpen(true); };
  const close = () => { setOpen(false); setTyped(null); };
  const choose = (code: string) => { close(); input.current?.blur(); onChange(code); };
  const type = (text: string) => {
    setOpen(true);
    setTyped(text);
    if (!text && value) onChange(null);
  };

  return <View style={styles.combobox}>
    <Input ref={input} testID={testID} value={(disabled ? null : typed) ?? selected?.name ?? ""} placeholder={t("selectOption")}
      accessibilityRole="combobox" aria-expanded={expanded} autoCorrect={false} selectTextOnFocus
      // The press reopens a list whose input kept the focus after the keyboard was hidden.
      onFocus={show} onPressIn={show} onBlur={close} onChangeText={type} />
    {!expanded ? null : results.length === 0 ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{emptyText}</ThemedText>
      : <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={[styles.list, { backgroundColor: theme.backgroundElement, borderColor: theme.input }]}>
        {results.map(option => <Pressable key={option.code} accessibilityRole="menuitem" accessibilityState={{ selected: option.code === value }}
          onPress={() => choose(option.code)} style={[styles.option, option.code === value && { backgroundColor: theme.secondary }]}>
          <Text style={[styles.name, { color: theme.text }]}>{option.name}</Text>
        </Pressable>)}
      </ScrollView>}
  </View>;
}

const styles = StyleSheet.create({
  combobox: { gap: tokens.layout.labelGap },
  list: { maxHeight: tokens.sizing.touchTargetMinSize * 5, borderRadius: tokens.radius.control, borderWidth: tokens.sizing.borderWidth },
  option: { minHeight: tokens.sizing.touchTargetMinSize, justifyContent: "center", paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["2"] },
  name: { ...interStyle(), fontSize: tokens.typography.roles.body.size, lineHeight: tokens.typography.roles.body.lineHeight },
});
