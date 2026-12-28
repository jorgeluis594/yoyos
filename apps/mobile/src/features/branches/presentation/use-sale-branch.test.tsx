import { act, renderHook, waitFor } from "@testing-library/react-native";
import { gamarra, remembered, resetPlaces, setPlaces, surco } from "@mobile/features/branches/testing/places-mock";
import { useSaleBranch } from "./use-sale-branch";

jest.mock("@mobile/composition/branches", () => jest.requireActual("@mobile/features/branches/testing/places-mock").branchesComposition);
jest.mock("@mobile/features/branches/presentation/use-workplaces", () => jest.requireActual("@mobile/features/branches/testing/places-mock"));
jest.mock("@mobile/features/users/ui-composition", () => ({ useCan: () => false }));

beforeEach(() => { resetPlaces(); setPlaces([gamarra, surco]); });

test("Nueva venta starts in the branch answered while printing", async () => {
  remembered.set("company:seller", gamarra.id);
  const { result } = renderHook(() => useSaleBranch(false));
  await waitFor(() => expect(result.current.branch?.id).toBe(gamarra.id));
  // Answered outside this hook, as the print question does.
  remembered.set("company:seller", surco.id);
  expect(result.current.branch?.id).toBe(gamarra.id);
  act(() => result.current.reset());
  await waitFor(() => expect(result.current.branch?.id).toBe(surco.id));
});
