import { act, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { Text } from "react-native";
import { createNoticeStore, NoticeStoreContext, PrintNoticeSlot, PrintNoticeStack } from "./print-notice-stack";

jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));

test("a card placed by another feature is stacked with the product notice, and leaves with its owner", () => {
  const store = createNoticeStore();
  let update!: (value: string | null) => void;
  function Owner() {
    const [text, setText] = useState<string | null>("5 de 12");
    update = setText;
    return text ? <PrintNoticeSlot><Text>{text}</Text></PrintNoticeSlot> : null;
  }
  render(<NoticeStoreContext.Provider value={store}><Owner /><PrintNoticeStack store={store}><Text>producto</Text></PrintNoticeStack></NoticeStoreContext.Provider>);
  expect(screen.getByText("5 de 12")).toBeTruthy();
  expect(screen.getByText("producto")).toBeTruthy();
  act(() => update("6 de 12"));
  expect(screen.getByText("6 de 12")).toBeTruthy();
  act(() => update(null));
  expect(screen.queryByText("6 de 12")).toBeNull();
  expect(screen.getByText("producto")).toBeTruthy();
});
