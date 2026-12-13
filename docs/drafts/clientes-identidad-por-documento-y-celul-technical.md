# Customers by document and phone: technical design

**Status:** design closed, pending implementation. Approved by the architecture review gate in round 3 (design and performance); the gate's decisions are listed in «Questions decided by the review gate». Starts from the product definition [clientes-identidad-por-documento-y-celul.md](clientes-identidad-por-documento-y-celul.md) (commit `ff2dc025`), base branch `clientes-identidad-por-documento-y-celul`. Todoist 6j9572vFX47rm7r3.

## 1. Technical goal

When this design is done, core ties every order that has a buyer to one `Customer` of its company. The customer is identified by a personal document (type and number) or, without one, by an E.164 phone.

Core resolves the customer inside the same transaction that first saves the buyer of an order without a customer. Those saves are:
- the checkout confirmation;
- a seller sale with a typed customer;
- a sale from the installed app;
- Editar cliente on an order without a customer.

After that, only seller actions change an order's customer: pick, Cambiar cliente, Cambiar a, or emptying the fields.

The customer's last delivery address and last billing data follow the order's current home delivery and billing. They are recorded whenever an order gets or changes its customer, is confirmed, or saves a home delivery or billing.

Sellers search their company's customers by document or phone prefix on web and mobile. The pending checkout autocompletes name and phone from one exact match.

```text
 checkout (brand host) ──confirm / lookup──┐
 web new sale / Editar cliente ────────────┤        orders use cases (one transaction)
 mobile Nueva venta (+ offline queue) ─────┤──────▶ settle / assign / correct customer ──▶ customers feature
 installed app {name, phone} ──────────────┘                     │                          (Customer rows)
                                                                 └─ contact move ──▶ contacts feature (Contact.customerId)
 web + mobile search ──POST /api/customers/search──▶ customers feature (read only)
```

## 2. Decisions

| Topic | Decision |
|---|---|
| Owner of `Customer` | A new core feature `apps/core/src/features/customers/` owns the customer's data, identity rules and writes. Its capabilities are exposed from `customers/composition.ts`; there is no `index.ts` barrel. `orders` calls them inside the orders transaction. `contacts` keeps only `Contact.customerId`, and its new capability is exposed from a new `contacts/composition.ts`. The existing `contacts/index.ts` barrel is not extended. |
| Identity storage | Columns on `Customer`: `documentType`, `documentNumber`, `name`, `phone`, `lastDelivery`, `lastBilling` and `updatedAt`. Two unique indexes: `(companyId, documentType, documentNumber)` and `(companyId, phone)`. Postgres NULLs are distinct, so customers without a document or phone never collide. |
| Migration on a live table | `Customer` holds production rows, one per WhatsApp contact that started a chat order. The schema change runs as three migrations (section 7): <ul><li>columns and `NOT VALID` CHECKs in one `BEGIN; SET LOCAL lock_timeout; SET LOCAL statement_timeout; … COMMIT;` group, followed by a separate `VALIDATE` group;</li><li>each unique index built `CONCURRENTLY`, alone in its own file.</li></ul> |
| Document | `CustomerDocument = { type: "national_id" \| "foreign_id" \| "passport"; number }`. The number is stored without spaces and in uppercase, so letters compare without case. A RUC (`tax_id`) is never a customer document: the type rejects it. |
| Document formats | The per-type format check is extracted from `checkOrderBilling` in `shared/orders-billing.ts`. Billing and customer documents both reuse it. Moving those Peru formats out of `shared/` is a separate task (D1, section 15). |
| Resolution | One pure function in `customers/domain` decides resolution (section 6): <ul><li>with a document: the customer that owns the document;</li><li>else a phone-only customer without a document, which takes the document;</li><li>else a new customer, without the phone when another customer owns it.</li></ul> Without a document, core matches by phone or creates a customer. Customers are never merged. |
| When resolution runs | Only when the order has no customer, or its customer is an empty WhatsApp-contact customer (no document and no phone). An order with a real customer keeps it on checkout. |
| Document added at any resolution | Rule 2 (a phone-only customer without a document takes the document) applies on every resolution: checkout, a seller-typed Nuevo cliente (online or from the offline queue) and Editar cliente. «Matched writes nothing» covers name and phone only. Founder decision 5 applies without exception. |
| What writes name and phone | Only two flows write them. <ul><li>`checkout`: name as confirmed; phone when no other customer has it; document when the customer has none and no other customer has it.</li><li>Editar cliente: only fields that differ from the order's copy loaded under lock.</li></ul> Picking, Completar cliente and a match at save write nothing to name and phone. |
| Last delivery and billing | The order's current home delivery and billing are recorded on its customer whenever the order gets or changes its customer (creation, resolution, assign) or the buyer confirms it. A plain re-save of an order that keeps its customer records only the part it wrote, so re-saving an old order's delivery never rewrites the customer's billing. The repository writes only values that differ (`IS DISTINCT FROM`). |
| Concurrency | Every customer identity write takes a per-company transaction advisory lock: `pg_advisory_xact_lock(hashtextextended('customer_identity:' \|\| companyId, 0))`. <ul><li>The lock is taken once per transaction, after the flow's own validations (rating, total, locks, edit revision), and right before the writes.</li><li>`lockIdentity` itself sets only `lock_timeout` to 2000 ms (`set_config('lock_timeout', '2000ms', true)`), not through `setLocalTimeouts`, which would also overwrite `statement_timeout`, right before the advisory lock. Every caller is bounded whatever its transaction options (including `createOrder`'s `pendingTransaction`), and each keeps its own statement limit (3000 ms in checkout and edit). The 2000 ms lock limit stays in force for the rest of the transaction, which is harmless.</li><li>Lock order: contact → order → identity.</li></ul> |
| Order link | `Order.customerId` (existing column) is set for every order with a customer, not only for chat orders. `OrderAggregate` gains `customerId` internally. `toOrderAggregateJson` (`orders/presentation/order-json.ts`) adds `customerId` to its excluded keys, next to `chatId` and `fromCatalog`, so the strict `orderAggregateSchema` output stays byte-identical from T0 on. Público general stays `customerId = null` with no buyer. |
| Editar cliente intents | The edit request's customer part carries an optional `target`: <ul><li>absent: correct the current customer (or resolve, on an order without a customer) from the changed name and phone;</li><li>`{ kind: "existing", customerId }`: pick, Cambiar cliente or Cambiar a;</li><li>`{ kind: "new", document }`: «Nuevo cliente» from Cambiar cliente or on an order without a customer. It resolves the typed name, phone and document as a new sale does and never writes into the current customer.</li></ul> |
| Editar cliente idempotency and revision | The customer part counts as already applied only when the target customer equals `order.customerId` and the copy and billing are equal. For `existing` the target is its `customerId`; with no target it is the current customer. A `new` target is never counted as applied, so it always goes through the revision check: a repeat of a `new` request that already committed answers `ORDER_CHANGED` (the customer revision includes `customerId`) and writes nothing. The customer revision digest includes `order.customerId`. Two consequences: an assign whose fields equal the copy is never dropped, and a stale correction never lands on a customer that another seller moved the order to. |
| Read contract for installed apps | `orderAggregateSchema` does not change. It is a `strictObject` parsed by the installed APK, and AC24 needs that app to keep working. <ul><li>Current customer data comes from a new `GET /api/orders/:id/customer`, served by one query.</li><li>The web order-detail loader reads it in parallel with the order.</li><li>Mobile asks only when the order has a buyer.</li></ul> |
| Seller search | `POST /api/customers/search` with body `{ q }`. <ul><li>The predicate is `starts_with` on the document number and on the phone, with and without the company dial code.</li><li>It returns 20 results, ordered by `updatedAt desc, id`.</li><li>POST keeps documents and phones out of URLs and proxy access logs.</li></ul> |
| Duplicate check for Nuevo cliente | `POST /api/customers/conflicts` with `{ phone, document? }` (`document` optional and nullable). It returns the customers that own that phone or document (id and name only). |
| Nuevo cliente prefill | A shared helper `placeSearchText(text, phoneCountry)` in `shared/contracts/customers.ts` places the text: <ul><li>in the document number as `national_id` when it passes the shared `national_id` check;</li><li>else in Celular when `joinPhone(phoneCountry, text)` matches the international pattern;</li><li>else nowhere.</li></ul> `phoneCountry` is the form's selected country. No country literal is added to web or mobile code. |
| Checkout lookup | Handled by the existing checkout route action with `intent: "lookup_customer"` and its own logged operation, `lookup_checkout_customer`. <ul><li>It runs only on pending checkouts, with exact matches, and reads the checkout state by primary key.</li><li>It uses its own fetcher and returns data, so the page loader is not revalidated.</li><li>Not pending, another company and not found all return the same `{ match: null }`.</li><li>The new checkout keys `buyer.document` and `invoice` are optional and nullable: a page opened before the deploy posts without them and confirms as before.</li></ul> |
| Checkout billing | One pure domain function decides the order's billing from `invoice`, `document`, the seller's billing and the customer's last billing (section 6). |
| Editar cliente | `target` selects the intent (row «Editar cliente intents»). A corrected phone owned by another customer fails with `PHONE_BELONGS_TO_OTHER_CUSTOMER`, carrying that customer's `{ id, name }`. |
| WhatsApp contact | Whenever a chat order still tied to its contact's empty customer gets another customer (checkout resolution, Editar cliente resolution, `existing` or `new` target), the contact moves to it by a conditional update in `contacts`, so later chat orders go there. When nothing matches, the empty customer is filled instead of creating one. |
| Untie a chat order | Emptying the fields of a WhatsApp order sets `customerId` back to the contact's customer (`ensureCustomerForContact`). |
| Logs | Customer events are logged by the orders use cases, where the outcome is known. Checkout paths log `orderNumber`, never `orderId`, because `orderId` is the checkout access credential. The logger redaction list gains the document, tax identifier, billing and search keys (section 13). |
| Data migration | None. Existing customers stay without data and fill on the next sale. |
| Order index by customer | Not added: nothing in this design reads orders by customer. It belongs to the Clientes screen task. |
| Search index | None in this version. The scan is bounded by the `companyId` equality. <ul><li>Trigger: search p95 above 150 ms.</li><li>The fix is then a `COLLATE "C"` index on `(companyId, phone)` and `(companyId, documentNumber)`. It serves `starts_with`, which is leakproof and so usable under RLS.</li></ul> |
| Rate limit | Deferred to 6j954XqVGgmV6mW3. The read and write exposure of a pending link is a known risk, listed in the final pull request. |
| Initial values | Search starts at 3 characters, with a 250 ms debounce. `q` is at most 20 characters and search returns at most 20 results. The identity `lock_timeout` is 2000 ms. These are client constants, the schema limit and a transaction option. |
| Mobile | A new mobile feature `apps/mobile/src/features/customers/` holds search (with superseded requests aborted), the Nuevo cliente form and the API client. Orders uses it for the «Cliente» card and the order detail line. Mobile does not edit a saved order's customer. |

## Questions decided by the review gate

No question was asked to the founder in any round. The architecture review gate (design and performance reviewers, three rounds, coordinator relaying) decided these points; the founder can confirm them in the final pull request.

| # | Question | Answer | Decided by | Reason | Discarded alternatives |
|---|---|---|---|---|---|
| 1 | Add an `Order(companyId, customerId)` index now? | No. Deferred to the task that lists orders per customer (Clientes screen). | Performance reviewer, r1 | Nothing in this design reads orders by customer; an unused index costs writes on the hottest table. | Add it in T0. |
| 2 | How does seller search match prefixes? | `starts_with` on document and phone, no index yet; add a `COLLATE "C"` index when search p95 exceeds 150 ms. | Performance reviewer, r1 | `starts_with` is leakproof, so a later index is usable under forced RLS; the scan is bounded by `companyId`. | `LIKE 'x%'` with `text_pattern_ops` (not leakproof under RLS); a trigram index now. |
| 3 | How is the schema change applied to the live `Customer` table? | Three migrations: columns and `NOT VALID` CHECKs in a bounded `BEGIN … COMMIT` group plus a separate `VALIDATE` group with a recovery note; each unique index `CONCURRENTLY` in its own file. | Performance reviewer r1 and r2, design reviewer r1 | `Customer` has production rows; no step may hold a strong lock during a scan or index build. | One plain Prisma migration; `ADD CONSTRAINT … USING INDEX` (Prisma models `@@unique` as a plain unique index, so the constraint would drift the schema). |
| 4 | Where is the identity advisory lock taken and how long may it wait? | Once per transaction, after the flow's validations, right before the writes; `lockIdentity` sets only `lock_timeout` 2000 ms; contact → order → identity order; the edit takes the contact lock only with a `customer` part. | Performance reviewer r1, r2 and r3 | Keeps failed confirmations and edits off the company-wide lock and bounds every caller, `createOrder` included, without changing statement limits. | Lock at transaction start; rely on the transaction's options; `setLocalTimeouts` (overwrites `statement_timeout`); contact lock on every edit. |
| 5 | Does the order aggregate JSON expose the customer? | No. `OrderAggregate.customerId` stays internal and is excluded in `toOrderAggregateJson`; current customer data comes from `GET /api/orders/:id/customer`. | Design reviewer r1 and r2 | `orderAggregateSchema` is a strict object parsed by the installed APK (AC24); adding a key would break it. | Add `customerId` or a `customer` object to the aggregate. |

## Deferred items with real risk

- Rate limit on the public checkout lookup and confirmation (6j954XqVGgmV6mW3): a pending link can read the name and phone of one exact match.
- D1: Peru document formats in `shared/orders-billing.ts` and their browser and mobile consumers (section 15).
- D2: `contacts` inserts `Customer` rows (section 15).
- `Order(companyId, customerId)` index and the search index (gate questions 1 and 2).

## 3. Verified current state

| Piece | Location | State |
|---|---|---|
| `Customer` table | `apps/core/prisma/schema.prisma`, migration `20261012023502_order_message_source` | Has `id`, `companyId` (tenant default, RLS forced), `createdAt`, relations to `Contact` and `Order`, and `@@unique([companyId, id])`. Holds production rows, one per WhatsApp contact that got a chat order. They are inserted only by `ensureCustomerForContact`, so their count is at most the number of `Contact` rows. |
| Empty customer per contact | `apps/core/src/features/contacts/infrastructure/contact-repository.ts` (`ensureCustomerForContact`, `lockContact`) | Locks the `Contact` row and creates an empty `Customer` when the contact has none. The contacts feature writes the `Customer` table (D2). |
| Contacts entry point | `apps/core/src/features/contacts/index.ts` | A barrel with no `composition.ts`. Orders imports `ensureCustomerForContact` and `lockContact` from it (`orders/composition.ts:76`). |
| `CustomerId` | `apps/core/src/features/contacts/domain/contact.ts` | Branded type owned by contacts. It moves to customers and contacts re-exports it. |
| `Order.customerId` | schema, composite FK to `Customer` | Set only by `savePendingOrder` for chat orders (`OrderChatSource`). Never read into `OrderAggregate`. |
| `OrderBuyer` | schema, `orders/domain/checkout.ts` | Per-order copy `{ contactId, name, phone }`. Unchanged. |
| `Order.billing` | `shared/orders-billing.ts` (`orderBillingSchema`, `checkOrderBilling`) | Billing `{ documentType: national_id \| tax_id \| foreign_id \| passport, number, name, address }`. The Peru formats live in shared code, an existing breach of the country rule. |
| Checkout confirmation | `orders/application/checkout.ts` (`confirmOrderCheckout`, `confirmCheckoutDelivery`) | One transaction: `findOrderForUpdate`, then shipping rating, then the total check, then `saveBuyer`, then `saveConfirmed`. A repeated confirmation returns `changed: false`. Billing and customers are not touched. |
| Checkout route | `app/routes/checkout.tsx`, contracts in `shared/contracts/order-checkout.ts` | Brand-host React Router loader and action. <ul><li>The action binds `operation: "confirm_checkout"` before parsing.</li><li>The no-JS form path requires exactly 4 fields.</li><li>`shouldRevalidate` skips the loader after a POST that returns action data.</li></ul> |
| Checkout logs | `orders/composition.ts:791,831` | `order_checkout_confirmed` logs `orderNumber`, not `orderId` (the URL is the access credential, `docs/checkout.md`). |
| Order creation | `orders/application/create-order.ts`, `create-complete-order.ts`, `register-immediate-sale.ts` | `customer?: { name, phone }` becomes the `buyer` customer kind with `contactId: null`. No customer link. Creation serializes per company on the `Company.nextOrderNumber` row update. |
| Complete order contract | `shared/contracts/orders.ts` (`completeOrderSchema`, `newOrderCustomerSchema`) | Used by web `app/routes/order-new.tsx` and by mobile `POST /api/orders`. |
| Order edit | `orders/application/edit-order.ts`, `domain/order-edit.ts`, `domain/order-revisions.ts`, `presentation/order-edit-schemas.ts` | `customer: { base, value, billing? }`. <ul><li>`isCustomerApplied` (`order-edit.ts:67`) compares only name, phone and billing.</li><li>The customer revision (`order-revisions.ts:41`) digests only the buyer and billing.</li><li>`CUSTOMER_REQUIRED` applies on confirmed orders.</li><li>The transaction uses `producerOptions` (lock 2000 ms, statement 3000 ms) and starts with `findOrderForUpdate` (`orders/composition.ts:620`).</li></ul> Web only (`app/routes/order-detail.tsx`). |
| Delivery change | `orders/application/set-delivery.ts` (`setOrderDelivery`) | Locks the order and writes the rated delivery. The home destination is `{ districtCode, address, instructions }`. |
| Chat orders | `orders/application/apply-chat-message.ts` | Lock order: `lockContact` → `findChatOrderTargetForUpdate` → `ensureCustomerForContact`. |
| Advisory lock precedent | `apps/core/src/composition/assistant-write-transaction.ts` | `pg_advisory_xact_lock(hashtextextended(...))` inside the active transaction. |
| Transaction helpers | `apps/core/src/shared/infrastructure/persistance.ts` | `withinTransaction` with `TransactionOptions.lockTimeoutMs`/`statementTimeoutMs`, `joinActiveTransaction`, `afterTransactionCommit`. |
| Migration precedents | `prisma/migrations/20261212064556_add_order_billing` (timeouts in one `BEGIN … COMMIT` group), `20261031195431_add_order_company_created_at_id_unique` (CONCURRENTLY alone in its file, `RESET` timeouts, recovery note) | Reused. |
| Phone helpers | `shared/phone.ts` | `internationalPhonePattern`, `joinPhone(iso, national)`, `dialCodeOf(iso)`, `defaultPhoneCountry`. `Company.country` exists. |
| Web new sale card | `apps/core/src/features/orders/presentation/order-customer-card.tsx`, state `CustomerDraft { name, phone }` with `setCustomer`/`clearCustomer` and the dirty check in `order-view-state.ts`, mounted from `order-view.tsx` | Typed name and phone. `app/routes/order-new.tsx` holds only the loader and action. |
| Web saved order | `orders/presentation/saved-customer-card.tsx` and `edit-customer-form.ts` (Editar cliente), mounted from `order-view.tsx` / `order-view-saved.tsx` | Edits the order copy and billing. `app/routes/order-detail.tsx` holds only the loader and action. |
| Aggregate JSON mapper | `orders/presentation/order-json.ts:55` (`toOrderAggregateJson`) | Spreads every aggregate field except `chatId` and `fromCatalog` into the strict `orderAggregateSchema.parse`; an unknown key throws. |
| Mobile «Cliente» card | `apps/mobile/src/features/orders/presentation/order-customer-card.tsx`, `domain/order-draft.ts`, `application/pending-order-sync.ts`, `infrastructure/order-api.ts` | Typed `{ name, phone }`, sent through the offline queue. Responses are parsed with `orderAggregateSchema`. |
| Mobile order detail | `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx`, `order-buyer.tsx` | Shows the buyer copy, with no customer data. |
| Logger redaction | `apps/core/src/shared/infrastructure/logger.ts:21` | Redacts `phone`, `name`, `address`, `buyer`, `url` and similar keys. Does not redact `document`, `documentNumber`, `taxId`, `billing`, `lastBilling` or `q`. |
| i18n | `apps/core/app/locales.ts`, `apps/mobile/src/i18n.ts` | Where new visible texts go. |

## 4. Gaps this design closes

1. `Customer` has no document, phone, name, last delivery or last billing, and no uniqueness (section 7).
2. No code resolves a customer from a document or phone, and nothing serializes concurrent resolutions (sections 5, 6 and 11).
3. Only chat orders are tied to a customer, and `OrderAggregate` does not expose its customer (sections 5 and 7).
4. Order creation contracts accept only a typed `{ name, phone }`: no picked customer and no document (section 8).
5. The checkout has no personal document, no invoice request and no customer lookup, and never writes billing (sections 5 and 8).
6. Editar cliente cannot assign a customer, correct the customer, or refuse a phone that belongs to another customer. Its applied check and revision ignore the customer link (sections 5 and 6).
7. Neither web nor mobile has customer search, a duplicate check or current customer data on the order (sections 8 and 10).
8. The WhatsApp contact never moves off its empty customer (sections 5 and 9).
9. No order write records the customer's last delivery address or last billing (section 5).

## 5. Use cases

All use cases follow `(input, access, deps)`. Every dependency returns `Result`. `access` is `OrderAccess`/`CheckoutAccess` (`companyId`, plus the user for seller routes) and already carries tenant isolation.

### New: customers feature

Identity capabilities run inside the caller's transaction (`joinActiveTransaction`). Each takes the identity lock and loads its candidates in two statements:
- `lockIdentity`: the advisory lock;
- `loadCandidates`: one `SELECT … WHERE "companyId" = $c AND (id = $current OR phone = $phone OR ("documentType", "documentNumber") = ($type, $number))`. The explicit company equality lets each arm use its company-leading unique index without relying on the RLS qual; the result is a BitmapOr with leakproof equality. T0 checks the plan with `EXPLAIN` as the tenant role.

Each capability then applies a pure rule and makes at most one write. None of them logs business events: they return the outcome, and the orders use case logs it (section 13).

**`settleCheckoutCustomer`** (capability for the checkout; closes gap 2)
- `input`: `{ current: CustomerId | null; document: CustomerDocument | null; phone: PhoneNumber; name: CustomerName }`. `current` is the order's customer.
- `deps`:
  - `lockIdentity(): Result<null, PersistenceError | IdentityLockTimeout>`: sets only `lock_timeout` to 2000 ms (`set_config('lock_timeout', '2000ms', true)`), not through `setLocalTimeouts`, which would also overwrite `statement_timeout`; then the advisory lock
  - `loadCandidates(q): Result<Candidates, PersistenceError | InvalidStoredData>`
  - `insert(NewCustomer): Result<Customer, PersistenceError>`
  - `updateIdentity(id, IdentityChange): Result<Customer, PersistenceError>`
- Output: `{ customer; outcome: ResolutionOutcome | "kept"; written: Array<"name" | "phone" | "document">; phoneTaken: boolean }`.
- Errors: `PERSISTENCE_UNAVAILABLE` (also returned on a lock timeout), `INVALID_STORED_DATA`.
- Flow:
  1. Lock.
  2. Load the candidates.
  3. Apply `decideCheckoutCustomer` (section 6). Resolution runs when `current` is null or empty; otherwise the result is `kept`. The checkout update rule (name, free phone, free document) applies to the result.
  4. One insert or one update.
  5. Return.

**`settleTypedCustomer`** (capability for typed seller sales and for Editar cliente on an order without a customer)
- `input`: `{ current: CustomerId | null; document: CustomerDocument | null; phone: PhoneNumber; name: CustomerName }`.
- Same deps.
- Output: `{ customer; outcome: ResolutionOutcome }`.
- Rule: `decideResolution` only. A match writes nothing except rule 2. A created or filled customer takes the name.

**`correctCustomer`** (capability for Editar cliente)
- `input`: `{ customerId; name?: CustomerName; phone?: PhoneNumber }`. Only the fields the seller changed are present.
- Output: `{ customer; written }`.
- Errors: `PHONE_BELONGS_TO_OTHER_CUSTOMER { customer: { id, name } }`, `CUSTOMER_NOT_FOUND`, `PERSISTENCE_UNAVAILABLE`.
- Flow:
  1. Lock.
  2. Load the customer and the phone's owner.
  3. Apply `sellerCorrection`.
  4. Write.

**`findCustomerForOrder`** (capability)
- `input`: `{ customerId }`.
- Output: `Customer | null`. Company-scoped, by primary key, with no lock. Used to verify picks and to copy `lastBilling`.

**`rememberOrderDetails`** (capability; closes gap 9)
- `input`: `{ customerId; homeDelivery?: { districtCode; address }; billing?: OrderBilling }`.
- It takes no identity lock, because it touches no unique field.
- It runs `UPDATE "Customer" SET … , "updatedAt" = now() WHERE id = $id AND ("lastDelivery" IS DISTINCT FROM $d OR "lastBilling" IS DISTINCT FROM $b)`, setting only the parts present. An unchanged value creates no row version and does not reorder search.

**`lookupCustomer`** (capability for the checkout lookup)
- `input`: `{ document } | { phone }`.
- It makes one exact read on a unique index, with an explicit `"companyId" = $c` (or a Prisma `findUnique` on the compound unique key, which adds it), so the plan of this unauthenticated path never depends on the RLS qual. A customer without a name counts as not found.

**`searchCustomers`** (customers, seller route)
- `input`: `{ q: CustomerSearchQuery }`.
- `access`: `{ companyId, dialCode }`. Composition derives `dialCode` from `Company.country` with `dialCodeOf`.
- `deps`:
  - `search(q, dialCode, limit 21): Result<CustomerSummary[], …>`
  - `hasAnyCustomer(): Result<boolean, …>`, which runs `EXISTS (SELECT 1 FROM "Customer" WHERE "companyId" = $c AND name IS NOT NULL)` and is called only when the result is empty. Empty contact customers do not count.
- Output: `{ customers: CustomerSummary[] (≤20); truncated: boolean; hasCustomers: boolean }`.
- Errors: `PERSISTENCE_UNAVAILABLE`.

**`findCustomerConflicts`** (customers, seller route)
- `input`: `{ phone: PhoneNumber; document: CustomerDocument | null }`.
- Output: `{ byPhone: { id, name } | null; byDocument: { id, name } | null }`.
- Both reads carry an explicit `"companyId" = $c` (or go through the compound unique key).

### Modified: orders feature

**`confirmOrderCheckout` and `confirmCheckoutDelivery`** (closes gaps 2, 5, 8 and 9)
- `input` adds `buyer.document: CustomerDocument | null` and `invoice: CheckoutInvoice | null`.
- `deps` add:
  - `findOrderContact(orderId): Result<ContactId | null, …>`, read without a lock
  - `lockContact`
  - `settleCheckoutCustomer` (its result carries the customer's `lastBilling` from the loaded candidates, so checkout makes no extra customer read)
  - `setOrderCustomer(orderId, customerId)`
  - `moveContactToCustomer`
  - `saveOrderBilling` (existing repository function)
  - `rememberOrderDetails`
- Errors: field errors under `INVALID_BUYER` for `buyer.document.number`, `invoice.taxId` and `invoice.name`.
- Flow, inside the existing transaction:
  1. Read the buyer's `contactId` without a lock. When present, `lockContact`.
  2. `findOrderForUpdate`. A repeated confirmation returns `changed: false` here, before any customer write.
  3. Run the existing validations and writes up to the buyer: shipping rating, `checkExpectedTotal`, delivery persistence. A failure exits before the identity lock.
  4. `settleCheckoutCustomer` with the order's customer as `current`. When the customer changed: `setOrderCustomer`. When it moved off an empty contact customer: `moveContactToCustomer(contactId, from: empty, to: result)`.
  5. `decideCheckoutBilling` (section 6) with the customer's `lastBilling` returned by `settleCheckoutCustomer`. Save the order billing when it changed.
  6. `saveBuyer` and `saveConfirmed` as today. The buyer copy keeps `{ name, phone, contactId }`, without the document.
  7. `rememberOrderDetails` with the order's current home delivery (if any) and current billing (if any): the order was confirmed (B3 rule).
  8. Return the outcome. The composition logs it with `orderNumber` (section 13).

**`lookupCheckoutCustomer`** (new orders use case for the public lookup)
- `input`: `{ kind: "document"; document } | { kind: "phone"; phone }`.
- `access`: `CheckoutAccess`.
- `deps`:
  - `findCheckoutState(orderId): Result<{ state; number } | null, …>`: one primary-key read of the confirmation, enable and cancel fields. It never loads the full checkout order.
  - `lookupCustomer`
- Output: `{ match: { name; phone: PhoneNumber | null } | null }` for a document, and `{ match: { name } | null }` for a phone.
- Flow:
  1. Read the state.
  2. If it is not `pending`, return `{ match: null }`.
  3. Run the exact lookup.
- No errors reach the buyer: failures answer `{ match: null }` and are logged with `orderNumber`.

**`createOrderInTransaction`** (used by `createOrder`, complete order and `registerImmediateSale`; closes gaps 3, 4 and 9)
- `input.customer` becomes `OrderCustomerInput` (section 6).
- `deps` add `findCustomerForOrder`, `settleTypedCustomer` and `rememberOrderDetails`. `saveOrder` receives `customerId`.
- Errors: `CUSTOMER_NOT_FOUND` when the picked id is not in the company.
- Flow, after the existing item, stock and total validations:
  1. Picked: verify the customer, and copy its `lastBilling` into the order when the order has no billing. Write nothing to the customer's identity.
  2. Typed: `settleTypedCustomer` without `current`. This takes the identity lock after the company counter row lock already held by creation.
  3. Save the order with `customerId` and the buyer copy `{ name, phone, contactId: null }`.
  4. `rememberOrderDetails` with the order's initial home delivery and its billing, because the order got its customer.
- Retry of an in-doubt creation: the existing idempotent path returns the saved order before step 2, so no resolution, customer insert or customer write runs again.

**`editOrder`** (closes gaps 6, 8 and 9)
- `input.customer` adds `target?: EditCustomerTarget` (section 6): absent (correct or resolve), `existing` (assign) or `new` (Nuevo cliente, with an optional document).
- `deps` add:
  - `findOrderContact`
  - `lockContact`
  - `ensureCustomerForContact`
  - `findCustomerForOrder`
  - `settleTypedCustomer`
  - `correctCustomer`
  - `setOrderCustomer`
  - `moveContactToCustomer`
  - `rememberOrderDetails`
- Errors: `PHONE_BELONGS_TO_OTHER_CUSTOMER` and `CUSTOMER_NOT_FOUND`.
- Transaction start is restructured, only when the request carries a `customer` part. The composition's `edit_order` transaction then first reads the buyer's `contactId` without a lock and, when present, runs `lockContact`, and only then the timed `findOrderForUpdate`. This keeps chat message handling's contact → order order; taking the contact lock after the order lock would invert it and risk a deadlock. Edits with only item or delivery parts never move the contact or call `ensureCustomerForContact`, so they skip the contact lock and do not queue behind chat messages.
- `pendingParts` uses the new applied rule, and the revision check uses the new digest (section 6).
- «Empty contact customer» below means: the order's current customer is the customer of its buyer's contact and has no document and no phone. Such an order counts as without a customer.
- Customer flow, after `checkLocks`, `CUSTOMER_REQUIRED`, the revision check, and the billing and delivery validation (so failures exit before the identity lock):
  1. `value: null` (emptying): `applyCustomer` as today. `customerId` becomes `null`, or `ensureCustomerForContact(contactId)` for a chat order.
  2. `target.kind = "existing"` (assign): verify it with `findCustomerForOrder`, `setOrderCustomer`, and save the buyer copy from `value`. When the order was on its empty contact customer, `moveContactToCustomer(contactId, from: empty, to: picked)`. No customer identity is written, so no identity lock is taken.
  3. `target.kind = "new"` (Nuevo cliente): `settleTypedCustomer` with `{ current, document: target.document, phone, name }` from `value`, where `current` is the order's customer only when it is the empty contact customer (so it can be filled), else `null`. The current non-empty customer is never written. Then `setOrderCustomer`, the buyer copy from `value`, and the contact move as in step 2 when the order was on its empty contact customer. Rule 2 applies here: a document typed in Nuevo cliente is added to a phone-only match.
  4. No target, order with a non-empty customer: diff `value` against the buyer copy loaded under the order lock, then `correctCustomer` with the changed fields. A conflict aborts the whole edit, with nothing written.
  5. No target, order without a customer or with an empty contact customer: `settleTypedCustomer` with the phone and name and no document, `setOrderCustomer`, and the contact move as in step 2. (The web sends `new` from Nuevo cliente; this path serves a plain name and phone edit.)
  6. Billing and delivery writes as today.
  7. `rememberOrderDetails`:
     - with the order's current home delivery and billing when steps 1, 2, 3 or 5 gave the order a different customer;
     - otherwise only with the billing or home delivery this save wrote.
  8. Logs: `order_customer_assigned` (steps 2 and 3, with `target` kind), `customer_resolved` (steps 3 and 5) and `customer_contact_moved` when the contact moved.

**`setOrderDelivery`**
- `deps` add `rememberOrderDetails`.
- A home delivery on an order with a customer records `lastDelivery` in the same transaction.

**`readOrderCustomer`** (new orders read use case for `GET /api/orders/:id/customer` and the web order-detail loader)
- `input`: `{ orderId }`.
- `deps`: `findOrderCustomer(orderId)`, one query: `Order` by primary key `LEFT JOIN "Customer" ON ("companyId", "customerId")`.
- Output: `{ customer: { id; name; phone; document } | null }`.
- Errors: `ORDER_NOT_FOUND`.

### Modified: contacts feature

**`moveContactToCustomer`** (new capability, exposed from the new `contacts/composition.ts`)
- `input`: `{ contactId; from: CustomerId; to: CustomerId }`.
- It runs `UPDATE "Contact" SET "customerId" = to WHERE id = contactId AND "customerId" = from` and returns `{ moved: boolean }`.
- It needs the contact lock, which the caller takes first.

## 6. Domain and typing

`customers/domain/customer.ts`:

```ts
export type CustomerId = Brand<string, "CustomerId">;              // moved from contacts; contacts re-exports
export type CustomerDocumentType = "national_id" | "foreign_id" | "passport";
export type CustomerDocument = Readonly<{ type: CustomerDocumentType; number: DocumentNumber }>;
export type DocumentNumber = Brand<string, "DocumentNumber">;       // no spaces, uppercase, format checked per type
export type CustomerName = Brand<string, "CustomerName">;           // trimmed, 1..120 (same limit as the buyer name)
export type Customer = Readonly<{
  id: CustomerId;
  name: CustomerName | null;          // null only on an empty contact customer
  phone: PhoneNumber | null;
  document: CustomerDocument | null;
  lastDelivery: CustomerDelivery | null;
  lastBilling: OrderBilling | null;
}>;
export type CustomerDelivery = Readonly<{ districtCode: string; address: string }>;
export type Candidates = Readonly<{ current: Customer | null; byPhone: Customer | null; byDocument: Customer | null }>;
export const isEmptyCustomer = (c: Customer) => c.document === null && c.phone === null;

export function parseCustomerDocument(raw: unknown): Result<CustomerDocument, CustomerDocumentError>;
export function parseCustomerSearchQuery(raw: string): Result<CustomerSearchQuery, InvalidQuery>; // spaces removed, ^\+?[A-Za-z0-9]{3,20}$
```

`customers/domain/resolution.ts` is pure, with no I/O:

```ts
export type ResolutionOutcome = "matched_document" | "matched_phone" | "document_added" | "created" | "filled_empty";
export type ResolutionDecision =
  | Readonly<{ kind: "use"; customerId: CustomerId; outcome: "matched_document" | "matched_phone" }>
  | Readonly<{ kind: "add_document"; customerId: CustomerId; document: CustomerDocument }>
  | Readonly<{ kind: "fill_empty"; customerId: CustomerId; name: CustomerName; phone: PhoneNumber | null; document: CustomerDocument | null }>
  | Readonly<{ kind: "create"; name: CustomerName; phone: PhoneNumber | null; document: CustomerDocument | null }>;
export function decideResolution(input: { document; phone; name }, candidates: Candidates): ResolutionDecision;
```

Rules, in order:
1. `byDocument` exists → `use` with `matched_document`.
2. A document is present and `byPhone` exists without a document → `add_document`.
3. A document is present and `byPhone` exists with another document → `create`, or `fill_empty`, with the document and `phone: null`.
4. No document and `byPhone` exists → `use` with `matched_phone`.
5. Otherwise → `fill_empty` when `current` is an empty customer, else `create`, with the document and the phone.

`customers/domain/customer-updates.ts` holds two functions:
- `decideCheckoutCustomer(input, candidates)`: resolves when `current` is null or empty, then applies the checkout update rule to the result. It returns a single write: an insert, or an `IdentityChange` with optional name, phone and document. It also returns `phoneTaken`.
- `sellerCorrection(customer, changed, phoneOwner)`: returns an `IdentityChange`, or the conflict.

`orders/domain/order-customer.ts` (types created in T0):

```ts
export type OrderCustomerInput =
  | Readonly<{ kind: "picked"; customerId: CustomerId; name: BuyerName; phone: PhoneNumber }>   // pick and Completar cliente
  | Readonly<{ kind: "typed"; name: BuyerName; phone: PhoneNumber; document: CustomerDocument | null }>; // Nuevo cliente and installed app
export type CheckoutInvoice = Readonly<{ taxId: DocumentNumber; name: string; address: string | null }>;
```

`orders/domain/checkout-billing.ts` (T3):

```ts
export function decideCheckoutBilling(input: Readonly<{
  invoice: CheckoutInvoice | null; document: CustomerDocument | null; buyerName: BuyerName;
  sellerBilling: OrderBilling | null; customerLastBilling: OrderBilling | null;
}>): OrderBilling | null;
```

`decideCheckoutBilling` decides as follows:
- With an invoice: `{ tax_id, taxId, name, address ?? lastFiscalAddressFor(taxId) }`. The fallback uses the customer's `lastBilling.address` only when `lastBilling` is the same `tax_id` number.
- Otherwise, with a document: `{ document.type, number, buyerName, address: null }`.
- Otherwise: `sellerBilling`, unless it is a `tax_id`, in which case `null`.

Order aggregate and edit:
- `OrderAggregate` gains `customerId: CustomerId | null`.
- `orders/domain/order-edit.ts` gains `EditCustomerTarget = { kind: "existing"; customerId: CustomerId } | { kind: "new"; document: CustomerDocument | null }`. `isCustomerApplied(order, part)` returns `false` for a `new` target; otherwise it requires `(target?.customerId ?? order.customerId) === order.customerId` combined with today's copy and billing equality.
- `OrderAggregate.customerId` is internal: `toOrderAggregateJson` excludes it, as it does `chatId`.

Web draft state (`orders/presentation/order-view-state.ts`), mirroring mobile's `DraftCustomer`:

```ts
export type CustomerDraft =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "picked"; customerId: string; name: string; phone: string; document: CustomerDocumentJson | null; lastBilling: OrderBillingJson | null }>
  | Readonly<{ kind: "new"; name: string; phone: string; document: CustomerDocumentJson | null }>
  | Readonly<{ kind: "copy"; name: string; phone: string }>; // a saved order's buyer copy, before any change
```

- `setCustomer` takes the union; `clearCustomer` (Quitar cliente) returns `none`.
- The recipient mirror and `invalidCustomer` read `name` and `phone` from every kind except `none`.
- The dirty check compares the kind, `customerId` and the copy.
- New sale maps `picked` → `{ customerId, name, phone }` and `new` → `{ name, phone, document }`. Editar cliente maps `picked` → `target: existing`, `new` → `target: new`, and an edited `copy` → no target.
- `orders/domain/order-revisions.ts` digests `{ customerId: order.customerId, buyer, billing }` for the customer revision. Web clients take the revision from the server, so no client computes it.
- `orderEdit.applyCustomer` keeps its rule for the buyer row. `editOrder` decides the customer link (section 5).

`shared/contracts/customers.ts` `placeSearchText(text, phoneCountry): { field: "document" | "phone"; value } | null`. It places the text through the shared `national_id` check (the existing D1 location) and through `joinPhone` plus `internationalPhonePattern`. It adds no country literal. Web and mobile forms call it with the form's selected phone country.

| Layer | Types and authority |
|---|---|
| `shared/contracts/customers.ts` | Zod schemas for JSON at the edges: `customerDocumentSchema` (shared format check), search, conflicts, summary, plus `placeSearchText`. Web and mobile validate forms with them. |
| `customers/domain` | `Customer`, `CustomerDocument`, resolution and update rules. Authority on identity. |
| `orders/domain` | `OrderCustomerInput`, `CheckoutInvoice`, `decideCheckoutBilling`, and the customer applied check and revision. Authority on what the order copies, on billing and on edit concurrency. |
| `customers/infrastructure` | Row parsing (Zod), SQL and the identity advisory lock. |

Country rule: domain and contracts use "personal document", "tax identifier" (`taxId`) and "dial code". Format checks stay in `shared/orders-billing.ts`, where the Peru formats already live. The existing breach is not expanded: the prefill and the customer document reuse it instead of adding new literals, and its decoupling is task D1. No branch on the country is added. `dialCode` reaches the search through composition from `Company.country`. The form's phone country comes from the existing phone selector.

## 7. Persistence

**Real data premise.** `Customer` holds production rows, one per WhatsApp contact that got a chat order (`ensureCustomerForContact` is the only insert path). The count is at most the number of `Contact` rows, and all new columns start NULL. The migrations below are safe whatever the size: no step holds a strong lock during a scan or an index build.

Migrations are generated with the Prisma CLI and then edited per `.agents/skills/database-migrations/SKILL.md`. `prisma migrate dev` generates plain statements, which must be rewritten as follows.

1. **`add_customer_identity_columns`**, in two groups in one file.
   - Group 1: `BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '15s';`, then:
     - nullable `ADD COLUMN` for `documentType`, `documentNumber`, `name`, `phone`, `lastDelivery` and `lastBilling`;
     - `ADD COLUMN "updatedAt" timestamptz NOT NULL DEFAULT now()`;
     - every CHECK as `NOT VALID`;
     - `COMMIT;`.
   - All column adds are catalog-only (`now()` is a non-volatile default), so the ACCESS EXCLUSIVE lock lasts milliseconds. `lock_timeout` bounds the wait behind open transactions.
   - Group 2: `BEGIN; SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '30s'; ALTER TABLE "Customer" VALIDATE CONSTRAINT …` for each CHECK, then `COMMIT;`. `VALIDATE` takes SHARE UPDATE EXCLUSIVE, which does not block reads, inserts or FK checks.
   - Recovery comment, as in precedent `20261031195443`: a failure in group 2 leaves the migration half-applied (group 1 committed), so a redeploy would fail on `ADD COLUMN`. Run the `VALIDATE CONSTRAINT` statements by hand, then `prisma migrate resolve --applied <migration>`.
2. **`add_customer_document_unique`**: `CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Customer_companyId_documentType_documentNumber_key" ON "Customer" ("companyId", "documentType", "documentNumber")`, alone in its file.
   - It follows the `20261031195431` precedent: `RESET lock_timeout; RESET statement_timeout;`, a recovery note (`DROP INDEX CONCURRENTLY IF EXISTS …; prisma migrate resolve --rolled-back …; deploy again`), and a check of `pg_index.indisvalid` after deploy.
   - All rows have NULL documents, so the build cannot fail on duplicates.
3. **`add_customer_phone_unique`**: the same for `"Customer_companyId_phone_key" ON "Customer" ("companyId", "phone")`.

The unique indexes are the names Prisma expects for `@@unique([companyId, documentType, documentNumber])` and `@@unique([companyId, phone])`. No `ADD CONSTRAINT … USING INDEX` is needed, because Prisma models `@@unique` as a unique index and the schema stays drift-free.

| Column on `Customer` | Type | Rule |
|---|---|---|
| `documentType` | `text NULL` | `CHECK ("documentType" IN ('national_id','foreign_id','passport'))` |
| `documentNumber` | `text NULL` | `CHECK (("documentType" IS NULL) = ("documentNumber" IS NULL))`; `CHECK ("documentNumber" ~ '^[A-Z0-9]{1,12}$')` |
| `name` | `text NULL` | `CHECK (char_length("name") BETWEEN 1 AND 120)` |
| `phone` | `text NULL` | `CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$')` |
| `lastDelivery` | `jsonb NULL` | `{ districtCode, address }`, parsed with Zod on read |
| `lastBilling` | `jsonb NULL` | `orderBillingSchema`, parsed on read |
| `updatedAt` | `timestamptz NOT NULL DEFAULT now()` | Set on every write |

Other persistence rules:
- Tenant RLS policies on `Customer` stay as they are. No new FK and no index on `Order`.
- Development and production data: nothing is deleted or converted. Existing customers keep NULL data.
- Rows read: `customerRowSchema` (Zod) validates every column. An invalid `lastBilling` or `lastDelivery` is read as `null` and logged with `customer_stored_data_invalid`. An invalid identity column returns `INVALID_STORED_DATA`.

Search SQL (company-scoped by RLS and an explicit `"companyId" =`):

```sql
WHERE "companyId" = $c AND name IS NOT NULL
  AND (starts_with("documentNumber", upper($q)) OR starts_with(phone, '+' || $q) OR starts_with(phone, '+' || $dial || $q))
ORDER BY "updatedAt" DESC, id LIMIT 21
```

- When `q` starts with `+`, only `starts_with(phone, $q)` applies.
- `starts_with` is leakproof, so a later `COLLATE "C"` index can serve it under RLS. `LIKE` (`textlike`) is not leakproof.
- `q` is limited to `[A-Za-z0-9+]`.

## 8. Contracts between applications

The changes are in place: there is no production, and contracts are not versioned.

**New `shared/contracts/customers.ts`:**

```ts
export const customerDocumentTypes = ["national_id", "foreign_id", "passport"] as const;
export const customerDocumentSchema = z.strictObject({
  type: z.enum(customerDocumentTypes),
  number: z.string().transform(v => v.replace(/\s+/g, "").toUpperCase()),
}).superRefine(checkBillingDocumentNumber);                 // extracted from checkOrderBilling
export const customerSearchRequestSchema = z.strictObject({ q: z.string().transform(stripSpaces).pipe(z.string().regex(/^\+?[A-Za-z0-9]{3,20}$/)) });
export const customerSummarySchema = z.strictObject({
  id: z.uuid(), name: z.string(), phone: z.string().regex(internationalPhonePattern).nullable(),
  document: customerDocumentSchema.nullable(), lastBilling: orderBillingSchema.nullable(),
});
export const customerSearchResponseSchema = z.strictObject({ customers: z.array(customerSummarySchema).max(20), truncated: z.boolean(), hasCustomers: z.boolean() });
export const customerConflictsRequestSchema = z.strictObject({ phone: z.string().regex(internationalPhonePattern), document: customerDocumentSchema.nullable().optional() });
export const customerConflictsResponseSchema = z.strictObject({ byPhone: customerRefSchema.nullable(), byDocument: customerRefSchema.nullable() }); // customerRef = { id, name }
export const orderCustomerResponseSchema = z.strictObject({ customer: z.strictObject({ id: z.uuid(), name: z.string().nullable(), phone: …nullable(), document: customerDocumentSchema.nullable() }).nullable() });
export function placeSearchText(text: string, phoneCountry: string): Readonly<{ field: "document" | "phone"; value: string }> | null;
```

| Route | Mount | Request → response | Errors |
|---|---|---|---|
| `POST /api/customers/search` | `/api`, `loadApiAccess` (seller) | `customerSearchRequestSchema` → `customerSearchResponseSchema` | 400 `INVALID_REQUEST`, 503 `PERSISTENCE_UNAVAILABLE` |
| `POST /api/customers/conflicts` | same | `customerConflictsRequestSchema` → `customerConflictsResponseSchema` | 400, 503 |
| `GET /api/orders/:id/customer` | orders API routes (`/:id` naming, like `/:id/aggregate`) | → `orderCustomerResponseSchema` | 404 `ORDER_NOT_FOUND`, 503 |

**Modified `shared/contracts/orders.ts`:**

```ts
export const orderCustomerInputSchema = z.union([
  z.strictObject({ customerId: z.uuid(), name: buyerName, phone: e164 }),                       // picked
  z.strictObject({ name: buyerName, phone: e164, document: customerDocumentSchema.optional() }), // typed; {name, phone} from installed apps stays valid
]);
// completeOrderSchema.customer and the pending-order selection use orderCustomerInputSchema.optional()
```

- `orderAggregateSchema` does not change (section 2).
- `CUSTOMER_NOT_FOUND` answers 422 on order creation.

**Modified `shared/contracts/order-checkout.ts`:**

```ts
checkoutBuyerSchema = z.strictObject({ name, phone, document: customerDocumentSchema.nullable().optional() }); // missing = null (pages opened before the deploy)
checkoutInvoiceSchema = z.strictObject({ taxId: z.string().transform(stripSpaces) /* tax_id check */, name: z.string().trim().min(1).max(200), address: z.string().trim().max(200).nullable() /* blank becomes null */ });
// confirmCheckoutSchema and confirmCheckoutDeliverySchema add invoice: checkoutInvoiceSchema.nullable().optional(); missing = null
checkoutLookupSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("document"), document: customerDocumentSchema }),
  z.strictObject({ kind: z.literal("phone"), phone: e164 }),
]);
checkoutLookupResponseSchema = z.strictObject({ match: z.strictObject({ name: z.string(), phone: e164.nullable().optional() }).nullable() });
```

- `publicCheckoutSchema` adds the seller-entered prefill: `buyer.document` and `invoice`, derived from the order billing. A personal document goes to `document`; a `tax_id` goes to `invoice`.
- Checkout route action:
  - `intent` is read first, and the matching operation is bound: `confirm_checkout`, or the new `lookup_checkout_customer`, added to the closed operation list in `docs/checkout.md` on merge.
  - The lookup runs in its own fetcher and returns `checkoutLookupResponseSchema` data, so the existing `shouldRevalidate` skips the loader.
  - The no-JS form path replaces its exact count of 4 fields with an allowed-field-set check. It accepts the optional document and invoice fields, so a buyer without JS can still ask for a factura. The lookup is a JS-only enhancement.
- Both sides parse with these schemas.

**Order edit (web only, `order-edit-schemas.ts`):** `customer` adds `target: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("existing"), customerId: z.uuid() }), z.strictObject({ kind: z.literal("new"), document: customerDocumentSchema.nullable() })]).optional()`. A `target` with `value: null` is refused with 400. `PHONE_BELONGS_TO_OTHER_CUSTOMER` returns 409 with `{ customer: { id, name } }`. `CUSTOMER_NOT_FOUND` returns 422.

## 9. Events and cross-feature integration

There are no new events and no jobs. Everything happens synchronously inside the transaction that owns the business write, as the product requires: «the customer is resolved inside the same save as the order».

| Capability | Owner, entry point | Consumer | Runs |
|---|---|---|---|
| `settleCheckoutCustomer`, `settleTypedCustomer`, `correctCustomer`, `findCustomerForOrder`, `rememberOrderDetails`, `lookupCustomer` | customers, `customers/composition.ts` | orders composition | Inside the orders transaction (`joinActiveTransaction`) |
| `moveContactToCustomer` | contacts, new `contacts/composition.ts` | orders composition | Inside the orders transaction, after the contact lock |
| `lockContact`, `ensureCustomerForContact` | contacts, existing `contacts/index.ts` (unchanged) | orders composition | As today |
| `searchCustomers`, `findCustomerConflicts` | customers | its own presentation routes | Their own read transaction |

Existing events (order stock events, checkout confirmation side effects) do not change. Customer writes publish nothing.

## 10. Mobile

| Layer | File | Change |
|---|---|---|
| domain | `src/features/customers/domain/customer.ts` (new) | `CustomerSummary` and `CustomerDocument` as plain domain types (the API adapter parses them with the shared contracts). The search state machine: idle, too short, searching, results, empty, no customers, error, truncated. |
| domain | `src/features/orders/domain/order-draft.ts` | `DraftCustomer` becomes `{ kind: "picked"; customerId; name; phone; document; lastBilling } \| { kind: "new"; name; phone; document }`. The submission maps to `orderCustomerInputSchema`. |
| application | `src/features/customers/application/search-customers.ts` (new) | 250 ms debounce, minimum 3 characters. A new search aborts the previous request (`AbortController`). |
| application | `src/features/orders/application/pending-order-sync.ts` | Sends the draft customer union. Queued entries with the old `{ name, phone }` remain valid typed customers. |
| infrastructure | `src/features/customers/infrastructure/customer-api.ts` (new) | `POST /api/customers/search` and `/conflicts`, parsed with the shared schemas, with abort signals. |
| infrastructure | `src/features/orders/infrastructure/order-api.ts` | `GET /api/orders/:id/customer` for the detail line. Not called when the order has no buyer (Público general). |
| presentation | `src/features/customers/presentation/customer-sheet.tsx`, `customer-form.tsx` (new) | Search sheet, plus the «Nuevo cliente» and «Completar cliente» form with the phone country selector (`phone-field.tsx`, shared UI in `src/components/`) and the online duplicate check. The prefill comes from the shared `placeSearchText` with the selected country. Rows are at least 48 dp, with accessible names. |
| presentation | `src/features/orders/presentation/order-customer-card.tsx` | Three-line card, the «Facturación: …» line, «Nuevo cliente» as second line, «Cambiar cliente», «Quitar cliente». The recipient prefill rule is unchanged. |
| presentation | `order-detail-screen.tsx`, `order-buyer.tsx` | The «Datos actuales del cliente» line when the current name or phone differ from the copy. «sin celular» when the phone is null. |
| composition | `src/features/customers/composition.ts` (new) | Wires the API client. Orders presentation receives the sheet through composition. |
| i18n | `src/i18n.ts` | Every new visible text. |

There is no local SQLite migration: the pending queue stores the submission JSON, and the old shape still parses.

| Situation | Decision |
|---|---|
| Search fails or offline | Error state with «Reintentar». «Nuevo cliente» stays available. Nothing is queued for search. |
| Duplicate check fails or offline | Skipped. The sale saves with the typed customer and core resolves it at sync. |
| Picked customer saved offline | Queued with `customerId`. At sync, core verifies it. `CUSTOMER_NOT_FOUND` is a permanent failure, shown in the pending review like other rejections. |
| Typed customer matched at sync | Core ties the order to the existing customer. The detail shows «Datos actuales del cliente». |
| Retry of an in-doubt sync | Order creation is idempotent by order id, as today. Resolution runs only in the transaction that creates the order, so no duplicate customer is created. |

## 11. Transactions and concurrency

**Checkout confirmation:**
1. `withinTransaction(companyId)` sets the RLS company scope. The checkout transaction runs with `lockTimeoutMs: 2000` and `statementTimeoutMs: 3000` (`producerOptions`), the same as the edit and stock producers.
2. When the order's buyer has a `contactId` (read without a lock), `lockContact` (`SELECT … FOR UPDATE` on `Contact`).
3. `findOrderForUpdate` locks the order row. A repeated confirmation exits here with `changed: false`.
4. The existing validations and the delivery write: rating, total check, delivery persistence. `TOTAL_CHANGED`, `RATE_UNAVAILABLE` and `DELIVERY_LOCKED` exit here, without the identity lock and without customer writes.
5. `lockIdentity`: `set_config('lock_timeout', '2000ms', true)` (the statement limit stays 3000 ms), then `pg_advisory_xact_lock` on `customer_identity:<companyId>`. A timeout becomes `PERSISTENCE_UNAVAILABLE` (retryable, logged as `customer_identity_lock_timeout`).
6. One candidate read, then one customer write.
7. `setOrderCustomer`, `moveContactToCustomer` (conditional update), the billing, buyer and confirmation writes, and `rememberOrderDetails`.
8. Commit. The existing after-commit effects run as today.

**`editOrder`:** contact lock (only when the request has a `customer` part and the order has a chat contact) → timed order lock → revision, lock, billing and delivery validation → identity lock (only for correction, resolution or a `new` target) → writes, including the contact move. The restructuring of the transaction start is part of T4.

**Order creation:** existing validations → company counter row update → identity lock (typed customers only) → writes. Creation already serializes per company on the counter row, so the identity lock adds no contention there. `createOrder` keeps its `pendingTransaction`; the identity wait is still bounded because `lockIdentity` sets its own `lock_timeout`.

What each lock guarantees:
- The contact lock serializes against chat message handling, which takes locks in the same order (contact → order). This avoids deadlocks and prevents a chat order from being created while its contact moves.
- The order lock serializes two confirmations or edits of the same order.
- The identity lock serializes every identity write of the company, and it is held only for the final writes. Two checkouts with the same new DNI never both insert: the second sees the first's customer after the first commits.
- The unique indexes are the backstop. A `P2002` on `Customer` maps to `PERSISTENCE_UNAVAILABLE` and is logged as `customer_identity_conflict`. It cannot happen while every writer takes the lock.

`rememberOrderDetails` writes only non-unique columns and takes no identity lock. The customer row lock taken by its `UPDATE` comes after any identity lock in the same transaction.

Duplicate policy: there are no merges. Writes in different companies never contend, because the lock key includes `companyId`.

## 12. Code organization

| File | Change |
|---|---|
| `apps/core/prisma/schema.prisma` and migrations `add_customer_identity_columns`, `add_customer_document_unique`, `add_customer_phone_unique` | Columns and indexes from section 7. |
| `apps/core/src/features/customers/domain/customer.ts`, `resolution.ts`, `customer-updates.ts` (new) | Types, parsers and pure rules. |
| `apps/core/src/features/customers/application/settle-customer.ts`, `correct-customer.ts`, `search-customers.ts`, `find-customer-conflicts.ts`, `remember-order-details.ts` (new) | Use cases. |
| `apps/core/src/features/customers/infrastructure/customer-repository.ts` (new) | Row schema, SQL, the advisory lock, `loadCandidates`. Joins the active transaction. |
| `apps/core/src/features/customers/presentation/api-routes.ts` (new) | `/search` and `/conflicts`, mounted at `/api/customers` in `apps/core/src/app.ts`. |
| `apps/core/src/features/customers/composition.ts` (new) | Exposes the capabilities of section 9. Derives `dialCode` from `Company.country`. No `index.ts`. |
| `apps/core/src/features/contacts/composition.ts` (new), `domain/contact.ts`, `infrastructure/contact-repository.ts` | `moveContactToCustomer`. `CustomerId` is re-exported from customers. `index.ts` is not extended. |
| `apps/core/src/features/orders/domain/order-customer.ts` (new, T0) | `OrderCustomerInput`, `CheckoutInvoice`. |
| `apps/core/src/features/orders/domain/checkout-billing.ts` (new, T3) | `decideCheckoutBilling`. |
| `orders/domain/order-state-machine.ts`, `order-edit.ts`, `order-revisions.ts` | `OrderAggregate.customerId` (T0). `EditCustomerTarget`, the applied check and revision include `customerId` (T4). |
| `orders/presentation/order-json.ts` | `customerId` added to the excluded keys of `toOrderAggregateJson` (T0). |
| `orders/application/checkout.ts`, `create-order.ts`, `create-complete-order.ts`, `register-immediate-sale.ts`, `edit-order.ts`, `set-delivery.ts`; new `read-order-customer.ts`, `lookup-checkout-customer.ts` | Use case changes from section 5. |
| `orders/infrastructure/order-repository.ts`, `checkout-repository.ts` | `savePendingOrder` takes `customerId` for every order. New `setOrderCustomer`, `findOrderContact`, `findOrderCustomer` (join) and `findCheckoutState`. `customerId` is read into the aggregate. |
| `orders/presentation/api-routes.ts`, `order-edit-schemas.ts` | `GET /:id/customer`, `target` on edit, new error mapping. |
| `orders/composition.ts` | Wires the customers and contacts capabilities. Checkout transactions get `producerOptions`. The `edit_order` transaction start is restructured. Logs the customer events. |
| `shared/contracts/customers.ts` (new), `orders.ts`, `order-checkout.ts`; `shared/orders-billing.ts` | Contracts from section 8. Extracts `checkBillingDocumentNumber`. |
| `apps/core/src/shared/infrastructure/logger.ts` | Redaction keys from section 13. |
| `apps/core/app/routes/checkout.tsx`, `app/components/checkout-sections.tsx`, `app/checkout-recipient.ts` | Document, «Necesito factura», the lookup intent, operation and fetcher, the autocomplete note, the no-JS field set. |
| `apps/core/src/features/customers/presentation/customer-search.tsx`, `customer-form.tsx` (new, T5) | Web search with keyboard navigation and aborted superseded requests. The «Nuevo cliente»/«Completar cliente» form. Used by the orders presentation. |
| `orders/presentation/order-view-state.ts`, `order-customer-card.tsx`, `order-view.tsx` (T5) | `CustomerDraft` becomes the union of section 6. The card gets search, pick, Nuevo cliente, Cambiar and Quitar cliente; the submission maps to `orderCustomerInputSchema`. `app/routes/order-new.tsx` only passes the new shape through its action. |
| `orders/presentation/saved-customer-card.tsx`, `edit-customer-form.ts`, `order-view-saved.tsx` (T7) | «Datos actuales del cliente». The Editar cliente customer line, Cambiar cliente (search and Nuevo cliente), the conflict with Cambiar a, the edit `target`, and the toasts. |
| `app/routes/order-detail.tsx` | T4: `editInputOf` parses `target` and the action maps the new errors. T7: the loader reads `readOrderCustomer` in parallel with the order. |
| `apps/core/app/locales.ts`, `apps/mobile/src/i18n.ts` | Every new visible text, as i18n keys. |

## 13. Observability

Business events are logged once, by the orders composition, where the result is known. Customers infrastructure logs only its own failures.

| Event | Level | Where | Fields |
|---|---|---|---|
| `customer_resolved` | info | orders: checkout, creation, edit | `["companyId","orderNumber","customerId","outcome","source"]` |
| `customer_identity_updated` | info | orders: checkout, edit | `["companyId","orderNumber","customerId","written","source"]` |
| `customer_checkout_phone_taken` | info | orders: checkout | `["companyId","orderNumber","customerId"]` |
| `order_customer_phone_conflict` | info | orders: edit | `["companyId","orderId","customerId","otherCustomerId"]` |
| `order_customer_assigned` | info | orders: edit | `["companyId","orderId","fromCustomerId","toCustomerId","target"]` |
| `customer_contact_moved` | info | orders: checkout, edit | `["companyId","orderNumber","contactId","fromCustomerId","toCustomerId","moved"]` |
| `customer_search_completed` | debug | customers: search | `["companyId","resultCount","truncated","durationMs"]` |
| `checkout_customer_lookup` | info | orders: lookup | `["companyId","orderNumber","kind","matched","state"]` |
| `customer_identity_lock_timeout` | warn | customers repository | `["companyId","operation"]` |
| `customer_stored_data_invalid` | error | customers repository | `["companyId","customerId","field"]` |
| `customer_identity_conflict` | error | customers repository | `["companyId","constraint"]` |
| `customer_write_failed` | error | orders use cases | `["companyId","orderNumber","operation","errorCode"]` |

- `source` is one of `checkout`, `seller_sale`, `installed_app`, `edit_order`. `outcome` is a `ResolutionOutcome` or `kept`.
- Checkout and lookup events never carry `orderId`: it is the checkout's access credential (`docs/checkout.md`, guide 8.3). Seller-only events (`edit_order`) keep `orderId`, as the existing `edit_order` log does.
- `logger.ts` redaction adds `document`, `documentNumber`, `taxId`, `billing`, `lastBilling`, `lastDelivery`, `invoice` and `q`. The generic key `number` is not redacted: invoicing logs receipt numbers under it. Later tasks log document numbers only under `documentNumber`, never under a bare `number`.
- Never logged: names, phones, document numbers or types, the search text, RUC, razón social, addresses or lookup inputs.
- The volume of `checkout_customer_lookup` per `orderNumber` is the signal to watch until 6j954XqVGgmV6mW3 ships.

## 14. Tests

### Core unit (Vitest, fakes)

`customers/domain/resolution.test.ts`
- `test("uses the customer that owns the document even when the phone belongs to another")`
- `test("adds the document to a phone-only customer without document")`
- `test("creates a customer with the document and no phone when the phone belongs to a customer with another document")`
- `test("creates a customer with document and phone when nothing matches")`
- `test("matches by phone when no document is given")`
- `test("fills the empty contact customer instead of creating one when nothing matches")`
- `test("never treats a tax identifier as a customer document")`

`customers/domain/customer-updates.test.ts`
- `test("checkout writes the confirmed name and a free phone in one change")`
- `test("checkout keeps the customer's phone when the confirmed phone belongs to another customer")`
- `test("checkout adds a free document only to a customer without document")`
- `test("seller correction refuses a phone owned by another customer with its id and name")`
- `test("seller correction writes only the changed fields")`

`customers/domain/customer.test.ts` and `shared/contracts/customers.test.ts`
- `test("normalizes document numbers without spaces and in uppercase")`
- `test("rejects a DNI that is not 8 digits")`
- `test("normalizes a search query by removing spaces and rejects fewer than 3 characters")`
- `test("placeSearchText puts a valid national id in the document and a valid national number in the phone of the selected country")`
- `test("placeSearchText places text that fits neither nowhere")`

`orders/domain/checkout-billing.test.ts`
- `test("checkout invoice becomes tax billing with the typed fiscal address")`
- `test("empty fiscal address falls back to the customer's last fiscal address for the same tax identifier only")`
- `test("unchecked invoice with a document bills the document with the buyer's name and no address")`
- `test("unchecked invoice without document keeps seller billing but removes a seller tax identifier")`

`orders/domain/order-edit.test.ts` and `order-revisions.test.ts`
- `test("an assign whose name and phone equal the copy is not considered applied")`
- `test("a Nuevo cliente target is never considered applied")`
- `test("the customer revision changes when the order moves to another customer")`

`orders/application/checkout.test.ts`
- `test("confirming an order without customer resolves it and ties the order")`
- `test("confirming an order that already has a customer never moves it and updates its name")`
- `test("a repeated confirmation writes no customer")`
- `test("a confirmation failing with TOTAL_CHANGED takes no identity lock and writes no customer")`
- `test("a chat order on an empty contact customer moves the contact to the resolved customer")`
- `test("a chat order whose seller set a home delivery records it on the customer resolved at checkout with keep")`
- `test("unchanged seller tax billing confirmed at checkout becomes the customer's last billing")`
- `test("lookup returns no match for a confirmed or cancelled checkout")`
- `test("lookup by phone returns only the name")`
- `test("an invoice without razón social is refused with INVALID_BUYER and nothing is confirmed")`
- `test("a confirmation posted without document and invoice keys confirms as before")`

`orders/application/create-order.test.ts`
- `test("a picked customer ties the order, copies its last billing and writes nothing into its identity")`
- `test("a picked customer of another company fails with CUSTOMER_NOT_FOUND")`
- `test("a typed customer from the installed app is resolved by phone")`
- `test("a typed customer matched by phone keeps its name")`
- `test("a new order with home delivery records it on its customer")`
- `test("repeating an in-doubt creation returns the saved order and creates or writes no customer")`

`orders/application/edit-order.test.ts`
- `test("a changed phone corrects the same customer")`
- `test("a changed phone owned by another customer fails with PHONE_BELONGS_TO_OTHER_CUSTOMER and writes nothing")`
- `test("assigning a customer whose name and phone equal the copy still moves the order")`
- `test("a correction sent with the revision from before another seller moved the order fails with ORDER_CHANGED")`
- `test("assigning a customer moves the order, records its current delivery and billing on the new customer and writes neither identity")`
- `test("saving only billing writes no customer name or phone and records the last billing")`
- `test("typing name and phone on an order without customer resolves it by phone")`
- `test("emptying a chat order returns it to the contact's customer")`
- `test("Nuevo cliente in Cambiar cliente moves the order to a new customer and leaves the previous one unchanged")`
- `test("Nuevo cliente with a document on a phone-only match adds the document")`
- `test("picking a customer for a chat order on an empty contact customer moves the contact")`
- `test("Nuevo cliente on a chat order on an empty contact customer fills it when nothing matches")`
- `test("an edit with only item parts takes no contact lock")`
- `test("saving an old order without changing name or phone keeps the customer's newer phone")`

`orders/application/set-delivery.test.ts`
- `test("a home delivery records the customer's last delivery and agency does not")`

Web unit (`app/routes/checkout.test.ts`)
- `test("a late lookup response does not overwrite a field the buyer typed after leaving the document")`
- `test("the lookup intent binds lookup_checkout_customer and does not revalidate the loader")`
- `test("a document that matched nobody triggers no phone lookup")`
- `test("a match fills only empty Nombre and Teléfono, shows the note only when a field was filled, hides it when the buyer edits a filled field, and never fills razón social or Necesito factura")`

Web unit (`orders/presentation/saved-customer-card.test.tsx`)
- `test("an in-doubt Cambiar a whose fields equal the copy closes as saved only when the current customer is the target")`

Web unit (`orders/presentation/order-view-state.test.ts`, `order-json.test.ts`)
- `test("Quitar cliente returns the draft to none and the dirty check sees a kind change")`
- `test("an aggregate with customerId serializes through orderAggregateSchema without it")`

### Core integration (Vitest + Postgres)

`customers/infrastructure/customer-repository.integration.test.ts`
- `test("unique document and unique phone per company, the same values allowed in another company")`
- `test("loadCandidates uses the company unique indexes as the tenant role")` (EXPLAIN)
- `test("an identity lock wait beyond 2000 ms returns PERSISTENCE_UNAVAILABLE in a transaction without lock_timeout")`
- `test("two concurrent resolutions of the same new document create one customer")`
- `test("a unique violation on Customer maps to PERSISTENCE_UNAVAILABLE")`
- `test("search matches document and phone prefixes with and without dial code, limited to 20 and company-scoped")`
- `test("hasAnyCustomer ignores empty contact customers")`
- `test("remembering an unchanged last delivery does not touch updatedAt")`
- `test("an invalid stored last billing reads as null and is logged")`

`orders/application/checkout.integration.test.ts`
- `test("checkout with document and invoice ties the customer, adds the document and saves tax billing in one transaction")`
- `test("a failed confirmation leaves no customer created")`
- `test("concurrent chat message and checkout on the same contact do not deadlock")`
- `test("lookup answers the same no match for another company's customer and for an unknown document")`

`orders/application/edit-order.integration.test.ts`
- `test("Editar cliente switch keeps both customers unchanged")`
- `test("concurrent chat message and edit on the same chat order do not deadlock")`

`orders/presentation/api-routes.integration.test.ts`
- `test("POST /api/orders accepts the legacy {name, phone} customer and the response still parses with the current aggregate schema")`
- `test("GET /api/orders/:id/customer returns current customer data and 404 for another company's order")`

`customers/presentation/api-routes.integration.test.ts`
- `test("POST /api/customers/search requires a seller session and never returns another company's customers")`
- `test("POST /api/customers/conflicts returns the owners of the phone and the document")`

### Mobile (Jest + React Native Testing Library)

- `customer-sheet.test.tsx`
  - `test("searching 4567 lists Carla with DNI and phone and picking fills the card")`
  - `test("shows Escribe al menos 3 caracteres below three characters")`
  - `test("no results offers Nuevo cliente with 999888777 in Celular")`
  - `test("a new search aborts the previous request")`
- `customer-form.test.tsx`
  - `test("online duplicate shows Ya existe Carla Ríos con ese celular with Usar Carla Ríos")`
  - `test("a picked customer without phone opens Completar cliente and keeps the data on the order only")`
- `pending-order-sync.test.ts`
  - `test("an offline Nuevo cliente is sent as a typed customer")`
  - `test("a legacy queued {name, phone} entry still syncs")`
- `order-detail-screen.test.tsx`
  - `test("shows Datos actuales del cliente when the current phone differs and sin celular when it is missing")`
  - `test("does not request the current customer for a Público general order")`

### Web E2E (Playwright through Vitest, happy path only)

`tests/e2e/customers.spec.ts`
- `test("seller picks a searched customer in a new sale and the buyer confirms with DNI and Necesito factura")`
- `test("seller corrects a customer's phone in Editar cliente and sees Cliente guardado")`

### Pending manual checks

- On the Android emulator (`orca emulator`):
  - the mobile sheet, card, offline sale with Nuevo cliente, sync and detail line;
  - the installed release APK from `origin/main` creating a sale against this branch (AC24).
- Web keyboard navigation in search (↓ ↑ Enter Esc) and screen reader announcements.
- After deploying the migrations, `pg_index.indisvalid` for both unique indexes.

## 15. Limits and checks during implementation

- **Out of this design (product scope):** name search, customer merge or backfill, the Clientes screen, order count, document provider lookup, the rate limit (6j954XqVGgmV6mW3), delivery prefill, mobile editing of a saved order's customer, and the agency recipient's document.
- **Deferred index:** `Order(companyId, customerId)` goes to the task that lists orders per customer. Nothing here reads orders by customer.
- **Existing country-rule breach (task D1, not in this scope):** `shared/orders-billing.ts` holds the Peru document formats (`^\d{8}$`, `^[12]\d{10}$`).
  - Proposed separate task: move them to `shared/countries/peru/`, behind a document-format interface selected by composition and used by billing, customer documents and `placeSearchText`.
  - This design only extracts the per-type check and reuses it. It adds no new country literal, including in the Nuevo cliente prefill.
  - Browser and mobile consumers of those formats grow, against founder memory 1434d66a («browser forms never validate with a country's rules»). Existing: `order-detail.tsx`, `edit-customer-form.ts`. New, as a deliberate product requirement (on-blur format errors and the DNI prefill): the checkout document and invoice blur errors, the web and mobile Nuevo cliente form, and `placeSearchText`. D1 must cover all of them.
- **Prefill deviation from the product text:** the product says «8 digits → DNI; 9 digits starting with 9 → Celular». `placeSearchText` derives both from existing helpers instead.
  - In Peru, 8 digits still go to DNI.
  - Any digit string that forms a valid international number with the selected country goes to Celular, so some short or non-9 numbers also go there.
  - Text with letters goes nowhere.
- **Existing ownership breach (task D2, not in this scope):** `ensureCustomerForContact` in `contacts` inserts `Customer` rows. Proposed separate task: contacts calls a customers capability, `createEmptyCustomer`. The same task can move `lockContact` and `ensureCustomerForContact` out of the `contacts/index.ts` barrel.
- **Existing country-specific type:** `PeruDistrictCode` in the order home destination. `lastDelivery` stores the same `districtCode` string, so no new breach is added.
- **Verify when implementing:**
  - that `prisma migrate dev` output is rewritten into the three migrations of section 7, and that `prisma migrate diff` shows no drift afterwards;
  - that `starts_with` is served by a `COLLATE "C"` btree index on the deployed PostgreSQL version before that index is ever added (verified with `EXPLAIN` as the tenant role);
  - that `hashtextextended` advisory locks work for the tenant role (`app_user`), as they already do for assistants, and honor `lock_timeout`;
  - that the checkout transaction accepts `producerOptions` without hitting Prisma's 5000 ms timer;
- **Scale limit:** search scans the company's customers (contact customers included) without an index. The trigger is in section 2.

## 16. Implementation plan

### Order and parallelism

```text
Wave 0: T0 ─┬─▶ Wave 1: T1, T2, T3, T4 (parallel)
            │
Wave 2: T5 (after T1, T2) · T6 (after T1, T2)
Wave 3: T7 (after T4, T5)
```

Expected overlaps between parallel tasks, merged in this fixed order: T1 → T2 → T4 → T3.
- `orders/composition.ts` (T1, T3, T4): each task adds its own wiring block.
- `orders/presentation/api-routes.ts` (T1 error mapping, T2 `GET /:id/customer`).
- `apps/core/app/locales.ts` (T3, T5, T7): each task appends keys in its own section.

T0 creates every shared type file, so no two tasks create the same file.

Every task puts all visible texts in i18n keys. Hardcoded user-facing strings are blockers.

### T0. Customer identity core: schema, contracts and customers capabilities

**Scope:**
- The three migrations from section 7.
- The `customers` feature: domain, resolution and update rules, the repository with the advisory lock and `loadCandidates`, and `rememberOrderDetails` with `IS DISTINCT FROM`. The capabilities `settleCheckoutCustomer`, `settleTypedCustomer`, `correctCustomer`, `findCustomerForOrder` and `lookupCustomer`. Exposed in `customers/composition.ts`.
- `CustomerId` moved and re-exported by contacts. The new `contacts/composition.ts` with `moveContactToCustomer`.
- Shared contracts: `shared/contracts/customers.ts` (including `placeSearchText`), the `orderCustomerInputSchema` union, the checkout contract fields (`document`, `invoice`, lookup schemas), and the extracted `checkBillingDocumentNumber`.
- `orders/domain/order-customer.ts` types.
- `OrderAggregate.customerId` read from `Order.customerId`, and excluded in `toOrderAggregateJson`. `setOrderCustomer`, `findOrderContact` and `findOrderCustomer` in the order repository.
- The logger redaction keys.

**Out of scope:** use case changes in orders, routes and UI.

**Acceptance criteria:**
1. Customer A holds DNI 45678912 and customer B holds +51977909427. Settling (DNI 45678912, +51977909427) returns A with `matched_document`, and B keeps its phone.
2. Settling (DNI 45678912, +51977909427) against a phone-only customer adds the document to it.
3. Two parallel resolutions of a new DNI in the same company yield one customer. The same DNI in another company is a separate customer.
4. A `tax_id` document fails to parse as a customer document.
5. Existing contracts still parse `{ name, phone }` as a typed customer.
6. The migrations apply on a database with existing `Customer` rows. Both unique indexes are valid, and `prisma migrate diff` shows no drift.
7. An order with `customerId` still serializes through the unchanged `orderAggregateSchema`, so every order endpoint (installed APK included) answers as before.
8. `loadCandidates` is served by the company unique indexes as the tenant role, and an identity lock wait is bounded at 2000 ms even in a transaction without `lock_timeout`.

**Tests:**
- unit: `resolution`, `customer-updates`, `customer`/`placeSearchText`, the `order-json` serialization title;
- integration: `customer-repository.integration.test.ts`.

**Depends on:** nothing.

### T1. Seller sales tied to customers (core)

**Scope:**
- `createOrderInTransaction` and its three callers handle picked and typed customers, copy `lastBilling`, and record the order's delivery and billing on its customer.
- `POST /api/orders`, `/pending`, `/immediate-sale` and web `order-new.tsx` accept `orderCustomerInputSchema`.
- `CUSTOMER_NOT_FOUND` mapping.
- Creation logs.

**Out of scope:** web and mobile pickers (T5, T6), checkout, edit.

**Acceptance criteria:**
1. AC24: the installed app's `{ name, phone }` sale is tied to the customer with that phone, and the response parses with the unchanged aggregate schema.
2. AC16: a picked customer with last billing RUC 20601234567 yields an order with that billing, and the customer's identity is unchanged.
3. AC13, core part: a typed «Rosa Díaz» with Carla's phone is tied to Carla, and Carla's name stays «Carla Ríos».
4. A complete order with home delivery records the customer's last delivery.

**Tests:**
- unit: `create-order.test.ts`;
- integration: the legacy title in `api-routes.integration.test.ts`.

**Depends on:** T0.

### T2. Seller customer search, conflicts and current customer API

**Scope:**
- `searchCustomers` (with `starts_with` and `hasAnyCustomer` ignoring empty customers) and `findCustomerConflicts`.
- The `/api/customers` routes, mounted in `app.ts`.
- `readOrderCustomer` with `GET /api/orders/:id/customer` (one join query).
- Observability for these routes.

**Out of scope:** UI.

**Acceptance criteria:**
1. «4567», «977», «+51977» and «51977» find Carla (DNI 45678912, +51977909427). «977 909», with a space, finds her too.
2. 25 matches return 20 with `truncated: true`. A company whose only customers are empty contact customers returns `hasCustomers: false`.
3. Business A's seller never gets business B's customer (AC19, seller half).
4. Conflicts for Carla's phone return `{ byPhone: { id, name: "Carla Ríos" } }`.

**Tests:**
- integration: `customers/presentation/api-routes.integration.test.ts`;
- integration: the search and `hasAnyCustomer` titles in the repository tests;
- integration: the `GET /api/orders/:id/customer` title.

**Depends on:** T0.

### T3. Checkout with personal document, Necesito factura and lookup

**Scope:**
- `confirmOrderCheckout` and `confirmCheckoutDelivery`:
  - contact lock first;
  - the customer block after the existing validations;
  - `settleCheckoutCustomer`, the contact move, `decideCheckoutBilling` (`checkout-billing.ts`);
  - recording the confirmed order's delivery and billing;
  - `producerOptions` on the checkout transaction;
  - logs with `orderNumber`.
- `lookupCheckoutCustomer` with `findCheckoutState`, as the `lookup_customer` intent with its own operation and fetcher.
- The no-JS allowed field set.
- The `publicCheckoutSchema` prefill.
- Checkout UI in `checkout.tsx` and its components:
  - document first, then the «Necesito factura» fields;
  - format errors;
  - lookup on blur, with the late-response rule;
  - the autocomplete note, announced politely.

**Out of scope:** rate limiting (6j954XqVGgmV6mW3), showing the document in the payment step.

**Acceptance criteria:** product AC 2–9, 17, 18, 19 (link half), 20, 21, 22, 23 (checkout keep case), 26 and 27 (checkout half). Each passes on a pending link of a company holding the stated customers. No checkout log line carries `orderId`.

**Tests:**
- unit: `checkout-billing`, `checkout.test.ts`, the web `checkout.test.ts` titles;
- integration: `checkout.integration.test.ts`;
- E2E: the checkout half of the first `customers.spec.ts` title.

**Depends on:** T0.

### T4. Order edit and delivery keep customers right (core)

**Scope:**
- The `editOrder` transaction start restructured: when the request has a `customer` part, contact lock before the timed order lock.
- The customer applied check and revision include `customerId`.
- The customer flow:
  - `existing` target (assign);
  - `new` target (Nuevo cliente, with its optional document and rule 2);
  - correction with conflict;
  - resolution for untied orders;
  - untying a chat order back to the contact's customer;
  - the contact move on resolution, `existing` and `new` when the order was on its empty contact customer;
  - recording the order's delivery and billing on a new customer.
- `rememberOrderDetails` in `setOrderDelivery`.
- The edit schema's `target`, and in `app/routes/order-detail.tsx`: `editInputOf` parses `target` (`customerId` branded as `CustomerId`, `document` through `customerDocumentSchema`), and the `refused` result carries the conflicting customer's `{ id, name }`, so AC7 and AC8 can be exercised from the web route.

**Out of scope:** the modal UI (T7).

**Acceptance criteria:**
1. AC14, core part: the phone fix corrects Carla.
2. AC15, core part: the conflict returns Rosa's id and name. Assigning Rosa leaves Carla unchanged, even when the typed fields equal the copy.
3. A correction sent with a revision from before another seller moved the order fails with `ORDER_CHANGED`.
4. AC27, edit half: saving only the razón social writes no customer name.
5. AC28: saving billing on an old order keeps Carla's newer phone.
6. AC23: a home delivery set by `setOrderDelivery` is recorded as the last delivery.
7. On an order tied to Carla, a `new` target «Luis Paredes · +51 911 222 333» moves the order to a new customer Luis; Carla is unchanged.
8. Picking Carla for a chat order on its empty contact customer moves the contact, so the next chat order from that contact starts on Carla.

**Tests:**
- unit: `order-edit` and `order-revisions` titles, `edit-order.test.ts`, `set-delivery.test.ts`;
- integration: `edit-order.integration.test.ts`.

**Depends on:** T0.

### T5. Web customer picker and new sale card

**Scope:**
- `customers/presentation/customer-search.tsx`: states, 250 ms debounce, 3 characters, 20 results, aborted superseded requests, keyboard ↓ ↑ Enter Esc, polite announcements.
- `customers/presentation/customer-form.tsx`: «Nuevo cliente» with the online duplicate check and the `placeSearchText` prefill, and «Completar cliente».
- `orders/presentation/order-customer-card.tsx` and `order-view-state.ts` (the `CustomerDraft` union of section 6, mounted from `order-view.tsx`): pick, Cambiar cliente, Quitar cliente, the «Facturación» line, and the WhatsApp variant without Quitar. `app/routes/order-new.tsx` passes the new submission shape through its action.

**Out of scope:** Editar cliente (T7), mobile.

**Acceptance criteria:**
1. AC10, web half: searching «4567» on the web new sale finds Carla, and saving ties the order to her.
2. AC11 and AC12 on the web.
3. AC25 on the web card.
4. A picked card shows «Facturación: RUC 20601234567 · Comercial Kira S.A.C.».

**Tests:** E2E: the seller half of the first `customers.spec.ts` title; unit: the `order-view-state` title.

**Depends on:** T1, T2.

### T6. Mobile «Cliente» sheet, card and detail line

**Scope:** everything in section 10.

**Out of scope:** editing a saved order's customer on mobile.

**Acceptance criteria:**
1. AC1, seller half: picking Carla on mobile ties the sale to the customer from her checkout.
2. AC10, mobile half.
3. AC11, AC12 and AC13 on mobile, with AC13 going through the offline queue and sync.
4. AC25 on the pending-sale review.
5. After the AC13 sync, the detail line shows «Datos actuales del cliente: Carla Ríos · +51 977 909 427», checked on the Android emulator.

**Tests:** the mobile titles in section 14.

**Depends on:** T1, T2.

### T7. Web Editar cliente and «Datos actuales del cliente»

**Scope:**
- `app/routes/order-detail.tsx`: the loader reads `readOrderCustomer` in parallel with the order.
- `orders/presentation/saved-customer-card.tsx`, `edit-customer-form.ts`, `order-view-saved.tsx`, using the `CustomerDraft` union and sending the edit `target` (`existing` for a pick or Cambiar a, `new` for Nuevo cliente).
- The «Datos actuales del cliente» line, including the «sin celular» variant.
- The in-doubt save check of `saved-customer-card.tsx`: for an `existing` or `new` target it also reads `GET /api/orders/:id/customer` and compares the customer id with the target (for `new`, a customer different from the one before the save), which also picks «Cliente guardado.» or «Pedido asignado a …». `holdsCustomer` alone cannot see a customer change.
- The modal:
  - the customer line with «Cambiar cliente», reusing T5's search and form;
  - the order's Nombre and Celular;
  - billing as the only document input of the order (the Nuevo cliente form keeps its optional customer document, sent in `target`);
  - when a picked customer is chosen and the order has no billing, the modal fills billing from that customer.
- The conflict under Celular, with «Cambiar a Rosa Díaz».
- The toasts «Cliente guardado.» and «Pedido asignado a …», through the success toast. An existing inline success message moves to the toast.

**Out of scope:** editing the customer's document.

**Acceptance criteria:**
- AC14 and AC15 end to end on the web.
- AC6, seller view: the order shows «Datos actuales del cliente» with A's phone.
- AC27, edit half: «Cliente guardado.», with no conflict.

**Tests:** E2E: the second `customers.spec.ts` title.

**Depends on:** T4, T5.

### Final verification

- `scripts/ci.sh` on the integration branch, fast and then full, green.
- The migrations are applied on a copy holding existing `Customer` rows. `indisvalid` holds for both unique indexes.
- The 28 product acceptance criteria are walked on the web (`docker compose up --build -V`), and on the Android emulator for the mobile ones.
- The installed release APK creates a sale against the branch (AC24).
- The pull request description includes:
  - before and after captures of checkout «Tus datos», the web new sale card, Editar cliente and the mobile sheet;
  - the deferred read and write risk of 6j954XqVGgmV6mW3.
- On merge:
  - `docs/order-view.md` and `docs/checkout.md` are updated as the product draft states, and the `lookup_checkout_customer` operation is added;
  - this draft is promoted per the Documentation skill.
