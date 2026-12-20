import "@mobile/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { QuantityStepper } from "@/components/ui/quantity-stepper";

function Harness({ initial = "", signed = true }: { initial?: string; signed?: boolean }) {
  const [value, setValue] = useState(initial);
  return <QuantityStepper value={value} onChange={setValue} disabled={false} signed={signed} min={-100} max={100}
    accessibilityLabel="Cantidad" decreaseLabel="Restar 1" increaseLabel="Sumar 1" />;
}

test("tapping minus twice on an empty signed field reads −2", async () => {
  await render(<Harness />);
  await fireEvent.press(screen.getByRole("button", { name: "Restar 1" }));
  await fireEvent.press(screen.getByRole("button", { name: "Restar 1" }));
  expect(screen.getByLabelText("Cantidad").props.value).toBe("−2");
});

test("a signed field shows a plus sign on additions and accepts a typed minus", async () => {
  await render(<Harness />);
  await fireEvent.changeText(screen.getByLabelText("Cantidad"), "12");
  expect(screen.getByLabelText("Cantidad").props.value).toBe("+12");
  await fireEvent.changeText(screen.getByLabelText("Cantidad"), "−2");
  expect(screen.getByLabelText("Cantidad").props.value).toBe("−2");
  await fireEvent.changeText(screen.getByLabelText("Cantidad"), "-");
  expect(screen.getByLabelText("Cantidad").props.value).toBe("−");
});

test("an unsigned field keeps showing the plain value", async () => {
  await render(<Harness initial="5" signed={false} />);
  expect(screen.getByLabelText("Cantidad").props.value).toBe("5");
});
