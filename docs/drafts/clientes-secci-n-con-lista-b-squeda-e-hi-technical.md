# Clientes section on web: technical design

**Status:** design closed, pending implementation (architecture review gate approved in round 1). Based on `docs/drafts/clientes-secci-n-con-lista-b-squeda-e-hi.md`. Base: branch `clientes-secci-n-con-lista-b-squeda-e-hi` at `3e7957c8`.

## 1. Technical goal

Core gains two seller pages, «Clientes» (`/customers`) and the customer detail (`/customers/:customerId`), plus an edit action on the detail and a **Ver cliente** link in the order view. The list reads the company's named customers in pages of 20, searched on the server by name, document prefix or phone digits, and ordered by the customer's most recent order. The detail reads one customer and lists their orders with the same projection as «Ventas». The edit writes only the changed name, phone and document of the customer, under the existing identity lock. A boleta's last billing data follows a correction of the customer's own document or name. Nothing new is stored. One index on `Order` is added so orders can be read by customer.

```text
/customers ── loader ──> customers.listCustomers ──> Customer (+ last order date from Order.customerId)
/customers/:id ── loader ──> customers.readCustomer ──> Customer
                         └─> orders.listAggregates({ customer: { kind: "customer", customerId } }) ──> Order
                ── action ──> customers.editCustomer (transaction: identity lock → candidates → revision → write)
/orders/:id ── «Cliente» section ──> link to /customers/:customerId (current customer already loaded)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Web only (core). Mobile is not touched; the mobile screen is the next task. |
| Transport | React Router loaders and an action on the two new routes, as «Ventas» and the order view. No new `/api/customers/*` JSON route in this version (see Questions 1). The loader and action payloads are validated with Zod schemas in `shared/contracts/customers.ts`, so the mobile task adds API routes that reuse the same use cases and schemas. |
| Routes | `customers` and `customers/:customerId` inside both private layouts (`public-*` and `localized-*` ids), as `orders`. Menu entry right after «Ventas». |
| Address parameters | List: `search` and `page`, the names «Ventas» uses. Detail: `page` (orders). |
| Search | One text parsed into three terms: name contains (case and accent insensitive, `unaccent(lower(…))` with `strpos`), document number starts with (spaces removed, uppercase, `starts_with`), phone contains the digits (spaces, `+` and dashes removed, `strpos`). OR between them. Under 3 characters after trimming there is no filter. The field accepts at most 120 characters (`maxLength`); a longer search in a hand-typed address matches no customer and shows the no-matches state, never a load error. |
| Search cost | No new index for search. The scan is bounded by the company. Trigger: list p95 above 300 ms in a company (initial value, adjustable). The p95 check says which of two answers it needs: a trigram index when the search predicates dominate, or a stored `lastOrderAt` on `Customer` (a data model change, maintained by order saves and moves) when computing and sorting `lastOrderAt` for every matching customer dominates, which a trigram index does not help. |
| Search in the address | Accepted per the product draft. The application logger already redacts `url`, `originalUrl` and `referer`; New Relic excludes `request.*` and `url.*`. The reverse proxy access log is outside the app and is checked during implementation (section 15). The picker keeps `POST /api/customers/search` unchanged. |
| List order | `lastOrderAt DESC NULLS LAST`, then `updatedAt DESC`, then `name`, then `id`. `lastOrderAt` is `max("Order"."createdAt")` over the orders whose `customerId` is the customer, any status. Computed in the query; not stored. |
| Reading orders from customers | The customers repository reads only `"Order"."customerId"` and `"Order"."createdAt"` (the relation `docs/customers.md` already lists under customers' persistence) to compute `lastOrderAt`. The orders of a customer are listed by orders through `listAggregates`, never by customers. |
| Order visibility | An order with `customerId` is always visible in «Ventas» (unconfirmed catalog orders have no customer), so `lastOrderAt` needs no visibility predicate. Covered by an integration test. |
| New index | `Order(companyId, customerId, createdAt DESC, id)`, built `CONCURRENTLY` in its own migration. It serves `lastOrderAt` and the detail's orders. |
| Customer's orders | `AggregateCriteria.customer` gains `{ kind: "customer"; customerId }`. Same page size (20), order (`createdAt DESC, id ASC`), JSON projection and badges as «Ventas». |
| Detail load | The customer read fails the page; the orders read does not: the loader returns `orders: { kind: "loaded", … } \| { kind: "failed" }` and **Reintentar** revalidates. |
| Not found | A malformed id, a missing customer, another company's customer and a customer without name answer the same `CUSTOMER_NOT_FOUND` (404). |
| Edit transport | `useFetcher` posting JSON to the detail route's action, wrapped by a `clientAction` that maps a lost answer with the existing `lostResponse` (`offline` / `in-doubt`), as the order view's **Editar cliente**. |
| Concurrent change | `CustomerRevision`: SHA-256 (base64url) of the canonical `{ name, phone, document }`. Not stored. The detail loader returns it; the action sends it back; a mismatch is `CUSTOMER_CHANGED` (409) with the current customer and revision. Last delivery and last billing are outside the digest. |
| Partial edit | `undefined` = not changed, `null` = removed (phone or document). The client sends only the fields the seller changed. |
| Conflicts | One error `CUSTOMER_IDENTITY_TAKEN` (409) with `phoneOwner` and `documentOwner` (each `{ id, name } \| null`), so both fields can show their message in one answer. |
| Lock | The existing per-company identity advisory lock (`lockIdentity("edit_customer")`, 2000 ms bound) for every edit that writes, inside `withinTransaction`. No customer row lock is taken. |
| Followed billing race | The billing part of the edit's `UPDATE` is conditional on the stored `lastBilling` still being the one the edit read (`IS NOT DISTINCT FROM`). An order save that rewrote the last billing in between keeps its value. |
| Last billing follow | Pure rule in `customers/domain/customer-updates.ts`, written in the same `UPDATE` as the identity. |
| In-doubt check | Client side: the dialog revalidates the detail loader and compares the customer with what was sent, as the order view. |
| Breadcrumb return | The list links pass the list URL in React Router location state (`{ from }`); the breadcrumb uses it only when it is a `/customers` list path of the same locale, otherwise `/customers`. Nothing is stored. The browser keeps the state across a reload, so a reload keeps the return (decided during implementation); paging through «Pedidos» passes the state on. |
| Last delivery text | Rendered with the order view's area text (district, province). The helper moves from `saved-delivery-card.tsx` to `apps/core/app/components/` so both screens use one function. |
| Texts | Spanish and Portuguese in `apps/core/app/locales.ts` under a new `customersSection` key, plus `orderSaved.customer.view` for **Ver cliente**. |
| Observability | Debug summaries for list and detail reads, info on a saved edit, warn on refusals, as section 13. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `Customer` table | `apps/core/prisma/schema.prisma` | `documentType`, `documentNumber`, `name` (null only on empty contact customers), `phone`, `lastDelivery`, `lastBilling`, `updatedAt`; unique `(companyId, documentType, documentNumber)` and `(companyId, phone)`; RLS by company. Reused as is. |
| `Order.customerId` | same | FK `(companyId, customerId)` to `Customer`. No index leads with `customerId`. |
| Customer domain | `apps/core/src/features/customers/domain/customer.ts` | `Customer`, `CustomerName` (1..120), `PhoneNumber`, `CustomerDocument`, parsers. Reused. `parseCustomerSearchQuery` (`^\+?[A-Za-z0-9]{3,20}$`) serves the picker only. |
| Identity updates | `customers/domain/customer-updates.ts` | `IdentityChange` (`name?`, `phone?`, `document?`, no removal), `sellerCorrection` (name and phone, phone conflict). Extended. |
| Correction capability | `customers/application/correct-customer.ts` | Order's **Editar cliente**, joins the orders transaction. Unchanged. |
| Repository | `customers/infrastructure/customer-repository.ts` | `lockIdentity`, `loadCandidates` (one statement for current, phone owner, document owner), `findCustomer`, `updateCustomerIdentity`, `searchCustomers` (picker), `hasAnyCustomer`, strict `rowSchema`. Extended. |
| Composition | `customers/composition.ts` | Exports identity capabilities and seller reads. Extended. |
| Picker routes | `customers/presentation/api-routes.ts` | `POST /api/customers/search`, `POST /api/customers/conflicts`. Unchanged. |
| Contracts | `shared/contracts/customers.ts` | `customerDocumentSchema`, `customerSummarySchema`, `orderCustomerResponseSchema`. Extended. |
| Billing type | `shared/orders-billing.ts` | `orderBillingSchema` `{ documentType, number, name, address }`, `billingDocumentTypes` includes the tax identifier. Reused. |
| Order listing | `orders/application/list-order-aggregates.ts`, `orders/infrastructure/order-repository.ts` (`aggregatePredicates`, `findOrderAggregates`) | `AggregateCriteria.customer` is `all \| general_public`; pages of 20, `createdAt DESC, id ASC`, list and count from one CTE. Extended with one variant. |
| «Ventas» page | `apps/core/app/routes/order-list.tsx` | Loader + `DataTable`, `Pagination`, `Badge`, `PaymentState`, `DeliveryState`, `listDateTime`. Reused (state cells and date helpers are extracted for reuse, see section 12). |
| Order view current customer | `app/routes/order-detail.tsx` (loader reads `orders.readCustomer`), `orders/presentation/saved-customer-card.tsx`, `current-customer.ts` (`hasCustomer`) | The current customer is loaded with the order. **Ver cliente** is added there. |
| Lost answers | `app/routes/lost-response.ts` | `lostResponse` + `lostResponseStatus`. Reused. |
| Customer form | `customers/presentation/customer-form.tsx`, `apps/core/app/components/phone-field.tsx` | **Nuevo cliente** fields. Reused for the edit dialog (phone optional when a document exists). |
| Toast | `SuccessToast` used by `saved-customer-card.tsx` | Reused. |
| Menu | `app/routes/private-layout.tsx` | Links per section with `active`. One entry added. |
| Routes | `app/routes.ts` | Two routes added in both private layouts. |
| Texts | `app/locales.ts` | `es` and `pt` resources. Keys added. |
| Extensions | migrations `add_public_catalog` (`unaccent`), `add_product_search_trigram_indexes` (`pg_trgm`) | Both installed. `unaccent` is used by product search. |
| Logger | `src/shared/infrastructure/logger.ts` | Redacts `name`, `phone`, `documentNumber`, `lastBilling`, `lastDelivery`, `q`, `url`, `originalUrl`. |

## 4. Gaps this design closes

1. No use case lists the company's customers with pages, a total, a name search or the most-recent-order order (§5.1, §7).
2. No use case reads one customer for a seller page with a not-found answer that hides unnamed customers (§5.2).
3. The order listing cannot filter by customer, and no index serves reading orders by customer (§5.3, §7).
4. No use case edits a customer outside an order: removing a phone or document, a document change, a document conflict, a concurrent-change check (§5.4, §6).
5. The last billing data never follows a correction of the customer (§6.3).
6. No pages, menu entry, texts or **Ver cliente** link exist (§12).

## 5. Use cases

### 5.1 `listCustomers` (new, `customers/application/list-customers.ts`)

```ts
export type CustomerListCriteria = Readonly<{ filter: CustomerListFilter; page: number }>;
export type CustomerListAccess = Readonly<{ companyId: string; userId: string }>;
export type CustomerListRow = Customer & Readonly<{ name: CustomerName; lastOrderAt: Date | null }>;
export type CustomerListPage = Readonly<{ items: readonly CustomerListRow[]; page: number; pageSize: 20; total: number; hasCustomers: boolean }>;
export type ListCustomersError = CustomerReadError | Readonly<{ code: "INVALID_CRITERIA"; message: string }>;
export type ListCustomersDeps = Readonly<{
  findPage: (criteria: Readonly<{ search: CustomerListSearch | null; page: number }>, pageSize: 20) => Promise<Result<Readonly<{ items: readonly CustomerListRow[]; total: number }>, CustomerReadError>>;
  hasAnyCustomer: () => Promise<Result<boolean, PersistenceError>>;
}>;
export async function listCustomers(criteria: CustomerListCriteria, access: CustomerListAccess, deps: ListCustomersDeps): Promise<Result<CustomerListPage, ListCustomersError>>
```

Flow:
1. Reject a page that is not a safe positive integer (`INVALID_CRITERIA`).
2. `filter.kind === "no_match"`: return an empty page with `total: 0` without calling `findPage`; `hasAnyCustomer` sets `hasCustomers`, so the screen shows the no-matches state.
3. Otherwise `findPage` reads the page and the total with the same predicates in one statement (company equality, `name IS NOT NULL`, search terms when `filter.kind === "search"`).
4. Without a search, `hasCustomers` is `total > 0`. With a search and an empty page, `hasAnyCustomer` tells the empty company from no matches; with rows it is `true`.
5. Return the page.

### 5.2 `readCustomer` (new, `customers/application/read-customer.ts`)

```ts
export type ReadCustomerError = CustomerReadError | CustomerNotFound;
export type ReadCustomerDeps = Readonly<{ findCustomer: (id: CustomerId) => Promise<Result<Customer | null, CustomerReadError>> }>;
export type NamedCustomer = Customer & Readonly<{ name: CustomerName }>;
export async function readCustomer(input: Readonly<{ customerId: string }>, access: CustomerListAccess, deps: ReadCustomerDeps):
  Promise<Result<Readonly<{ customer: NamedCustomer; revision: CustomerRevision }>, ReadCustomerError>>
```

Flow: a non-UUID id is `CUSTOMER_NOT_FOUND`; `findCustomer` (company-scoped, existing); `null` or `name === null` is `CUSTOMER_NOT_FOUND`; return the customer and `customerRevision(customer)`.

`NamedCustomer` replaces the picker's `CustomerSummary` (same definition, `Customer & { name: CustomerName }`); `search-customers.ts` imports it instead of declaring its own. T2 owns this change; T1 does not use `NamedCustomer` (`CustomerListRow` spells its own `name`).

### 5.3 `listOrderAggregates` (changed, orders)

`AggregateCriteria.customer` becomes `{ kind: "all" } | { kind: "general_public" } | { kind: "customer"; customerId: string }`. `invalidCriteria` rejects a non-UUID `customerId`. `aggregatePredicates` adds `o."customerId" = ${customerId}::uuid`. Nothing else changes. The detail route calls `orders.listAggregates({ page, customer: { kind: "customer", customerId } }, access)` and builds the JSON with `toOrderAggregateListJson`, as «Ventas»; `customer-section-json.ts` only validates the ready page.

### 5.4 `editCustomer` (new, `customers/application/edit-customer.ts`)

```ts
export type EditCustomerInput = Readonly<{
  customerId: CustomerId;
  revision: CustomerRevision;
  name?: CustomerName;
  phone?: PhoneNumber | null;
  document?: CustomerDocument | null;
}>;
export type CustomerRef = Readonly<{ id: CustomerId; name: CustomerName }>;
export type EditCustomerError =
  | CustomerReadError
  | CustomerNotFound
  | Readonly<{ code: "IDENTIFIER_REQUIRED"; message: string }>
  | Readonly<{ code: "CUSTOMER_CHANGED"; message: string; current: NamedCustomer; revision: CustomerRevision }>
  | Readonly<{ code: "CUSTOMER_IDENTITY_TAKEN"; message: string; phoneOwner: CustomerRef | null; documentOwner: CustomerRef | null }>;
export type EditCustomerDeps = Readonly<{
  transaction: <T, E>(work: () => Promise<Result<T, E>>) => Promise<Result<T, E>>;
  lockIdentity: (operation: string) => Promise<Result<null, PersistenceError>>;
  loadCandidates: (query: CandidateQuery) => Promise<Result<Candidates, CustomerReadError>>;
  updateCustomer: (id: CustomerId, change: CustomerUpdate, guard: Readonly<{ billingRead: OrderBilling | null }>) => Promise<Result<Customer, CustomerReadError>>;
}>;
export type EditCustomerOutput = Readonly<{ customer: NamedCustomer; revision: CustomerRevision; written: readonly IdentityField[]; billingFollowed: boolean }>;
export async function editCustomer(input: EditCustomerInput, access: CustomerListAccess, deps: EditCustomerDeps): Promise<Result<EditCustomerOutput, EditCustomerError>>
```

Flow:
1. Before any lock: when the input removes both phone and document (`phone === null && document === null`), return `IDENTIFIER_REQUIRED`.
2. Open the company transaction.
3. `lockIdentity("edit_customer")`.
4. `loadCandidates({ current: customerId, phone: input.phone ?? null, document: input.document ?? null })`, the existing single statement.
5. `current` missing or unnamed: `CUSTOMER_NOT_FOUND`.
6. `customerRevision(current) !== input.revision`: `CUSTOMER_CHANGED` with the current customer and revision.
7. `sellerEdit(current, input, candidates)` (domain, §6.2) returns the `CustomerUpdate` or `IDENTIFIER_REQUIRED` (the result would have neither phone nor document) or `CUSTOMER_IDENTITY_TAKEN`.
8. An empty update returns the current customer with `written: []` without writing.
9. `updateCustomer(id, update, { billingRead: current.lastBilling })`: one `UPDATE … RETURNING` of the changed identity columns, `updatedAt`, and, when it follows, `lastBilling = CASE WHEN "lastBilling" IS NOT DISTINCT FROM $billingRead THEN $followed ELSE "lastBilling" END`. `billingFollowed` is whether the returned `lastBilling` equals the followed value.
10. Return the saved customer, its new revision, the written fields and whether the billing followed.

Composition wires `transaction` to `withinTransaction` (independent transaction; the action runs outside any other transaction).

## 6. Domain and typing

### 6.1 New types

| Type | File | Why |
| --- | --- | --- |
| `CustomerListSearch`, `CustomerListFilter` | `customers/domain/customer-list-search.ts` | The list's search has different rules than `CustomerSearchQuery` (names with spaces and accents, phone contains, 120 characters); a separate brand keeps the picker unchanged. The filter union says «no filter», «search» or «matches nothing» without a null or an error. |
| `CustomerRevision` | `customers/domain/customer-revision.ts` | The concurrent-change check needs a token over name, phone and document only; `updatedAt` also moves with last delivery and billing writes. |
| `CustomerUpdate` | `customers/domain/customer-updates.ts` | `IdentityChange` plus `lastBilling`; one bounded write type for the edit. |
| `CustomerRef` | `customers/application/edit-customer.ts` | Moves from `find-customer-conflicts.ts` (same shape) with a branded id and name; both use it. |
| `CustomerListRow`, `CustomerListPage`, `CustomerListCriteria` | `customers/application/list-customers.ts` | The list needs `lastOrderAt`, `total` and `hasCustomers`, which no existing type carries. |
| `NamedCustomer` | `customers/application/read-customer.ts` | Replaces `CustomerSummary`; one name for a customer that has a name. |

```ts
export type CustomerListSearch = string & { readonly __brand: "CustomerListSearch" };
/** The terms one search text produces. A null term does not search that field. */
export type CustomerSearchTerms = Readonly<{ name: string; documentPrefix: string | null; phoneDigits: string | null }>;
export type CustomerListFilter =
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "search"; search: CustomerListSearch }>
  | Readonly<{ kind: "no_match" }>;

/** Trimmed and with inner whitespace collapsed. Absent or under 3 characters: all. Over 120 (only a hand-typed address; the field caps at 120): no_match. Total, never fails. */
export function customerListFilter(raw: string | undefined): CustomerListFilter;
/**
 * name: the text itself.
 * documentPrefix: spaces removed and uppercased, when it is 1..12 letters or digits.
 * phoneDigits: spaces, "+" and "-" removed, when only digits remain and there are at least 3.
 */
export function customerSearchTerms(search: CustomerListSearch): CustomerSearchTerms;
```

```ts
export type CustomerRevision = string & { readonly __brand: "CustomerRevision" };
export function customerRevision(customer: Pick<Customer, "name" | "phone" | "document">): CustomerRevision; // sha256 base64url of canonical JSON
export function parseCustomerRevision(raw: unknown): Result<CustomerRevision, Readonly<{ code: "INVALID_INPUT"; message: string }>>; // /^[A-Za-z0-9_-]{43}$/
```

### 6.2 Changed types and rules

```ts
/** A missing key is left as it is; null removes the phone or the document. The name is never removed. */
export type IdentityChange = Readonly<{ name?: CustomerName; phone?: PhoneNumber | null; document?: CustomerDocument | null }>;
export type CustomerUpdate = IdentityChange & Readonly<{ lastBilling?: OrderBilling | null }>;

/** The section's edit: only the fields that differ; refuses a result without phone and document, and a phone or document another customer owns. */
export function sellerEdit(customer: NamedCustomer, edit: Pick<EditCustomerInput, "name" | "phone" | "document">, candidates: Candidates):
  Result<CustomerUpdate, Readonly<{ code: "IDENTIFIER_REQUIRED"; message: string }> | CustomerIdentityTaken>;
```

Existing callers (`checkoutChange`, `resolvedCheckout`, `settleTypedCustomer`, `sellerCorrection`) never produce `null`; their behavior does not change. `updateCustomerIdentity` is replaced by `updateCustomer(id, CustomerUpdate)`, which maps `null` to `NULL` columns (both document columns together) and keeps the existing callers' writes identical.

`sellerEdit` rules:
- A field equal to the current value is dropped. Documents compare by type and number.
- A changed phone owned by another candidate sets `phoneOwner`; a changed document owned by another candidate sets `documentOwner`; either one returns `CUSTOMER_IDENTITY_TAKEN` with both.
- The resulting customer must keep a phone or a document (`IDENTIFIER_REQUIRED`).
- `lastBilling` comes from `followingBilling` (§6.3).

### 6.3 Last billing follow

```ts
/** The customer's last billing after an edit, or undefined when it stays as it is. */
export function followingBilling(before: NamedCustomer, change: IdentityChange): OrderBilling | null | undefined;
```

- Applies only when `before.lastBilling` is not null, `before.document` is not null and `lastBilling.documentType === before.document.type && lastBilling.number === before.document.number`. A tax-identifier billing or another person's document never matches.
- `change.document === null`: returns `null` (the last billing is removed).
- `change.document` set: the billing takes its type and number.
- `change.name` set and `lastBilling.name === before.name`: the billing takes the new name.
- The fiscal address is kept. A part not changed stays as it was.
- Nothing applies: `undefined`.

### 6.4 Layers

| Layer | Types and authority |
| --- | --- |
| Shared contracts | `customerListLoaderSchema`, `customerDetailLoaderSchema`, `customerEditRequestSchema`, `customerEditResultSchema` (§8). Shape only. |
| Presentation (route) | Parses the address with `customerListQuerySchema`, the body with `customerEditRequestSchema`; turns raw values into domain types with `customerListFilter`, `parseCustomerName`, `parseCustomerPhone`, `parseCustomerDocument`, `parseCustomerRevision`. Maps error codes to statuses. Builds the JSON. |
| Application | `listCustomers`, `readCustomer`, `editCustomer`. Authority over not-found, revision, conflicts and the identifier rule. |
| Domain | `CustomerListSearch`, `customerSearchTerms`, `CustomerRevision`, `sellerEdit`, `followingBilling`. Pure. |
| Infrastructure | `findCustomerPage`, `updateCustomer`, the existing lock and candidate reads. |

Country rule: none of these types or functions carries a country. Document formats keep coming from `shared/orders-billing.ts` through `parseCustomerDocument`; the phone field keeps its country selector defaulting to the company's country through the existing `PhoneField`.

## 7. Persistence

### 7.1 Migration

`apps/core/prisma/migrations/<timestamp>_add_order_customer_created_index/migration.sql`, its own re-runnable migration, created with the Prisma CLI per the database-migrations skill:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Order_companyId_customerId_createdAt_id_idx"
  ON "Order" ("companyId", "customerId", "createdAt" DESC, id);
```

`schema.prisma`: `@@index([companyId, customerId, createdAt(sort: Desc), id])` on `Order`. No table, column, constraint or policy changes. No data is converted.

### 7.2 Reads

`findCustomerPage(criteria, pageSize)` in `customer-repository.ts`, one raw statement (parameterized, explicit company equality):

```sql
WITH matching AS (
  SELECT c.id, c."documentType", c."documentNumber", c.name, c.phone, c."lastDelivery", c."lastBilling", c."updatedAt",
         (SELECT max(o."createdAt") FROM "Order" o WHERE o."companyId" = c."companyId" AND o."customerId" = c.id) AS "lastOrderAt"
  FROM "Customer" c
  WHERE c."companyId" = $company AND c.name IS NOT NULL
    AND ( strpos(unaccent(lower(c.name)), unaccent(lower($name))) > 0
       OR ($documentPrefix IS NOT NULL AND starts_with(c."documentNumber", $documentPrefix))
       OR ($phoneDigits IS NOT NULL AND strpos(c.phone, $phoneDigits) > 0) )   -- only when there is a search
)
SELECT (SELECT count(*)::int FROM matching) AS total,
       COALESCE((SELECT json_agg(m) FROM (SELECT * FROM matching
         ORDER BY "lastOrderAt" DESC NULLS LAST, "updatedAt" DESC, name, id LIMIT $pageSize OFFSET $offset) m), '[]') AS items
```

Each item is parsed with the existing strict `rowSchema` extended with `lastOrderAt: z.coerce.date().nullable()` and `updatedAt` (read-only for ordering, not returned); an invalid identity column is `INVALID_STORED_DATA`, an invalid stored delivery or billing reads as `null` and logs `customer_stored_data_invalid` (existing behavior of `mapCustomerRow`). Total and page come from one statement, so they agree.

`unaccent` is not immutable and `strpos` is not leakproof: the predicates run after the RLS policy on the company's rows. This is accepted (bounded by the company); the trigger in section 2 applies.

### 7.3 Writes

`updateCustomer(id, update, guard)` replaces `updateCustomerIdentity`: one raw `UPDATE "Customer" … WHERE "companyId" = $company AND id = $id RETURNING <columns>` with only the keys present (`documentType` and `documentNumber` set or nulled together), plus `updatedAt`. When `update.lastBilling` is present (JSON or `NULL`), it is written only if the stored value is still `guard.billingRead` (`CASE WHEN "lastBilling" IS NOT DISTINCT FROM $billingRead::jsonb THEN $followed::jsonb ELSE "lastBilling" END`). Under READ COMMITTED a concurrent order save that already updated the row makes this `UPDATE` wait and re-evaluate on the newest row, so the order's newer billing is kept. Existing callers pass no `lastBilling` and write exactly as today. `lastBilling` is validated with `orderBillingSchema` before writing (programmer error otherwise). Unique violations keep mapping to `customer_identity_conflict` and `PERSISTENCE_UNAVAILABLE` (backstop of the lock).

## 8. Contracts between applications

Mobile does not consume anything in this version. The schemas live in `shared/contracts/customers.ts` because the mobile task will consume them unchanged through API routes (see Questions 1).

```ts
export const customerListQuerySchema = z.strictObject({
  search: z.string().optional(),                   // customerListFilter decides: under 3 → all, over 120 → no_match
  page: z.coerce.number().int().positive().default(1),
});
export const customerListItemSchema = customerSummarySchema.omit({ lastBilling: true }).extend({ lastOrderAt: z.iso.datetime().nullable() });
export const customerListSchema = z.strictObject({
  items: z.array(customerListItemSchema).max(20), page: z.number().int().positive(), pageSize: z.literal(20),
  total: z.number().int().nonnegative(), hasCustomers: z.boolean(),
});
export const customerListLoaderSchema = z.strictObject({ list: customerListSchema, search: z.string(), base: z.string(), today: z.iso.date() });

export const customerRevisionSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const customerDetailSchema = z.strictObject({
  id: z.uuid(), name: z.string(), phone: z.string().regex(internationalPhonePattern).nullable(), document: customerDocumentSchema.nullable(),
  lastDelivery: z.strictObject({ districtCode: z.string(), address: z.string() }).nullable(), lastBilling: orderBillingSchema.nullable(),
  revision: customerRevisionSchema,
});
export const customerDetailLoaderSchema = z.strictObject({
  customer: customerDetailSchema,
  orders: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("loaded"), list: /* «Ventas» page item projection without dispatch fields */ customerOrderPageSchema }),
    z.strictObject({ kind: z.literal("failed") }),
  ]),
  base: z.string(), today: z.iso.date(),
});

export const customerEditRequestSchema = z.strictObject({
  revision: customerRevisionSchema,
  name: z.string().optional(),
  phone: z.string().regex(internationalPhonePattern).nullable().optional(),
  document: customerDocumentSchema.nullable().optional(),
});
export const customerEditResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("saved"), customer: customerDetailSchema }),
  z.strictObject({ kind: z.literal("changed"), customer: customerDetailSchema }),
  z.strictObject({ kind: z.literal("taken"), phoneOwner: customerRefSchema.nullable(), documentOwner: customerRefSchema.nullable() }),
  z.strictObject({ kind: z.literal("invalid"), fields: z.array(z.enum(["name", "phone", "document", "identifier"])) }),
  z.strictObject({ kind: z.literal("not_found") }),
  z.strictObject({ kind: z.literal("unavailable") }),
]);
```

- `total` is the title counter. Under 3 characters the search is no filter, so `total` is already the company's total of named customers; no second count is needed.
- `customerOrderPageSchema` is `listOrderAggregatesResponseSchema` with `orderAggregateSummarySchema.extend({ balanceDue: moneySchema })` items: the fields «Ventas» cells read. Defined next to `orderListLoaderSchema` in `shared/contracts/orders.ts` and imported by `customers.ts`.
- Statuses of the action: `saved` 200, `changed` 409, `taken` 409, `invalid` 400, `not_found` 404, `unavailable` 503. A lost answer is the `clientAction`'s `{ lost }` with `lostResponseStatus`.

## 9. Events and cross-feature integration

No event and no job. Cross-feature reads happen in the route loaders, which already compose features:

| Caller | Capability | Owner |
| --- | --- | --- |
| `app/routes/customer-detail.tsx` loader | `customers.readCustomer`, `orders.listAggregates` with `{ kind: "customer" }` | customers, orders |
| `app/routes/order-detail.tsx` (existing) | `orders.readCustomer` already returns the current customer id and name for **Ver cliente** | orders |

The customers feature does not import orders, and orders does not gain a dependency on customers beyond the existing one.

## 11. Transactions and concurrency

`editCustomer`:
1. `withinTransaction` with the request's company scope.
2. `pg_advisory_xact_lock` on `customer_identity:<companyId>`, `lock_timeout` 2000 ms → `PERSISTENCE_UNAVAILABLE` on timeout (`customer_identity_lock_timeout`, existing).
3. One `SELECT` for the customer and the owners of the typed phone and document.
4. Revision check, `sellerEdit`.
5. One `UPDATE` of the customer.
6. Commit; the success log is emitted after commit (`afterTransactionCommit`).

Guarantees:
- Every identity writer (checkout, order saves, **Editar cliente**, this edit) takes the same lock, so a phone or document cannot be taken between the owner check and the write. Unique indexes stay as the backstop.
- A checkout or order save that changes name, phone or document between the dialog's load and the save changes the revision, so the save is refused with `CUSTOMER_CHANGED`. A save that writes only `lastDelivery` or `lastBilling` takes no identity lock and does not move the revision.
- An order save that rewrites only the last billing takes no identity lock. If it commits between the edit's read and its `UPDATE`, the conditional billing write sees a stored value different from the one read and keeps the order's; the identity part of the edit still applies.
- Two tabs saving the same customer: the second waits on the lock, then sees a different revision and is refused.
- A retried in-doubt save that was applied: the revision no longer matches; `CUSTOMER_CHANGED` returns the saved data, so nothing is applied twice.
- Lock order stays contact → order → identity → customer row; this flow takes only identity and customer row.

The list and detail reads take no lock.

## 12. Code organization

| File | Change |
| --- | --- |
| `apps/core/src/features/customers/domain/customer-list-search.ts` (+ test) | New: `customerListFilter`, `customerSearchTerms`. |
| `customers/domain/customer-revision.ts` (+ test) | New: `customerRevision`, `parseCustomerRevision`. |
| `customers/domain/customer-updates.ts` (+ test) | `IdentityChange` with `null`; `CustomerUpdate`; `sellerEdit`; `followingBilling`. |
| `customers/application/list-customers.ts` (+ test) | New use case. |
| `customers/application/read-customer.ts` (+ test) | New use case, `NamedCustomer`. |
| `customers/application/edit-customer.ts` (+ test) | New use case, `CustomerRef`. |
| `customers/application/search-customers.ts`, `find-customer-conflicts.ts` | Import `NamedCustomer` / `CustomerRef` instead of local types. |
| `customers/infrastructure/customer-repository.ts` (+ integration test) | `findCustomerPage`, `updateCustomer` (replaces `updateCustomerIdentity`, callers updated). |
| `customers/composition.ts` | Exports `listCustomers`, `readCustomer`, `editCustomer` (the last wrapped in `withinTransaction`). |
| `customers/presentation/customer-list.tsx` | New: list screen (table, blocks under 48rem, search field with 250 ms debounce writing `search` to the address, states). |
| `customers/presentation/customer-detail.tsx` | New: «Datos» and «Pedidos» cards, breadcrumb. |
| `customers/presentation/edit-customer-dialog.tsx` (+ test) | New: dialog over `CustomerForm` fields, error mapping, in-doubt check. |
| `customers/presentation/customer-section-json.ts` | New: `toCustomerListJson`, `toCustomerDetailJson`. |
| `customers/presentation/customer-section-texts.ts` | New: `es` and `pt` texts, spread into `app/locales.ts`, as `order-saved-texts.ts`. |
| `apps/core/app/routes/customer-list.tsx` | New route: loader, renders `CustomerList`. |
| `apps/core/app/routes/customer-detail.tsx` | New route: loader, action, `clientAction`, renders `CustomerDetail`. |
| `apps/core/app/routes.ts` | Two routes in each private layout. |
| `apps/core/app/routes/private-layout.tsx` | «Clientes» link after «Ventas», active on both pages. |
| `apps/core/app/locales.ts` | Spreads the new texts; adds `orderSaved.customer.view`. |
| `apps/core/src/features/orders/application/list-order-aggregates.ts` | `customer` variant `{ kind: "customer"; customerId }`. |
| `orders/infrastructure/order-repository.ts` | Predicate for the new variant. |
| `orders/presentation/saved-customer-card.tsx` | **Ver cliente** link when the current customer has a name. |
| `apps/core/app/components/order-list-cells.tsx` | New: `PaymentState`, `DeliveryState`, `listDateTime`, `listDay` moved out of `app/routes/order-list.tsx` so the detail reuses them; `order-list.tsx` imports them. It lives in `app/components/` (like `delivery-area.ts`) because the customers presentation may not import orders internals. |
| `apps/core/app/components/delivery-area.ts` | New: the area text moved from `saved-delivery-card.tsx`; both screens import it. |
| `shared/contracts/customers.ts`, `shared/contracts/orders.ts` | Schemas of §8. |
| `apps/core/prisma/schema.prisma`, migration | Index of §7.1. |
| `docs/customers.md`, `docs/orders.md`, `docs/order-view.md` | Updated on promotion (four places in `customers.md` per the product draft). |

The route modules stay thin: parse, call composition, build JSON, render the feature screen.

Pre-existing country debt touched: the delivery area text imports `shared/peru-geography.ts` directly in presentation, outside a country module. This design moves the helper unchanged and does not widen the rule break; the decoupling into `shared/countries/peru/` behind a location interface is its own task (section 15).

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `customer_list_loaded` | debug | `app/routes/customer-list.tsx` loader | `["companyId", "page", "resultCount", "total", "searched", "durationMs"]` |
| `customer_list_failed` | error | same | `["companyId", "errorCode"]` |
| `customer_detail_loaded` | debug | `app/routes/customer-detail.tsx` loader | `["companyId", "customerId", "ordersLoaded", "orderCount", "durationMs"]` |
| `customer_detail_failed` | error | same | `["companyId", "customerId", "stage" ("customer" \| "orders"), "errorCode"]` |
| `customer_edited` | info | `editCustomer` after commit | `["companyId", "userId", "customerId", "written", "billingFollowed", "durationMs"]` |
| `customer_edit_refused` | warn | `editCustomer` | `["companyId", "userId", "customerId", "errorCode", "conflictFields"]` |
| `customer_edit_failed` | error | `editCustomer` | `["companyId", "userId", "customerId", "stage" ("lock" \| "load" \| "write"), "errorCode"]` |
| `customer_identity_lock_timeout`, `customer_identity_conflict`, `customer_stored_data_invalid` | existing | repository | unchanged |

`searched` is a boolean. Never logged: search text, names, phones, document numbers, billing, addresses, owner names. `customerId` is not an access credential (the pages require a session), so it may be logged.

## 14. Tests

### Core unit

`customers/domain/customer-list-search.test.ts`
- `test("treats a search under three characters after trimming as no filter")`
- `test("treats a search longer than 120 characters as matching nothing")`
- `test("derives name, document prefix and phone digits from «4567»")`
- `test("derives phone digits from «+51 977-909» without a document prefix")`
- `test("keeps accents and spaces in the name term and gives no phone term for «carla r»")`

`customers/domain/customer-revision.test.ts`
- `test("gives the same revision for the same name, phone and document")`
- `test("changes the revision when the phone changes")`
- `test("ignores last delivery and last billing in the revision")`

`customers/domain/customer-updates.test.ts`
- `test("writes only the fields that differ from the customer")`
- `test("removes the document when the edit empties it and the phone remains")`
- `test("refuses an edit that leaves neither phone nor document")`
- `test("refuses a phone and a document owned by other customers naming both owners")`
- `test("accepts the customer's own phone and document as unchanged")`
- `test("moves a boleta's last billing to the corrected document keeping its full name")`
- `test("renames a boleta's last billing only when its name was the customer's name")`
- `test("removes the last billing when the document it matched is emptied")`
- `test("keeps a last billing with a tax identifier after a document correction")`
- `test("keeps a last billing with another person's document")`

`customers/application/list-customers.test.ts`
- `test("rejects a page that is not a positive integer")`
- `test("answers a no-match filter with an empty page without reading customers")`
- `test("tells an empty company from a search with no matches")`
- `test("returns a persistence failure instead of an empty page")`

`customers/application/read-customer.test.ts`
- `test("answers not found for a malformed id")`
- `test("answers not found for a customer without name")`
- `test("returns the customer with its revision")`

`customers/application/edit-customer.test.ts`
- `test("refuses removing both identifiers before taking the identity lock")`
- `test("refuses a stale revision returning the current customer")`
- `test("returns the customer without writing when nothing changed")`
- `test("writes the change and the following billing in one update")`
- `test("answers not found when the customer disappeared")`

`orders/application/list-order-aggregates.test.ts`
- `test("rejects a customer filter with a malformed id")`

`customers/presentation/edit-customer-dialog.test.tsx`
- `test("sends only the fields the seller changed")`
- `test("shows both conflict messages with links that open in a new tab")`
- `test("shows the current data after a concurrent change")`
- `test("closes as saved when the in-doubt check finds what was typed")`
- `test("stays open with the not-saved message when the in-doubt check fails")`
- `test("ignores an answer that arrives after the dialog closed")`
- `test("refuses a 121-character name under Nombre without sending")`
- `test("keeps the form and shows the not-saved message when the save was not sent, and saves once on Guardar")`

`app/routes/customer-list.test.ts`
- `test("keeps search and page in the address and returns to page 1 when the search changes")`
- `test("keeps the previous rows while a new search loads")`
- `test("caps the search field at 120 characters")`

`app/routes/private-layout.test.tsx`
- `test("shows Clientes right after Ventas, marked current on the list and the detail")`

`app/routes/customer-detail.test.ts`
- `test("breadcrumb returns to the list address it came from in this tab")`
- `test("keeps the list return while paging through the customer's orders")` (`app/routes/customer-detail.pagination.test.tsx`)
- `test("breadcrumb opens the first page without search when the detail has no list state")`
- `test("shows Sin documento, Sin dirección de entrega, Sin datos de facturación and the no-orders text for a customer with only name and phone")`

`orders/presentation/saved-customer-card.test.tsx`
- `test("shows Ver cliente only for a current customer with a name")`
- `test("names the link with the customer's current name")`

### Core integration

`customers/infrastructure/customer-repository.integration.test.ts`
- `test("lists named customers by most recent order, then customers without orders by last update")`
- `test("finds «Carla Ríos» by «rios» and «carla r» ignoring accents and case")`
- `test("finds a document by its prefix and a phone by any run of its digits")`
- `test("never lists empty contact customers or another company's customers")`
- `test("counts the same customers the page lists")`
- `test("counts cancelled orders for the most recent order date")`
- `test("lists a customer whose orders all moved to another customer without a last order")`
- `test("removes the phone and the document in one update")`
- `test("writes the following last billing with the identity")`

`orders/infrastructure/order-repository.integration.test.ts`
- `test("lists only the orders of one customer, newest first, in pages of 20")`
- `test("never lists an unconfirmed catalog order under a customer")`

`customers/application/edit-customer.integration.test.ts`
- `test("refuses a phone another customer owns and changes neither customer")`
- `test("refuses the save when a checkout changed the customer's phone after the dialog loaded")`
- `test("does not refuse the save when an order only rewrote the last billing")`
- `test("keeps the billing an order wrote between the edit's read and its update")`
- `test("serializes two edits of the same phone so only one customer gets it")`
- `test("refuses a retried save that was already applied with the saved data")`

`app/routes/customer-detail.integration.test.ts`
- `test("answers 404 for another company's customer")`
- `test("loads the customer when its orders fail to load")`
- `test("maps the edit action's outcomes to their statuses")`

### Web E2E (happy path)

`tests/e2e/customers.spec.ts` (extends the existing file)
- `test("seller finds a customer by the last phone digits, opens an order from the detail and corrects the phone")`
- `test("seller opens the customer from an order with Ver cliente")`

### Pending manual checks

- On a 390 px screen, the list and the orders show as blocks, and **Guardar** sits above **Cancelar** in the dialog.
- A screen reader announces the field errors, the toast and the new-tab link name.
- Lost answer: with the server stopped after the request leaves (devtools throttling), the dialog shows «No sabemos si se guardó. Verificando…» and resolves.

## 15. Limits and checks during implementation

- Check the reverse proxy (Coolify/Traefik) access log configuration: whether it records query strings for `/customers?search=…`. If it does, record it in the pull request; «Ventas» already has the same exposure with names and phones.
- Verify with `EXPLAIN` as the tenant role that the `lastOrderAt` subquery uses the new index (index-only scan) on a company with 5,000 customers and 50,000 orders, and record the list p95. Above the trigger, the plan says whether the search predicates or the `lastOrderAt` computation dominate, which decides between a trigram index and a stored `lastOrderAt` (section 2).
- Verify `unaccent(lower(name))` works under the tenant role (product search already uses it).
- Out of this design: totals per customer, sorting or filtering by anything else, export, merging, deleting, creating customers from the section, editing last delivery or billing, the mobile screen, `/api/customers` list, detail and edit routes (see Questions 1).
- Deferred with real risk: none. The country-module decoupling of the delivery area text (`shared/peru-geography.ts` imported from presentation) is an improvement, not a risk; it can be its own task.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 (list)   T2 (detail read, orders by customer, Ver cliente, index)   — in parallel
Wave 2:  T3 (edit dialog and E2E)                                               — after T1 and T2
```

Shared files touched by both wave-1 tasks, each with separate additions:

| File | T1 | T2 |
| --- | --- | --- |
| `apps/core/app/routes.ts` | `customers` route in each private layout | `customers/:customerId` route in each private layout |
| `apps/core/app/locales.ts` | spreads list texts | spreads detail texts, `orderSaved.customer.view` |
| `shared/contracts/customers.ts` | list schemas | detail schemas, `customerRevisionSchema` |
| `customers/composition.ts` | exports `listCustomers` | exports `readCustomer` |
| `customers/presentation/customer-section-texts.ts` | list block of `es` and `pt` | detail block of `es` and `pt` |
| `customers/presentation/customer-section-json.ts` | `toCustomerListJson` | `toCustomerDetailJson` |
| `customers/infrastructure/customer-repository.ts` | `findCustomerPage` | nothing (reuses `findCustomer`) |

Only T1 touches `app/routes/private-layout.tsx`; only T2 touches `search-customers.ts` (`NamedCustomer`) and the orders files. Conflicts are line-level and resolved on merge. T3 also touches `composition.ts`, `customer-section-texts.ts`, `customer-section-json.ts`, `shared/contracts/customers.ts` and `customer-repository.ts` after both are merged.

### T1. «Clientes» list with server search

**Scope:** `CustomerListSearch`, `CustomerListFilter`, `customerListFilter` and `customerSearchTerms`; `listCustomers`; `findCustomerPage`; `customerListQuerySchema`, `customerListSchema`, `customerListLoaderSchema`; route `customers` in both layouts; menu entry after «Ventas» (active on `customers` and `customers/:customerId`); `customer-list.tsx` screen with all list states, the search field capped at 120 characters, blocks under 48rem, debounce and address sync; list texts in `es` and `pt`; observability rows `customer_list_*`. Rows link to `customers/:customerId` passing `{ from }` state (the detail page itself is T2).
**Out of scope:** the detail page, the edit, the `Order` index, any change to the picker or `POST /api/customers/search`.
**Acceptance criteria:**
1. Carla Ríos (DNI 45678912, +51 977 909 427, last order 11/12/2026), Rosa Díaz (+51 988 114 567, last order 12/12/2026) and Ana Paz (no orders): the list shows Rosa, Carla, Ana with «Sin pedidos».
2. `search=4567` lists Carla and Rosa; `rios` lists Carla; `99999` shows «No hay clientes con «99999».».
3. `search=ca` lists everyone with the company total and «Escribe al menos 3 caracteres.».
4. 45 customers: `page=3` shows 5; changing the search returns to page 1.
5. An empty WhatsApp-contact customer and another company's customers never appear.
6. A company without customers shows «Todavía no tienes clientes. Se crean solos con cada venta.».
7. A hand-typed address with a 130-character `search` shows the no-matches state, not a load error.
8. The menu shows «Clientes» right after «Ventas», marked current on the list and on the detail (AC21).
**Tests:** unit `customer-list-search.test.ts`, `list-customers.test.ts`, `customer-list.test.ts`, `private-layout.test.tsx` («shows Clientes right after Ventas, marked current on the list and the detail»); integration repository list tests of §14 (the seven list titles).
**Depends on:** nothing.
**Implementation notes:**
- `matching` is referenced twice, so PostgreSQL materializes it with every matching row: select only the columns the list returns and sorts by (`id`, `name`, `phone`, `documentType`, `documentNumber`, `updatedAt`, `lastOrderAt`), never `lastDelivery` or `lastBilling` (the list item omits both); parse rows with a list-specific strict schema instead of `mapCustomerRow`, so a list page neither carries the JSON columns nor logs `customer_stored_data_invalid` per row.
- Normalize the name term once, not per row: bind it through a one-row `term AS (SELECT unaccent(lower($name)) AS t)` joined into `matching` (or an equivalent), and leave the per-row `unaccent(lower(c.name))` as the only per-row call.
- Without a search, `hasCustomers` is `total > 0`; call `hasAnyCustomer` only when a search returned an empty page.
- `lastOrderAt` is one index probe per matching customer and only becomes index-only once T2's `Order(companyId, customerId, createdAt DESC, id)` index is on the branch; the `EXPLAIN` and p95 check of section 15 runs after T2 is merged (T3 or final verification), not in T1 alone.

### T2. Customer detail, orders by customer and Ver cliente

**Scope:** `readCustomer` and `NamedCustomer`, replacing `CustomerSummary` in `search-customers.ts` (with `customerRevision` and `parseCustomerRevision`, needed for the payload); the `{ kind: "customer" }` variant of `AggregateCriteria` and its predicate; the `Order(companyId, customerId, createdAt DESC, id)` index migration; `customerOrderPageSchema`, `customerDetailSchema`, `customerDetailLoaderSchema`; route `customers/:customerId` (loader only) in both layouts; `customer-detail.tsx` with «Datos» and «Pedidos» cards, all their states, not-found and load-error pages, breadcrumb with `{ from }`; extraction of `PaymentState`, `DeliveryState`, `listDateTime`, `listDay` into `app/components/order-list-cells.tsx` and of the area text into `app/components/delivery-area.ts`; **Ver cliente** in `saved-customer-card.tsx`; detail texts and `orderSaved.customer.view` in `es` and `pt`; observability rows `customer_detail_*`. **Editar** is not rendered yet.
**Out of scope:** the edit dialog and action; the list page.
**Acceptance criteria:**
1. Carla's detail is titled «Carla Ríos», shows her data, «Dirección de entrega» from her last home delivery, «Datos de facturación» RUC 20601234567 · Comercial Kira S.A.C., and her 3 orders (WhatsApp, catalog, seller; one cancelled and muted), newest first; «#1126» opens the order.
2. A customer with 25 orders shows 20 on page 1 and 5 on page 2; reload keeps the page.
3. A customer with name and phone only shows «Sin documento», «Sin dirección de entrega», «Sin datos de facturación» and «Este cliente todavía no tiene pedidos.».
4. When the orders read fails, «Datos» shows and «Pedidos» shows «No se pudieron cargar los pedidos.» with **Reintentar**.
5. Another company's customer, an empty contact customer and a malformed id show «Este cliente no existe.».
6. Order #1126 shows **Ver cliente**, which opens Carla's detail; a «Público general» order and a «Cliente del chat de WhatsApp» order do not.
7. «Ventas» renders exactly as before after the cell extraction.
**Tests:** unit `read-customer.test.ts`, `customer-revision.test.ts`, the orders criteria test, `customer-detail.test.ts` (including «shows Sin documento, Sin dirección de entrega, Sin datos de facturación and the no-orders text for a customer with only name and phone» for AC10), `saved-customer-card.test.tsx` additions; integration order-repository customer tests, `customer-detail.integration.test.ts` (404 and orders-failed titles).
**Depends on:** nothing.
**Implementation notes:**
- The detail loader runs `customers.readCustomer` and `orders.listAggregates` in parallel (`Promise.all`, as «Ventas» and the order view); when the customer is not found the orders result is discarded and the page answers 404.
- Keep the index columns exactly `("companyId", "customerId", "createdAt" DESC, id)` (id ascending) so it serves the listing's `ORDER BY "createdAt" DESC, id ASC` without a sort, and `max("createdAt")` as the first entry of each customer.
- `prisma migrate dev --create-only` generates a plain `CREATE INDEX`: edit it to `CREATE INDEX CONCURRENTLY IF NOT EXISTS`, alone in the file with no other statement (Prisma runs a multi-statement file in a transaction). A failed concurrent build leaves an invalid index that `IF NOT EXISTS` would then skip: after applying, confirm `pg_index.indisvalid` for it, and drop and rebuild it if it is invalid.

### T3. Edit the customer from the detail, and the end-to-end journey

**Scope:** `IdentityChange` with `null`, `CustomerUpdate`, `sellerEdit`, `followingBilling`; `editCustomer` and its composition in `withinTransaction`; `updateCustomer` replacing `updateCustomerIdentity` (callers updated, behavior unchanged) with the conditional billing write; `CustomerRef` moved; `customerEditRequestSchema`, `customerEditResultSchema`; the detail route's `action` and `clientAction`; **Editar** in «Datos»; `edit-customer-dialog.tsx` with all failure rows of the product draft, conflict links in a new tab, in-doubt check, focus rules and toast; edit texts in `es` and `pt`; observability rows `customer_edit*`; E2E journeys in `tests/e2e/customers.spec.ts`.
**Out of scope:** editing last delivery or billing directly; any change to the order's **Editar cliente**.
**Acceptance criteria:**
1. Changing Carla's name to «Carla R. Ríos» shows «Cliente guardado.»; order #1126 keeps «Carla Ríos» and shows «Datos actuales del cliente: Carla R. Ríos · +51 977 909 427»; its boleta is unchanged.
2. Carla's phone set to Rosa's is refused with «Este celular ya es de Rosa Díaz.» and **Ver Rosa Díaz**; a document of another customer with «Este documento ya es de …»; neither customer changes.
3. Emptying both document and phone is refused with «Escribe el documento o el celular.»; emptying only the document of a customer with a phone saves.
4. Carla Rios with DNI 45678921 and last billing «DNI 45678921 · Carla Rios» corrected to DNI 45678912 and «Carla Ríos» shows «DNI 45678912 · Carla Ríos» in «Datos de facturación», and a new sale picking her prefills it; a billing name «Carla María Ríos Pérez» survives a DNI-only correction; a RUC billing stays.
5. A checkout confirming a new phone for Carla while the dialog is open makes the save fail with «Este cliente cambió mientras lo editabas…» and the dialog shows the new phone.
6. A save without connection shows the not-saved message and saving again succeeds once; a lost answer of an applied save resolves to «Cliente guardado.».
7. A 121-character name is refused under «Nombre» without sending.
8. An order save that rewrites Carla's last billing between the edit's read and its update keeps the order's billing.
**Tests:** unit `customer-updates.test.ts` additions, `edit-customer.test.ts`, `edit-customer-dialog.test.tsx` (including «refuses a 121-character name under Nombre without sending» for AC13 and «keeps the form and shows the not-saved message when the save was not sent, and saves once on Guardar» for AC17); integration `edit-customer.integration.test.ts` (including «keeps the billing an order wrote between the edit's read and its update»), repository write tests, action outcomes in `customer-detail.integration.test.ts`; E2E both titles of §14.
**Depends on:** T1 (the E2E starts from the list), T2 (the detail page and revision).
**Implementation notes:**
- Keep the transaction to lock → one candidates `SELECT` → one `UPDATE`: parsing the input (revision included) and the `IDENTIFIER_REQUIRED` check happen before `withinTransaction`, and `sellerEdit`/`followingBilling` run in memory between the read and the write; nothing else (no order reads, no logging I/O beyond the after-commit log) runs while the identity lock is held.
- The in-doubt check revalidates the detail loader; no extra customer read is added for it.

### Final verification

The manual checks of §14 on web at 390 px and desktop, with a screen reader for the dialog. Results go in the pull request description, which also states that the mobile screen is pending.

## 17. Questions decided by the review gate

1. **Does this version also expose the list, detail and edit as `/api/customers` JSON routes for the mobile task?** Answer: (1) no. Web uses loaders and an action like «Ventas» and the order view; the schemas live in `shared/contracts/customers.ts` and the use cases take plain input, so the mobile task adds three thin routes without changing anything here. Decided by the design reviewer of the architecture review gate in round 1. Reason: shipping the routes now freezes a public contract with no consumer before mobile tries it and adds about one task of effort. Discarded: (2) the three routes now, with integration tests and no consumer until mobile.

Suggestions and objection of the same gate, applied (decided by the design reviewer, round 1):

- A search over 120 characters no longer shows a load error that **Reintentar** cannot fix: the field caps at 120 and a longer hand-typed search matches nothing (`CustomerListFilter`). Discarded: the load error.
- An order save that rewrites only the last billing can no longer be overwritten by the edit's followed billing: the billing part of the `UPDATE` is conditional on the stored value read (§7.3, §11). Discarded: a customer row lock (`FOR UPDATE`), which adds a second lock to the identity-lock order for the same guarantee.
- The shared-files table of §16 lists every file both wave-1 tasks touch; `NamedCustomer` belongs to T2 only.
- AC10, AC13, AC17 and AC21 have test titles in their tasks.
- The p95 trigger names both answers: a trigram index or a stored `lastOrderAt`.
