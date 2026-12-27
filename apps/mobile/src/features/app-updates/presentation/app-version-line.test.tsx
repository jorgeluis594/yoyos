import { act, render, screen } from "@testing-library/react-native";
import i18n from "@mobile/i18n";
import { AppVersionLine } from "./app-version-line";

const updated = { kind: "updated" as const, version: "1.1", publishedAt: new Date("2026-12-26T19:32:00Z") };

beforeEach(async () => { await act(async () => { await i18n.changeLanguage("es"); }); });
afterAll(async () => { await i18n.changeLanguage("es"); });

test("shows only the number for the version that came in the APK", () => {
  render(<AppVersionLine version={{ kind: "installed", version: "1.1" }} />);
  expect(screen.getByText("Versión 1.1")).toBeTruthy();
});

test("adds the date of the update the app is running", async () => {
  const view = render(<AppVersionLine version={updated} />);
  expect(screen.getByText("Versión 1.1 · actualizada el 26 dic")).toBeTruthy();
  await act(async () => { await i18n.changeLanguage("pt-BR"); });
  view.rerender(<AppVersionLine version={updated} />);
  expect(screen.getByText(/^Versão 1\.1 · atualizada em 26 de dez/)).toBeTruthy();
});
