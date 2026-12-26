import { useState } from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { initialValues, type ChosenValues, type PickerProduct } from "@mobile/features/orders/domain/variant-choice";
import { VariantChoice } from "@mobile/features/orders/presentation/variant-choice";
import "@mobile/i18n";

const variant = (id: string, Color: string, Talla: string, stock: number) => ({ id, attributes: { Color, Talla, Tela: "Algodón" }, sku: null, price: 30, stock, volumePrices: [] });
const polo: PickerProduct = { id: "polo", name: "Polo básico", currency: "PEN", photoUrl: null,
  variants: [variant("azul-s", "Azul", "S", 4), variant("azul-m", "Azul", "M", 0), variant("rojo-s", "Rojo", "S", 2)] };

function Choice({ said }: Readonly<{ said?: ChosenValues }>) {
  const [choice, setChoice] = useState({ values: initialValues(polo, said), quantity: "1" });
  return <VariantChoice product={polo} {...choice} onChange={setChoice} unavailable={new Set()} blocked={false} saving={false}
    format={(value) => `S/ ${value.amount}`} onAdd={jest.fn()} />;
}
const marked = (screen: ReturnType<typeof render>) => screen.getAllByRole("radio").filter((radio) => radio.props.accessibilityState.checked)
  .map((radio) => radio.props.accessibilityLabel);

test("marks what the buyer said and an attribute with one value, and nothing else", () => {
  expect(marked(render(<Choice said={{ color: "azul" }} />))).toEqual(["Azul", "Algodón"]);
  expect(marked(render(<Choice />))).toEqual(["Algodón"]);
});

test("shows stock only for the last attribute and disables combinations that are not sold", () => {
  const polera = { ...polo, variants: polo.variants.map(({ attributes: { Color, Talla }, ...rest }) => ({ ...rest, attributes: { Color: Color!, Talla: Talla! } })) };
  function Two() {
    const [choice, setChoice] = useState({ values: {} as ChosenValues, quantity: "1" });
    return <VariantChoice product={polera} {...choice} onChange={setChoice} unavailable={new Set()} blocked={false} saving={false}
      format={(value) => `S/ ${value.amount}`} onAdd={jest.fn()} />;
  }
  const screen = render(<Two />);
  expect(screen.queryByText(/en stock|Sin stock/)).toBeNull();
  expect(screen.getByRole("button", { name: "Agregar" }).props.accessibilityState.disabled).toBe(true);

  fireEvent.press(screen.getByRole("radio", { name: "Rojo" }));
  expect(screen.getByRole("radio", { name: "S, 2 en stock" })).toBeTruthy();
  const missing = screen.getByRole("radio", { name: "M, No disponible" });
  expect(missing.props.accessibilityState.disabled).toBe(true);

  fireEvent.press(screen.getByRole("radio", { name: "Azul" }));
  expect(screen.getByRole("radio", { name: "M, Sin stock" }).props.accessibilityState.disabled).toBe(false);
  fireEvent.press(screen.getByRole("radio", { name: "S, 4 en stock" }));
  expect(screen.getByRole("button", { name: "Agregar · S/ 30" }).props.accessibilityState.disabled).toBe(false);
});

test("an empty quantity counts as the 1 it shows", () => {
  const screen = render(<Choice said={{ color: "Azul", talla: "S" }} />);
  fireEvent.changeText(screen.getByLabelText("Cantidad de Polo básico"), "");
  expect(screen.getByRole("button", { name: "Agregar · S/ 30" }).props.accessibilityState.disabled).toBe(false);
});

test("a save in course is told in words on the button", () => {
  const screen = render(<VariantChoice product={polo} values={initialValues(polo, { color: "Azul", talla: "S" })} quantity="1" onChange={jest.fn()} unavailable={new Set()} blocked={false} saving
    format={(value) => `S/ ${value.amount}`} onAdd={jest.fn()} />);
  expect(screen.getByRole("button", { name: "Agregando…" }).props.accessibilityState).toMatchObject({ disabled: true, busy: true });
});
