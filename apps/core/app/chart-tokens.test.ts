import { expect, test } from "vitest";
import { designTokens } from "@core/app/design-theme";

const channel = (hex: string, index: number) => {
  const value = Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
function contrast(first: string, second: string) {
  const [high, low] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const series = ["chart-views", "chart-publications", "chart-chats", "chart-sales"] as const;

test.each(["light", "dark"] as const)("each chart series colour reaches 3:1 against the %s background", (mode) => {
  const colors: Record<string, string> = designTokens.colors[mode];
  for (const token of series) {
    expect(colors[token], token).toBeDefined();
    expect(contrast(colors[token]!, colors.background!), `${mode} ${token}`).toBeGreaterThanOrEqual(3);
  }
});
