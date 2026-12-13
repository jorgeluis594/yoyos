# Payment methods as a list: technical design

**Status:** design closed, pending implementation. Based on [medios-de-pago-como-tabla-varios-medios.md](medios-de-pago-como-tabla-varios-medios.md). Base: branch `medios-de-pago-como-tabla-varios-medios`, commit `c4195ef6`.

## 1. Technical goal

Core stores each company's payment methods as rows of a new tenant table, `CompanyPaymentMethod`, replacing the one-row JSON `CompanyPaymentSettings`. The seller manages the list on web through a JSON API. The checkout, the store appearance preview and the public store line read the visible wallets and transfers in list order. Every payment the seller confirms with a method stores a reference to the row (`Payment.paymentMethodId`), a frozen copy of its name (`Payment.paymentMethodName`) and a frozen copy of its text data (`Payment.data.paymentMethod`). Web and mobile load the list to choose from; mobile keeps the last list per company on the phone. The order JSON that installed mobile apps parse keeps its current shape; the method names travel through a separate order endpoint.

```text
            web «Medios de cobro» ──► /api/company/payment-methods (CRUD, order, visibility, qr-checks)
                                              │
                                   CompanyPaymentMethod (companies)
              ┌───────────────────────────────┼─────────────────────────────────┐
   offeredToBuyers (visible, QR resolved)  listForSeller (current)      findForPayments (incl. deleted)
   checkout · preview · store line          web + mobile «Medio de pago»  registerPayment / confirmWalletPayment (orders)
                                                                                 │
                         Payment.paymentMethodId + paymentMethodName (columns) + data.paymentMethod (text data)
                                                                                 │
                     order JSON (legacy shape) · GET /api/orders/:id/payment-methods · assistant tools
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Storage of the list | One row per method in `CompanyPaymentMethod` (companies feature). Each method has its own identity, payments reference it, and «unique name among current methods» is a partial unique index; the JSON collection cannot give any of the three. |
| Previous configuration | `CompanyPaymentSettings` is dropped without data migration (no business operates in production), by the last task of the plan (T8), once no code reads it. Until then the old settings code keeps working untouched, so every task leaves the integration branch green (§16). `/api/company/payment-settings` is removed by T8. |
| Deletion | Soft delete with `deletedAt`. A deleted row never appears in seller or buyer lists; it is still found by id for payments, so a queued payment with a deleted method is accepted. |
| Kind of a payment | `Payment.method` keeps its name and becomes `"digital_wallet" \| "bank_transfer" \| "cash"`. The domain type is renamed `PaymentKind`; the list entry is `PaymentMethod`. |
| Payment ↔ method | Two nullable columns, `Payment.paymentMethodId` (composite FK to `CompanyPaymentMethod`) and `Payment.paymentMethodName` (the name copied at confirmation), plus `data.paymentMethod`, the strict copy of the kind's text data (provider and holder, or bank, holder, account and CCI; empty for cash). The columns are the only source of the id and the name; the JSON holds neither. The three are set together or not at all (CHECK and read refinement). A voided payment keeps them. Old payments, catalog payments and ambiguous automatic confirmations have none. |
| Wallet provider of a method | Derived on save from «Proveedor» against the country wallet catalog (case, accents and spaces ignored) and stored in `CompanyPaymentMethod.walletProvider`. A payment with a wallet method takes that provider. |
| Catalog payments | Request bodies accept the current `{ method, walletProvider? }` shape (installed apps, known-empty list) and the new `{ paymentMethodId }` shape. Core never refuses a catalog payment; the clients enforce «catalog only when the list is known empty». |
| Installed mobile apps | The order aggregate JSON keeps its exact shape. A cash payment is sent as `method: "digital_wallet"` without `walletProvider`, which installed apps label «Billetera digital»; never «Yape», «Plin» or «Transferencia bancaria». The copied name and text data are never put in the aggregate JSON. Reason: the aggregate is a strict contract parsed by installed apps (same rule as customers in [customers.md](../customers.md)). |
| Method names on orders | `GET /api/orders/:id/payment-methods` returns, per confirmed or voided payment, its real kind and `{ id, name }` of its method. Current mobile reads it next to the aggregate; web loaders use the same projection. |
| Automatic confirmation | `confirmWalletPayment` attaches the method when exactly one current wallet of the company has the read payment's provider; otherwise it records provider only, as today. Hidden wallets count as current. |
| Approval preset | A pure shared function `presetPaymentMethod` used by web and mobile, following the product order (single notice-provider wallet, first visible wallet or transfer, none; cash never). |
| Web seller choices | The «Medio de pago» list is fetched by the browser from `GET /api/company/payment-methods` through one hook, so «Cargando…», error and **Reintentar** exist without reloading the order. Route loaders stop reading payment settings. The approval form takes the notice provider from the reported payment's `data.amountMismatch.provider` in the aggregate, as mobile does. |
| Web settings screen | Client-side over the JSON API (list, dialog, toasts, optimistic reorder). The loader only checks the session. |
| Mobile cache | Last list per company in SecureStore: one index key per company with the ordered ids and one key per method with its compact fields, as the pending-sale queue does, because 20 methods exceed SecureStore's 2048-byte value limit in a single key. Deleted on sign-out. Shown at once and refreshed in the background; written only when the received list differs from the cached one. |
| Concurrency on edits | Optimistic `version` per method for edit and visibility; a transaction-scoped advisory lock per company for create (limit, position) and reorder. Reorder writes every position in one statement. |
| Duplicate create | The client generates the method id. Repeating a create with an existing id answers `409 PAYMENT_METHOD_ALREADY_EXISTS` with the stored method; the dialog shows «Este medio de cobro ya estaba guardado.». |
| Limits | 20 current methods per company: `PAYMENT_METHODS_LIMIT` (initial value, adjustable), returned in the list response. Name at most 40 characters: `paymentMethodNameMaxLength` in the shared contract (initial value, adjustable; the column is `VARCHAR(80)` so changing it needs no migration). |
| Assistant tools | **Ver pedido** shows the copied name, else today's word. **Resumen de ventas** groups by `Payment.paymentMethodName`, else today's label; equal labels merge, as the projection already does. |
| Sales summary stays index-only | `paymentMethodName` joins the `INCLUDE` list of `Payment_companyId_orderId_covering_idx`, so the summary's `pay` CTE keeps reading only the index. The founder-confirmed decision «Payment lookups use a covering index» (`docs/assistants.md`) stands; the name is a column precisely so that the summary never reads `data`. |
| Unused immediate-sale route | `POST /api/orders/immediate-sale` (no current client calls it) keeps recording a wallet payment without method. |
| Events | No new event. `payment_confirmed` keeps its ids-only payload. |
| Permissions | The same as today's payment settings: any authenticated seller of the company (private API middleware). |
| Deferred | Everything listed in «Out of this version» of the product draft; no extra technical deferral. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Settings domain | `apps/core/src/features/companies/domain/payment-settings.ts` | At most one wallet and one transfer in a JSON array; wallet carries `qr: verified \| unchecked`; `offeredPaymentSettings`, `buyerPaymentMethods`. Removed by T8. |
| Settings use cases | `apps/core/src/features/companies/application/payment-settings.ts` | `savePaymentSettings` (QR check on save, skipped for an unchanged verified image), `checkPaymentQr`, `getOfferedPaymentSettings`. `checkPaymentQr` is reused by T1 (moved to its own module); the rest is removed by T8. |
| Settings repository | `apps/core/src/features/companies/infrastructure/payment-settings-repository.ts` | Upsert of `CompanyPaymentSettings.settings` JSON. Removed by T8. |
| QR detection | `apps/core/src/features/companies/composition.ts` (`detectQrCode`, `qr-check-limiter.ts`, env `PAYMENT_QR_CHECK_SLOTS`, `PAYMENT_QR_CHECK_READ_TIMEOUT_MS`) | Reused as is, with its `payment_qr_checked` logs. |
| Settings routes | `apps/core/src/features/companies/presentation/payment-settings-routes.ts`, mounted at `/api/company/payment-settings` in `apps/core/src/app.ts:129` | `GET`, `PUT`, `POST /qr-checks`. Replaced by `/api/company/payment-methods` (T1); removed by T8. |
| Settings contract | `shared/contracts/payment-settings.ts` | Replaced by `shared/contracts/payment-methods.ts` (T0); removed by T8. |
| Settings page | `apps/core/app/routes/payment-settings.tsx`, `features/companies/presentation/wallet-qr-field.tsx` | Loader/action form. Rewritten by T2 over the new API; `wallet-qr-field` reused. |
| Settings table | `CompanyPaymentSettings` (`prisma/schema.prisma:330`) | Dropped by T8. |
| Payment domain | `apps/core/src/features/orders/domain/payment.ts` | `PaymentMethod = "digital_wallet" \| "bank_transfer"`, optional `walletProvider`, strict Zod per status; `confirmPayment` compares method and provider on replay. Modified. |
| Payment table | `Payment` (`schema.prisma:753`); CHECK `Payment_wallet_provider_valid` (`20261029190344`); `Payment_companyId_orderId_covering_idx` (`20261031215744`) | `method`, `walletProvider` columns, `data` JSONB, covering index `(companyId, orderId) INCLUDE (status, amount, method, walletProvider)` that keeps the sales summary index-only (founder decision in `docs/assistants.md`). Gets `paymentMethodId` and `paymentMethodName`; the name is added to the index. |
| Register payment | `apps/core/src/features/orders/application/register-payment.ts` | Takes `method` + `walletProvider` from the request. Used by manual payments, approvals and `create-complete-order.ts` (new sale with payments). Modified. |
| Automatic confirmation | `apps/core/src/features/orders/application/confirm-wallet-payment.ts` | Confirms with `method: "digital_wallet"` and the read provider; shared by automatic matching and **Es este pago**. Modified. |
| Immediate sale | `apps/core/src/features/orders/application/register-immediate-sale.ts`, route `POST /api/orders/immediate-sale` | Records `digital_wallet` without provider; no client in `apps/` calls it. Unchanged. |
| Order contracts | `shared/contracts/orders.ts` | `paymentSchema`, `orderAggregateSchema` strict; `completeOrderSchema.payments`, `registerPaymentSchema` with `method` + `walletProvider`; `buyerPaymentViewSchema.settings`. Modified. |
| Order JSON projection | `apps/core/src/features/orders/presentation/order-json.ts` | Builds the payment JSON. Modified (legacy projection of cash, no snapshot). |
| Buyer payment view | `getBuyerPaymentView` in `apps/core/src/features/orders/composition.ts:525`; `presentation/buyer-payment-content.tsx` | Reads `companyPaymentSettings.get`; one option per method kind. Modified. |
| Seller payment options (web) | `apps/core/app/routes/sale-payment-options.ts`, `features/orders/presentation/payment-options.ts`, `order-payments-panel.tsx`, loaders of `order-new.tsx` and `order-detail.tsx` | Options from settings; catalog fallback on unreadable settings. Replaced by the list hook and deleted by T6. |
| Store line | `apps/core/src/features/catalog/domain/payment-method-names.ts`, `content-composition.ts` | First wallet and first transfer, at most 2. Modified. |
| Appearance preview | `apps/core/src/features/store-appearance/composition.ts:55` | Reads `companyPaymentSettings.get`. Modified. |
| Sales summary | `apps/core/src/features/orders/infrastructure/sales-summary-repository.ts`, `application/summarize-sales.ts`, `src/composition/assistant-sales-summary-capabilities.ts` | Groups confirmed payments by `method, walletProvider`; label in composition. Modified. |
| Ver pedido projection | `apps/core/src/features/assistants/domain/order-projection.ts:200` | `methodWord` by kind. Modified. |
| Wallet catalog | `shared/wallet-providers.ts`, `shared/wallet-providers/peru.ts` | Catalog, `paymentChoices`, `paymentFromChoice`. Gains `walletProviderOfName`. |
| Mobile payment UI | `apps/mobile/src/features/orders/presentation/payment-fields.tsx`, `order-payment-parts.tsx`, `order-detail-screen.tsx`, `order-payment-card.tsx` | Catalog choices only (`paymentChoices`). Modified. |
| Mobile sale draft | `apps/mobile/src/features/orders/domain/order-draft.ts` | Own `DraftPayment` and `submissionSchema` with `method: z.enum(["digital_wallet","bank_transfer"])` (line 73); the new sale builds its request from it. Modified. |
| Mobile order detail loads | `order-detail-screen.tsx:170` and about ten refresh call sites | First load reads aggregate and review in parallel; each action reloads only the aggregate. Gets one loader for aggregate and names. |
| Mobile offline queue | `apps/mobile/src/features/orders/infrastructure/pending-order-confirmation.ts`, `application/pending-order-sync.ts` | Stores and resends the exact request. Unchanged logic; carries the new payment shape. |
| Mobile sign-out hook | `apps/mobile/src/composition/auth.ts` (revocation callback) | Clears notices and reader state. Gains the method cache cleanup. |

## 4. Gaps this design closes

1. No per-company list with identity, order, visibility and soft delete (§7, §5.1–5.6).
2. No cash kind on payments, and no link from a payment to the method that received it (§6, §7, §5.7).
3. Seller choices fall back to the catalog when settings cannot be read, and mobile never reads settings (§10, §12).
4. The checkout and the store line offer at most one wallet and one transfer (§5.9).
5. Automatic confirmations cannot carry a method (§5.8).
6. Installed mobile apps would fail to open an order with a cash payment or an extra key (§8).
7. Assistant tools label payments by kind and provider only (§5.10).

## 5. Use cases

All use cases follow `(input, access, deps)` and return `Result`. `SellerAccess = { companyId, userId }` from the session.

### 5.1 `listPaymentMethods` (companies, new)

- **input:** none. **access:** `SellerAccess`.
- **deps:** `listCurrent(companyId): Result<readonly PaymentMethod[], PaymentMethodsReadError>`, `resolveImages(ids): Result<ReadonlyMap<ImageId, string>, PaymentMethodsReadError>`.
- **output:** `{ methods: readonly PaymentMethod[]; imageUrls; limit }` in position order, hidden included, deleted excluded.
- **errors:** `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA`.

### 5.2 `createPaymentMethod` (companies, new)

- **input:** `CreatePaymentMethodInput` (validated contract body: `id`, `name`, `visibleToBuyers`, kind data).
- **deps:**
  ```ts
  export type CreatePaymentMethodDependencies = Readonly<{
    findById: (id: PaymentMethodId, companyId: CompanyId) => Promise<Result<PaymentMethod | DeletedPaymentMethod | null, PaymentMethodsFailure>>;
    imageAvailable: (companyId: CompanyId, imageId: ImageId) => Promise<Result<boolean, PaymentMethodsFailure>>;
    detectQrCode: (imageId: ImageId, context: QrCheckContext) => Promise<Result<"qr_found" | "no_qr", QrCheckFailure>>;
    transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, CreatePaymentMethodError>>) => Promise<Result<T, CreatePaymentMethodError>>;
    lockCompanyList: (companyId: CompanyId) => Promise<Result<null, PaymentMethodsFailure>>;
    countCurrentAndLastPosition: (companyId: CompanyId) => Promise<Result<Readonly<{ count: number; lastPosition: number | null }>, PaymentMethodsFailure>>;
    insert: (method: PaymentMethod, companyId: CompanyId) => Promise<Result<null, PaymentMethodsFailure | NameTaken>>;
    limit: number;
    clock: () => Date;
  }>;
  ```
- **errors:** `INVALID_PAYMENT_METHOD` (also an id taken by another company), `INVALID_IMAGE`, `INVALID_PAYMENT_QR`, `QR_CHECK_UNAVAILABLE`, `PAYMENT_METHOD_NAME_TAKEN`, `PAYMENT_METHODS_LIMIT_REACHED`, `PAYMENT_METHOD_ALREADY_EXISTS` (carries the stored method), `PERSISTENCE_UNAVAILABLE`.
- **flow:**
  1. `parseNewPaymentMethod` builds the domain value (name key, wallet provider from the catalog, cash forced hidden).
  2. `findById`: an existing row with this id (current or deleted) → `PAYMENT_METHOD_ALREADY_EXISTS`. Checked before the QR so a retried save never reads the image again.
  3. Image available for the company; for a wallet, `detectQrCode` (stage `save`) outside the transaction. `no_qr` → `INVALID_PAYMENT_QR`.
  4. Transaction: `lockCompanyList`, count; `count >= limit` → `PAYMENT_METHODS_LIMIT_REACHED`; position `lastPosition + 1`; `insert`. Unique-name violation → `PAYMENT_METHOD_NAME_TAKEN`; primary-key violation (a concurrent retry) → re-read: found → `PAYMENT_METHOD_ALREADY_EXISTS`; not found (the id belongs to another company, hidden by RLS) → `INVALID_PAYMENT_METHOD` (400 `INVALID_INPUT`), which says nothing about the other company. Step 2 cannot detect that case either, since RLS hides the row.
  5. Return the method.

### 5.3 `updatePaymentMethod` (companies, new)

- **input:** `{ id, version, name, visibleToBuyers?, …kind data }`. The kind in the body must equal the stored kind.
- **deps:** `findById`, `imageAvailable`, `detectQrCode`, `updateIfVersion(method, expectedVersion, companyId): Result<boolean, PaymentMethodsFailure | NameTaken>`.
- **errors:** `PAYMENT_METHOD_NOT_FOUND` (an id the company never had: unknown or another company's), `PAYMENT_METHOD_CHANGED` (version differs, or the method was deleted before or during the edit), `PAYMENT_METHOD_KIND_CHANGED`, plus the create validation errors except limit and already-exists.
- **flow:** read; missing → `PAYMENT_METHOD_NOT_FOUND`; deleted → `PAYMENT_METHOD_CHANGED`, whenever the delete landed; stored `version` differs → `PAYMENT_METHOD_CHANGED`; build the next value; the wallet QR is checked only when `imageId` differs from the stored one (an unchanged image already passed); single `UPDATE … WHERE id AND version = $expected AND "deletedAt" IS NULL` with `version + 1`; zero rows → `PAYMENT_METHOD_CHANGED`.

### 5.4 `setPaymentMethodVisibility` (companies, new)

- **input:** `{ id, visibleToBuyers }`. **errors:** `PAYMENT_METHOD_NOT_FOUND` (never had), `PAYMENT_METHOD_CHANGED` (deleted), `INVALID_PAYMENT_METHOD` (cash), `PERSISTENCE_UNAVAILABLE`.
- One `UPDATE … SET "visibleToBuyers" = $v, version = version + 1 WHERE id = $id AND "deletedAt" IS NULL AND kind <> 'cash' RETURNING *`; returns the method so the client keeps the current version. Zero rows → `findById`: missing → `PAYMENT_METHOD_NOT_FOUND`; deleted → `PAYMENT_METHOD_CHANGED`; cash → `INVALID_PAYMENT_METHOD`.

### 5.5 `reorderPaymentMethods` (companies, new)

- **input:** `{ ids: readonly PaymentMethodId[] }`, the full current list in the new order.
- **errors:** `PAYMENT_METHODS_CHANGED` (the set differs from the current ids), `PERSISTENCE_UNAVAILABLE`.
- **flow:** transaction, `lockCompanyList`, read current ids; repeated ids are refused by the contract (400), and the use case also compares lengths, so only an exact permutation passes; sets or lengths differ → `PAYMENT_METHODS_CHANGED`; `writePositions` sets positions `0…n-1` in one statement (`UPDATE "CompanyPaymentMethod" m SET position = o.ord - 1 FROM unnest($ids::uuid[]) WITH ORDINALITY AS o(id, ord) WHERE m.id = o.id AND m."deletedAt" IS NULL`), so the lock is held for one read and one write; return the list. Positions do not bump `version`.

### 5.6 `deletePaymentMethod` (companies, new)

- **input:** `{ id }`. **output:** `{ alreadyDeleted: boolean }`.
- **errors:** `PAYMENT_METHOD_NOT_FOUND` (unknown or another company's), `PERSISTENCE_UNAVAILABLE`.
- **flow:** `UPDATE … SET "deletedAt" = now WHERE id AND "deletedAt" IS NULL`; zero rows → read: deleted → `ok({ alreadyDeleted: true })`; missing → `PAYMENT_METHOD_NOT_FOUND`. Payments are not touched.

`checkPaymentQr` stays as is and moves under the new routes.

### 5.7 `registerPayment` (orders, modified)

`RegisterPaymentInput.method` becomes a choice:

```ts
export type PaymentChoiceInput =
  | Readonly<{ kind: "listed"; paymentMethodId: PaymentMethodId }>
  | Readonly<{ kind: "catalog"; method: "digital_wallet" | "bank_transfer"; walletProvider?: WalletProvider }>;
export type RegisterPaymentInput = Readonly<{ orderId: OrderId; paymentId: PaymentId; source?: "manual" | "buyer_report";
  amount: Money; choice: PaymentChoiceInput; deductStockIfPartial: boolean }>;
/** A choice already turned into what the payment records; built only by `resolvePaymentChoices`. */
export type ResolvedPaymentChoice = Readonly<{ method: PaymentKind; walletProvider?: WalletProvider; paymentMethod?: PaymentMethodSnapshot }>;
export type RecordPaymentInput = Omit<RegisterPaymentInput, "choice"> & Readonly<{ resolved: ResolvedPaymentChoice }>;
```

- **new dep:** `findPaymentMethodsForPayments: (ids: readonly PaymentMethodId[], companyId: CompanyId) => Promise<Result<ReadonlyMap<PaymentMethodId, PaymentMethodSnapshotSource>, RegisterPaymentError>>`, the companies capability that also finds deleted rows, in one `WHERE id = ANY($ids)` statement.
- **new error:** `PAYMENT_METHOD_NOT_FOUND` (unknown or another company's; RLS makes both the same).
- **flow change:** a pure step `resolvePaymentChoices(choices, methods)` turns choices into `ResolvedPaymentChoice` values or `PAYMENT_METHOD_NOT_FOUND`. `register-payment.ts` exports two functions: `recordPayment(input: RecordPaymentInput, access, deps)`, today's body (order lock, save or update, completion, event) working on a resolved choice, and `registerPayment(input, access, deps)`, which opens the transaction, reads its one listed id inside the tenant transaction but before the order `FOR UPDATE` (the method row needs no lock, §11.6), resolves it and calls `recordPayment`. `createCompleteOrder` reads the distinct listed ids of all its payments in one call before its payments loop, resolves them, and its dependency becomes `recordPayment` instead of `registerPayment`, so a new sale makes one method read whatever the number of payments. Any missing id → `PAYMENT_METHOD_NOT_FOUND`, nothing recorded. A catalog choice resolves without reading.
- **replay rule:** `confirmPayment` treats a confirmed payment with the same id as a replay when amount, kind, evidence and wallet payment are equal and, when both the stored and the incoming payment carry a method, their `paymentMethod.id` is equal; the provider is then not compared, since it follows from the method and the seller may have changed «Proveedor» between attempts. Without a method on either side, the provider is compared as today. The copied name and text data are never compared (a rename between attempts is not a different payment).

### 5.8 `confirmWalletPayment` (orders, modified)

- **new dep:** `findSingleWalletOfProvider: (provider: WalletProvider, companyId: CompanyId) => Promise<Result<PaymentMethodSnapshotSource | null, RegisterPaymentError>>`: the current (not deleted) wallet with that provider when exactly one exists, else `null`.
- **flow change:** after consuming the read payment, read the single wallet; when found, the confirmation carries its id and snapshot. Both automatic matching and **Es este pago** get it, since both use this step.

### 5.9 Buyer-facing reads (companies, modified)

- `companyPaymentMethods.offeredToBuyers(companyId)` replaces `companyPaymentSettings.offeredToBuyers`: current, `visibleToBuyers`, kind wallet or transfer, position order, image URLs resolved; a wallet whose QR URL does not resolve is left out. Returns `BuyerPaymentMethod[]` with `id` and `name`.
- The appearance preview reads the same `offeredToBuyers`: the product says it lists exactly what buyers see, so there is one function.
- `paymentMethodNames(methods)` returns every offered method's `name`, in order, without a cap.

### 5.10 Assistant reads (orders and assistants, modified)

- `ReceivedBy` becomes `{ method: PaymentKind; walletProvider: WalletProvider | null; paymentMethodName: string | null; amount: Money }`. The `pay` CTE adds `CASE WHEN p.status = 'confirmed' THEN p."paymentMethodName" END` (only confirmed rows need it) and the method rows group by `method, "walletProvider", "paymentMethodName"`. Every column it reads is in `Payment_companyId_orderId_covering_idx`, so the lookups stay Index Only Scans; it never reads `data`.
- `methodLabel` in `assistant-sales-summary-capabilities.ts`: `paymentMethodName` when present, otherwise today's labels. The projection already merges equal labels.
- `order-projection.ts`: `metodo` is the copied name when present, otherwise today's word; `cash` always has one.
- The sales summary tool description stops calling cash unsupported.

## 6. Domain and typing

### Companies (`features/companies/domain/payment-method.ts`)

```ts
export type PaymentMethodId = string & { readonly __brand: "PaymentMethodId" };
/** Trimmed, 1–40 characters. */
export type PaymentMethodName = string & { readonly __brand: "PaymentMethodName" };
type Common = Readonly<{ id: PaymentMethodId; name: PaymentMethodName; position: number; version: number }>;
export type PaymentMethod = Common & (
  | Readonly<{ kind: "digital_wallet"; visibleToBuyers: boolean; provider: string; walletProvider: WalletProvider | null; holder: string; qrImageId: ImageId }>
  | Readonly<{ kind: "bank_transfer"; visibleToBuyers: boolean; bank: string; holder: string; accountNumber: string; cci: string | null; imageId: ImageId | null }>
  | Readonly<{ kind: "cash" }>);
export type DeletedPaymentMethod = Readonly<{ id: PaymentMethodId; deletedAt: Date }>;
```

- `PaymentMethod` replaces `CompanyPaymentSettings`: a method now has identity, name, position and version. Cash has no visibility field: it is never shown to buyers.
- `PaymentMethodName` is branded because the name has rules (trim, length) shared by create and update. `parsePaymentMethodName(value): Result<PaymentMethodName, PaymentMethodError>`.
- `paymentMethodNameKey(name)` (in `shared/payment-methods.ts`): NFD, marks removed, whitespace removed, lower case. Stored, never shown.
- `walletProviderOfName(text): WalletProvider | null` moves to `shared/wallet-providers.ts` from `payment-options.ts` and uses the same comparison.
- `WalletQr` with `unchecked` disappears: a stored wallet always passed the check.

### Orders (`features/orders/domain/payment.ts`)

```ts
export type PaymentKind = "digital_wallet" | "bank_transfer" | "cash";
/** What the payment keeps of its method when it was confirmed; it never changes afterwards. No image. */
export type PaymentMethodSnapshot = Readonly<{ id: PaymentMethodId; name: string }> & (
  | Readonly<{ kind: "digital_wallet"; provider: string; holder: string }>
  | Readonly<{ kind: "bank_transfer"; bank: string; holder: string; accountNumber: string; cci: string | null }>
  | Readonly<{ kind: "cash" }>);
// ConfirmedPayment and VoidedPayment gain `paymentMethod?: PaymentMethodSnapshot` next to `method` and `walletProvider`.
```

- `PaymentKind` replaces `PaymentMethod` in orders and adds `cash`; the name frees «payment method» for the list entry.
- `PaymentMethodSnapshot` is needed because the payment must keep what the method said when used (rule 6.6); the company type cannot be reused, since it has position, version and images that are not part of the fact.
- The domain `Payment` carries one value, `paymentMethod`, with the id, the name and the text data. The repository splits it on write (`paymentMethodId` and `paymentMethodName` columns, text data in `data.paymentMethod` without id or name) and joins it on read; nothing else writes those fields, so the id and the name have a single source each.
- Strict Zod refinement on the stored row of a confirmed or voided payment: `paymentMethodId`, `paymentMethodName` and `data.paymentMethod` are all present or all absent; when present, `method === data.paymentMethod.kind`; `walletProvider` only with `digital_wallet` (existing rule). A stored row that breaks it is `INVALID_STORED_DATA`.
- `paymentMethodSnapshot(source)` (pure) turns the companies read into `{ method, walletProvider, paymentMethod }`.

### Shared (`shared/payment-methods.ts`)

- `presetPaymentMethod(methods, context)` with `context = { kind: "record" } | { kind: "approve"; noticeProvider: WalletProvider | null }` returns a `PaymentMethodId | null`. Record: the first method. Approve: the single current wallet with `walletProvider === noticeProvider`; otherwise the first visible wallet or transfer; otherwise `null`. Cash never comes out of an approval. Web and mobile both use it (rule 5.2).
- `paymentMethodNameKey` (see above).

| Layer | Types and authority |
| --- | --- |
| Contract | `shared/contracts/payment-methods.ts` and `orders.ts` schemas, `z.infer` types only. |
| Companies domain | `PaymentMethod`, name rules, catalog provider derivation. Core is the authority for uniqueness, limit and QR. |
| Orders domain | `PaymentKind`, `PaymentMethodSnapshot`, payment invariants. |
| Mobile | Its own `ChoosablePaymentMethod = { id, name, kind, visibleToBuyers, walletProvider }`, with core's names. |

## 7. Persistence

Two migrations, both generated with the Prisma CLI per the database-migrations skill: `add_company_payment_methods` (T0) and `drop_company_payment_settings` (T8, only the `DROP TABLE`).

```text
CompanyPaymentMethod
  id               uuid PK                 -- client-generated
  companyId        uuid NOT NULL DEFAULT current company, FK Company ON DELETE CASCADE
  kind             text NOT NULL           CHECK (kind IN ('digital_wallet','bank_transfer','cash'))
  name             varchar(80) NOT NULL    -- the 40 limit is in the contract
  nameKey          text NOT NULL
  visibleToBuyers  boolean NOT NULL
  position         integer NOT NULL        CHECK (position >= 0)
  walletProvider   text NULL               CHECK (walletProvider IS NULL OR kind = 'digital_wallet')
  imageId          uuid NULL               FK (companyId, imageId) → Image(companyId, id) ON DELETE RESTRICT
  details          jsonb NOT NULL          -- kind text data: provider, holder / bank, holder, accountNumber, cci / {}
  version          integer NOT NULL DEFAULT 1
  createdAt, updatedAt timestamptz NOT NULL
  deletedAt        timestamptz NULL
  UNIQUE (companyId, id)
  UNIQUE (companyId, nameKey) WHERE deletedAt IS NULL
  INDEX  (companyId, position) WHERE deletedAt IS NULL
  CHECK (kind <> 'cash' OR (visibleToBuyers = false AND imageId IS NULL))
  CHECK (kind <> 'digital_wallet' OR imageId IS NOT NULL)
  RLS enabled and forced, policy company_payment_method_company_isolation (USING and WITH CHECK on app.company_id)

Payment
  + paymentMethodId   uuid NULL
  + paymentMethodName varchar(80) NULL      -- the name copied at confirmation
  + FK (companyId, paymentMethodId) → CompanyPaymentMethod(companyId, id) ON DELETE RESTRICT ON UPDATE NO ACTION
  + CHECK ((paymentMethodId IS NULL) = (paymentMethodName IS NULL))
  + CHECK (paymentMethodId IS NULL OR status IN ('confirmed','voided'))
  ~ Payment_companyId_orderId_covering_idx rebuilt as (companyId, orderId)
      INCLUDE (status, amount, method, walletProvider, paymentMethodName)
    (DROP INDEX + CREATE INDEX in the same migration; the @@index mirror in schema.prisma gains the column
     (seven columns) and a no-change `prisma migrate dev --create-only` must still emit nothing, as docs/assistants.md requires)

-- T8, migration drop_company_payment_settings:
DROP TABLE "CompanyPaymentSettings"
```

- `details` is parsed with a strict Zod discriminated union by `kind` on read and on write; invalid stored data is `INVALID_STORED_DATA`.
- No index on `Payment.paymentMethodId`: methods are never hard-deleted, so the FK never scans payments, and no read filters by it in this version.
- Locking: Prisma runs the migration file in one transaction, so the `ACCESS EXCLUSIVE` lock taken on `Payment` lasts the whole migration (columns, constraints, index rebuild, new table). `NOT VALID` then `VALIDATE` would bring nothing inside one file, so the constraints are added directly. This is acceptable while no business operates in production (memory «No customers/prod data yet»); `lock_timeout = '5s'` is kept.
- Development data: `CompanyPaymentSettings` rows are dropped by T8. Existing payments stay as they are.
- Index rebuild: the original covering index was built `CONCURRENTLY` in its own migration; here it is dropped and rebuilt plainly inside the transactional T0 migration, which blocks writes to `Payment` for the migration. Production holds only demo data, so the rebuild takes milliseconds; a deploy blocked by `lock_timeout` behind an open transaction is retried. Once there is real data, any later change to this index uses the concurrent pattern of `20261031215744` in a migration of its own.
- Index-only reads: the sales summary `pay` CTE reads only `companyId, orderId, status, amount, method, walletProvider, paymentMethodName`, all in the covering index. The order names endpoint (§8) reads one order's payments through `Payment_companyId_orderId_id_idx` and never reads `data`; its cost is bounded by that order's payments.
- Pre-existing breach, out of scope: `Payment_wallet_provider_valid` has the literals `'yape', 'plin'` (country values in a CHECK). It is left as is; removing it is a separate task if the founder wants it.

Repositories:

| Repository | Functions |
| --- | --- |
| `companies/infrastructure/payment-method-repository.ts` | `listCurrent`, `findById` (current or deleted), `findForPayments(ids)` (snapshot sources, deleted included, one `WHERE id = ANY` statement), `findSingleWalletOfProvider`, `lockCompanyList` (`pg_advisory_xact_lock(hashtextextended('payment_methods:' \|\| companyId, 0))`), `countCurrentAndLastPosition`, `insert`, `updateIfVersion`, `setVisibility` (conditions of §5.4), `writePositions` (one `UPDATE … FROM unnest … WITH ORDINALITY`), `softDelete`. Unique and FK violations are mapped to stable codes; other Prisma failures to `PERSISTENCE_UNAVAILABLE`. |
| `orders/infrastructure/order-repository.ts` | Payment write splits `paymentMethod` into `paymentMethodId`, `paymentMethodName` and `data.paymentMethod`; read joins them. New `findPaymentMethodNames(orderId)`: one statement that checks the order exists and selects `id, method, paymentMethodId, paymentMethodName` of its `confirmed` and `voided` payments; it does not load the aggregate. |
| `orders/infrastructure/sales-summary-repository.ts` | `pay` CTE selects `paymentMethodName` for confirmed rows (index-only, §5.10); the method row schema accepts `cash` and the name. |

## 8. Contracts between applications

### `shared/contracts/payment-methods.ts` (new, replaces `payment-settings.ts`)

```ts
export const paymentMethodNameMaxLength = 40;
const name = z.string().trim().min(1).max(paymentMethodNameMaxLength);
const text = z.string().trim().min(1).max(80);
const wallet = { kind: z.literal("digital_wallet"), name, visibleToBuyers: z.boolean(), provider: text, holder: text, imageId: z.uuid() };
const transfer = { kind: z.literal("bank_transfer"), name, visibleToBuyers: z.boolean(), bank: text, holder: text,
  accountNumber: z.string().trim().min(1).max(40), cci: z.string().trim().min(1).max(40).nullable(), imageId: z.uuid().nullable() };
const cash = { kind: z.literal("cash"), name };
export const createPaymentMethodSchema = z.discriminatedUnion("kind", [
  z.strictObject({ id: z.uuid(), ...wallet }), z.strictObject({ id: z.uuid(), ...transfer }), z.strictObject({ id: z.uuid(), ...cash })]);
export const updatePaymentMethodSchema = z.discriminatedUnion("kind", [
  z.strictObject({ version: z.number().int().positive(), ...wallet }), z.strictObject({ version: …, ...transfer }), z.strictObject({ version: …, ...cash })]);
export const setPaymentMethodVisibilitySchema = z.strictObject({ visibleToBuyers: z.boolean() });
export const reorderPaymentMethodsSchema = z.strictObject({ ids: z.array(z.uuid()).min(1).max(100).refine((ids) => new Set(ids).size === ids.length) });
export const paymentMethodSchema = z.discriminatedUnion("kind", [
  z.strictObject({ id, version, kind: "digital_wallet", name, visibleToBuyers, provider, walletProvider: walletProviderSchema.nullable(), holder, image: { id, url } }),
  z.strictObject({ id, version, kind: "bank_transfer", name, visibleToBuyers, bank, holder, accountNumber, cci, image: { id, url }.nullable() }),
  z.strictObject({ id, version, kind: "cash", name })]);
export const paymentMethodsResponseSchema = z.strictObject({ methods: z.array(paymentMethodSchema).max(100), limit: z.number().int().positive() });
export const paymentQrCheckSchema, paymentQrCheckResponseSchema // moved unchanged
```

Clients validate the form with the same schemas to place errors under each field; core validates again. Express takes the first matching route, so `PUT /order` is registered before `PUT /:id`; the `:id` routes also parse the id as a uuid, so a wrong order can only produce 400, never an edit.

| Route | Success | Errors |
| --- | --- | --- |
| `GET /api/company/payment-methods` | 200 `paymentMethodsResponseSchema` | 503 `SERVICE_UNAVAILABLE` |
| `POST /api/company/payment-methods` | 201 `{ method }` | 400 `INVALID_INPUT`, 400 `INVALID_PAYMENT_QR`, 422 `PAYMENT_METHOD_NAME_TAKEN`, 422 `PAYMENT_METHODS_LIMIT_REACHED`, 409 `PAYMENT_METHOD_ALREADY_EXISTS` `{ method }`, 503 `QR_CHECK_UNAVAILABLE`, 503 `SERVICE_UNAVAILABLE` |
| `PUT /api/company/payment-methods/:id` | 200 `{ method }` | 400 `INVALID_INPUT` (also a different kind), 400 `INVALID_PAYMENT_QR`, 404 `PAYMENT_METHOD_NOT_FOUND`, 409 `PAYMENT_METHOD_CHANGED`, 422 `PAYMENT_METHOD_NAME_TAKEN`, 503 |
| `PUT /api/company/payment-methods/:id/visibility` | 200 `{ method }` | 400 `INVALID_INPUT` (cash), 404, 409 `PAYMENT_METHOD_CHANGED` (deleted), 503 |
| `PUT /api/company/payment-methods/order` (mounted before the `/:id` routes, with a route test) | 200 `paymentMethodsResponseSchema` | 400, 409 `PAYMENT_METHODS_CHANGED`, 503 |
| `DELETE /api/company/payment-methods/:id` | 204 (also when already deleted) | 404 `PAYMENT_METHOD_NOT_FOUND`, 503 |
| `POST /api/company/payment-methods/qr-checks` | 200 `{ status }` | as today |

### `shared/contracts/orders.ts` (modified in place)

- Payment input item, used by `completeOrderSchema.payments` and `registerPaymentSchema`:
  ```ts
  const catalogPaymentInput = { paymentId: z.uuid(), amount: moneySchema, method: z.enum(["digital_wallet", "bank_transfer"]), walletProvider: walletProviderSchema.optional(), deductStockIfPartial: z.boolean() };
  const listedPaymentInput = { paymentId: z.uuid(), amount: moneySchema, paymentMethodId: z.uuid(), deductStockIfPartial: z.boolean() };
  // union of the two strict objects; the catalog one keeps its walletProviderFitsMethod refinement; registerPayment adds `source` to both
  ```
  Installed apps keep sending the catalog shape; their queued requests stay valid.
- `paymentSchema` and `orderAggregateSchema`: unchanged. Core projects cash as `digital_wallet` without provider and never sends the copied name or text data.
- New `orderPaymentMethodsResponseSchema = z.strictObject({ payments: z.array(z.strictObject({ paymentId: z.uuid(), kind: z.enum(["digital_wallet", "bank_transfer", "cash"]), paymentMethod: z.strictObject({ id: z.uuid(), name: z.string().min(1) }).nullable() })) })` for `GET /api/orders/:id/payment-methods` (confirmed and voided payments only; 404 `ORDER_NOT_FOUND`), served by `findPaymentMethodNames` (§7) without loading the aggregate.
- `buyerPaymentViewSchema`: `settings` becomes `methods`, each with `id` and `name`; the transfer `accountNumber` is non-null. Its `payments[].method` is removed: the buyer does not see the recorded method. Web-only contract.
- New error code `PAYMENT_METHOD_NOT_FOUND` (422) on order creation and payment routes, added to `orderApiErrorSchema`.

## 9. Events and cross-feature integration

- No new event. `payment_confirmed` keeps `{ companyId, orderId, paymentId }`.
- Orders reads methods through the companies composition: `companyPaymentMethods.findForPayments` and `companyPaymentMethods.findSingleWalletOfProvider`, injected into `registerPayment` and `confirmWalletPayment` deps in `orders/composition.ts`. Both run inside the order's tenant transaction (same connection, RLS), never touching another feature's repository directly.
- Catalog, store-appearance and the buyer payment view read `companyPaymentMethods.offeredToBuyers`.

## 10. Mobile

| File | Change |
| --- | --- |
| `features/orders/domain/payment-method-choice.ts` (new) | `ChoosablePaymentMethod`; `choiceState = { kind: "loading" } \| { kind: "loaded"; methods; source: "server" \| "cache" } \| { kind: "unavailable" }`; whether the catalog applies (loaded and empty). |
| `features/orders/infrastructure/payment-methods-api.ts` (new) | `GET /api/company/payment-methods` validated with `paymentMethodsResponseSchema`, mapped to `ChoosablePaymentMethod`. |
| `features/orders/infrastructure/payment-methods-cache.ts` (new) | SecureStore index key `yoyos_payment_methods_<companyId>` holding the ordered ids (about 760 bytes at 20 methods), and one key per method `yoyos_payment_method_<companyId>_<id>` holding `{ id, name, kind, visibleToBuyers, walletProvider }` (under 200 bytes), each validated with Zod on read; any unreadable value makes the whole cache absent and it is deleted. Same layout as `pending-order-confirmation.ts`, because one key would pass the 2048-byte value limit at about 12 methods. `save` compares with the cached list and writes only changed keys (none when equal), so a background refresh normally writes nothing. `clear` reads the index and deletes every key. `read` gets the index, then all method keys in parallel (`Promise.all`), never one after another. |
| `features/orders/application/load-payment-methods.ts` (new) | Keeps the last loaded list in memory per company for the session; emits it at once when present, otherwise the SecureStore copy (`loaded/cache`). Refreshes from the network at most once per screen mount (opening a sheet never refreshes) and not when the last successful refresh is under 60 s old (initial value, adjustable); **Reintentar** always refreshes. Network success updates memory and the cache and emits `loaded/server`; network failure keeps the current state, or emits `unavailable` when there is neither memory nor cache. Sign-out clears memory and cache. |
| `features/orders/infrastructure/order-api.ts` | Payment bodies with `paymentMethodId`; new `getPaymentMethods(orderId)` with `orderPaymentMethodsResponseSchema`. |
| `features/orders/domain/order-draft.ts` | `DraftPayment` holds the chosen method id, or the catalog choice when the list is known empty; `submissionSchema` builds the `{ paymentMethodId }` / catalog union of `completeOrderSchema` instead of `method: z.enum([...])`. |
| `features/orders/application/load-order-detail.ts` (new) | `loadOrderDetail(orderId)`: aggregate and payment names in parallel; names failure gives `names: null`, never fails the load. The first load and every refresh of `order-detail-screen.tsx` (the about ten call sites that reload the aggregate today) use it, so no call site makes a second sequential request. |
| `features/orders/presentation/payment-method-picker.tsx` (new) | Chips (wrapping) for up to 4 methods, the app's `OptionSelector` above 4; no empty choice; disabled «Cargando medios de cobro…»; error with **Reintentar**; catalog with the configuration hint when known empty. |
| `payment-fields.tsx`, `order-payment-parts.tsx`, `order-detail-screen.tsx` | Use the picker and `presetPaymentMethod`; the save buttons stay disabled while loading or unavailable; the approval sheet passes the report's `amountMismatch.provider` as the notice provider. |
| `order-payment-card.tsx` | Row label: the method name from `loadOrderDetail`, else today's label from the aggregate. |
| `features/orders/composition.ts` | Wires the cache, API and loader. |
| `composition/auth.ts` | The revocation callback deletes the signed-out company's method cache. |

| Situation | Decision |
| --- | --- |
| Phone offline with a cached list | The cached list is offered; the sale queues with `paymentMethodId`. |
| Phone offline with a cached empty list | Known empty: the catalog is offered; payments go in the catalog shape. |
| Phone never loaded the list and cannot reach core | `unavailable`: payments cannot be saved; the sale can be saved without payments. |
| Queued sale whose method was deleted on web | Core accepts it (deleted rows are found); no client change. |
| Queued sale from before the update (catalog shape) | Still valid: the catalog shape stays accepted. |
| `getPaymentMethods` fails | Rows show today's labels from the aggregate; no blocking. |
| Sign-out, then sign-in to another company | The cache key is per company and is deleted on sign-out; the new company starts in `loading`. |

## 11. Transactions and concurrency

1. **Create:** QR check before the transaction. Transaction under the company's tenant context: advisory lock `payment_methods:<companyId>`, count current and last position, insert. Two creates serialize on the lock, so the limit and positions hold; two equal names race on the partial unique index; the second gets `PAYMENT_METHOD_NAME_TAKEN`.
2. **Update:** one conditional `UPDATE` on `version` and `deletedAt IS NULL`. Two tabs saving the same version: one wins, the other gets `PAYMENT_METHOD_CHANGED`.
3. **Visibility:** one conditional `UPDATE` (not deleted, not cash), bumps `version`; zero rows → a read tells 404 from 400.
4. **Reorder:** transaction with the same advisory lock, compares the set, rewrites every position in one `UPDATE`, so a waiting create waits for two statements at most. A create or delete meanwhile makes the set differ → `PAYMENT_METHODS_CHANGED`; the client reloads.
5. **Delete:** one `UPDATE` setting `deletedAt`; idempotent. A create waiting on the lock counts only current rows, so a freed slot is usable at once.
6. **Payment with a method:** inside the existing order transaction (order `FOR UPDATE`), the method rows are read without lock, in one statement per request (a new sale with several payments included). A concurrent edit is either before (new data copied) or after (old data copied); both are valid snapshots. A concurrent delete does not matter: deleted rows are accepted.
7. **Automatic confirmation:** the single-wallet read happens inside the matching transaction. A wallet added or deleted concurrently changes only whether the method is attached, never whether the payment is confirmed.
8. **Duplicates:** create with a known id → `409 PAYMENT_METHOD_ALREADY_EXISTS`; an id taken by another company → 400 `INVALID_INPUT`; a payment replay with the same `paymentMethodId` → the existing payment (rule 6.4).

## 12. Code organization

| Feature | Files |
| --- | --- |
| companies | `domain/payment-method.ts` (types, `parseNewPaymentMethod`, `parsePaymentMethodChange`, `buyerPaymentMethods`), `application/manage-payment-methods.ts` (create, update, visibility, reorder, delete), `application/list-payment-methods.ts`, `application/payment-qr.ts` (`checkPaymentQr` moved), `infrastructure/payment-method-repository.ts`, `presentation/payment-method-routes.ts`, `presentation/wallet-qr-field.tsx` (reused). Removed by T8: `domain/payment-settings.ts`, `application/payment-settings.ts`, `infrastructure/payment-settings-repository.ts`, `presentation/payment-settings-routes.ts`, the `companyPaymentSettings` export and their tests. `composition.ts` exports `companyPaymentMethods` (`list`, `create`, `update`, `setVisibility`, `reorder`, `delete`, `checkQr`, `offeredToBuyers`, `findForPayments`, `findSingleWalletOfProvider`). T0 writes this facade: the reads with their real bodies, and the write functions bound to use-case modules that T0 creates as stubs returning `PERSISTENCE_UNAVAILABLE` and that no route mounts yet; T1 fills those modules and wires their write dependencies in `composition.ts`. |
| orders | `domain/payment.ts` (`PaymentKind`, snapshot, refinement), `domain/payment-method-snapshot.ts` (pure builder), `application/register-payment.ts`, `create-complete-order.ts` (choice type), `confirm-wallet-payment.ts`, `summarize-sales.ts` (`ReceivedBy`), `infrastructure/order-repository.ts`, `sales-summary-repository.ts`, `presentation/order-json.ts` (legacy projection), `presentation/order-payment-methods-json.ts` (new projection), `presentation/api-routes.ts` (body union, new GET, error code), `presentation/buyer-payment-content.tsx`, `presentation/order-payments-panel.tsx`, `presentation/payment-method-select.tsx` (new, design-system Select / menu items), `presentation/use-payment-methods.ts` (new web hook), `application/resolve-payment-choices.ts` (new). Removed by T6: `presentation/payment-options.ts`, `app/routes/sale-payment-options.ts`. |
| catalog | `domain/payment-method-names.ts`, `content-composition.ts`, storefront blocks rendering the names joined by « · ». |
| store-appearance | `composition.ts` reads `offeredToBuyers`. |
| assistants | `domain/order-projection.ts`, `presentation/tools/sales-summary-tool.ts` (description), `src/composition/assistant-sales-summary-capabilities.ts`. |
| web routes | `app/routes/payment-settings.tsx` (client screen; route name and URL kept), `order-new.tsx` and `order-detail.tsx` (no settings read in loaders; names map from the new projection), `app/locales.ts` (es and pt texts; T2 adds only the `paymentMethods` settings keys, T6 only the payment choice keys, each in its own block). |
| shared | `shared/contracts/payment-methods.ts` (new), `shared/contracts/payment-settings.ts` (removed by T8), `shared/contracts/orders.ts`, `shared/payment-methods.ts` (new), `shared/wallet-providers.ts` (`walletProviderOfName`). |

Web «Save not sent» versus «in doubt»: the screen reports «not sent» when `navigator.onLine` is false before sending, and «in doubt» for a network error or a timeout after sending (15 s, initial value, adjustable); in doubt reloads the list behind the dialog.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `payment_method_created` | info | companies composition, after commit | `["companyId","userId","paymentMethodId","kind","visibleToBuyers","methodsCount","qr","qrDurationMs"]` (`qr`: `read` \| `none`) |
| `payment_method_updated` | info | companies composition, after commit | `["companyId","userId","paymentMethodId","kind","qr","qrDurationMs"]` (`qr`: `read` \| `reused` \| `none`) |
| `payment_method_visibility_changed` | info | companies composition | `["companyId","userId","paymentMethodId","visibleToBuyers"]` |
| `payment_methods_reordered` | info | companies composition, after commit | `["companyId","userId","methodsCount"]` |
| `payment_method_deleted` | info | companies composition | `["companyId","userId","paymentMethodId","kind","alreadyDeleted"]` |
| `payment_method_refused` | info | companies composition | `["companyId","userId","operation","errorCode","paymentMethodId"]` (business refusals: name taken, limit, changed, already exists, not a QR) |
| `unable_to_read_payment_methods` | error | payment-method repository | `["companyId","operation","errorCode","err"]` |
| `unable_to_save_payment_method` | error | payment-method repository | `["companyId","operation","paymentMethodId","errorCode","err"]` |
| `invalid_stored_payment_method` | error | payment-method repository | `["companyId","paymentMethodId","errorCode"]` |
| `payment_qr_checked`, `payment_qr_check_unavailable` | info / warn | existing | unchanged |
| `payment_confirmed` | info | orders composition (existing) | add `["paymentKind","hasPaymentMethod"]` |
| `payment_method_not_found` | warn | orders composition | `["companyId","orderId","paymentId","paymentMethodId","source"]` |
| `wallet_payment_match_evaluated` | info | existing | add `["paymentMethodAttached"]` |

Never logged: names, holders, banks, account numbers, CCI, providers typed by the seller, image URLs, amounts.

## 14. Tests

### Core unit

Companies domain and use cases:
- `test("builds a wallet whose provider Yape, typed with accents or spaces, records the catalog provider")`
- `test("builds a wallet with provider «Yape QR» without catalog provider")`
- `test("treats «Yape rosa» and « yape  Rosa » as the same name key")`
- `test("refuses a name longer than 40 characters after trimming")`
- `test("keeps a cash method hidden from buyers whatever the input says")`
- `test("refuses a transfer without account number")`
- `test("creates a wallet only after its image is read as a QR")`
- `test("refuses a wallet whose image holds no QR and saves nothing")`
- `test("answers already exists without reading the QR again when the id was saved")`
- `test("refuses a create at the limit of current methods")`
- `test("adds a new method after the last position")`
- `test("updates a wallet without reading its unchanged QR even when the checker is unavailable")`
- `test("refuses an update whose version is not the stored one")`
- `test("refuses an update that changes the kind")`
- `test("refuses a reorder whose ids differ from the current methods")`
- `test("refuses a reorder that repeats an id")`
- `test("replays a listed payment after its method's provider changed")`
- `test("answers done when deleting an already deleted method")`
- `test("answers invalid input when the created id is taken by a row the company cannot see")`
- `test("refuses showing a cash method to buyers and answers changed for a deleted method")`
- `test("offers buyers only visible wallets and transfers in list order, without cash")`
- `test("leaves out a wallet whose QR image URL does not resolve")`

Orders domain and use cases:
- `test("confirms a payment with a listed method keeping its id and a copy of its name and data")`
- `test("records cash as the payment kind of a cash method")`
- `test("takes the wallet provider of a listed wallet method")`
- `test("accepts a payment whose method was deleted")`
- `test("refuses a payment whose method is not found and records nothing")`
- `test("records a catalog payment without method as today")`
- `test("replays a confirmed payment with the same method id even after the method was renamed")`
- `test("treats the same payment id with another method id as a conflict")`
- `test("refuses a stored payment whose snapshot kind differs from its kind")`
- `test("refuses a stored payment that has a method id without a copied name or text data")`
- `test("reads all listed methods of a new sale with several payments in one call")`
- `test("attaches the single current wallet of the provider on an automatic confirmation")`
- `test("records only the provider when two current wallets share it")`
- `test("records only the provider when the company has no wallet of that provider")`

Shared:
- `test("presets the first method when recording a payment")`
- `test("presets the single wallet of the notice provider when approving")`
- `test("presets the first visible wallet or transfer when approving without a single notice wallet")`
- `test("presets nothing when approving in a company whose only methods are cash and a hidden transfer")`
- `test("never presets cash when approving")`

Projections:
- `test("projects a cash payment to installed apps as a wallet payment without provider")`
- `test("never puts the method copy in the order aggregate JSON")`
- `test("lists each confirmed or voided payment with its kind and method name")`
- `test("shows the method copy name in Ver pedido and today's word for a payment without method")`
- `test("groups the sales summary by method name and merges a method named Yape with old Yape payments")`
- `test("lists the public store line with every offered method name in order")`

### Core integration (real database)

- `test("refuses a second current method with the same name key and allows the name of a deleted one")`
- `test("serializes two concurrent creates so the limit and positions hold")`
- `test("lets only one of two updates with the same version win")`
- `test("rewrites positions on reorder and refuses a stale list")`
- `test("keeps a deleted method readable for payments and out of every list")`
- `test("stores and reads back a payment's method id and copy through confirm and void")`
- `test("refuses through the route a payment that references another company's method as not found")`
- `test("lists no methods of another company through GET /api/company/payment-methods")`
- `test("routes PUT /api/company/payment-methods/order to the reorder and never to an edit")`
- `test("reads the sales summary payments with an index-only scan of the covering index")`
- `test("accepts a queued sale whose payment method was deleted after it was queued")`
- `test("creates a sale with payments in the catalog shape from an installed app")`
- `test("reads GET /api/orders/:id/payment-methods with names copied at confirmation after a rename")`
- `test("parses every order JSON with the shared aggregate schema when it has cash and listed payments")`
- `test("answers 409 already exists with the stored method on a repeated create")`
- `test("answers 409 changed on an edit after a delete in another tab")`
- `test("attaches the method on an automatic Yape confirmation with one Yape wallet")`
- `test("serves the checkout view with the visible methods in list order")`
- `test("sums the sales summary by method name with cash on its own line")`

### Web unit and render

- `test("disables saving a payment while the method list loads")`
- `test("blocks saving a payment and never shows the catalog when the method list cannot be read")`
- `test("offers the catalog with Configurar medios de cobro only when the list is loaded and empty")`
- `test("keeps Registrar pago disabled until the list loads and lists one item per method")`
- `test("saves a new sale without payments while the list cannot be read")`
- `test("shows the copied method name on a confirmed and a voided payment row")`
- `test("places field errors under each field and focuses the first")`
- `test("asks before discarding a dialog with changes")`
- `test("returns a row to its place when a reorder fails")`
- `test("shows the no-visible-methods notice when only cash or hidden methods exist")`
- `test("offers no options row in the checkout when a single method is visible")`
- `test("copies the provider or bank into Nombre while adding until the seller edits it, and never when editing")`
- `test("shows No se pudo guardar. Revisa tu conexión when the save is not sent and keeps the dialog")`
- `test("reloads the list and shows No se pudo eliminar. Inténtalo de nuevo. when a delete fails or gets no answer")`
- `test("shows a cash row without switch and with Solo para registrar pagos")`
- `test("offers no Subir on the first row and no Bajar on the last")`
- `test("keeps the form with No pudimos revisar el QR. Inténtalo de nuevo. when a create cannot check the QR")`
- `test("shows the in-doubt message and reloads the list behind the dialog when a save gets no answer")`
- `test("shows Este medio de cobro cambió en otra pestaña on a changed answer and reloads the list")`
- `test("presets the single wallet of the notice provider in the web approval form")`
- `test("keeps Confirmar pago disabled with Elige el medio de pago when the web approval form has no preset")`

### Mobile (Jest)

- `test("shows the cached list at once and refreshes it in the background")`
- `test("shows the load error with Reintentar when no list was ever loaded and core is unreachable")`
- `test("offers the catalog offline when the cached list is empty")`
- `test("deletes the method cache on sign-out")`
- `test("stores 20 methods with long accented names in keys under the SecureStore value limit")`
- `test("writes nothing to the cache when the refreshed list equals the cached one")`
- `test("reads the cached method keys in parallel and reuses the in-memory list between screens")`
- `test("refreshes the list once per screen mount and not again within a minute of a successful refresh")`
- `test("loads the order aggregate and payment names in parallel on every refresh")`
- `test("builds a new sale submission with the chosen method id or the catalog choice")`
- `test("never offers another company's cached methods after switching account")`
- `test("uses chips up to four methods and the option selector above four")`
- `test("queues a sale with the chosen method id")`
- `test("presets the notice provider's single wallet in the review sheet")`
- `test("keeps Confirmar pago disabled with Elige el medio de pago when nothing is preset")`
- `test("labels payment rows with the method name and falls back to today's label when names cannot be read")`

### Web E2E (happy path)

- `test("a seller adds two wallets and two transfers, orders them, and the checkout and store line follow that order")`
- `test("a seller records a sale with a transfer method and the order shows its name after the method is renamed")`

### Pending manual checks

- Android emulator: «Nueva venta» with a cached list offline, queued sale synced after deleting its method on web; review sheet preset.
- Installed release APK of the previous version against the new core: opens an order with «Efectivo» and «Yape Rosa» payments; the cash row reads «Billetera digital»; recording a «Yape» payment works.
- Checkout on a phone with 8 long method names: options and the store line wrap, nothing cut; the five themes and the preview.
- Portuguese texts of the screen, dialog and messages.

## 15. Limits and checks during implementation

- Check with `EXPLAIN` in the integration test that the summary `pay` CTE stays an Index Only Scan after the index rebuild, and that a no-change `prisma migrate dev --create-only` emits nothing.
- Confirm the storefront blocks render a list of names joined by « · » in every layout that shows the line.
- Confirm that the checkout UI does not read `payments[].method` before removing it from the buyer view.
- Image FK `ON DELETE RESTRICT` follows `CompanyCheckoutAppearance`; no image cleanup exists, per [images.md](../images.md).
- The text limits (80 for provider, holder, bank; 40 for account and CCI) are initial values, adjustable.
- The pre-existing `'yape','plin'` CHECK on `Payment` is not touched.

## 16. Implementation plan

### Order and parallelism

```text
Wave 0:  T0 (schema, contracts, domain, reads, facade; old settings code untouched)
Wave 1:  T1 (methods API)   T3 (buyer side)   T4 (payments in core)   T5 (assistant tools)
Wave 2:  T2 (web screen, after T1)   T6 (web seller choices, after T1+T4)   T7 (mobile, after T1+T4)
Wave 3:  T8 (remove the previous payment settings, after T2+T3+T6)
Final:   verification on the integration branch
```

Every task leaves the integration branch green on its own: `pnpm --dir apps/core lint`, `typecheck` and its tests, the same for `apps/mobile` when it touches `shared/`, and `scripts/ci.sh --fast`. This is an acceptance criterion of every task below, not repeated in each.

**Interim state.** `CompanyPaymentSettings`, its repository, use cases, `/api/company/payment-settings` routes, `shared/contracts/payment-settings.ts` and the `companyPaymentSettings` export keep working untouched from T0 until T8. Each consumer moves to the new list in one task and nobody improvises a fallback:

| Consumer of the previous settings | Moves to the new list in | Until then |
| --- | --- | --- |
| Checkout (`getBuyerPaymentView`, `buyerPaymentViewSchema.settings`), store line, appearance preview | T3 | Read the previous settings, as today. |
| `app/routes/payment-settings.tsx` (loader and action) | T2 | The previous settings page works as today. |
| `app/routes/sale-payment-options.ts` → `order-new` and `order-detail` loaders, `payment-options.ts`, `order-payments-panel.tsx` | T6 (deletes `sale-payment-options.ts` and `payment-options.ts`) | Web seller choices come from the previous settings and send the catalog shape, which core keeps accepting after T4. |
| Mobile choices | T7 | Catalog only, as today. |
| Settings table, repository, use cases, routes, contract, export, their tests, `app.ts:129` mount | T8 removes them | Unused by any screen after T2, T3 and T6. |

**Shared file owners.** `companies/composition.ts`: T0 writes the `companyPaymentMethods` facade with real reads and stubbed write functions (§12); T1 then wires the write dependencies there (repository writes, `PAYMENT_METHODS_LIMIT`, `payment-qr.ts`) and mounts the router in `app.ts`; T3 does not edit it. `orders/composition.ts`: T3 edits only `getBuyerPaymentView`; T4 only the `registerPayment`, `createCompleteOrder`, `confirmWalletPayment` wiring and the names route. `orders/domain/payment.ts` and the `PaymentKind` rename across its consumers: T0 only. `app/locales.ts`: T2 the settings screen block, T6 the payment choice block. `apps/mobile` locales: T7 only. `shared/`: T0, except T3 changing `buyerPaymentViewSchema` in `shared/contracts/orders.ts` (no other wave-1 task edits that schema) and T8 deleting `payment-settings.ts`.

### T0. Schema, contracts, domain types and reads

**Scope:** migration `add_company_payment_methods` (§7: new table, `Payment` columns and constraints, covering index rebuilt with `paymentMethodName`, `@@index` mirror); Prisma model; `shared/contracts/payment-methods.ts`; `shared/contracts/orders.ts` (payment input union, `orderPaymentMethodsResponseSchema`, `PAYMENT_METHOD_NOT_FOUND`); `shared/payment-methods.ts` (`paymentMethodNameKey`, `presetPaymentMethod`); `walletProviderOfName` in `shared/wallet-providers.ts`; companies domain (`payment-method.ts`, `buyerPaymentMethods`); orders `PaymentKind` rename (all consumers), `PaymentMethodSnapshot`, the `paymentMethod` field on confirmed and voided payments, Zod refinement, `paymentMethodSnapshot`, repository split/join of the columns and `data.paymentMethod`; payment-method repository reads (`listCurrent`, `findById`, `findForPayments`, `findSingleWalletOfProvider`); the full `companyPaymentMethods` facade with real reads (`list`, `offeredToBuyers`, `findForPayments`, `findSingleWalletOfProvider`) and the write functions bound to stub use-case modules (§12). The order input union is accepted by the routes but a listed choice answers `PAYMENT_METHOD_NOT_FOUND` until T4 (no client sends it before T6 and T7).
**Out of scope:** write use cases and routes, any consumer switch (table above), order use cases, dropping `CompanyPaymentSettings`.
**Acceptance criteria:**
1. `prisma migrate dev` applies on a database with settings and payments; both stay unchanged; a no-change `prisma migrate dev --create-only` emits nothing.
2. A stored confirmed payment with `paymentMethodId` but no `paymentMethodName` cannot be written (CHECK) and a row with a method id but no `data.paymentMethod` reads as `INVALID_STORED_DATA`.
3. Shared preset tests pass; `apps/core` and `apps/mobile` typecheck with the new shared contracts and current mobile catalog bodies.
4. The summary `pay` CTE still runs as an Index Only Scan.
**Tests:** shared preset tests; name key and provider derivation tests; `refuses a stored payment whose snapshot kind differs from its kind`; `refuses a stored payment that has a method id without a copied name or text data`; `reads the sales summary payments with an index-only scan of the covering index`.
**Depends on:** nothing.

### T1. Payment methods management API

**Scope:** use cases §5.1–5.6 (filling T0's stub modules), `checkPaymentQr` moved to `application/payment-qr.ts` (the previous settings use case imports it from there), write repository functions (`insert`, `updateIfVersion`, `setVisibility`, `writePositions`, `softDelete`, `lockCompanyList`, `countCurrentAndLastPosition`), routes §8 under `/api/company/payment-methods` with `/order` before `/:id`, mount in `app.ts`, env `PAYMENT_METHODS_LIMIT`, logs §13.
**Out of scope:** the web screen; buyer reads; order changes; removing the previous settings (T8).
**Acceptance criteria:**
1. Creating «Yape Rosa» (wallet, valid QR) and «BCP» (transfer) answers 201 and `GET` lists them in that order.
2. Creating «yape rosa» answers 422 `PAYMENT_METHOD_NAME_TAKEN`; after deleting «Yape Rosa», creating «Yape Rosa» works.
3. Repeating a create with the same id answers 409 with the stored method and leaves one row.
4. The 21st create answers 422 `PAYMENT_METHODS_LIMIT_REACHED`.
5. Editing with an old version answers 409 `PAYMENT_METHOD_CHANGED`; deleting twice answers 204 both times.
6. Editing a wallet's name while the checker is unavailable succeeds when the image is unchanged.
7. `PUT /order` reorders; another company's `GET` lists nothing of this company.
**Tests:** the companies use-case unit tests of §14; integration: same name key, concurrent creates, same-version updates, reorder (including repeated ids), deleted method out of lists, 409 already exists, 409 changed, `lists no methods of another company…`, `routes PUT /api/company/payment-methods/order…`.
**Depends on:** T0.

### T2. Web «Medios de cobro» screen

**Scope:** `app/routes/payment-settings.tsx` rewritten as a client screen over T1's API: list with skeleton, error and empty states, rows with detail, «Oculto», switch, drag handle and ⋯ menu (**Editar**, **Subir**, **Bajar**, **Eliminar**), add/edit dialog per kind with `wallet-qr-field`, delete confirmation, no-visible-methods notice, limit, toasts, not-sent, in-doubt and changed-in-another-tab handling; its es and pt block in `app/locales.ts`; design-system components only.
**Out of scope:** seller choices on orders; mobile; removing the previous settings API (T8).
**Acceptance criteria:** product criteria 1 (configuration part), 3, 4, 5, 8, 16, 17 (screen part), 18, 22, 24, 31, 33; the page no longer calls `/api/company/payment-settings`.
**Tests:** `places field errors…`, `asks before discarding…`, `returns a row to its place…`, `shows the no-visible-methods notice…`, `shows the in-doubt message…`, `shows Este medio de cobro cambió en otra pestaña…`, `copies the provider or bank into Nombre…`, `shows No se pudo guardar…`, `reloads the list and shows No se pudo eliminar…`, `shows a cash row without switch…`, `offers no Subir on the first row…`, `keeps the form with No pudimos revisar el QR…`; the existing settings page E2E is replaced by the screen part of `a seller adds two wallets and two transfers, orders them, and the checkout and store line follow that order` (T8 completes its checkout and store line part).
**Depends on:** T1.

### T3. Buyer side: checkout, preview and store line

**Scope:** `getBuyerPaymentView` (only that function in `orders/composition.ts`) and `buyerPaymentViewSchema` (`methods` with `id`, `name`; buyer payments without `method`); `buyer-payment-content.tsx` (options by name, single method without options row, wallet without resolvable QR left out); store-appearance preview and catalog line on `offeredToBuyers`; `paymentMethodNames` without cap and storefront blocks.
**Out of scope:** management API; seller choices; companies composition (T0 already exports `offeredToBuyers`).
**Acceptance criteria:**
1. With methods ordered Interbank, Yape Rosa, BCP, Yape Carla, the checkout offers four options in that order with Interbank selected and the store line reads «Interbank · Yape Rosa · BCP · Yape Carla».
2. A hidden «BCP» is absent from checkout and line.
3. A single visible «Yape Rosa» shows its data without options row.
4. Only cash or only hidden methods: the checkout shows «El negocio aún no ha configurado sus datos de cobro. Contacta al vendedor.».
5. Eight long names wrap, none cut.
**Tests:** `offers buyers only visible…`, `leaves out a wallet…`, `serves the checkout view…`, `lists the public store line…`, `offers no options row…`.
**Depends on:** T0.

### T4. Payments with a method in core

**Scope:** §5.7 and §5.8 (`resolvePaymentChoices`, batched read in `createCompleteOrder`, single-wallet attach); the wiring in `orders/composition.ts` except `getBuyerPaymentView`; `order-json.ts` legacy projection; `findPaymentMethodNames`, `order-payment-methods-json.ts` and `GET /api/orders/:id/payment-methods`; `payment_confirmed`, `payment_method_not_found` and match log fields.
**Out of scope:** web and mobile screens; assistant tools.
**Acceptance criteria:**
1. `POST /api/orders/:id/payments` with `paymentMethodId` of «Interbank» confirms S/ 80.00; the new GET lists «Interbank»; after renaming it to «Interbank soles» and deleting it, the GET still lists «Interbank».
2. A body with another company's method id answers 422 `PAYMENT_METHOD_NOT_FOUND` and records nothing.
3. A sale queued with a method deleted before the POST is created with that method.
4. A catalog body `{ method: "digital_wallet", walletProvider: "yape" }` is saved without method as today (the web settings-based choices keep working).
5. The aggregate JSON of an order with a cash payment parses with the current `orderAggregateSchema` and shows `digital_wallet` without provider.
6. An automatic Yape confirmation attaches «Yape Rosa» when it is the only Yape wallet, and nothing with two.
**Tests:** the orders and projection unit tests of §14 (including `reads all listed methods of a new sale with several payments in one call`) and the integration tests on copy through confirm and void, deleted method, another company's method, catalog shape, names endpoint, aggregate parsing and automatic confirmation.
**Depends on:** T0.

### T5. Assistant tools

**Scope:** §5.10: `ReceivedBy`, the `pay` CTE reading `paymentMethodName` (index-only), labels, **Ver pedido** projection, tool description; `docs/assistants.md` correction is left to the merge.
**Out of scope:** reports by method; any other column read in the summary.
**Acceptance criteria:**
1. A week with S/ 100.00 by «Yape Rosa», S/ 50.00 by «Efectivo» and S/ 30.00 from an old «Plin» payment lists «Yape Rosa», «Efectivo» and «Plin».
2. **Ver pedido** shows «Interbank» and «BCP» on orders paid with those methods, and «Transferencia bancaria» on an old payment.
3. The summary `pay` CTE remains an Index Only Scan.
**Tests:** `groups the sales summary by method name…`, `shows the method copy name in Ver pedido…`, `sums the sales summary by method name with cash on its own line`, `reads the sales summary payments with an index-only scan of the covering index`.
**Depends on:** T0 (payments with a method are seeded directly in tests; no dependency on T4's routes).

### T6. Web seller choices

**Scope:** `use-payment-methods.ts` hook over `GET /api/company/payment-methods`; `payment-method-select.tsx`; «Nueva venta» payment rows, **Registrar pago** ▾ (saved order and new sale), approval form with `presetPaymentMethod` and the notice provider from the aggregate's `data.amountMismatch.provider`; loading, error with **Reintentar** and known-empty catalog with **Configurar medios de cobro**; payment row names from the new projection in `order-new` and `order-detail`; deletion of `payment-options.ts` and `sale-payment-options.ts` (their last readers); its block in `app/locales.ts`.
**Out of scope:** the settings screen; mobile; removing the settings API (T8).
**Acceptance criteria:** product criteria 2 (seller part), 6 (web), 7 (order part), 9 (web), 10 (web), 11, 19 (web), 20, 25, 29 (web), 32; no web loader reads `companyPaymentSettings`.
**Tests:** `disables saving a payment while the method list loads`, `blocks saving a payment and never shows the catalog…`, `offers the catalog with Configurar medios de cobro…`, `keeps Registrar pago disabled…`, `saves a new sale without payments…`, `shows the copied method name…`, `presets the single wallet of the notice provider in the web approval form`, `keeps Confirmar pago disabled with Elige el medio de pago when the web approval form has no preset`; E2E `a seller records a sale with a transfer method and the order shows its name after the method is renamed`.
**Depends on:** T1, T4.

### T7. Mobile seller choices

**Scope:** §10 in full: API, per-method SecureStore cache with change-only writes, loader, `order-draft.ts` submission union, `loadOrderDetail` used by the first load and every refresh, picker, payment card, register sheet, review sheet, presets, row names, sign-out cleanup, translations.
**Out of scope:** configuring methods on mobile.
**Acceptance criteria:** product criteria 2 (mobile), 6 (mobile), 9 (mobile), 10 (mobile), 14, 19 (mobile), 21, 27, 29 (mobile); a sale queued before the update still syncs; 20 methods fit the cache.
**Tests:** the mobile tests of §14.
**Depends on:** T1, T4.

### T8. Remove the previous payment settings

**Scope:** migration `drop_company_payment_settings`; Prisma model; `companies/domain/payment-settings.ts`, `application/payment-settings.ts` (keeping `payment-qr.ts`), `infrastructure/payment-settings-repository.ts`, `presentation/payment-settings-routes.ts` and the `app.ts:129` mount, the `companyPaymentSettings` export, `shared/contracts/payment-settings.ts`, their tests.
**Out of scope:** any behavior change other than the 404 of the removed routes.
**Acceptance criteria:** `grep` finds no reference to `CompanyPaymentSettings`, `companyPaymentSettings` or `payment-settings` contracts outside migrations; `/api/company/payment-settings` answers 404; core and mobile green.
**Tests:** existing suites; T8 completes the checkout and store line part of the E2E `a seller adds two wallets and two transfers, orders them, and the checkout and store line follow that order`, since it depends on both T2 and T3.
**Depends on:** T2, T3, T6.

### Final verification

On the integration branch: `scripts/ci.sh` green; the two web E2E journeys; Android emulator checks; the previous release APK against the new core (criteria 12 and 30, label «Billetera digital» for cash named in the pull request); Portuguese pass. Results go in the pull request description.

## 17. Open items and questions

No open questions.

### Questions decided by the review gate

The architecture review gate (design and performance reviewers, two rounds; coordinator) asked no question and raised no objection to the decided items of §2. The founder confirms them in the pull request; these are the ones with a real alternative:

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| How is a cash payment shown to installed mobile apps? | `digital_wallet` without provider, labelled «Billetera digital»; named in the pull request. | Design reviewer and coordinator | It is the only label installed apps know that names no wrong method; the strict aggregate cannot carry `cash`. | Adding `cash` to the aggregate (breaks installed apps); «Transferencia bancaria» or a catalog wallet (names a wrong method). |
| Where do installed and current apps read method names? | `GET /api/orders/:id/payment-methods`, outside the aggregate. | Design reviewer | Same rule as customers: the aggregate is strict for installed apps. | A new key in the aggregate. |
| How does the sales summary read the copied name? | Column `Payment.paymentMethodName` in the covering index. | Performance reviewer and coordinator | Keeps the founder-confirmed index-only summary. | Reading `data->'paymentMethod'->>'name'` (heap reads); withdrawing the decision. |
| When is `CompanyPaymentSettings` removed? | Last task T8, after its last readers move (T2, T3, T6). | Design reviewer and coordinator | Every task leaves the branch green without improvised fallbacks. | Dropping it in T0 with stubs. |
| How is the mobile list cached? | One SecureStore key per method plus an index, read in parallel, kept in memory, written only on change, refreshed at most once per screen mount and minute. | Performance reviewer | 20 methods exceed the 2048-byte value limit in one key. | One key with shorter fields. |
| Pre-existing `'yape','plin'` CHECK on `Payment` | Left as is; removing it is a separate task. | Design reviewer | Out of this feature's scope. | Removing it here. |

### Deferred items with real risk

- Removing the country literals of `Payment_wallet_provider_valid` (rule 5.7 of the guide); risk: a second country's wallet cannot be stored.
- A maximum on `completeOrderSchema.payments` (pre-existing); risk: an oversized request does work under the order lock, bounded today by one batched method read.
- Concurrent index builds for `Payment` once real data exists; risk: a plain rebuild would block payment writes in production.

### Changes at merge

- Memories to mark superseded or update: «CompanyPaymentSettings uses a JSONB discriminated union collection», «Sale payment methods follow the company payment settings», the cash refusal in «Yape and Plin are wallet providers…», one wallet and one account, wallets saved before the QR rule, and the covering index memory (seventh column, plain rebuild).
- `docs/assistants.md`: covering index columns and build, cash no longer unsupported.
