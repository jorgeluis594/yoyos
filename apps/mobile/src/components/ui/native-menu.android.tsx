import type { MenuComponentProps } from '@expo/ui/community/menu';
import { DropdownMenu, DropdownMenuItem, Host, Icon, RNHostView, Text } from '@expo/ui/jetpack-compose';
import { useState } from 'react';
import { Pressable } from 'react-native';

import tokens from '../../../../../docs/design-tokens.json';
import { useTheme } from '@mobile/hooks/use-theme';

type NativeMenuProps = Pick<MenuComponentProps, 'actions' | 'onPressAction' | 'children'>;

/** The Material menu of `MenuView`, which has no way to set its colors, on the card color of the theme. */
export function NativeMenu({ actions, onPressAction, children }: NativeMenuProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  const close = () => setExpanded(false);
  return (
    <Host matchContents>
      <DropdownMenu expanded={expanded} onDismissRequest={close} color={theme.backgroundElement}>
        <DropdownMenu.Trigger>
          <RNHostView matchContents>
            <Pressable onPress={() => setExpanded(true)} android_disableSound focusable={false} accessible={false}>{children}</Pressable>
          </RNHostView>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {actions.map(({ id, title, image, imageColor, attributes }) => (
            <DropdownMenuItem
              key={id ?? title}
              elementColors={{ textColor: attributes?.destructive ? theme.destructive : theme.text }}
              onClick={() => { close(); onPressAction?.({ nativeEvent: { event: id ?? title } }); }}
            >
              <DropdownMenuItem.Text><Text>{title}</Text></DropdownMenuItem.Text>
              {image && typeof image !== 'string' ? <DropdownMenuItem.LeadingIcon>
                <Icon source={image} size={tokens.sizing.iconNavigation} tint={imageColor} />
              </DropdownMenuItem.LeadingIcon> : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  );
}
