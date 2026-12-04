# UI/UX re-review r2 — commit 5a986b0c

Verdict: APPROVED. Static review only; no tests run.

## R1 blocker (receipt number split): fixed
- `receiptSaveConfirmText` now returns `lead`, `number` and `body`. The view renders the title as `{lead}`, a no-break space (U+00A0), then `<span class="whitespace-nowrap" data-testid="receipt-number">{number}</span>`. So «boleta» and the number stay together and the number itself cannot break.
- The retaken screenshot confirms it: the title wraps as «Este pedido ya tiene la / boleta B001-124», with the number whole. The body is unchanged and plain. Buttons, header and breadcrumb are as in r1 (the breadcrumb «Invoicing» is still the harness company name).
- Test «keeps the receipt number on one line in the title» checks the nowrap element inside the dialog title.
- The generic case (number unknown) renders no span and the lead uses `receiptLock.generic`: «Este pedido ya tiene boleta o factura». The `lead` uses the same es/pt keys as before, so i18n stays complete (nothing hardcoded; the nbsp is not text).
- Accessibility: the span and nbsp do not change the title's accessible name; the DOM text reads «la boleta B001-124».

## Narrowing to what the receipt contains: correct
`changesReceipt(state)` asks only for product edits or a delivery replacement. A replacement is a different tab, a tab change from «none» (this covers giving an issued-without-delivery order its first delivery), or a different district, rate or agency. It does not ask for the customer, recipient, address text, reference, document, or «Igual que el cliente» copying a customer edit into the recipient. Tests cover each case. It matches docs/order-view.md and the brief («customer-only save does not ask»), and is more precise than the first version.
Focus, Escape, initial focus and the other r1 checks are untouched by the commit.

## Cancel confirmation can still split the number: NOT a blocker
- `receiptCancelText` is a plain string inside a `<p>` in the cancel dialog (`app/routes/order-detail.tsx:504`; mobile uses a plain `description`). The browser may break «B001-» / «124» there in a narrow dialog (`sm:max-w-sm`).
- It is not blocking: that text and its rendering come from #461 and this commit does not change them; the number is mid-sentence in body text, not a title; reading it is not harmed (the split is cosmetic and the text stays intact when copied). The task's scope and the founder brief only ask for the save dialog.
- Recommended follow-up (small): make `receiptCancelText` return parts too, or wrap the number the same way (web span nowrap). On mobile React Native text has no nowrap, so leave it.

## Non-blocking
- Optional from r1: generic title «una boleta o factura» reads slightly better.
