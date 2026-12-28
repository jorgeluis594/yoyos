import { render } from "@testing-library/react-native";
import { Text } from "react-native";
import { isAnotherSheetOpen, Modal } from "@mobile/components/ui/modal";

const sheets = (first: boolean, second: boolean) => <>
  <Modal visible={first}><Text>uno</Text></Modal>
  <Modal visible={second}><Text>dos</Text></Modal>
</>;

test("says whether any sheet is open, until the last one closes or leaves the screen", () => {
  const view = render(sheets(false, false));
  expect(isAnotherSheetOpen()).toBe(false);
  view.rerender(sheets(true, true));
  view.rerender(sheets(false, true));
  expect(isAnotherSheetOpen()).toBe(true);
  view.unmount();
  expect(isAnotherSheetOpen()).toBe(false);
});
