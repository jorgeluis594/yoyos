import { render } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { ChipGroup } from "@mobile/components/ui/chip-group";

const mockFontScale = { value: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => ({ width: 360, height: 780, scale: 2, fontScale: mockFontScale.value }) }));
const atFontScale = (fontScale: number) => { mockFontScale.value = fontScale; };

/** The basis of each tile, which decides how many share a row. */
const bases = (labels: readonly string[], descriptions: readonly (string | undefined)[] = []) => {
  const screen = render(<ChipGroup variant="tiles" accessibilityLabel="Talla" value={null} onValueChange={jest.fn()}
    options={labels.map((label, index) => ({ value: label, label, description: descriptions[index] }))} />);
  return screen.getAllByRole("radio").map((radio) => StyleSheet.flatten(typeof radio.props.style === "function" ? radio.props.style({ pressed: false }) : radio.props.style).flexBasis as number);
};
/** The width of the action on a screen 360 wide, and the gap between tiles. */
const row = 328, gap = 8;
const fourInARow = (row - gap * 3) / 4;
const sizes = ["S", "M", "L", "XL"];
const under = (description: string) => sizes.map(() => description);

test.each(["12 en stock", "No disponible", "12 em estoque"])("four sizes fit side by side with %s under them", (description) => {
  atFontScale(1);
  expect(bases(sizes, under(description))[0]).toBeLessThanOrEqual(fourInARow);
});

test("four colors with one not sold fit side by side", () => {
  atFontScale(1);
  expect(bases(["Negro", "Blanco", "Azul", "Rojo"], ["No disponible"])[0]).toBeLessThanOrEqual(fourInARow);
});

test("every tile is as wide as the longest word under a label needs", () => {
  atFontScale(1);
  const widths = bases(sizes, ["12 em estoque", "Indisponível"]);
  expect(new Set(widths).size).toBe(1);
  // «Indisponível» measures 69 in the app's font.
  expect(widths[0]).toBeGreaterThanOrEqual(69 + 12);
});

test("capitals take more room than small letters", () => {
  atFontScale(1);
  const widths = bases(["NEGRO", "BLANCO", "MARRON", "AZUL"]);
  expect(new Set(widths).size).toBe(1);
  // «MARRON» measures 70.4.
  expect(widths[0]).toBeGreaterThanOrEqual(70.4 + 12);
  // «MAMÓN» measures 64.2: an M is wider than other capitals.
  expect(bases(["MAMÓN"])[0]).toBeGreaterThanOrEqual(64.2 + 12);
});

test("every tile is as wide as the longest word needs", () => {
  atFontScale(1);
  const widths = bases(["Anaranjado", "Azul"]);
  expect(new Set(widths).size).toBe(1);
  // «Anaranjado» measures 86 in the app's font, inside 4 of padding and 2 of border per side.
  expect(widths[0]).toBeGreaterThanOrEqual(86 + 12);
});

test("the basis grows with the font", () => {
  atFontScale(1);
  const [normal] = bases(["Anaranjado"]);
  atFontScale(2);
  expect(bases(["Anaranjado"])[0]).toBe(normal! * 2);
});
