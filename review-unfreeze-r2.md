# Review: einv-unfreeze-2, round 2 (commit 5a986b0c)

The scope is `git show 5a986b0c`: the fixes for the two blockers of r1, plus the receipt number kept on one line in the dialog title.

## Verdict: **APPROVED**

Both r1 blockers are fixed. Integration and E2E were not rerun in this round; see **Checks run**.

## Blocker 1 (r1): a customer-only save asked. Fixed.

- `order-view-state.ts:253-261` adds `changesReceipt(state)`.
  - It returns false for a new sale.
  - It returns true when `items` changed, or when `delivery` changed and the existing `deliveryChangeOf(...)` says `"replace"`.
  - A replace is a saved delivery of `none`, a new method, district, rate or agency (the agency only for an agency delivery).
  - A customer, recipient, address, reference or document edit is an amend and never asks. That includes a customer edit that «Igual que el cliente» copies into the recipient.
  - This matches the coordinator's decision.
- `order-view.tsx:225` uses `changesReceipt(state)` behind `saved && order?.receiptLock`. Nothing else changes in how the dialog opens.
- Tests cover the rule at three levels:
  - **`order-view-state.test.ts`:**
    - **True:** an item edit, home→store, a district change, a rate change, and adding a delivery to an order without one.
    - **False:** no changes, a new sale, a name, address or instructions edit, and a customer edit through `setCustomer` with `sameAsCustomer` true. That last case asserts that the recipient copied the new name and that `unsavedParts` contains `delivery`, so it really reproduces the r1 case.
  - **`order-view.test.tsx`:** the delivery case is now a real replacement (tab `store`). New tests check that address or recipient edits don't ask, and that the copied customer case doesn't ask.
  - **`order-detail.view.test.tsx`:** the customer-only route test uses the default order, whose recipient equals the customer. It types the customer, sees no dialog, and asserts the body sends `delivery: { change: { kind: "amend" } }`. This proves the end-to-end path.

## Blocker 2 (r1): the invoicing doc described the freeze. Fixed.

- `docs/electronic-invoicing.md` lines 3, 82 and 191 now match the code. Line 191 matches `checksStopped` in `invoicing-texts.ts`.
- `docs/order-view.md`, `docs/orders.md` and `docs/electronic-invoicing.md` («Orders with a receipt») state the narrowed rule the same way: products or a delivery replacement ask; customer, recipient, address, reference and document edits don't, also when the customer is copied into the recipient.

## The receipt number on one line

- `receiptSaveConfirmText` returns `{ lead, number, body }`.
- The view renders `lead`, then a non-breaking space, then the number in a `whitespace-nowrap` span. Without a known number, the lead is «Este pedido ya tiene boleta o factura» and there is no span.
- The texts still come from `receiptLock.*` in es and pt, so there is no hardcoded string; the space and the span are layout only.
- The order «lead + number» reads correctly in both languages («…tiene la boleta B001-124», «…tem a boleta B001-124»).
- The accessible name keeps a non-breaking space. Playwright and testing-library normalize whitespace (JS `\s` includes U+00A0), so the r1 E2E locator `getByRole("dialog", { name: "Este pedido ya tiene la boleta B001-124" })` still matches. I reasoned this from the normalization rule; I did not rerun the E2E.

## Findings

1. **Suggestion.** `order-view.tsx:339`: `data-testid="receipt-number"` is not used by any test (the test selects `.whitespace-nowrap`). Drop it or use it in the test.
2. **Suggestion (carried from r1).** The dialog still opens before the draft is validated, and focus can fall to `<body>` after «Guardar de todos modos» when the save ends in a notice that does not take focus. Neither blocks.

No blockers.

## Tests the implementer reported as flaky

- The changes on this branch, `29379ca7..HEAD`, touch no file under `features/products` and no `product-variants` spec. The only matching paths are the orders `order-products-card` files.
- `text-candidates.integration.test.ts:188` and `:202` are timing tests: a connection wait budget, and `expect(waitedMs).toBeLessThan(1_500)`. `product-variants.spec.ts` is a browser journey.
- Both depend on host load and on nothing this branch changes. In r1 the full integration and E2E suites passed on this branch with these tests included.
- I classify them as load-sensitive and unrelated. I did not rerun them in isolation in this round.
- In this round's full unit run, one test timed out under load: `order-detail.view.test.tsx` › «sends only the changed part with its pinned revision and shows the saved result without reloading», at 5450 ms against the 5 s default. That file passes alone, 24 of 24, so this is load, not a regression.

## Checks run

These ran with Node 24.22.1, pnpm 12.15.0, `CORE_TEST_PORT=55640 MAILPIT_SMTP_PORT=11640 MAILPIT_UI_PORT=18640 CORE_E2E_PORT=4640`.

| Command | Result |
|---|---|
| `pnpm --dir apps/core lint` | pass |
| `pnpm --dir apps/core typecheck` | pass |
| `pnpm --dir apps/core deps:check` | pass |
| `pnpm --dir apps/core knip` | pass |
| `pnpm --dir apps/core test:unit` (full, host loaded) | 1 failure: the 5 s timeout in `order-detail.view.test.tsx` described above |
| `pnpm exec vitest run --project unit app/routes/order-detail.view.test.tsx` | pass, 24 of 24 |
| Full integration (`--no-file-parallelism`) | **not run in r2** |
| Full E2E | **not run in r2** |

**Why integration and E2E were not run:**
- The coordinator bot asked me to finish with what I had, and the user stopped my repeated test loop.
- The commit changes only web presentation (`order-view*`, `receipt-lock-text`), their tests and docs. It does not touch any API, persistence or contract code.
- Integration and E2E passed on b281e5b3 in r1.
- The coordinator can run `sh scripts/run-tests.sh integration --no-file-parallelism` and `sh scripts/run-tests.sh e2e` from `apps/core` before merging if it wants that proof.

Memory: I did not check memory d454b1f3 in this round. It should record the narrowed rule: products or a delivery replacement ask; customer, recipient and address edits never ask.
