import { fireEvent, render, screen } from "@testing-library/react-native";
import "@mobile/i18n";
import { loadPhotoField, markForRemoval } from "@shared/product-photos";
import type { EditorRow } from "@shared/product-variants";
import { photoChoices, type PhotoChoice } from "@shared/variant-photos";
import { VariantPhotoSheet } from "./variant-photo-sheet";

jest.mock("expo-image", () => ({ Image: "Image" }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

const saved = [1, 2, 3].map((n) => ({ id: `photo-${n}`, url: `https://cdn.example/${n}.jpg` }));
const choicesOf = (...marked: string[]): readonly PhotoChoice[] => {
  const field = marked.reduce((current, key) => markForRemoval(current, key), loadPhotoField(saved));
  return photoChoices(field);
};
const row = (photoId: string | null) => ({ ref: "r", photoId }) as EditorRow;
const renderSheet = (props: Partial<Parameters<typeof VariantPhotoSheet>[0]> = {}) => {
  const onApply = jest.fn();
  const onClose = jest.fn();
  render(<VariantPhotoSheet rows={[row(null)]} subtitle={{ kind: "one", name: "L / Azul" }} chipNames="" choices={choicesOf()} hasPhotos onApply={onApply} onClose={onClose} {...props} />);
  return { onApply, onClose };
};

test("reads Para L / Azul with a single selected variant and hides the bulk line", () => {
  renderSheet();
  expect(screen.getByText("Para L / Azul")).toBeTruthy();
  expect(screen.queryByText(/Aplicar a las/)).toBeNull();
});

test("reads Para 3 variantes with the bulk line and chips", () => {
  renderSheet({ rows: [row(null), row(null), row(null)], subtitle: { kind: "many", count: 3 }, chipNames: "color Rojo" });
  expect(screen.getByText("Para 3 variantes")).toBeTruthy();
  expect(screen.getByText("Aplicar a las 3 seleccionadas (color Rojo).")).toBeTruthy();
});

test("offers Sin foto with Se muestra la principal del producto", () => {
  const { onApply } = renderSheet({ rows: [row("photo-2")] });
  expect(screen.getByText("Se muestra la principal del producto.")).toBeTruthy();
  fireEvent.press(screen.getByRole("radio", { name: "Sin foto" }));
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(onApply).toHaveBeenCalledWith(null);
});

test("preselects the shared photo and applies the chosen one", () => {
  const { onApply } = renderSheet({ rows: [row("photo-2"), row("photo-2")] });
  expect(screen.getByRole("radio", { name: "Foto 2 de 3" }).props.accessibilityState.checked).toBe(true);
  fireEvent.press(screen.getByRole("radio", { name: "Foto 3 de 3" }));
  fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));
  expect(onApply).toHaveBeenCalledWith("photo-3");
});

test("different choices or a marked shared photo preselect nothing and keep Aplicar disabled", () => {
  renderSheet({ rows: [row("photo-1"), row("photo-2")] });
  expect(screen.getByRole("button", { name: "Aplicar" }).props.accessibilityState.disabled).toBe(true);
});

test("a marked photo is not offered and the others keep their number", () => {
  renderSheet({ choices: choicesOf("photo-1") });
  expect(screen.queryByRole("radio", { name: /Foto 1 de 3/ })).toBeNull();
  expect(screen.getByRole("radio", { name: "Foto 2 de 3, principal" })).toBeTruthy();
});

test("explains there are no photos to choose", () => {
  const { onClose } = renderSheet({ choices: [], hasPhotos: false });
  expect(screen.getByText("Este producto no tiene fotos para elegir. Agrégalas en «Fotos».")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Aplicar" })).toBeNull();
  fireEvent.press(screen.getAllByRole("button", { name: "Cerrar" }).at(-1)!);
  expect(onClose).toHaveBeenCalled();
});

test("explains the photos are still uploading or marked", () => {
  renderSheet({ choices: [], hasPhotos: true });
  expect(screen.getByText("Espera a que terminen de subir las fotos o agrega otras en «Fotos».")).toBeTruthy();
});

test("Cancelar closes without applying", () => {
  const { onApply, onClose } = renderSheet();
  fireEvent.press(screen.getByRole("button", { name: "Cancelar" }));
  expect(onClose).toHaveBeenCalled();
  expect(onApply).not.toHaveBeenCalled();
});
