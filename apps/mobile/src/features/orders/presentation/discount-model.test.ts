import i18n from "@mobile/i18n";
import { manualDetail } from "./discount-model";

const format = () => "S/ 5.00";

test("a discount given by a deleted account says so, also in Portuguese", async () => {
  const manual = { value: { kind: "percent" as const, percent: 10 }, reason: "Cliente frecuente", givenBy: { name: "" } };
  await i18n.changeLanguage("es");
  expect(manualDetail(manual, i18n.t, format, false)).toBe("10 % · Cuenta eliminada · Cliente frecuente");
  await i18n.changeLanguage("pt-BR");
  expect(manualDetail(manual, i18n.t, format, false)).toBe("10% · Conta excluída · Cliente frecuente");
  expect(manualDetail({ value: manual.value, reason: null }, i18n.t, format, false)).toBe("10%");
});
