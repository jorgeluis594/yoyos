import { expect, test } from "vitest";
import { modelTextOf, promptRegistry } from "@core/src/features/orders/infrastructure/reader/runtime/prompt-registry";

test("pins the instructions, schema and settings of reception-v1", async () => {
  await expect(`${JSON.stringify(modelTextOf(promptRegistry.reception["reception-v1"]!), null, 2)}\n`).toMatchFileSnapshot("reception.v1.model-text.json");
});
