import { act, render, screen } from "@testing-library/react-native";
import i18n from "@mobile/i18n";
import { AppVersionLine } from "./app-version-line";

const updated = (updateId: string, publishedAt: string) => ({ kind: "updated" as const, build: "11", updateId, publishedAt: new Date(publishedAt) });

afterEach(async () => { await i18n.changeLanguage("es"); });

test("shows only the build number for the version that came in the APK", async () => {
  await act(async () => { await i18n.changeLanguage("es"); });
  render(<AppVersionLine version={{ kind: "installed", build: "11" }} />);
  expect(screen.getByText("Versión 11")).toBeTruthy();
});

test("shows different texts for two updates of the same APK", async () => {
  await act(async () => { await i18n.changeLanguage("es"); });
  const view = render(<AppVersionLine version={updated("a1b2c3d4-0000-4000-8000-000000000000", "2026-12-25T19:32:00Z")} />);
  expect(screen.getByText("Versión 11 · a1b2c3d4 · 25 dic, 14:32")).toBeTruthy();
  view.rerender(<AppVersionLine version={updated("e5f6a7b8-0000-4000-8000-000000000000", "2026-12-26T19:32:00Z")} />);
  expect(screen.getByText("Versión 11 · e5f6a7b8 · 26 dic, 14:32")).toBeTruthy();
  await act(async () => { await i18n.changeLanguage("pt-BR"); });
  view.rerender(<AppVersionLine version={updated("e5f6a7b8-0000-4000-8000-000000000000", "2026-12-26T19:32:00Z")} />);
  expect(screen.getByText(/^Versão 11 · e5f6a7b8 · /)).toBeTruthy();
});
