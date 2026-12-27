import { StyleSheet } from "react-native";
import tokens from "../../../../../../docs/design-tokens.json";

const styles = StyleSheet.create({
  screen: { padding: 24, paddingTop: 64, gap: 16 },
  embedded: { padding: tokens.spacing["4"], gap: tokens.spacing["4"] },
});

/** Spacing of the chooser screens: their own when they fill a screen, the sheet's when embedded in one. */
export const chooserContentStyle = (embedded: boolean) => (embedded ? styles.embedded : styles.screen);
