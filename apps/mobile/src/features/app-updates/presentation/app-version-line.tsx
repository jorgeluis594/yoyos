import { StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import type { AppVersion } from "../domain/app-version";

export function AppVersionLine({ version }: Readonly<{ version: AppVersion | null }>) {
  const { t, i18n } = useTranslation();
  if (!version) return null;
  const text = version.kind === "installed"
    ? t("appVersion", { version: version.version })
    : t("appVersionUpdated", {
      version: version.version,
      date: new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "short" }).format(version.publishedAt),
    });
  return <ThemedText type="small" themeColor="textSecondary" style={styles.line}>{text}</ThemedText>;
}

const styles = StyleSheet.create({ line: { paddingHorizontal: 16, paddingTop: 24, textAlign: "center" } });
