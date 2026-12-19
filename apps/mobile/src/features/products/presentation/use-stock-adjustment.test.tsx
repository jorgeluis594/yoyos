import { act, renderHook } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { ToastProvider } from "@mobile/components/ui/toast";
import i18n from "@mobile/i18n";
import type { AdjustmentOutcome } from "../application/stock-operations";
import { useStockAdjustment } from "./use-stock-adjustment";

const mockRecord = jest.fn();
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-0000000000a1" }));
jest.mock("react-native-safe-area-context", () => ({ SafeAreaView: jest.requireActual("react-native").View }));
jest.mock("@mobile/features/products/composition", () => ({ stock: { recordStockAdjustment: (...args: unknown[]) => mockRecord(...args) } }));

const variantId = "00000000-0000-4000-8000-000000000002";
const wrapper = ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider>;
const deferred = () => { let resolve!: (outcome: AdjustmentOutcome) => void; const promise = new Promise<AdjustmentOutcome>((done) => { resolve = done; }); return { promise, resolve }; };

beforeEach(async () => { jest.clearAllMocks(); await i18n.changeLanguage("es"); });

test("a late response of an earlier attempt does not change the screen", async () => {
  const first = deferred();
  const second = deferred();
  mockRecord.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const onFinished = jest.fn();
  const { result } = await renderHook(() => useStockAdjustment({ onFinished }), { wrapper });
  await act(async () => { result.current.add({ variantId, productId: "p", productName: "Polo", optionValues: ["M"], stock: 20, status: "active", hidden: false }); });
  await act(async () => { result.current.setQuantity(variantId, "5"); });
  const submit = result.current.submit;
  await act(async () => { void submit(); });
  await act(async () => { void submit(); });
  await act(async () => { second.resolve({ status: "saved", variants: 1 }); });
  expect(onFinished).toHaveBeenCalledTimes(1);
  await act(async () => { first.resolve({ status: "in_doubt" }); });
  expect(result.current.phase).not.toBe("in_doubt");
  expect(onFinished).toHaveBeenCalledTimes(1);
});

test("a retry of an in-doubt adjustment that is not sent keeps the form locked and resends the same body", async () => {
  mockRecord.mockResolvedValueOnce({ status: "in_doubt" }).mockResolvedValueOnce({ status: "not_sent" }).mockResolvedValueOnce({ status: "in_doubt" });
  const { result } = await renderHook(() => useStockAdjustment({ onFinished: jest.fn() }), { wrapper });
  await act(async () => { result.current.add({ variantId, productId: "p", productName: "Polo", optionValues: ["M"], stock: 20, status: "active", hidden: false }); });
  await act(async () => { result.current.setQuantity(variantId, "5"); });
  await act(async () => { await result.current.submit(); });
  expect(result.current.phase).toBe("in_doubt");
  await act(async () => { await result.current.submit(); });
  expect(result.current.phase).toBe("in_doubt");
  expect(result.current.locked).toBe(true);
  await act(async () => { result.current.setQuantity(variantId, "8"); });
  expect(result.current.rows[0]?.quantity).toBe("5");
  await act(async () => { await result.current.submit(); });
  expect(mockRecord.mock.calls[2][0]).toEqual(mockRecord.mock.calls[0][0]);
  expect(mockRecord.mock.calls[2][0].lines[0].quantity).toBe(5);
});
