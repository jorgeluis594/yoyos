import type { ReactNode } from "react";
import { Pressable, Text } from "react-native";

type MenuViewProps = Readonly<{
  actions: readonly Readonly<{ id: string; title: string }>[];
  onPressAction: (event: { nativeEvent: { event: string } }) => void;
  children: ReactNode;
}>;

/** The native menu, always open: its trigger and one button per action. Use it with `jest.mock("@expo/ui/community/menu", …)`. */
export function MenuView({ actions, onPressAction, children }: MenuViewProps) {
  return <>{children}{actions.map(action => <Pressable key={action.id} accessibilityRole="button" accessibilityLabel={action.title}
    onPress={() => onPressAction({ nativeEvent: { event: action.id } })}><Text>{action.title}</Text></Pressable>)}</>;
}
