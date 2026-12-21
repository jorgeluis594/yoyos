import type { MenuAction } from '@expo/ui/community/menu';
import { SymbolView, unstable_getMaterialSymbolSourceAsync, type AndroidSymbol, type SFSymbol } from 'expo-symbols';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { useTranslation } from 'react-i18next';

import { NativeMenu } from '@mobile/components/ui/native-menu';
import tokens from '../../../../../docs/design-tokens.json';
import { useTheme } from '@/hooks/use-theme';

export type ActionMenuAction = {
  id: string;
  label: string;
  /** The symbol before the label. */
  icon?: Readonly<{ ios: SFSymbol; android: AndroidSymbol }>;
  destructive?: boolean;
  onSelect: () => void;
};

/** `vertical` is the ⋮ of an app bar; the default ••• belongs to a row. */
export type ActionMenuProps = { actions: ActionMenuAction[]; trigger?: 'horizontal' | 'vertical' };

/** The native Android menu takes images, so each symbol is drawn once; the menu opens without icons until then. */
function useAndroidIcons(actions: readonly ActionMenuAction[]): Readonly<Record<string, ImageSourcePropType>> {
  const [sources, setSources] = useState<Readonly<Record<string, ImageSourcePropType>>>({});
  const names = [...new Set(actions.flatMap(({ icon }) => (icon ? [icon.android] : [])))].join(',');
  useEffect(() => {
    if (Platform.OS !== 'android' || !names) return;
    let active = true;
    void Promise.all((names.split(',') as AndroidSymbol[]).map(async (name) =>
      [name, await unstable_getMaterialSymbolSourceAsync(name, tokens.sizing.iconNavigation, '#000000').catch(() => null)] as const))
      .then((entries) => { if (active) setSources(Object.fromEntries(entries.flatMap(([name, source]) => (source ? [[name, source]] : [])))); });
    return () => { active = false; };
  }, [names]);
  return sources;
}

export function ActionMenu({ actions, trigger = 'horizontal' }: ActionMenuProps) {
  const theme = useTheme();
  const { t } = useTranslation();
  const androidIcons = useAndroidIcons(actions);
  const menuActions: MenuAction[] = actions.map(({ id, label, icon, destructive }) => {
    const image = icon ? (Platform.OS === 'android' ? androidIcons[icon.android] : icon.ios) : undefined;
    return {
      id,
      title: label,
      ...(image ? { image, imageColor: destructive ? theme.destructive : theme.textSecondary } : {}),
      ...(destructive ? { attributes: { destructive: true } } : {}),
    };
  });

  return (
    <NativeMenu
      actions={menuActions}
      onPressAction={({ nativeEvent }) => actions.find(({ id }) => id === nativeEvent.event)?.onSelect()}
    >
      <View accessible accessibilityLabel={t('moreActions')} accessibilityRole="button" style={[styles.trigger, { backgroundColor: 'transparent' }]}>
        {trigger === 'vertical'
          ? <SymbolView name={{ ios: 'ellipsis', android: 'more_vert' }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
          : <Text style={[styles.label, { color: theme.text }]} accessibilityElementsHidden importantForAccessibility="no">•••</Text>}
      </View>
    </NativeMenu>
  );
}

const styles = StyleSheet.create({
  trigger: { minWidth: tokens.sizing.touchTargetMinSize, minHeight: tokens.sizing.touchTargetMinSize, alignItems: 'center', justifyContent: 'center', borderRadius: tokens.radius.avatar },
  label: { fontSize: tokens.sizing.iconAction, lineHeight: tokens.sizing.iconAction, fontWeight: '600' },
});
