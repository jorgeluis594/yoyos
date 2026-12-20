# Enviar enlace por WhatsApp: technical design

**Status:** design closed, pending implementation; the architecture review gate approved it in round 1 with no blockers, its five suggestions are applied and its answer is in section 17 (the founder confirms it in the pull request). 2026-12-20. Based on [enviar-enlace-whatsapp.md](enviar-enlace-whatsapp.md). Base: branch `enviar-enlace-whatsapp` at `90764389`.

## 1. Technical goal

The linked phone reports, with each message it registers, the verified number (from its PN→LID pairs) and the username (from WhatsApp's history conversations) of the chat's other party. Core keeps both as current data of the `Contact`, never as identity. Every order aggregate core returns carries the current contact data of its buyer (`buyerContact`), so web and mobile apply one display rule. A new chat order copies the contact customer's name and phone when the customer has both. `GET /api/orders/:id/aggregate` and the web order loader add a ready `sendUrl` (a `wa.me` address with the buyer message in the business's language) to the checkout link, and **Enviar enlace** opens it and records a `send` link action.

```text
Go history (Conversation.username) ─┐
PN→LID mappings (already synced)  ──┤ phone: whatsapp_contact_profiles + whatsapp_identity_mappings (SQLCipher)
                                    ▼
POST /api/messages { message: { …, contact?: { phone?, username? } } }
                                    ▼
core chats.storeMobileMessage ── contacts.recordContactDetails ──▶ Contact.phone / Contact.username (latest wins, never erased)
                                    ▼
orders: aggregateInclude reads OrderBuyer → Contact ──▶ OrderAggregate.buyerContact ──▶ buyerContact in every aggregate JSON
        apply-chat-message: contact customer {name, phone} ──▶ OrderBuyer copy (both or neither)
        checkout link: ready { url, sendUrl } ──▶ web/mobile **Enviar enlace** ──▶ wa.me + POST link-actions { action: "send" }
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Four tasks: one blocker (schema and order read contract) and three parallel flows (contact sync, buyer identification, **Enviar enlace**). Android only for the username: the iOS Swift module is on the previous storage API ([whatsapp.md](../whatsapp.md#decisions)) and is not touched. |
| Where contact data travels | An optional `contact` object inside the existing `POST /api/messages` request, filled at sync time from the phone's current local data. No new route, no contact sync job. Reason: core stores the contact in the same transaction as the message already; the phone already retries that POST until 200/201. |
| Contact data storage | Two nullable columns on `Contact`: `phone` (international format, `CHECK`) and `username`. No table: they are attributes of the contact, with only the latest value kept (guide 7.5). No unique index on `phone`: two contacts with the same number stay two. |
| Update rule | `COALESCE(reported, stored)`: a reported value replaces the stored one; an absent value never erases. Written in the message transaction right after the contact upsert, so the lock order stays Contact → Chat. Duplicate POSTs refresh it too. |
| Username source | Go keeps `Conversation.username` and `Conversation.lidJID` from history batches and emits a new inbox entry kind `contactProfiles` (at most 500 profiles each), staged in the same history transaction as the mappings. Only conversations whose LID is known produce a profile. Live messages bring no username. |
| Number source | The phone's `whatsapp_identity_mappings`, reversed by `(account_id, chat_id)`; the latest mapping (`mapped_at`) wins when a LID has two phones. `<digits>@s.whatsapp.net` becomes `+<digits>` and is sent only if it matches `internationalPhonePattern`. |
| Order read | `OrderAggregate.buyerContact: ContactDetails \| null`, required, read through `aggregateInclude` (`OrderBuyer → Contact`), never written. Required so the compiler finds every builder; builders that create an order in memory set `null`. |
| Order JSON | `buyerContact: { phone, username } \| null` on `orderAggregateSchema` (so also on `orderAggregateSummarySchema`). `orderBuyerSchema` and `orderSchema` (legacy completed-order JSON) do not change. |
| Display rule | One pure function in `shared/order-buyer-label.ts` used by web and mobile; each platform formats the phone with the display it already uses for customer phones. |
| Buyer copy at chat order creation | `ensureCustomerForContact` also returns the customer's current `name` and `phone`; the pure `chatOrderBuyerCopy` returns both or neither; `buildPendingOrder` receives them. Inside the existing contact lock and order transaction. |
| Where the send address is built | In core presentation, next to the checkout link: `CheckoutLinkState.ready` gains `sendUrl: string \| null`. Core knows the company country, the store name (`Company.name`, the name the catalog and checkout show), the order number, the link and the contact number. Web and mobile only open it. Reason: one buyer-message template and one language rule, no store name or country sent to mobile. |
| Message language | `buyerLanguageForCountry` in `orders/infrastructure/countries/buyer-language.ts` (`BR` → `pt`, every other country → `es`), selected by orders composition from `Company.country`. Never the interface language. |
| Provider name | `wa.me` appears only in `orders/presentation/chat-send-link.ts` (the pattern of `app/storefront/chat-link.ts`). Types, columns, contracts and logs say `contact`, `phone`, `username`, `sendUrl`, `send`. |
| Link action | New `OrderLinkActionKind` value `send` (enum migration), added to `linkActionSchema` and to the `linkAction` enum of the review confirmation contract. `findLinkNoticeArming` reads every kind, so `send` arms «Pedido #N cambió» with no change. |
| When `sendUrl` is null | The checkout link is not ready, or `buyerContact?.phone` is null. Cancelled orders and orders without store link already have no ready link. |
| Assistants and MCP | `customerLabel` falls back to the masked contact number («Cliente que termina en 321») when the buyer data has neither name nor phone. The username never reaches the projection's output. |
| Contract compatibility | Contracts change in place (no businesses in production). Installed mobile builds parse aggregates strictly and fail on `buyerContact` and `sendUrl` until the new APK is installed. |
| Migrations | `add_contact_details` (T0): `Contact.phone`, `Contact.username`, two `CHECK`s. `add_send_link_action` (T3): `ALTER TYPE "OrderLinkActionKind" ADD VALUE 'send'`. No data step: existing contacts get data with their next synced message. |
| Local database | `yoyos-whatsapp.db` schema v6: table `whatsapp_contact_profiles`, column `whatsapp_identity_mappings.mapped_at`, index on `(account_id, chat_id)`. |
| Logging | Number and username are never logged, in core or on the phone. New events carry ids and booleans only (section 13). |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| `Contact` table | `apps/core/prisma/schema.prisma` `model Contact` | `whatsappAccountId`, `whatsappLid`, `customerId`; unique `(companyId, whatsappAccountId, whatsappLid)`; no number or username |
| Contact upsert | `contacts/application/ensure-whatsapp-contact.ts`, `contacts/infrastructure/contact-repository.ts` `insertIfAbsent` | `INSERT … ON CONFLICT DO NOTHING` then read; `WhatsAppContact` type in `contacts/domain/contact.ts` |
| Contact lock and customer | `contact-repository.ts` `ensureCustomerForContact`, `lockContact` | `SELECT … FOR UPDATE` on `Contact`; creates the empty customer; returns `{ customerId, contactId }` only |
| Message registration | `chats/application/store-mobile-message.ts`, `chats/store-mobile-message.ts` (`storeOnce`), `chats/application/register-mobile-message.ts` | One transaction: `ensureContact` → `ensureChat` → `insertAndRead` → `recordIncomingTime`; dispatch after commit |
| Message contract | `shared/contracts/whatsapp-messages.ts` | Strict `message` envelope with `content`; no contact data; `chats/presentation/mobile-message-schemas.ts` maps it to `MobileMessageInput` |
| Chat order creation | `orders/application/apply-chat-message.ts` (`ensureCustomerForContact` when a new order is needed, then `saveNewOrder`), `orders/domain/chat-order.ts` (`buildPendingOrder` with `customer: { kind: "contact", contactId, name: null, phone: null }`) | Buyer copy always empty |
| Order buyer | `schema.prisma` `OrderBuyer` (`contactId`, `name`, `phone`); `orders/domain/checkout.ts` `OrderBuyer`; `order-state-machine.ts` `OrderAggregate.buyer` | Name and phone both or neither (order view rule) |
| Aggregate reads | `orders/infrastructure/order-repository.ts` `aggregateInclude = { buyer: true, … }`, `mapAggregate`, `findOrderAggregates` (raw SQL page of ids, then `findMany` with `aggregateInclude`) | Every aggregate read uses `aggregateInclude` |
| Order JSON | `shared/contracts/orders.ts` `orderAggregateSchema`, `orderAggregateSummarySchema` (pick), `checkoutLink` ready `{ url }`; `orders/presentation/api-routes.ts` `sendOrder`, `GET /:id/aggregate` | No contact data; `checkoutLink` only on the aggregate GET |
| Checkout link | `orders/application/checkout-url.ts` `buildCheckoutUrl`, `checkoutLinkOf`; `orders/composition.ts` `checkoutUrl`; web loader `app/routes/order-detail.tsx` `orderLink` | Ready / subdomain required / unknown |
| Link actions | `schema.prisma` `enum OrderLinkActionKind { copy share open }`, `OrderLinkAction`; `shared/contracts/order-link-actions.ts`; `orders/application/record-link-action.ts`; `order-review-repository.ts` `saveLinkAction`, `findLinkNoticeArming` (any kind); `shared/contracts/order-review.ts` `linkAction` enum; log `order_link_action_recorded` in `orders/composition.ts` | `send` missing |
| Web order view | `orders/presentation/order-view-saved.tsx` (`CopyLink`, `SavedHeader`), `order-link.ts` (`OrderLink`, `OrderLinkReview` with `"copy" \| "open"`), `order-review-session.tsx` (`linkIconId`, `onRequest`, `onTaken`), `saved-customer-name.ts` | Name, else «Cliente del chat de WhatsApp» / «Público general» |
| Web list | `app/routes/order-list.tsx` `customerName` (`buyer.name ?? buyer.phone`), «Sin cliente» | Uses `/api/orders/mixed` summaries |
| Mobile orders | `apps/mobile/src/features/orders/presentation/order-buyer.tsx` (`OrderBuyerName`), `order-detail-screen.tsx` (`takeLink`, `requestLink`, `reviewConfirmed`, «Enlace del pedido» card), `order-history-screen.tsx`, `order-review-actions.ts` (`LinkActionKind`, `recordLinkAction`), `infrastructure/order-api.ts` | Parses `orderAggregateSchema` strictly |
| Mobile WhatsApp | `apps/mobile/src/features/whatsapp/application/drain-inbox.ts`, `sync-messages.ts`, `ports.ts`; `infrastructure/local-database.ts` (schema v5), `sqlite-message-store.ts` (`saveInboxBatch`, `nextPending`), `message-api.ts` (`toRegisterRequest`) | Mappings stored per `(account_id, phone_id)`; never sent to core |
| Native module | `apps/mobile/modules/whatsapp/types.ts` (`InboxEntry`), `client.ts` (Zod of inbox entries); Go `internal/history/decode.go` (`keepConversation` = ID, messages, tcToken…), `internal/protocolstore/inbox.go` (`mappingPayloads`, `InboxContractVersion = 2`), `store.go` (`inboxInserts`) | Username dropped by the history admission; Kotlin inbox stores payloads without reading them |
| whatsmeow | `go.mod` `go.mau.fi/whatsmeow v0.0.0-20261006124319-9399289b022b`; `waHistorySync.Conversation` has `GetUsername`, `GetLidJID`, `GetPnJID` | Available |
| Assistants | `assistants/domain/order-projection.ts` `ProjectableOrder.buyer`, `customerLabel`, `maskPhone` | Empty buyer data → «Público general» |
| Phone display | Web `core/src/shared/presentation/spaced-phone.ts` (`spacedPhone`); mobile `features/customers/domain/customer.ts` (`formatPhone`); `shared/phone.ts` `internationalPhonePattern` | Reused |
| Company | `companies/domain/company.ts` `{ id, name, country }`, in `response.locals.auth.company` and the web loader access | Country and store name at hand in both entry points |

## 4. Gaps this design closes

1. Core cannot store a contact's number or username (section 7).
2. The message contract carries no contact data, and the phone has no username nor a reverse PN lookup by LID (sections 8, 10).
3. Go drops `Conversation.username` (section 10).
4. Order aggregates do not carry the buyer's contact data (sections 6, 8).
5. New chat orders never copy the contact customer's name and phone (section 5.3).
6. Four surfaces and the assistants use display rules that ignore the contact (sections 5.4, 12).
7. There is no send address and no `send` link action (sections 5.5, 7, 8).

## 5. Use cases

### 5.1 `recordContactDetails` (new capability, `contacts`)

Not a use case of its own: a single conditional write exported by `contacts/index.ts` (where `ensureWhatsAppContact` and `ensureCustomerForContact` are) and injected into `storeMobileMessage`.

```ts
// contacts/domain/contact.ts
export type ContactUsername = string & { readonly __brand: "ContactUsername" };
export type ContactDetails = Readonly<{ phone: PhoneNumber | null; username: ContactUsername | null }>;
/** What the phone reported with one message; an absent field is "not reported", never "remove". */
export type ContactReport = Readonly<{ phone?: PhoneNumber; username?: ContactUsername }>;
export function parseContactUsername(raw: string): Result<ContactUsername, Readonly<{ code: "INVALID_CONTACT"; message: string }>>;

// contacts/infrastructure/contact-repository.ts — requires the caller's transaction
export async function recordContactDetails(contactId: string, report: ContactReport):
  Promise<Result<Readonly<{ changed: boolean }>, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>>;
```

Flow: one `UPDATE "Contact" SET "phone" = COALESCE($phone, "phone"), "username" = COALESCE($username, "username"), "updatedAt" = now() WHERE "id" = $contactId AND ("phone" IS DISTINCT FROM COALESCE(…) OR "username" IS DISTINCT FROM COALESCE(…))`; `changed` is the row count. A report with neither field is not called.

### 5.2 `storeMobileMessage` (modified, `chats`)

- `MobileMessageInput` gains `contact: ContactReport` (empty object when the request had none).
- `StoreMobileMessageDependencies` gains `recordContactDetails: (contactId: string, report: ContactReport) => Promise<Result<Readonly<{ changed: boolean }>, StoreError>>`.
- Flow: `ensureContact` → **`recordContactDetails` when the report has a field** → `ensureChat` → `insertAndRead` → `recordIncomingTime`. It runs for created and duplicate messages alike. A persistence failure rolls back the whole message (503, the phone retries).
- `registerMobileMessage` does not change; `storeOnce` maps the error codes as it does for `ensureContact`.

### 5.3 Chat order buyer copy (modified, `orders` + `contacts`)

- `ensureCustomerForContact(contactId)` returns `{ customerId, contactId, customer: Readonly<{ name: string | null; phone: string | null }> }`, locking the `Contact` row alone (no join under `FOR UPDATE`) and then reading the existing customer's `name` and `phone` with one primary-key `SELECT`. A freshly created empty customer returns `{ name: null, phone: null }` with no read.
- `ApplyChatMessageDependencies.ensureCustomerForContact` returns `{ customerId, buyer: ChatOrderBuyerCopy }`, where the composition applies the pure rule:

```ts
// orders/domain/chat-order.ts
export type ChatOrderBuyerCopy = Readonly<{ kind: "copy"; name: string; phone: PhoneNumber }> | Readonly<{ kind: "none" }>;
/** Name and phone go both or neither in an order's buyer data. */
export function chatOrderBuyerCopy(customer: Readonly<{ name: string | null; phone: string | null }>): ChatOrderBuyerCopy;
```

- The seed passed to `applyChatActions` gains `buyer: ChatOrderBuyerCopy`; `buildPendingOrder` receives `customer: { kind: "contact", contactId, name, phone }` with the copy or with nulls. `saveNewOrder` already writes `OrderBuyer` from the aggregate; no repository change.
- Unchanged: the copy is taken only when a new chat order is built (also after a closed one), inside the existing transaction and contact lock; later customer changes never rewrite it.

### 5.4 Buyer display (new pure function, `shared`)

```ts
// shared/order-buyer-label.ts
export type OrderBuyerLabel =
  | Readonly<{ kind: "name"; name: string }>
  | Readonly<{ kind: "phone"; phone: string }>          // buyer phone or contact number, international format
  | Readonly<{ kind: "username"; username: string }>     // without «@»
  | Readonly<{ kind: "none" }>;
export function orderBuyerLabel(buyer: Readonly<{ name: string | null; phone: string | null }> | null,
  buyerContact: Readonly<{ phone: string | null; username: string | null }> | null): OrderBuyerLabel;
```

Order: trimmed buyer name, buyer phone, contact phone, contact username, `none`. The saved «Cliente» card (`saved-customer-card.tsx`, which also uses `savedCustomerName`) does not repeat a phone-only buyer: when the label is the buyer phone, the card shows it once, on its phone line. Each surface maps `none` to its current text (`saved-customer-name.ts`: «Cliente del chat de WhatsApp» / «Público general»; web list: «Sin cliente»; mobile: only the mark, or «Público general» when there is no `OrderBuyer`), and formats `phone` with its platform display and `username` as `@username`.

### 5.5 Send address and `send` link action (`orders`)

```ts
// orders/presentation/chat-send-link.ts — the only place that names the chat provider
export function chatSendUrl(phone: string, text: string): string;   // https://wa.me/<digits>?text=<encoded>

// orders/presentation/order-send-message-texts.ts
export function orderSendMessage(language: BuyerLanguage, values: Readonly<{ number: number; store: string; link: string }>): string;

// orders/presentation/checkout-link-json.ts (new) — used by GET /:id/aggregate and the web loader
export function withSendUrl(state: CheckoutLinkState, order: Pick<OrderAggregate, "number" | "buyerContact">,
  company: Readonly<{ name: string; language: BuyerLanguage }>): CheckoutLinkState;
```

- `CheckoutLinkState` ready becomes `{ kind: "ready"; url: string; sendUrl: string | null }`; `checkoutLinkOf` sets `sendUrl: null` and `withSendUrl` fills it when `order.buyerContact?.phone` exists.
- `orders/composition.ts` exports `buyerLanguageOf(country: Country): BuyerLanguage`, the only importer of `infrastructure/countries/buyer-language.ts`.
- `recordLinkAction`: `LinkActionKind` gains `"send"`; nothing else changes (no order lock, idempotent by client id, 204). `confirmOrderReview` accepts `linkAction.action: "send"`.

## 6. Domain and typing

| Type | Where | Why it is needed |
| --- | --- | --- |
| `ContactUsername` (brand + `parseContactUsername`) | `contacts/domain/contact.ts` | A username has rules (1–64 UTF-8 bytes, no whitespace, no leading «@», valid Unicode); no existing type holds it |
| `ContactDetails` | `contacts/domain/contact.ts` | The current contact data read with an order; reused by orders, never written by them |
| `ContactReport` | `contacts/domain/contact.ts` | Partial report with "absent = not reported"; `ContactDetails` cannot express "do not touch" |
| `PhoneNumber` | `customers/domain/customer.ts` (existing) | Reused for the contact number: same international format |
| `OrderAggregate.buyerContact: ContactDetails \| null` | `orders/domain/order-state-machine.ts` | Current, not agreed data (product «Display is current»), so it is not in the `OrderBuyer` copy |
| `ChatOrderBuyerCopy` | `orders/domain/chat-order.ts` | Makes "both or neither" a union instead of a pair of nulls |
| `OrderBuyerLabel` | `shared/order-buyer-label.ts` | One rule consumed by both apps |
| `BuyerLanguage` | `orders/domain/reader/refs.ts` (existing `"es" \| "pt"`) | Reused |
| `CheckoutLinkState.ready.sendUrl` | `orders/application/checkout-url.ts` | Extends the existing state; no new type |

| Layer | Types and authority |
| --- | --- |
| Go | Normalizes `Conversation` into `{ chatId: <LID>, username }`; decides nothing else |
| Mobile TypeScript | Stores profiles and mappings; builds `contact` from the current local data at sync time |
| Core contacts | Parses and stores; latest wins, absent never erases |
| Core orders | Reads `buyerContact`; builds `sendUrl`; decides the buyer copy |
| Web / mobile presentation | Apply `orderBuyerLabel`, format, open `sendUrl`, record the action |

## 7. Persistence

**Migration `add_contact_details` (T0):**

```sql
ALTER TABLE "Contact" ADD COLUMN "phone" VARCHAR(16), ADD COLUMN "username" VARCHAR(64);
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_phone_check" CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{7,14}$');
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_username_check" CHECK ("username" IS NULL OR (octet_length("username") BETWEEN 1 AND 64 AND "username" !~ '\s' AND left("username", 1) <> '@'));
```

Prisma: `phone String? @db.VarChar(16)`, `username String? @db.VarChar(64)` with doc comments ("current, reported by the linked phone; never identity, never logged"). No index: nothing searches by them in this version. RLS: unchanged (`Contact` already has its company policy; the columns inherit it). Nullable columns without default: no table rewrite.

**Migration `add_send_link_action` (T3):** `ALTER TYPE "OrderLinkActionKind" ADD VALUE 'send';`. No statement in the same migration uses the value.

**Reads:** `aggregateInclude.buyer` becomes `{ include: { contact: { select: { phone: true, username: true } } } }`. `mapAggregate` parses them with `parseCustomerPhone` / `parseContactUsername`; an invalid stored value is `INVALID_STORED_DATA` (logged with `reason: "invalid_contact_details"`, no value). `findOrderAggregates` keeps its raw SQL for the page of ids (no join needed: the filter does not use contact data).

No development data is deleted.

## 8. Contracts between applications

**`shared/contracts/whatsapp-messages.ts` (T1):**

```ts
const contactUsernameSchema = limitedText(64).refine((value) => !/\s/u.test(value) && !value.startsWith("@"));
const contactReportSchema = z.strictObject({
  phone: z.string().regex(internationalPhonePattern).optional(),
  username: contactUsernameSchema.optional(),
}).refine((value) => value.phone !== undefined || value.username !== undefined);

// registerWhatsAppMessageRequestSchema.message gains:
contact: contactReportSchema.optional(),
```

`version` stays `1` (contracts change in place). `whatsAppMessageIdentitySchema` does not change. Core rejects an invalid `contact` with the existing 400 `INVALID_INPUT` (static paths only); the phone classifies 400 as `rejected` as today, so mobile validates `contact` with the same schema before sending and omits an invalid field instead of losing the message.

**`shared/contracts/orders.ts` (T0, T3):**

```ts
// T0
export const buyerContactSchema = z.strictObject({ phone: z.string().regex(internationalPhonePattern).nullable(), username: z.string().nullable() });
orderAggregateSchema … buyerContact: buyerContactSchema.nullable(),   // and in the orderAggregateSummarySchema pick
// T3
checkoutLink: ready → z.strictObject({ kind: z.literal("ready"), url: z.url(), sendUrl: z.url().nullable() })
```

`buyerContact` is `null` when the order has no `OrderBuyer` or its `contactId` is null. It is sent by every route that returns an aggregate or a summary.

**`shared/contracts/order-link-actions.ts` (T3):** `linkActionSchema = z.enum(["copy", "share", "open", "send"])`. **`shared/contracts/order-review.ts` (T3):** `linkAction.action` reuses `linkActionSchema`.

**Native inbox (T1, `modules/whatsapp/types.ts`):** `InboxEntry` gains `{ sequence; kind: "contactProfiles"; accountId: string; profiles: readonly { chatId: string; username: string }[] }` (1–500 profiles). `InboxContractVersion` stays 2; an old app reading the new kind maps it to `unreadable` and deletes it, which loses only usernames.

## 9. Events and cross-feature integration

No new event. `message_created` keeps its payload; consumers do not read contact data.

| Capability | Owner | Consumer |
| --- | --- | --- |
| `recordContactDetails` | `contacts/index.ts` (exported next to `ensureWhatsAppContact`) | `chats/store-mobile-message.ts` |
| `ensureCustomerForContact` (returns the customer's name and phone) | `contacts` (existing export) | `orders/composition.ts` (both existing call sites) |
| `buyerLanguageOf` | `orders/composition.ts` | `orders/presentation/api-routes.ts`, `app/routes/order-detail.tsx` |
| `orderBuyerLabel` | `shared/order-buyer-label.ts` | web view and list, mobile detail and history |

## 10. Mobile

| File | Change |
| --- | --- |
| `modules/whatsapp/go/internal/history/decode.go` | `keepConversation` also keeps `username` and `lidJID` |
| `modules/whatsapp/go/internal/history/prepare.go` (or the batch admission next to `batchMappings`) | `batchProfiles`: per conversation, LID = `ID` when it is `@lid`, else `lidJID` when it is a valid LID; username trimmed, 1–64 bytes; otherwise skipped |
| `modules/whatsapp/go/internal/protocolstore/inbox.go`, `store.go` | `profilesEnvelope` and `profilePayloads` (≤500 per entry); `txn.addProfile`, last value per LID wins; `inboxInserts` and `empty` include them |
| `modules/whatsapp/types.ts`, `client.ts` | New `contactProfiles` entry kind and its Zod schema |
| `src/features/whatsapp/domain/identity.ts` | `ContactProfile = { accountId, chatId, username }`; `phoneOfPhoneId(phoneId): string \| null` (`+digits`, checked with `internationalPhonePattern`) |
| `application/drain-inbox.ts`, `ports.ts` | Map `contactProfiles` into `InboxBatch.profiles`; `saveInboxBatch` stores them in the same transaction |
| `infrastructure/local-database.ts` | Schema v6 (below) |
| `infrastructure/sqlite-message-store.ts` | Upsert profiles (`ON CONFLICT (account_id, chat_id) DO UPDATE SET username`); mappings write `mapped_at = now`; `nextPending` returns `contact: { phone: string \| null; username: string \| null }` per message through a `LEFT JOIN` on profiles and a correlated latest-mapping subquery |
| `domain/stored-message.ts` | `StoredMessage` pending row gains `contact` |
| `infrastructure/message-api.ts` | `toRegisterRequest` adds `contact` only with the fields present and valid |
| `src/features/orders/presentation/order-buyer.tsx` | `OrderBuyerName` takes `buyerContact` and applies `orderBuyerLabel`; phone through `formatPhone` |
| `order-detail-screen.tsx`, `order-history-screen.tsx` | Pass `buyerContact`; «Enlace del pedido» card gets **Enviar enlace** first; `takeLink("send")` opens `sendUrl` with `Linking.openURL` |
| `order-review-actions.ts` | `LinkActionKind` gains `"send"` |
| `translations.ts` (orders) | `sendLink`, `sendLinkLabel` («Enviar enlace por WhatsApp a {{phone}}»), `sendLinkFailed`, es and pt; the error follows the seller's interface language like every notice on the phone |

**Local schema v6:**

```sql
CREATE TABLE whatsapp_contact_profiles (account_id TEXT NOT NULL, chat_id TEXT NOT NULL, username TEXT NOT NULL, PRIMARY KEY (account_id, chat_id));
ALTER TABLE whatsapp_identity_mappings ADD COLUMN mapped_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX whatsapp_identity_mappings_chat ON whatsapp_identity_mappings (account_id, chat_id);
PRAGMA user_version = 6;
```

| Situation | Decision |
| --- | --- |
| A message syncs before its chat's mapping is known | Sent without `phone`; the next message of the chat carries it |
| A message is retried after the mapping changed | It carries the current number; core keeps the latest |
| A LID has two phones in mappings | The row with the greatest `mapped_at`, then the greatest `phone_id` |
| A stored username or phone fails the contract | That field is omitted; the message is sent |
| A profile arrives for a LID with no messages yet | Kept; used by the first message of that chat |
| Logout or account change | Profiles stay, like mappings (per account) |

**Enviar enlace on mobile:** shown when `checkoutLink.kind === "ready" && checkoutLink.sendUrl !== null`; same `requestLink` gate as copy (disabled while `itemsDraft`, review first when `needsReview`, `takeLink` after `reviewConfirmed`). `takeLink("send")`: `await Linking.openURL(sendUrl)`; resolved → `recordLinkAction(order.id, "send")`; rejected → inline error `sendLinkFailed`, nothing recorded.

## 11. Transactions and concurrency

**Message registration (T1)**, inside `storeOnce`'s `withTenantIsolation` + `withinTransaction`:

1. `INSERT … ON CONFLICT DO NOTHING` the contact and read it.
2. `UPDATE "Contact" … WHERE id AND IS DISTINCT FROM` (row lock only when something changes).
3. Ensure the chat, insert the message, lower `firstIncomingAt`.
4. Commit; dispatch after commit as today.

Lock order stays Contact → Chat, the same order `apply-chat-message` takes (`lockContact`/`ensureCustomerForContact` before chat writes), so the two transactions serialize on the contact row and never deadlock. Two concurrent messages of the same contact with different numbers: the later commit wins; the phone sends in arrival order, one request at a time, so the latest local value is the last one sent.

**Chat order creation (T2):** unchanged transaction; `ensureCustomerForContact` locks the `Contact` row alone (a bare `FOR UPDATE` cannot sit on an outer join) and then reads the customer by primary key, without locking it. A concurrent customer edit commits before or after; the order copies what it reads.

**Link action (T3):** unchanged: no order lock, idempotent by client UUID (`skipDuplicates`).

## 12. Code organization

| Feature | Change |
| --- | --- |
| `contacts` | domain: `ContactUsername`, `ContactDetails`, `ContactReport`, parser; infrastructure: `recordContactDetails`, `ensureCustomerForContact` returns the customer data; `index.ts`: exports `recordContactDetails`, `ContactDetails` and `parseContactUsername` |
| `chats` | domain: `MobileMessageInput.contact`; application: `storeMobileMessage` dep; presentation: `mobile-message-schemas.ts` maps `contact` with the brands; `store-mobile-message.ts` wires the dep |
| `orders` | domain: `OrderAggregate.buyerContact`, `ChatOrderBuyerCopy`, `chatOrderBuyerCopy`, builders set `buyerContact: null`; application: `apply-chat-message.ts` seed, `checkout-url.ts` `sendUrl`, `record-link-action.ts` kind; infrastructure: `aggregateInclude`, `mapAggregate`, `saveLinkAction` kind, `countries/buyer-language.ts`; presentation: `order-json.ts` (`buyerContact`), `chat-send-link.ts`, `order-send-message-texts.ts`, `checkout-link-json.ts`, `api-routes.ts`, `order-link.ts`, `order-view-saved.tsx` (`SendLink`), `order-review-session.tsx` (`linkIconId.send`), `saved-customer-name.ts`; composition: `buyerLanguageOf`, `ensureCustomerForContact` mapping |
| `assistants` | `order-projection.ts`: `ProjectableOrder.buyerContact?: Readonly<{ phone: string \| null }> \| null`, `customerLabel(buyer, contactPhone)` |
| web routes | `app/routes/order-detail.tsx` (`orderLink` with `withSendUrl`), `app/routes/order-list.tsx` (`customerName` → `orderBuyerLabel`), `app/locales.ts` (`orderSaved.header.sendLink`, `sendLinkLabel`, es and pt) |
| shared | `order-buyer-label.ts` (new), contracts above |

**Web `SendLink`:** rendered right after `CopyLink` when `link.kind === "ready" && link.sendUrl`; `id="order-link-send"`, `Send` icon, same `textLinkClass`, `aria-label` with `spacedPhone(order.buyerContact.phone)`. Gate: `review.gated` → `onRequest("send")` (after **Confirmar revisión** the session focuses `#order-link-send`); `blocked` → `aria-disabled`. Click: `const tab = window.open(sendUrl, "_blank")`; `tab === null` → nothing recorded (blocked pop-up); otherwise `tab.opener = null` and `onTaken("send")`. It does not pass `noopener` to `window.open`, because that makes it return `null` and hides the blocked case.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `contact_details_recorded` | debug | `contacts/infrastructure/contact-repository.ts` `recordContactDetails` when `changed` | `["companyId", "contactId", "phoneReported", "usernameReported"]` |
| `unable_to_record_contact_details` | error | same, persistence failure | `["companyId", "contactId", "errorCode", "err"]` |
| `order_link_action_recorded` | info | existing, `orders/composition.ts` | existing fields; `action` now also `"send"` |
| `order_stored_data_invalid` (existing reason family) | error | `mapAggregate` | `["orderId", "operation", "stage", "errorCode", "reason": "invalid_contact_details"]` |
| `sync_run` (mobile debug, existing) | debug | `sync-messages.ts` | existing counts only |
| `inbox_drained` (mobile debug, existing) | debug | `drain-inbox.ts` | adds `profiles` count |

Never logged: the number, the username, the `sendUrl`, the message text, phone IDs, full LIDs.

## 14. Tests

### Unit, core

- `test("parses a username and rejects whitespace, a leading @ or more than 64 bytes")`
- `test("chatOrderBuyerCopy copies name and phone only when the customer has both")`
- `test("chatOrderBuyerCopy copies nothing for a customer with a name and no phone")`
- `test("storeMobileMessage records the reported contact details before the chat is ensured")`
- `test("storeMobileMessage does not touch the contact when the message reports nothing")`
- `test("storeMobileMessage rolls the message back when the contact details cannot be recorded")`
- `test("a new chat order starts with the contact customer's name and phone")`
- `test("a new chat order after a closed one copies the customer's current name and phone")`
- `test("a chat order whose customer has no phone keeps empty buyer data tied to the contact")`
- `test("builds the send address with the contact number digits and the encoded Spanish message")`
- `test("builds the Portuguese message for a business in Brazil")`
- `test("buyerLanguageOf returns Portuguese only for Brazil")`
- `test("the checkout link has no send address when the contact has no number")`
- `test("records a send link action")`
- `test("customerLabel masks the contact number when the buyer data has neither name nor phone")`
- `test("customerLabel keeps Público general without buyer data and without contact number")`

### Unit, shared

- `test("orderBuyerLabel prefers the buyer name, then the buyer phone, then the contact number, then the username")`
- `test("orderBuyerLabel shows the buyer phone and not the contact number when the buyer data has only a phone")`
- `test("orderBuyerLabel is none when the four are missing")`

### Integration, core

- `test("a message with a contact number stores it on the contact")`
- `test("a later message without a number keeps the stored number")`
- `test("a later report replaces the number and the username")`
- `test("two contacts reported with the same number stay two contacts")`
- `test("a duplicate message post refreshes the contact details")`
- `test("rejects a message whose contact phone is not in international format")`
- `test("the database rejects a contact phone without plus sign")`
- `test("the database rejects a username longer than 64 bytes")`
- `test("the order aggregate carries the current contact number and username of its buyer")`
- `test("the mixed order list carries buyerContact for each chat order")`
- `test("buyerContact is null for an order without a contact")`
- `test("a write response keeps the buyer contact of the order")`
- `test("a chat order created from a message copies the contact customer's name and phone into the buyer data")`
- `test("renaming the customer after the chat order was created keeps the order's buyer name")`
- `test("the Sin cliente filter returns a chat order with empty buyer data whose contact has a number, and searching that number does not return it")`
- `test("GET aggregate returns a send address for a chat order whose contact has a number")`
- `test("GET aggregate returns no send address for a cancelled order")`
- `test("the send address uses the contact number when the order's buyer phone is another number")`
- `test("POST link-actions with send arms the order changed notice for the next message")`
- `test("confirming a review with a send link action records it")`
- `test("a seller of another company cannot read the contact details of an order")`

### Unit and integration, mobile

- `test("drainInbox stores contact profiles in the same transaction as the batch messages")`
- `test("maps a phone id to an international number and ignores an invalid one")`
- `test("nextPending returns the chat's latest mapped number and its username")`
- `test("toRegisterRequest omits contact when neither number nor username is known")`
- `test("toRegisterRequest omits a username that fails the contract and keeps the number")`
- `test("the local database upgrades from schema 5 to 6 keeping mappings")`
- `test("client parses a contactProfiles inbox entry")`
- `test("OrderBuyerName shows the contact number when the buyer data is empty")`
- `test("OrderBuyerName shows only the WhatsApp mark when there is nothing to show")`
- `test("the order card shows Enviar enlace first when the link has a send address")`
- `test("Enviar enlace opens the send address and records a send link action")`
- `test("Enviar enlace shows an error in the interface language and records nothing when the phone cannot open it")`
- `test("Enviar enlace asks for the review first and opens WhatsApp after Confirmar revisión")`
- `test("Enviar enlace is disabled while items are being edited")`

### Unit, Go

- `TestHistoryProfilesUseTheLidConversationID`
- `TestHistoryProfilesUseLidJIDForAPhoneConversation`
- `TestHistoryProfilesSkipConversationsWithoutLidOrUsername`
- `TestProfilePayloadsSplitAt500`

### Unit, web

- `test("the saved header shows Enviar enlace after Copiar enlace with the number in its accessible name")`
- `test("Enviar enlace does not record when the browser blocks the new tab")`
- `test("Enviar enlace asks for the review first when the order has something to review")`
- `test("the order list shows the contact number for a chat order without buyer data")`
- `test("the saved Cliente card shows a phone-only buyer phone once")`

### E2E, web (happy path)

- `test("the seller sends the link of a chat order whose contact has a number")`: chat order with contact number, open the order, the header shows the number as buyer and **Enviar enlace**, the click opens a `wa.me` tab with the Spanish message, a `send` link action exists.

### Pending manual checks

- Android device: link WhatsApp, receive a message from a contact whose number the phone knows; core contact gets the number; the order shows it and **Enviar enlace** opens WhatsApp Business on that chat with the message written.
- Android device: a history sync from an account with usernames fills a username on a contact without number.
- Android device with personal WhatsApp and WhatsApp Business: which app `wa.me` opens (product accepted risk).
- Web on desktop with pop-ups blocked: nothing recorded.

## 15. Limits and checks during implementation

- Verify that whatsmeow delivers `Conversation.username` and `lidJID` in the history batches the library already admits; if `username` is never filled in practice, the username path stays implemented and the manual check reports it.
- Verify that `apply-chat-message` takes the contact lock before any `Chat` write in every path, so the Contact → Chat order holds (section 11).
- Verify that every write use case that returns an aggregate starts from a read with `aggregateInclude` (or `findOrderForUpdate` with the same include) and that state-machine transitions spread the aggregate, so `buyerContact` is not dropped.
- `window.open` with `noopener` returns `null`; do not use it for **Enviar enlace**.
- `Linking.openURL` on Android rejects when no app handles the URL; `wa.me` is https, so a browser usually handles it (product accepted).
- Deferred items with real risk of loss, duplication or blocking: none. The out-of-scope items below are improvements.
- Out of scope: iOS native module, search by contact number, the «Sin cliente» filter, the WhatsApp chat list, backfilling existing contacts, sending from Yoyos.
- On merge, the PR promotes the drafts: `docs/whatsapp.md` (Identities: the number and username are synced as contact data; local schema v6; `contactProfiles` entry), `docs/order-view.md`, `docs/order-review.md` (link action kinds), `docs/checkout.md` (order link), `docs/customers.md` and `docs/assistants.md`, and `apps/mobile/modules/whatsapp/README.md`.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T0  Contact details schema and order read contract
Wave 2:  T1  Contact number and username sync        (after T0)
         T2  Chat order buyer identification         (after T0)
         T3  Enviar enlace                           (after T0)
```

4 tasks, and why not fewer: T0 is a blocker of its own because three tasks depend on its columns and on `buyerContact` and run in parallel; T1 lives in another area (Go, native client, mobile WhatsApp feature, core chats and contacts); T2 and T3 both touch order presentation on web and mobile but different files, and together they exceed some 1,500 lines (display rule on four surfaces, assistants and chat order creation, versus migration, link building, two buttons with review gate and their tests), so they are split by flow and gain from running in parallel. Shared files touched by more than one task: `shared/contracts/orders.ts` (T0 `buyerContact`, T3 `sendUrl`), `apps/core/prisma/schema.prisma` (T0 `Contact`, T3 enum), `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx` (T2 buyer name line, T3 link card), `apps/core/src/features/contacts/infrastructure/contact-repository.ts` (T1 adds `recordContactDetails`, T2 changes `ensureCustomerForContact`), `apps/core/src/features/orders/composition.ts` (T2 `ensureCustomerForContact` mappings, T3 `buyerLanguageOf`), `apps/core/src/features/contacts/index.ts` (T0 exports `ContactDetails` and the username parser, T1 exports `recordContactDetails`; cross-feature imports go through it), `apps/core/app/locales.ts` and mobile `orders/presentation/translations.ts` (T3 only adds keys). Each task edits different functions in them.

### T0. Contact details schema and order read contract

**Scope:** migration `add_contact_details`; `ContactUsername`, `ContactDetails`, `ContactReport` and `parseContactUsername` in `contacts/domain/contact.ts`; `OrderAggregate.buyerContact` (required, builders set `null`); `aggregateInclude` and `mapAggregate` read it; `buyerContactSchema` and `buyerContact` in `orderAggregateSchema` and the summary pick; `order-json.ts` projects it; mobile `order-api.ts` parses it (no screen change).
**Out of scope:** writing contact data (T1), using it on screens (T2), `sendUrl` (T3).
**Acceptance criteria:**
1. A contact row with `phone = '+51987654321'` and `username = 'carla.rios'` set by SQL: `GET /api/orders/:id/aggregate` of its chat order returns `buyerContact: { phone: "+51987654321", username: "carla.rios" }`; `/api/orders/mixed` returns the same on that row.
2. A manual order without buyer returns `buyerContact: null`; a manual order with typed buyer (no contact) returns `buyerContact: null`.
3. Inserting `phone = '51987654321'` fails with `Contact_phone_check`.
4. A shipping update on that chat order returns the same `buyerContact`.
**Tests:** «parses a username…», «the database rejects a username longer than 64 bytes», «the database rejects a contact phone without plus sign», «the order aggregate carries the current contact number…», «the mixed order list carries buyerContact…», «buyerContact is null for an order without a contact», «a write response keeps the buyer contact of the order», «a seller of another company cannot read the contact details of an order».
**Files:** modifies `apps/core/prisma/schema.prisma`, `contacts/domain/contact.ts`, `contacts/index.ts`, `orders/domain/order-state-machine.ts`, `orders/domain/chat-order.ts` and the other aggregate builders the compiler flags, `orders/infrastructure/order-repository.ts`, `orders/presentation/order-json.ts`, `shared/contracts/orders.ts`, test fixtures that build aggregates; creates `apps/core/prisma/migrations/<timestamp>_add_contact_details/migration.sql`; pattern to follow: `customerId` on `OrderAggregate` and `mapAggregate` in `order-repository.ts`, migration `20261219170659_product_tags`.
**Implementation notes:** keep `aggregateInclude.buyer.include.contact` as a `select` of `phone` and `username` only (not `contact: true`): Prisma resolves it as one batched `IN` query per `findFirst`/`findMany` (one per page of 20 in `findOrderAggregates`), never per row, and the join uses the existing `Contact` unique `(companyId, id)`; do not add the contact to the raw SQL page of ids. In `add_contact_details`, set `SET LOCAL lock_timeout` as earlier migrations do; the two `CHECK`s on columns that are all null scan `Contact` once under a short lock, so `NOT VALID` is not needed.
**Review:** own — migration and a contract read by web and mobile; company isolation of the new read.
**Depends on:** nothing.

### T1. Contact number and username sync

**Scope:** Go keeps `username`/`lidJID` and emits `contactProfiles`; native client types and Zod; mobile local schema v6, profile storage, mapping `mapped_at`, `nextPending` with `contact`, `toRegisterRequest`; contract `contact` in `whatsapp-messages.ts`; core `MobileMessageInput.contact`, `recordContactDetails`, `storeMobileMessage` dep and wiring; logs.
**Out of scope:** order screens, buyer copy, iOS Swift module, backfill of contacts already stored.
**Acceptance criteria:**
1. The phone holds the mapping `51987654321@s.whatsapp.net → 123@lid`; a message of chat `123@lid` is posted with `contact: { phone: "+51987654321" }` and the core contact gets that number.
2. A later message of that chat with no mapping change and no username keeps the number; a report with `+51911222333` and username `carla.rios2` replaces both.
3. Two LIDs reported with `+51987654321` stay two contacts with their own chats.
4. A history batch with conversation `123@lid` and username `carla.rios` produces a `contactProfiles` entry; the next message of that chat carries `username: "carla.rios"`.
5. A message posted with `contact: { phone: "987654321" }` gets 400 `INVALID_INPUT`; the phone never builds such a body.
6. No log line on the phone or in core contains the number or the username.
**Tests:** every title of section 14 under «Unit, Go», the mobile titles about drain, mapping, `nextPending`, `toRegisterRequest`, schema upgrade and client; the core unit titles for `storeMobileMessage`; the core integration titles about messages and contact details.
**Files:** modifies `apps/mobile/modules/whatsapp/go/internal/history/decode.go`, `go/internal/history/prepare.go`, `go/internal/protocolstore/inbox.go`, `go/internal/protocolstore/store.go`, `apps/mobile/modules/whatsapp/types.ts`, `modules/whatsapp/client.ts`, `apps/mobile/src/features/whatsapp/domain/identity.ts`, `domain/stored-message.ts`, `application/drain-inbox.ts`, `application/ports.ts`, `infrastructure/local-database.ts`, `infrastructure/sqlite-message-store.ts`, `infrastructure/message-api.ts`, `shared/contracts/whatsapp-messages.ts`, `apps/core/src/features/chats/domain/mobile-message.ts`, `chats/presentation/mobile-message-schemas.ts`, `chats/application/store-mobile-message.ts`, `chats/store-mobile-message.ts`, `contacts/infrastructure/contact-repository.ts`, `contacts/index.ts`; pattern to follow: `mappingPayloads` and `addMapping` in `inbox.go`, `saveInboxBatch` mappings in `sqlite-message-store.ts`, `upgradeToV5` in `local-database.ts`, `recordIncomingTime` in `store-mobile-message.ts`.
**Implementation notes:** `nextPending` resolves `contact` for its ≤20 rows inside the same `SELECT` (`LEFT JOIN whatsapp_contact_profiles` on its primary key, and a correlated `SELECT phone_id … WHERE account_id = ? AND chat_id = ? ORDER BY mapped_at DESC, phone_id DESC LIMIT 1` served by the new `whatsapp_identity_mappings_chat` index); no per-message lookup from TypeScript. The mapping upsert in `saveInboxBatch` writes `mapped_at` on insert and in `DO UPDATE SET chat_id = excluded.chat_id, mapped_at = excluded.mapped_at`, and profiles are upserted in chunks like the mappings (`mappingsPerInsert`). In core, `recordContactDetails` is the single guarded `UPDATE` (no read before or after; `changed` from the row count), so an unchanged report neither writes nor takes the `Contact` row lock, and it is not called when the report is empty.
**Review:** own — contract between mobile and core, external integration (WhatsApp library), a write inside the message transaction (lock order), personal data.
**Depends on:** T0.

### T2. Chat order buyer identification

**Scope:** `ensureCustomerForContact` returns the customer's name and phone; `chatOrderBuyerCopy` and the seed in `apply-chat-message.ts`; `shared/order-buyer-label.ts`; web header and «Cliente» name (`saved-customer-name.ts`), web list «Cliente» column; mobile `OrderBuyerName` in detail and history; assistants `customerLabel` with the masked contact number.
**Out of scope:** **Enviar enlace**, changing the «Sin cliente» filter and search, the WhatsApp chat list, «Datos actuales del cliente» (unchanged).
**Acceptance criteria:**
1. Contact customer «Carla Ríos · +51988111222»: the chat order created from her message has buyer data «Carla Ríos · +51988111222» and shows «Carla Ríos» in the web list, web view, mobile history and mobile detail.
2. Then the customer is renamed «Carla R. Ríos»: the order keeps «Carla Ríos».
3. Customer «Carla Ríos» without phone, contact `+51987654321`: the order keeps empty buyer data and shows «+51 987 654 321» on the four surfaces; web **Editar cliente** saves billing with empty name and phone.
4. No customer data, username `carla.rios` only: «@carla.rios»; nothing at all: «Cliente del chat de WhatsApp» (view), «Sin cliente» (list), only the mark (mobile history).
5. Buyer data with only phone `+51977000111`: shows «+51 977 000 111», not the contact number.
6. An assistant listing that order with empty buyer data and contact `+51987654321` says «Cliente que termina en 321»; never the full number or the username.
7. The web «Sin cliente» filter returns a chat order with empty buyer data whose row shows «+51 987 654 321», and searching «987654321» does not return it.
8. A buyer with only phone `+51977000111`: the saved «Cliente» card shows that phone once (phone line), not also as the name.
**Tests:** the core unit titles about `chatOrderBuyerCopy`, new chat orders and `customerLabel`; the shared titles; «a chat order created from a message copies…», «renaming the customer after the chat order was created…», «the Sin cliente filter returns a chat order…»; the mobile `OrderBuyerName` titles; «the order list shows the contact number…», «the saved Cliente card shows a phone-only buyer phone once».
**Files:** modifies `apps/core/src/features/contacts/infrastructure/contact-repository.ts` (`ensureCustomerForContact`), `orders/domain/chat-order.ts`, `orders/application/apply-chat-message.ts`, `orders/composition.ts` (both `ensureCustomerForContact` mappings), `orders/presentation/saved-customer-name.ts`, `orders/presentation/saved-customer-card.tsx`, `apps/core/app/routes/order-list.tsx`, `assistants/domain/order-projection.ts`, `apps/mobile/src/features/orders/presentation/order-buyer.tsx`, `order-detail-screen.tsx` (buyer line only), `order-history-screen.tsx`; creates `shared/order-buyer-label.ts` and its test; pattern to follow: `savedCustomerName`, `customerLabel` and `maskPhone`, `shared/orders-payment.ts` with `orders-payment.spec.mjs`.
**Implementation notes:** do not put `LEFT JOIN "Customer"` in the statement `withLockedForUpdate` runs: the helper appends a bare `FOR UPDATE`, which PostgreSQL rejects on the nullable side of an outer join and which would also lock the `Customer` row. Keep the lock on `Contact` alone and, after it, read `name` and `phone` with one primary-key `SELECT` on `Customer` (`companyId`, `id`) only when `customerId` already existed; a freshly created customer returns nulls with no read. The read runs only on the new-chat-order path, inside the existing transaction.
**Review:** own — order creation inside the contact lock and personal data reaching the assistants.
**Depends on:** T0.

### T3. Enviar enlace

**Scope:** migration `add_send_link_action`; `send` in `linkActionSchema`, review `linkAction`, `LinkActionKind` (core and mobile), `saveLinkAction`; `buyer-language.ts` and `buyerLanguageOf`; `chat-send-link.ts`, `order-send-message-texts.ts`, `checkout-link-json.ts`; `sendUrl` in `CheckoutLinkState` and the contract; `GET /:id/aggregate` and the web loader fill it; web `SendLink` with review gate and focus; mobile button in «Enlace del pedido» with gate, `Linking.openURL`, error text; texts es/pt.
**Out of scope:** buyer display (T2), **Enviar enlace** on orders without contact, sending without the seller.
**Acceptance criteria:**
1. Store «Kira Store» in Peru, order #1042 with contact `+51987654321` and nothing to review: mobile **Enviar enlace** opens `https://wa.me/51987654321?text=` + «¡Hola! Aquí está tu pedido #1042 de Kira Store. Revísalo y confírmalo aquí: <link>» and a `send` link action is stored.
2. Web: the same click opens that address in a new tab; with the pop-up blocked no link action is stored.
3. A store in Brazil gets «Olá! Aqui está o seu pedido #1042 de Kira Store. Revise e confirme aqui: <link>» whatever the interface language; a Peruvian store with the phone in Portuguese gets Spanish.
4. Two items «Con duda»: **Enviar enlace** opens the review; after **Confirmar revisión** mobile opens WhatsApp and web focuses **Enviar enlace**.
5. After a `send`, a buyer message that changes the order produces «Pedido #1042 cambió».
6. A contact without number, a cancelled order or a store without link: no **Enviar enlace**. The order moved to a customer with phone `+51977000111` still sends to `+51987654321`.
7. Mobile with `openURL` rejecting: «No se pudo abrir WhatsApp.» in the seller's interface language («Não foi possível abrir o WhatsApp.» with the phone in Portuguese) and nothing stored.
**Tests:** the core unit titles about the send address, language, null send address and `send` action; the core integration titles about `GET aggregate` (including «the send address uses the contact number when the order's buyer phone is another number»), `POST link-actions` and review confirmation; the mobile **Enviar enlace** titles; the web `SendLink` titles; the web E2E.
**Files:** modifies `apps/core/prisma/schema.prisma`, `shared/contracts/order-link-actions.ts`, `shared/contracts/order-review.ts`, `shared/contracts/orders.ts` (`checkoutLink`), `orders/application/checkout-url.ts`, `orders/application/record-link-action.ts`, `orders/application/confirm-order-review.ts` (type only), `orders/infrastructure/order-review-repository.ts`, `orders/composition.ts`, `orders/presentation/api-routes.ts`, `orders/presentation/order-link.ts`, `orders/presentation/order-view-saved.tsx`, `orders/presentation/order-review-session.tsx`, `apps/core/app/routes/order-detail.tsx`, `apps/core/app/locales.ts`, `apps/mobile/src/features/orders/presentation/order-detail-screen.tsx` (link card only), `order-review-actions.ts`, `translations.ts`; creates `apps/core/prisma/migrations/<timestamp>_add_send_link_action/migration.sql`, `orders/infrastructure/countries/buyer-language.ts`, `orders/presentation/chat-send-link.ts`, `orders/presentation/order-send-message-texts.ts`, `orders/presentation/checkout-link-json.ts`, `apps/core/tests/e2e/send-order-link.spec.ts`; pattern to follow: `app/storefront/chat-link.ts`, `suggested-question-texts.ts`, `CopyLink` in `order-view-saved.tsx`, `takeLink` in `order-detail-screen.tsx`.
**Implementation notes:** `withSendUrl` takes the company name and country from `response.locals.auth.company` (API) and the loader access (web) and the contact number from the aggregate already read, so `sendUrl` adds no query to `GET /:id/aggregate` or the web loader. In `add_send_link_action`, set `SET LOCAL lock_timeout` as earlier migrations do; `ADD VALUE` takes a short lock on the type only.
**Review:** own — enum migration and contracts read by web and mobile.
**Depends on:** T0.

### Final verification

The pending manual checks of section 14 on an Android device with WhatsApp Business linked and on desktop web; results in the pull request description.

## 17. Questions decided by the review gate

To be confirmed by the founder in the final pull request.

1. **In which language does mobile show «No se pudo abrir WhatsApp.» when the phone cannot open the link?** Decided: the seller's interface language, like every other notice on the phone. Decided by the design reviewer (architecture review gate, round 1), accepted by the coordinator. Reason: it is a notice for the seller, not text for the buyer; the product's language rule («Message language») covers only the buyer message, «(store in Peru)» in acceptance criterion 16 is an example, and the phone's existing translations cover it with no new field. Discarded: the business's country, which would bring the company country to mobile (or a core-built text) for a rare error.
