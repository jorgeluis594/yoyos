import { act, renderHook } from "@testing-library/react-native";
import { err, ok } from "@shared/functional";
import type { ProductCategory } from "../domain/product";
import { useCategorySource } from "./use-category-source";

let mockOnline = true;
jest.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: mockOnline, isInternetReachable: mockOnline }) }));

const category = (n: number, name: string) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name }) as ProductCategory;
const polos = category(1, "Polos");
const gorras = category(2, "Gorras");
const failure = () => err({ code: "NETWORK_ERROR" as const, message: "offline" });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; };

beforeEach(() => { mockOnline = true; });

test("loads the list once per form and not again when the sheet reopens", async () => {
  const load = jest.fn().mockResolvedValue(ok([polos]));
  const { result } = renderHook(() => useCategorySource(load));
  expect(result.current).toMatchObject({ status: "idle", categories: [] });
  await act(async () => { result.current.load(); });
  expect(result.current).toMatchObject({ status: "ready", categories: [polos] });
  await act(async () => { result.current.load(); });
  expect(load).toHaveBeenCalledTimes(1);
});

test("typing never sends a request", async () => {
  const load = jest.fn().mockResolvedValue(ok([polos]));
  const { result, rerender } = renderHook(() => useCategorySource(load));
  await act(async () => { result.current.load(); });
  rerender({});
  rerender({});
  expect(load).toHaveBeenCalledTimes(1);
});

test("offline goes to the error state without a request", async () => {
  mockOnline = false;
  const load = jest.fn().mockResolvedValue(ok([polos]));
  const { result } = renderHook(() => useCategorySource(load));
  await act(async () => { result.current.load(); });
  expect(result.current).toMatchObject({ status: "error", categories: [] });
  expect(load).not.toHaveBeenCalled();
  mockOnline = true;
  await act(async () => { result.current.reload(); });
  expect(result.current).toMatchObject({ status: "ready", categories: [polos] });
});

test("a failed load shows the error and Reintentar loads again", async () => {
  const load = jest.fn().mockResolvedValueOnce(failure()).mockResolvedValueOnce(ok([polos]));
  const { result } = renderHook(() => useCategorySource(load));
  await act(async () => { result.current.load(); });
  expect(result.current.status).toBe("error");
  await act(async () => { result.current.reload(); });
  expect(result.current).toMatchObject({ status: "ready", categories: [polos] });
});

test("a late answer from an earlier load is ignored and never changes the chips", async () => {
  const first = deferred<ReturnType<typeof ok<ProductCategory[]>>>();
  const load = jest.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(ok([polos, gorras]));
  const { result } = renderHook(() => useCategorySource(load));
  await act(async () => { result.current.load(); });
  expect(result.current.status).toBe("loading");
  await act(async () => { result.current.reload(); });
  expect(result.current).toMatchObject({ status: "ready", categories: [polos, gorras] });
  await act(async () => { first.resolve(ok([category(3, "Viejas")])); });
  expect(result.current.categories).toEqual([polos, gorras]);
});

test("reloads after a successful save so a created category appears", async () => {
  const load = jest.fn().mockResolvedValueOnce(ok([polos])).mockResolvedValueOnce(ok([polos, gorras]));
  const { result } = renderHook(() => useCategorySource(load));
  await act(async () => { result.current.load(); });
  await act(async () => { result.current.reload(); });
  expect(result.current.categories).toEqual([polos, gorras]);
  expect(load).toHaveBeenCalledTimes(2);
});

test("a reload before the sheet ever opened loads nothing", async () => {
  const load = jest.fn().mockResolvedValue(ok([polos]));
  const { result } = renderHook(() => useCategorySource(load));
  await act(async () => { result.current.reload(); });
  expect(load).not.toHaveBeenCalled();
  expect(result.current.status).toBe("idle");
});
