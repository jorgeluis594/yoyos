import { describe, expect, test } from "vitest";
import { emptyTakenData, mergeHandover, mergeTakenData, type TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";

const chosen = { optionId: "one", agencyId: "agency", replyId: "list" } as NonNullable<TakenData["chosen"]>;

describe("the agency a buyer touches and writes", () => {
  test("a new touch clears the words written before it, and later words stay", () => {
    const written = { ...emptyTakenData, agencyWords: "puente" };
    expect(mergeTakenData(written, { chosen }).agencyWords).toBeNull();
    expect(mergeTakenData({ ...written, chosen }, { agencyWords: "plaza" })).toMatchObject({ agencyWords: "plaza", chosen });
  });

  test("a handover, which reads old messages again, writes over no touch still to be saved", () => {
    const touched = { ...emptyTakenData, chosen };
    expect(mergeHandover(touched, { agencyWords: "puente" }).agencyWords).toBeNull();
    expect(mergeHandover(emptyTakenData, { agencyWords: "puente" }).agencyWords).toBe("puente");
  });
});
