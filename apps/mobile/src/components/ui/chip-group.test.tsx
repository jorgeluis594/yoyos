import { render } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { ChipGroup } from "@mobile/components/ui/chip-group";

const mockFontScale = { value: 1 };
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => ({ width: 360, height: 780, scale: 2, fontScale: mockFontScale.value }) }));
const atFontScale = (fontScale: number) => { mockFontScale.value = fontScale; };

/** The basis of each tile, which decides how many share a row. */
const bases = (labels: readonly string[], description?: string) => {
  const screen = render(<ChipGroup variant="tiles" accessibilityLabel="Talla" value={null} onValueChange={jest.fn()}
    options={labels.map((label) => ({ value: label, label, description }))} />);
  return screen.getAllByRole("radio").map((radio) => StyleSheet.flatten(typeof radio.props.style === "function" ? radio.props.style({ pressed: false }) : radio.props.style).flexBasis as number);
};
/** The width of the action on a screen 360 wide, and the gap between tiles. */
const row = 328, gap = 8;

test.each(["12 en stock", "Não disponível"])("four sizes fit side by side with %s under them", (description) => {
  atFontScale(1);
  const [basis] = bases(["S", "M", "L", "XL"], description);
  expect(basis! * 4 + gap * 3).toBeLessThanOrEqual(row);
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
