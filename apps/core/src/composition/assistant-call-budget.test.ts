import { describe, expect, test } from "vitest";
import { assistantConfig } from "@core/src/features/assistants/infrastructure/assistant-config";
import { photoLinkConfig } from "@core/src/composition/assistant-photo-links";
import { assistantReadBudget } from "@core/src/features/products/infrastructure/assistant-read";

describe("the write call budget", () => {
  test("the write call budget of imports, transaction and answer read stays within 30 seconds", () => {
    const importAndPrecheck = photoLinkConfig.importDeadlineMs;
    const transaction = assistantConfig.writeTransactionMaxWaitMs + assistantConfig.writeTransactionTimeoutMs;
    const answerRead = assistantReadBudget.maxWait + assistantReadBudget.timeout;
    expect(importAndPrecheck + transaction + answerRead).toBeLessThanOrEqual(assistantConfig.writeCallBudgetMs);
    expect(assistantConfig.writeCallBudgetMs).toBe(30_000);
    // Each upload is bounded inside the import window.
    expect(photoLinkConfig.uploadTimeoutMs).toBeLessThan(photoLinkConfig.importDeadlineMs);
  });
});
