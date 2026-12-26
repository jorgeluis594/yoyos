import { StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import type { AppVersion } from "../domain/app-version";

/** Enough to tell two updates of the same APK apart. */
export function AppVersionLine({ version }: Readonly<{ version: AppVersion | null }>) {
  const { t, i18n } = useTranslation();
  if (!version) return null;
  const text = version.kind === "installed"
    ? t("appVersion", { build: version.build })
    : t("appVersionUpdated", {
      build: version.build,
      update: version.updateId.slice(0, 8),
      date: new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(version.publishedAt),
    });
  return <ThemedText type="small" themeColor="textSecondary" style={styles.line}>{text}</ThemedText>;
}

const styles = StyleSheet.create({ line: { paddingHorizontal: 16, paddingTop: 24, textAlign: "center" } });
