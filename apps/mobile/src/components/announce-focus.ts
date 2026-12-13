import { AccessibilityInfo, findNodeHandle, Platform } from "react-native";

/** Moves the screen reader, not the keyboard, to a node. findNodeHandle throws on react-native-web. */
export function announceFocus(node: unknown) {
  if (Platform.OS === "web") return;
  const handle = node ? findNodeHandle(node as never) : null;
  if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
}
