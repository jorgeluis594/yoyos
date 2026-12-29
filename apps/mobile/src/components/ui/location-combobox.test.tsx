import { useState } from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { LocationCombobox } from "@mobile/components/ui/location-combobox";
import "@mobile/i18n";

const options = [{ code: "1", name: "Áncash" }, { code: "2", name: "Lima" }];

function Harness({ changes }: Readonly<{ changes: (string | null)[] }>) {
  const [value, setValue] = useState<string | null>("2");
  return <Field><FieldLabel>Departamento</FieldLabel>
    <LocationCombobox testID="place" options={options} value={value} emptyText="Sin resultados" onChange={code => { changes.push(code); setValue(code); }} />
  </Field>;
}

test("leaving a field without choosing restores the chosen name", () => {
  const changes: (string | null)[] = [];
  const screen = render(<Harness changes={changes} />);
  const input = screen.getByTestId("place");
  fireEvent(input, "focus");
  fireEvent.changeText(input, "anc");
  expect(screen.getByRole("menuitem", { name: "Áncash" })).toBeTruthy();
  fireEvent(input, "blur");
  expect(screen.getByTestId("place").props.value).toBe("Lima");
  expect(screen.queryByRole("menuitem")).toBeNull();
  expect(changes).toEqual([]);
});

test("a search without matches announces the empty text", () => {
  const screen = render(<Harness changes={[]} />);
  fireEvent(screen.getByTestId("place"), "focus");
  fireEvent.changeText(screen.getByTestId("place"), "zzz");
  expect(screen.getByText("Sin resultados").props.accessibilityLiveRegion).toBe("polite");
  expect(screen.getByRole("combobox", { name: "Departamento" })).toBeTruthy();
});
