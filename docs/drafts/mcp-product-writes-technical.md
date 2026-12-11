# Product configuration through AI assistants: technical design

**Status:** design closed, pending implementation (architecture gate approved in round 3, design and performance; both questions decided by the gate, every blocker and suggestion applied; see [Questions decided by the review gate](#questions-decided-by-the-review-gate)). Based on `docs/drafts/mcp-product-writes.md` (definition ready to implement). Base: branch `jorgeluis594/configurar-productos-por-mcp-tools-de-es` at `d1cf2831` (code identical to `main`; the branch only adds the product draft). Slice 2 is designed against `docs/drafts/fotos-por-variante-technical.md` on branch `jorgeluis594/fotos-por-variante-picker-en-el-formular` at `954389a8` (design closed, not in `main`).

## 1. Technical goal

A connection authorized with the switch on holds the scope `products:write` and is offered three write tools next to the ten read tools. Each write call passes the store limit and a new per-store write limit, downloads its new photo links through a guarded fetcher into the existing image pipeline, then runs one transaction in the store's tenant context that applies the change through the products feature's own create, save, variant update, status and stock operations and inserts one audit row; the answer is projected after the commit. **Ver producto** lists the product's photos under a new data scope, `product_photos:read`, so every connection authorized before it ends lazily as `consent_outdated`.

```text
agent ── POST /mcp (bearer) ──> mcp-routes ── access (scopes) ──> tool registry
  tools/call write tool
    answerToolCall: store limit (60/min) → write limit (20/min) → «Último uso» → input schema
    write use case (features/assistants/application)
      ├─ pre-phase, no product writes: key / twin pre-check · photo link resolution · precheck
      │    ∥ importLinkImage × n (parallel; each holds a process-wide import slot: download, decode, store)
      │       └─ R2 + Image row (sourceUrl)                                     [shared/images]
      ├─ transaction (tenant, assistant write options)
      │    advisory lock on (connection, key or name key) (create only) · re-check key / twin
      │    products.createForAssistant | editProductForAssistant | editVariantForAssistant
      │        └─ createProduct / saveProduct / updateVariant + changeVariantStatus (joined) ── setVariantStock
      │    AssistantCreateKey insert (create) · AssistantWriteAudit insert
      └─ after commit: product_photos_added · storefront read · answer projection
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Write permission | An optional scope `products:write` on the connection row (`AssistantConnection.scopes`, existing column). It is not in the required set (`assistantScopes`), so lacking it never ends a connection. |
| Photo consent | A new required scope `product_photos:read`, added to `assistantScopes`. Every connection authorized before it ends lazily as `consent_outdated` through the existing mechanism; nothing else is migrated. |
| Token scopes | The authorization server keeps normalizing every request to one fixed set, now `orders:read products:read product_photos:read products:write offline_access`. The token is the ceiling; the connection row decides: access intersects both, as today. No per-consent scope negotiation with the OAuth plugin. |
| Choosing the permission | The authorization screen posts `allowWrites` (`"on"` or absent) with **Permitir acceso**; `authorizeAssistant` stores `[...assistantScopes, "products:write"]` or `[...assistantScopes]`. **No permitir** ignores it. Allowing on a screen forced while the connection is active sets the connection's scopes to what the switch says (gate answer to question 1). |
| Tool module access | `ToolModule.access` becomes `"read" \| "write"`. A write module declares `products:write` among its scopes; a read module declares no `:write` scope. Annotations are derived from access: read keeps today's; write is `{ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }` for every write tool. |
| Write tools | One module, `product-writes`, scopes `["products:read", "product_photos:read", "products:write"]`, three tools: `crear_producto`, `editar_producto`, `editar_variante`. |
| Direct write call from a read-only connection | `/mcp` recognizes a `tools/call` naming a write tool that the connection is not offered and answers the permission text as an `isError` result, writing nothing. Any other unknown tool keeps the SDK's answer. |
| Write limit | A second in-memory fixed-window limiter, 20 per minute per company (`ASSISTANT_WRITE_LIMIT_PER_MINUTE`, initial value, adjustable), checked in `answerToolCall` after the store limit allowed the call. A call refused by the 60 limit does not count toward the 20. |
| One path for product rules | The products feature exposes three assistant write operations that build the form's inputs from plain data and call the existing `createProduct`, `saveProduct`, `updateVariant` and `changeVariantStatus` inside the caller's transaction; stock goes through `setVariantStock` as it does inside those use cases. No product rule is reimplemented in `features/assistants`. |
| Transaction | The write use case owns one transaction (`assistantWriteTransaction`: tenant isolation plus `withinTransaction` with assistant write options, the only place that catches a transaction-ending failure and logs it). The product use cases join it: the assistant-path entries bind their `transaction` dependency to `joinActiveTransaction(companyId, work)`, a new helper next to `withinTransaction` in `src/shared/infrastructure/persistance.ts` (T1) that calls `requireActiveTransaction(companyId)` and then `withinTransaction(work)` with no options and no catch, so an entry called outside an assistant transaction throws instead of opening an unbounded one, and a failure is logged once, as `assistant_product_write_failed`. The products entries import only the shared helper, never assistants code. Their `product_photos_added` publication is deferred to after the outer commit. |
| Audit | New tenant table `AssistantWriteAudit` owned by `features/assistants`, inserted in the same transaction as the write; no foreign key to the connection, the product or the user, so it outlives them; cascades only with the company. |
| Idempotency | New tenant table `AssistantCreateKey` (`companyId`, `connectionId`, `key`, `inputFingerprint`, `productId`, `createdAt`), primary key `(companyId, connectionId, key)`, index `(companyId, productId)`, cascading with the connection and the product. Expired keys (24 hours) are ignored on read and each create deletes its connection's expired keys before a plain insert. Founder decision 7 requires comparing inputs, so this design stores a fingerprint, as an explicit exception to guide rule 6.4. |
| Keyless duplicate check | Inside the create transaction, after transaction-scoped advisory locks (`pg_advisory_xact_lock`) on what makes two creates of one connection the same: `(connectionId, clave)` when a key is sent, then always `(connectionId, name key)`, the products feature looks for a product of the store created in the 60 seconds before the call with the same name key and options, through a new index `Product (companyId, createdAt)`. Only true retries (same key or same name) of one connection wait on each other; creates of different products from one connection run in parallel. The locks never touch the `AssistantConnection` row, which «Último uso», disconnecting and re-authorizing update. Creates from different connections or the form are not serialized against it (accepted). |
| Photo source link | New nullable column `Image.sourceUrl`, written when an image is imported from a link. A link «refers to a photo» only when it equals the `sourceUrl` or the current public URL of an image that is a photo of this product now (gate answer to question 2). No index on `sourceUrl`: the lookup is in memory over the product's photos. |
| Photo import | `src/shared/images` gains `importLinkImage` (download, validate, then the existing `uploadImage` plus `sourceUrl`), with a guarded fetcher in infrastructure. Each link is stored as soon as it is valid, so its bytes are released at once; when another link or input of the call fails, the stored images stay without a product, like an abandoned form upload. No cleanup job; the number of images a call stored without writing anything is logged as `orphanedImages`, so retry loops that pile up images are visible (the product's «abuse seen in the logs» trigger for a download limit). The images API and its limits do not change. |
| Import concurrency (process-wide) | Link imports hold a slot from the start of the download until the image is stored or refused: at most 6 per process (`ASSISTANT_LINK_IMPORT_SLOTS`) and at most 3 per store (`ASSISTANT_LINK_IMPORT_SLOTS_PER_STORE`), so at most 60 MB of downloaded bytes are held at once. Decoding (`validateImage`) takes a second pool of 2 slots per process (`ASSISTANT_LINK_DECODE_SLOTS`), leaving libuv threads for the rest of the process. The pools reuse the existing `createReadSlots` semaphore (`src/composition/assistant-read-slots.ts`); no second semaphore is written. A link waits for its slots inside its own deadline; one that cannot start in time is refused as «tardó demasiado en descargarse» and logs `image_link_slots_busy`. Initial values, adjustable. |
| SSRF guards | `https:` only, port 443 only, no userinfo; the host is resolved by the fetcher's own lookup with `dns.resolve4` and `dns.resolve6` (c-ares, off the libuv threadpool, ignoring `/etc/hosts`) and every resolved address must be public (Node `net.BlockList` of reserved IPv4 and IPv6 ranges, IPv4-mapped and NAT64 addresses checked as IPv4); the connection uses the checked address; redirects are followed manually, at most 3, each one re-checked; 10 MB streamed cap; each link ends within the 19 s import deadline; content type sniffed from the bytes. |
| Time budget of a call | Every link import (slot wait, download, decode and upload) ends within 19 s of the call start (`ASSISTANT_LINK_IMPORT_DEADLINE_MS`), and the precheck runs inside the same window; each upload is bounded by 5 s inside it (`ASSISTANT_PHOTO_STORE_TIMEOUT_MS`); the write transaction waits at most 1 s for a connection and runs at most 4 s (`ASSISTANT_WRITE_TRANSACTION_TIMEOUT_MS`); the post-commit answer read is the existing product snapshot (1 s wait, 5 s). A unit test pins `importDeadline + writeMaxWait + writeTimeout + snapshotMaxWait + snapshotTimeout ≤ ASSISTANT_WRITE_CALL_BUDGET_MS` (30 s). The pinned 30 s covers the tool's own phases. Two short steps are outside it, each bounded by its existing timeout: «Último uso» (`touchConnection`, before the tool, at most once a minute per connection) and the post-commit storefront read of the edit tools (a failed or slow read only drops the last-visible notice). Where the constants live: the import deadline, upload timeout and slot counts in `src/composition/assistant-photo-links.ts` (T4); the write limit, write transaction values and call budget in `features/assistants/infrastructure/assistant-config.ts` (T3); the snapshot values are the existing ones. The sum test is in T12, the first task that can import all of them. Initial values, adjustable; the 5 s upload value and one call with 8 photos of about 5 MB are measured on the production host before release. |
| Answer after commit | A write answer is projected after the commit. If projecting fails or the output breaks its schema, the agent receives the write module's answer-failure text (applied, answer lost), never the «No se aplicó nada» text. See «Decided unless objected». |
| Value photos (slice 1) | Slice 1 code does not depend on fotos-por-variante. On either schema it never loses a value photo; value photos appear in **Ver producto** and can be moved back by `fotos` once tasks T13 and T14 land. While fotos-por-variante is in `main` and T13 is not, a link whose photo was moved to a value downloads again as a new image ([Meeting with fotos-por-variante](#meeting-with-fotos-por-variante)). |
| Edit answer size | The edit answers never echo long text: a changed description appears before and after cut to 1,000 characters each, followed by «… (la descripción continúa en Yoyos)» when longer, as **Ver producto** shows it; combinations in the price line are shown in full. The `editar_producto` worst-case sample is then about 18.3 KB. |
| Photo address | Every output that lists photos (the three write tools and **Ver producto**) uses `direccion: string \| null`; `null` means the address could not be built, and the module paragraph says to answer «Esta foto no se pudo obtener». |
| **Ver producto** size | Each photo entry is `{ id, lugar, direccion }`. **Ver producto** lists every general photo and value photos in gallery order up to 40 photos in total; past 40 it adds «Hay N fotos más de valores que no se listan.» and the unlisted ones are still found by link in edits. Two budgeted samples stay under 24 KB: today's 60-variant product with 8 general photos and no description, and a 30-variant product with a 1,000-character description, 8 general photos and 32 value photos at maximum label length (4 values × 8 photos, one principal per value, the «valor sin variantes activas» note on one value). If that sample goes over, it loses variants, never label length. A real product larger than both (many variants and many photos) is sent complete above 24 KB, as today's 100-variant product is; its worst case (100 variants and 40 photos) is about 50 KB. |
| Mobile | No change. |
| Deferred with real risk | A history screen of assistant changes and undo of an assistant write (product draft). No Todoist task yet. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Scopes | `features/assistants/domain/scopes.ts` | `AssistantScope = "orders:read" \| "products:read"`; `assistantScopes` is the required set; `oauthScopes`, `grantedOAuthScope`. Extended. |
| Connection | `domain/assistant-connection.ts`, `infrastructure/connection-rows.ts`, `connection-repository.ts` | `scopes` non-empty tuple parsed with `z.enum(assistantScopes)`; `connectionEndReason(…, requiredScopes)` ends a connection missing a required scope; `saveConnection` inserts, keeps an active row unchanged, reactivates an ended one. Extended. |
| Authorization | `application/authorize-assistant.ts`, `app/routes/assistant-authorize.tsx` | Stores `[...assistantScopes]`; the action reads `intent` and `request`. Extended. |
| Token verifier | `infrastructure/assistant-token-verifier.ts` | `dataScopes` keeps only `assistantScopes` literals. Extended to every grantable scope. |
| OAuth hooks | `infrastructure/oauth-hooks.ts`, `auth-hooks.ts` | Normalize scope to `grantedOAuthScope`; align client scopes to `oauthScopes` on `/authorize`. Reused unchanged (they read the constants). |
| Access per call | `application/resolve-assistant-access.ts` | Intersects token and connection scopes. `AssistantAccess` gains the connection's audit data (no new statement). |
| Access re-parse | `presentation/mcp-routes.ts` (`assistantAccessSchema`, `assistantAccessOf`) | A `z.strictObject` with `scopes: z.array(z.enum(assistantScopes))`: as is, it throws for a connection holding `products:write` and for the new access fields. Changed in T3 to `grantableScopes` and the new fields. |
| Tool pipeline | `application/answer-tool-call.ts` | Store limit, «Último uso», input schema, tool; outcomes `answered`, `empty`, `rate_limited`, `invalid_input`, `not_found`, `failure`. Extended. |
| Registry and validator | `presentation/tool-module.ts`, `tool-registry.ts`, `src/composition/assistant-tools.ts`, `assistant-tools.test.ts` | `access: "read"` only; `annotationsOf` throws for anything else; `checkToolModules` refuses non-read modules and write verbs. Extended. |
| Server instructions | `presentation/server-instructions.ts` | General paragraph plus each offered module's paragraph. Extended. |
| Limiter | `src/shared/infrastructure/fixed-window-limiter.ts`, `src/composition/assistant-server.ts` | Per-key fixed windows in memory; one 60/min tool-call limiter per company. Reused for writes. |
| Product reads | `features/products/application/find-for-assistant.ts`, `infrastructure/repository.ts` (`readProductInSnapshot` → `readProducts(ids, true)` → `loadRows`, whose photo read is `prisma.productPhoto.findMany`; `relationJoins` is not enabled), `src/composition/assistant-product-capabilities.ts`, `presentation/tools/products-tools.ts`, `domain/product-projection.ts` | **Ver producto** is 12 statements by id and by SKU, the budget ceiling. `Product.photoIds` is read, never sent. Extended without a new statement. `lockProduct` also loads through `readProducts(ids, true)`, so that flag never selects the photo join. |
| Product writes | `features/products/application/create.ts`, `save-product.ts`, `update-variant.ts`, `change-variant-status.ts`, `set-variant-stock.ts`, `variant-action.ts`; bindings in `product-editing.ts`, `product-variant-actions.ts` | Each use case runs `deps.transaction`; `saveProduct` locks the row, checks `structureVersion`, plans, writes, reloads, publishes `product_photos_added` after its transaction; variant actions lock and load through `runVariantAction`. Reused as is. |
| Transactions | `src/shared/infrastructure/persistance.ts` (`withinTransaction`, `afterTransactionCommit`), `product-editing.ts` (`productTransaction`) | `withinTransaction` joins an active transaction of the same company; `afterTransactionCommit` defers to the outer commit. Reused. |
| Categories | `features/products/domain/category.ts` (`CategoryDraft`), `application/assign-categories.ts` | A draft entry is `existing` (by id), `named` or `invalid`; the form may create categories. The assistant path sends only `existing`. |
| Last-visible notice | `features/products/presentation/catalog-emptied.ts` (`catalogEmptied`) | Pure rule over `SavedProduct` and the storefront. Reused. |
| Name comparison | `features/products/domain/product-name-key.ts` (`productNameKey`) | Lower case and accents folded. Reused, plus whitespace collapsing for the twin check. |
| Images | `src/shared/images/application/images.ts` (`validateImage`, `uploadImage`), `infrastructure/image-repository.ts`, `presentation/routes.ts` | Upload validates format, size, resolution and complete decode, stores the file then the record. Reused; `ImageRepository.create` gains `sourceUrl`. |
| Image table | `prisma/schema.prisma` `Image` | `id`, `companyId`, `storageKey`, `createdAt`. Extended. |
| Product photo table | `ProductPhoto` | `(companyId, productId, position)`, unique image per product. Unchanged. |
| Product table | `Product` | `@@unique([companyId, id])`, `@@index([companyId])`; no index on `createdAt`. Gains `@@index([companyId, createdAt])`. |
| Assistant connection table | migration `20261030230222_add_assistant_connections` | Company RLS; unique `(companyId, oauthClientId, authorizedByUserId)`; no unique on `(companyId, id)`. Gains it. |
| Web screens | `app/routes/assistant-authorize.tsx`, `app/routes/assistant-settings.tsx`, `app/locales.ts` (`assistants` in es and pt-BR) | Consent lists `canSee1…5`, `never1…2`. Changed. |
| fotos-por-variante | branch `jorgeluis594/fotos-por-variante-picker-en-el-formular`, technical draft | `ProductOptionValuePhoto`; `options[].values[].photoIds` in create and save (omitted = untouched for a saved value); `checkProductImages` across lists. Not in `main`; slice 2 targets it. |

## 4. Gaps this design closes

1. No way to grant or see a write permission per connection ([5.1](#51-authorizeassistant-modified), [Web](#10-mobile-and-web-screens)).
2. **Ver producto** sends no photos, and photos are not in the consent ([5.8](#58-ver-producto-photos-modified)).
3. The registry, validator and annotations accept only read modules ([5.2](#52-tool-registry-and-answertoolcall-modified)).
4. No write limit and no answer for a write call from a read-only connection ([5.2](#52-tool-registry-and-answertoolcall-modified)).
5. No way to bring an image into Yoyos from a link, with or without SSRF protection ([5.7](#57-link-images-new)).
6. No products operations that take an assistant's plain data and run the form's rules inside a caller's transaction ([5.4](#54-products-assistant-write-operations-new)).
7. No audit and no idempotency storage ([7](#7-persistence)).
8. No write tools ([5.3](#53-write-use-cases-new), [5.5](#55-tool-definitions)).
9. Photos per option value cannot be listed or assigned by an assistant (slice 2, [5.9](#59-slice-2-value-photos)).

## 5. Use cases

### 5.1 `authorizeAssistant` (modified)

Owner: assistants. `input`: `{ request: SignedAuthorizationRequest; allowWrites: boolean }`. `access`: `AssistantOwnerAccess`. Deps unchanged. Output and errors unchanged.

Flow change: step «save connection» stores `scopes: allowWrites ? [...assistantScopes, "products:write"] : [...assistantScopes]`.

`saveConnection` (connection repository): the insert path stores the given scopes. On conflict with an active row (a client that forced the screen), it updates only `scopes` when they differ from the given ones, in the same locked statement path it uses today, and logs `assistant_connection_permission_changed`; name, dates and «Último uso» stay. `resolveAssistantAccess` reads the row on every call, so the change applies on the next call with no token reissue. Consequence, accepted by the gate: the screen always opens with the switch off, so a client that forces the screen on an active writer connection drops its write permission unless the owner turns the switch on again, which is what the screen said.

`listAssistantConnections` (modified): each listed connection gains `permission: "read" | "read_write"` derived by the pure `permissionOf(connection)` (`domain/assistant-connection.ts`): `read_write` exactly when `scopes` contains `products:write`.

### 5.2 Tool registry and `answerToolCall` (modified)

- `ToolModule` becomes a union on `access`:

```ts
export type ToolModule =
  | Readonly<{ access: "read"; scopes: readonly [AssistantScope, ...AssistantScope[]]; instructions: string; readFailureMessage: string; tools: readonly RegisteredTool<any, any>[] }>
  | Readonly<{ access: "write"; scopes: readonly [AssistantScope, ...AssistantScope[]]; instructions: string;
      failureMessage: string;          // nothing was applied: «El cambio no se pudo guardar en este momento. No se aplicó nada; inténtalo de nuevo en unos segundos.»
      answerFailureMessage: string;    // the write was applied but its answer could not be built
      tools: readonly RegisteredTool<any, any>[] }>;
```

- `annotationsOf(access)` returns the read or the write annotations ([Decisions](#2-decisions)).
- `ToolRunError.code` gains `"APPLIED_WITHOUT_ANSWER"`; `ToolCallOutcome` gains `"write_limited"`. `answerToolCall(tool, rawInput, access, kind, deps)` with `kind: ToolModule["access"]`; `deps.allowWrite: (companyId) => LimiterDecision`. Order: store limit decision, «Último uso», store refusal, then for `kind === "write"` the write limit (`write_limited` with `retryAfterSeconds`), then input schema, then the tool.
- `render`: `write_limited` answers `writeLimitMessage(limit, seconds)` («Se alcanzó el límite de 20 cambios por minuto de tu tienda. No reintentes antes de 23 segundos.») with `retryAfterSeconds` in `_meta`. For a write module, an output that fails its schema and `APPLIED_WITHOUT_ANSWER` answer `answerFailureMessage`; `failure` answers `failureMessage`.
- `checkToolModules`: a read module must not declare a scope ending in `:write`, its tools carry the read annotations and no write verb; a write module must declare `products:write`, its tools carry the write annotations, and needs both failure texts. Every other rule (ASCII name, Spanish title and description, strict input, samples, 24 KB, fixture PII, language phrases) applies to both.
- `createServer(access)` is unchanged in shape: modules filtered by scopes. `serverInstructions(modules, access)` adds, for every connection, the reconnect paragraph, and, when the connection lacks `products:write`, the read-only paragraph (how to grant the permission).
- `mcp-routes`: `assistantAccessSchema` parses `scopes` with `z.enum(grantableScopes)` and the new access fields (`oauthClientId`, `agentName` nullable, `returnTarget` as the discriminated union, `authorizedByUserId`). Before handing a JSON-RPC `tools/call` to the transport, when `params.name` is the name of a tool of a write module and the access lacks that module's scopes, answer a JSON-RPC result `{ isError: true, content: [{ type: "text", text: readOnlyWriteMessage }] }`, log `assistant_tool_called` with outcome `not_permitted`, and write nothing. The registry exposes `writeToolNames` for this check.

### 5.3 Write use cases (new)

Owner: assistants. Files `features/assistants/application/create-product-by-assistant.ts`, `edit-product-by-assistant.ts`, `edit-variant-by-assistant.ts`. `access`: `AssistantAccess` (`companyId`, `connectionId`, `scopes`). They import nothing from `features/products` or `src/shared/images`: they declare their ports; `src/composition/assistant-<tool>-capabilities.ts` binds them.

Common ports (declared once in `application/product-write-ports.ts`, created by T3):

```ts
export type WriteFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE"; message: string }>;
export type WriteTransaction = <T, E extends { code: string; message: string }>(companyId: CompanyId, work: () => Promise<Result<T, E>>, context: { connectionId: AssistantConnectionId; tool: string }) => Promise<Result<T, E | WriteFailure>>;
export type LinkImportOutcome =
  | Readonly<{ kind: "imported"; link: PhotoLink; image: ImageRef }>
  | Readonly<{ kind: "refused"; link: PhotoLink; reason: LinkRefusal }>
  | Readonly<{ kind: "failed"; link: PhotoLink; error: WriteFailure }>;                                       // storage or record failure
export type PhotoLinkPorts = Readonly<{
  importLinks: (links: readonly PhotoLink[], deadline: Date) => Promise<readonly LinkImportOutcome[]>;        // in order, never throws
}>;
export type RecordWrite = (entry: WriteAuditEntry) => Promise<Result<null, WriteFailure>>;                    // joins the transaction
export type LockCreate = (connectionId: AssistantConnectionId, request: Readonly<{ key: string | null; name: string }>) => Promise<Result<null, WriteFailure>>; // pg_advisory_xact_lock on (connection, key) when sent, then (connection, name key)
```

`ImageRef = { imageId: string; url: string; sourceUrl: PhotoLink }`. Bytes never leave the images adapter: each link is downloaded, validated and stored inside its import slot.

#### `createProductByAssistant`

`input`: the parsed tool input as plain data (`clave?`, `nombre`, `descripcion?`, `en_catalogo`, `categorias?`, `fotos?`, `opciones?`, `variantes`). Deps: `PhotoLinkPorts`, `transaction`, `recordWrite`, `lockCreate`, `findCreateKey(connectionId, key, since)`, `saveCreateKey(row)`, `deleteExpiredKeys(connectionId, before)`, `findRecentTwin(request, since)`, `precheckCreate(request)`, `createProduct(request, photos)`, `readCreated(productId)`, `fingerprint(input)`, `clock`, `newId`. Output: `CreateAnswerSource` (the created or current product, storefront line data, photos with places and URLs). Errors (`code`): `KEY_REUSED` (with product link), `TWIN_CREATED` (with link), `INVALID_INPUT` (list of `WriteIssue`, photo refusals included), `PERSISTENCE_UNAVAILABLE`, `IMAGE_STORAGE_UNAVAILABLE`.

1. `since = now − 24 h`. With `clave`: `findCreateKey`; same fingerprint → step 8 with `replayed: true`; other fingerprint → `KEY_REUSED`.
2. Without `clave`: `findRecentTwin(request, now − 60 s)`; found → `TWIN_CREATED`.
3. Repeated links in `fotos` (compared after trimming) → issue, no download of the repeats.
4. In parallel: `precheckCreate(request)` (products rules that need no write: shape, limits, prices, combinations, unused values, unknown categories, SKUs already used) and `importLinks(fotos, start + importDeadline)`.
5. Any issue or refused link → `INVALID_INPUT` with every problem; any `failed` import → `IMAGE_STORAGE_UNAVAILABLE`. No product data is written; images already stored stay without a product and are counted in the rejection log (`orphanedImages`).
6. `transaction`: `lockCreate(connectionId, { key: clave, name: nombre })`; repeat step 1 or 2 under the lock (a concurrent retry won) and return its outcome; `createProduct(request, photos)` (authoritative rules; may still return issues such as an SKU taken meanwhile); `deleteExpiredKeys`; `saveCreateKey` when `clave` (plain insert: an expired key with the same value was just deleted, a live one returned earlier); `recordWrite(createdAuditEntry)`.
7. After commit: log `assistant_product_written`.
8. `readCreated(productId)` (snapshot read, storefront included) → output. A failure here is `APPLIED_WITHOUT_ANSWER` (or, for a replay, the products reading-failure text, since nothing was written).

#### `editProductByAssistant`

`input`: `producto` and at least one of `nombre`, `descripcion`, `precio`, `categorias`, `en_catalogo`, `agregar_fotos` | `fotos` (never both; schema refine). Deps: `PhotoLinkPorts`, `transaction`, `recordWrite`, `readForEdit(productId)`, `precheckEdit(request)`, `editProduct(request)`, `readStorefront()`, `clock`. Output: `EditAnswerSource` (before and after, removed photos with former place and URL, principal change, last-visible flag). Errors: `PRODUCT_NOT_FOUND`, `INVALID_INPUT`, `PERSISTENCE_UNAVAILABLE`, `IMAGE_STORAGE_UNAVAILABLE`.

1. `readForEdit` (snapshot): the product's photos as `{ imageId, url, sourceUrl, placement }` and its category names; `null` → `PRODUCT_NOT_FOUND`.
2. Resolve each photo entry with the pure `resolvePhotoEntries(entries, photos)` (`domain/photo-entries.ts`): a UUID that is a photo of this product → `existing`; a UUID that is not → issue «Esa foto no es de …»; an `https://` text equal (trimmed) to a photo's `sourceUrl` or current `url` → `existing`; any other link → `new`; repeats → issue.
3. In parallel: `precheckEdit` and `importLinks(new links, start + importDeadline)`.
4. Issues or refusals → `INVALID_INPUT`; a `failed` import → `IMAGE_STORAGE_UNAVAILABLE`.
5. `transaction`: `editProduct({ productId, patch, photos })` returns `{ before, after, hidLastOffered }` or issues; `diffProductWrite(before, after)` (pure) empty → no audit, outcome `unchanged`; else `recordWrite`.
6. After commit: `readStorefront()` for the last-visible notice (a failed read means no notice, as in the form) → output.

#### `editVariantByAssistant`

`input`: `producto` + `variante?` or `sku`, and at least one of `precio`, `precio_compra`, `nuevo_sku`, `stock`, `activa`. Deps: `transaction`, `recordWrite`, `editVariant(request)`, `readStorefront()`, `clock`. Errors: `PRODUCT_NOT_FOUND`, `VARIANT_NOT_FOUND`, `VARIANT_AMBIGUOUS` (value in two options without `Opción: valor`), `PRODUCT_WITHOUT_OPTIONS`, `INVALID_INPUT`, `PERSISTENCE_UNAVAILABLE`.

1. `transaction`: `editVariant(request)` returns `{ product, before, after }` (variant as it was under the lock and after) or an error; `diffVariantWrite` empty → `unchanged`, no audit; else `recordWrite`.
2. After commit, when the variant was deactivated: `readStorefront()` decides the catalog wording of the last-active notice → output.

### 5.4 Products assistant write operations (new)

Owner: products. Each lives in its own application file and is bound in its own entry file next to `product-editing.ts`. Each runs inside the caller's transaction (it opens none of its own: the use cases it calls join the active one, because the entry file binds their `transaction` dependency to `joinActiveTransaction` from `src/shared/infrastructure/persistance.ts`, which requires an active transaction of the company and neither sets options nor catches; `productTransaction` and its `product_save_failed` log are not used on this path) and takes plain data: strings, integer cents, literal unions, image ids already stored. It parses and matches with the products feature's own functions (`matchKeyOf`, `parsePriceCents`, the «Opción: valor» split, `productNameKey`).

| Operation | File | Input | Output | Calls |
| --- | --- | --- | --- | --- |
| `createForAssistant` | `application/create-for-assistant.ts`, entry `product-assistant-create.ts` | `{ name, description, hidden, currency, categoryNames, photoIds, options: { name, values }[], variants: { values, price, stock, sku?, purchasePrice? }[] }`; `price` and `purchasePrice` are the raw text or number the assistant sent, parsed to cents by `parsePriceAmount` (`domain/price-amount.ts`: at most two written decimals, never rounded; T7 and T8 reuse it); `currency` is the store currency, supplied by the composition from `catalogStorefront` | `Product` + category names, or `ASSISTANT_INVALID` with `AssistantWriteIssue[]` | `createProduct` with `categories` as `existing` entries, the store currency, ids from `newId` |
| `precheckCreateForAssistant` | same file | same input without photo ids | `AssistantWriteIssue[]` | `validateCreate` (pure), category lookup, `findSkuOwners` |
| `findRecentTwin` | same file | `{ name, options }`, `since` | `{ productId } \| null` | one query: products of the company with `createdAt >= since`, their options and values; compared in TypeScript |
| `editProductForAssistant` | `application/edit-product-for-assistant.ts`, entry `product-assistant-edit.ts` | `{ productId, patch: { name?, description?, priceCents?, categoryNames?, hidden?, photos?: { mode: "append" \| "replace"; entries: ({ kind: "existing" \| "new"; imageId })[] } } }` | `{ before: Product, after: Product, beforeCategories, afterCategories, hidLastOffered }`, or `PRODUCT_NOT_FOUND`, `ASSISTANT_INVALID` | `lockProduct` + load, `planProductPatch` (domain, pure) → `SaveRequest`, `saveProduct` |
| `readProductForWrite` | same file | `productId` | photos `{ imageId, storageKey, sourceUrl, placement }`, categories, or `null` | `readPhotoSources` (`infrastructure/photo-sources.ts`, T1) and the category names; snapshot read, not budgeted with the read tools |
| `precheckEditForAssistant` | same file | patch without photo ids | issues | category lookup, price rules against the stored variants |
| `editVariantForAssistant` | `application/edit-variant-for-assistant.ts`, entry `product-assistant-variant.ts` | `{ ref: { productId; combination: string \| null } \| { sku }, changes: { priceCents?, purchasePriceCents?: number \| null, sku?: string \| null, stock?, active?: boolean } }` | `{ product, before: ProductVariant, after: ProductVariant }`, or `PRODUCT_NOT_FOUND`, `VARIANT_NOT_FOUND`, `VARIANT_AMBIGUOUS`, `PRODUCT_WITHOUT_OPTIONS`, `ASSISTANT_INVALID` | lock + load, `matchVariantCombination` (domain), `updateVariant` (price, purchase, SKU, stock through its `setVariantStock`), `changeVariantStatus` |

`planProductPatch(current: Product, patch, categoryIds): SaveRequest` (`domain/product-patch.ts`): copies the current structure (options with ids and names, every variant with its id, SKU, sale and purchase price, no `stock`, no `volumePrices`, so both stay untouched), applies `name`, `description`, `hidden`, sets `salePrice` of every active variant when `priceCents` is sent, and sets `photoIds` to the current general list plus the new ids (`append`) or to the entries in order (`replace`). It never sends `deletedVariantIds` or `newVariants`. `structureVersion` is the locked one, so `PRODUCT_CHANGED` cannot happen inside the lock.

`AssistantWriteIssue` is the products feature's plain projection of `ValidationIssue` with the data the texts need: `{ reason, field, variantIndex?, variantValues?, optionName?, valueName?, amountCents?, limit?, categoryName? }` plus the store's category names for `UNKNOWN_CATEGORY`. New reasons, only for this path: `UNKNOWN_CATEGORY`, `UNUSED_OPTION_VALUE`. Every other reason is the form's.

Statements per call under the product row lock (pinned by an integration test so later changes cannot grow them silently): edit product ≤ 36 (its own lock and load, then `saveProduct`'s lock, load, writes and reload, plus the audit insert; about 33 with name, price and one photo, 35–36 with categories); edit variant ≤ 40 (lock and load to match the variant, `updateVariant` and `changeVariantStatus` each locking and loading again through `runVariantAction`, one final load for `after`, the audit insert; about 37–39 with price, stock and status). The ceilings are measured by the T7 and T8 integration tests against the unchanged form use cases: each worker counts the named scenario and pins the measured number when it is lower, never a number above these ceilings. A call that sends only `activa` or only field changes runs one variant action, not two. Passing the locked product into the joined use cases would save two loads; it is not done here because it changes the form's use cases.

Deferred publication: the entry files bind `publishProductPhotosAdded` as `(id) => { afterTransactionCommit(() => void publishProductPhotosAdded(id)); return ok(undefined) }`. A failed publication is logged by the existing adapter and recovered by `products:index-images`.

### 5.5 Tool definitions

Files in `features/assistants/presentation/tools/`: `create-product-tool.ts`, `edit-product-tool.ts`, `edit-variant-tool.ts`, each exporting `createXTool(deps): RegisteredTool<I, O>`; texts in `create-product-texts.ts`, `edit-product-texts.ts`, `edit-variant-texts.ts`; shared write texts in `product-writes-texts.ts` (permission, failure, answer failure, write limit, not found, photo refusal lines, voice rules); the module in `product-writes-module.ts`.

Input schemas (`z.strictObject`, Spanish field names from the product draft): `clave` 1–100 characters; `nombre` 1–200; `descripcion` up to 5,000 (`null` clears it on edit); `en_catalogo` `"sí" | "no"`; `categorias` 0–10 strings; `fotos` 0–8 and `agregar_fotos` 1–8 strings (on create: links; on edit: UUID or link); `opciones` 0–3, each `{ nombre, valores: 1–30 }`; `variantes` 1–100, each `{ valores, precio, stock, sku?, precio_compra? }`; prices as decimal strings or numbers parsed to cents by the products feature (excess precision is an issue, never rounded); `stock` an integer ≥ 0. Shape errors keep the registry's `Revisa los datos enviados…` answer; business issues come from the use case.

Output schemas (strict): `{ resumen: string[]; producto: { id; nombre; enlace_yoyos; enlace_cliente: string | null }; fotos?: { id; lugar; direccion: string | null }[]; avisos: string[] }`. `resumen` carries the before/after lines of the product draft; `avisos` the principal, last-visible, deactivation and stock notices. No customer field exists in these schemas.

Budgeted samples (each ≤ 24 KB, checked by the validator): `crear_producto` with 100 variants at maximum lengths, 10 categories and 8 photos; `editar_producto` with a name and description change, `precio` on 100 active variants whose previous prices all differed (one line each in `resumen`), 8 removed and 8 added photos and both principal notices; `editar_variante` with every field changed and every notice. A real answer is never truncated; long text is never echoed whole (see «Edit answer size» in [Decisions](#2-decisions)): a changed description appears before and after cut to 1,000 characters plus «… (la descripción continúa en Yoyos)», and the `editar_producto` sample with a 5,000-character description, 99 «<combination>: S/ …» items of 96-character combinations, 16 photo lines and both notices is about 18.3 KB.

`product-writes-module.ts`: `access: "write", scopes `["products:read", "product_photos:read", "products:write"]`, the write instructions paragraph of the product draft, the two failure texts, the three tools.

### 5.6 Audit entry (new)

`domain/write-audit.ts` (assistants):

```ts
export type WriteOperation = "create_product" | "edit_product" | "edit_variant";
export type AuditValue = string | number | boolean | null | readonly string[];
export type AuditChange = Readonly<{ field: AuditField; before: AuditValue; after: AuditValue }>;
export type AuditField = "name" | "description" | "sale_price" | "purchase_price" | "sku" | "stock" | "active" | "categories" | "hidden"
  | "general_photos" | "value_photos" | "variant_count";
export type WriteAuditEntry = Readonly<{
  id: string; operation: WriteOperation; connection: Readonly<{ id: AssistantConnectionId; oauthClientId: OAuthClientId; agentName: AgentName | null; returnTarget: ReturnTarget; authorizedByUserId: UserId }>;
  productId: string; variant: Readonly<{ id: string; label: string; sku: string | null }> | null;
  changes: readonly AuditChange[]; photoSources: readonly Readonly<{ imageId: string; link: string }>[]; at: Date;
}>;
```

Prices are decimal strings with the currency code (`"PEN 59.90"`), photo lists are arrays of image ids, `value_photos` is `"<option>: <value> → id, id"` strings (slice 2). The product-level `precio` of `editar_producto` records one change with field `sale_price`, `before` the list of `"<combination>: PEN 59.90"` strings of every active variant whose price changed (each with its own previous price; `"(sin opciones): PEN 59.90"` for a product without options) and `after` the one new price. A variant edit records `sale_price` with scalar before and after. A creation records `name`, `variant_count`, `categories`, `hidden`, `general_photos` with `before: null`.

The diff functions are pure and take the assistants' own `AuditableProduct` / `AuditableVariant` projections (mapped in composition); each returns only changed fields, and an empty diff means «No había nada que cambiar». One file per tool, so the wave-3 tasks never share one: `domain/write-diff-create.ts` (`createdAuditChanges`, T9), `domain/write-diff-product.ts` (`diffProductWrite`, T10), `domain/write-diff-variant.ts` (`diffVariantWrite`, T11). The shared types (`AuditValue`, `AuditChange`, `formatAuditPrice`) live in `domain/write-audit.ts` (T1).

The connection data comes from the access: `resolveAssistantAccess` already loads the connection row; `AssistantAccess` gains `oauthClientId`, `agentName`, `returnTarget`, `authorizedByUserId` (no new statement).

### 5.7 Link images (new)

Owner: `src/shared/images`. Application `application/link-images.ts`:

```ts
export type PhotoLinkRefusal = "not_https" | "not_public" | "unreachable" | "http_status" | "too_large" | "too_many_pixels" | "not_image" | "timeout";
export type LinkImportError = Readonly<{ code: PhotoLinkRefusal; message: string }> | Readonly<{ code: "IMAGE_STORAGE_UNAVAILABLE" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type ImportLinkImageDependencies = Readonly<{
  /** Process-wide and per-store import slots; resolves when a slot is free or fails at the deadline. */
  acquireImportSlot: (companyId: string, deadline: Date) => Promise<Result<() => void, Readonly<{ code: "timeout"; message: string }>>>;
  /** The 2-slot decode pool around `validateImage`. */
  withDecodeSlot: <T>(deadline: Date, work: () => Promise<T>) => Promise<Result<T, Readonly<{ code: "timeout"; message: string }>>>;
  download: (link: URL, signal: AbortSignal) => Promise<Result<Readonly<{ bytes: Uint8Array }>, Readonly<{ code: PhotoLinkRefusal; message: string }>>>;
  storage: ImageStorage;
  repository: ImageRepository;
  uploadTimeoutMs: number;
}>;
/** Slot, download, validate and store one link; the bytes are released before it returns. */
export async function importLinkImage(link: string, companyId: string, deadline: Date, deps: ImportLinkImageDependencies): Promise<Result<{ id: string; url: string }, LinkImportError>>;
```

0. Acquire an import slot (process pool of 6, store pool of 3) before downloading; the slot is released when the function returns, whatever the outcome. A link that gets no slot before its deadline answers `timeout` and logs `image_link_slots_busy` (warn, once per call).

1. Parse the link (`URL`): `https:` only, no userinfo, port empty or 443 → else `not_https`.
2. `download` (infrastructure `infrastructure/public-link-download.ts`):
   - A host that is an IP literal must pass `isPublicAddress` (`infrastructure/public-address.ts`, `net.BlockList` with 0.0.0.0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 224/4, 240/4; ::/128, ::1/128, ::ffff:0:0/96 (checked as IPv4), 64:ff9b::/96 (checked as IPv4), 100::/64, 2001::/32, 2001:db8::/32, 2002::/16, fc00::/7, fe80::/10, ff00::/8).
   - Otherwise an undici `Agent` with `connect.lookup` that resolves with `dns.resolve4` and `dns.resolve6` (c-ares, not the libuv threadpool; `/etc/hosts` is ignored on purpose) and fails the connection with `not_public` when any address is not public; the socket connects to an address that was checked (no second resolution). The `Agent` is passed as `dispatcher` on every request, including each redirect hop; no global or environment proxy dispatcher is set or honored.
   - Test seam: the resolver and the TLS trust are parameters of `createPublicLinkDownload({ resolve, connectOptions })`, passed only by tests. No environment variable or configuration flag can disable TLS verification or the public-address check.
   - `redirect: "manual"`; on 301/302/303/307/308 the `Location` is resolved against the current URL, parsed by step 1 and re-checked; at most 3 hops; a fourth answers `unreachable`.
   - Request headers: `User-Agent: YoyosImageFetcher/1.0`, `Accept: image/jpeg, image/png, image/webp`; no cookies, no credentials.
   - A non-2xx final status → `http_status`. `Content-Length` above 10 MB → `too_large` before reading; the body is read as a stream and aborted past 10 MB (`imageUploadLimits.maxBytes`) → `too_large`.
   - The caller's `AbortSignal` (the link's import deadline, 19 s from the call start) → `timeout`. DNS failure or connection reset → `unreachable`.
3. `validateImage`, inside a decode slot, with the sniffed type as the declared type (the server's `Content-Type` is ignored): `INVALID_IMAGE` → `not_image`; `IMAGE_TOO_LARGE` → `too_many_pixels` when the bytes are within 10 MB, else `too_large`.
4. Store: the existing `uploadImage` with `filename` from the link's last path segment (sanitized, `photo` when empty) and `repository.create(storageKey, { sourceUrl: link })`, bounded by `uploadTimeoutMs` (5 s) and the deadline. Uploads of one call run in parallel, each in its own slot. An upload cut by either bound is our storage being slow, not the supplier: it is a `failed` outcome with `IMAGE_STORAGE_UNAVAILABLE`, never a `timeout` refusal that blames the link.

Memory bound: at most 6 × 10 MB of downloaded bytes per process at once, whatever the number of calls or stores; at most 2 decodes at once. The images HTTP route keeps its own path and is not counted.

### 5.8 **Ver producto** photos (modified)

Owner: products read, assistants projection.

1. The raw SQL `ProductPhoto JOIN Image` (company and product filters on both) returning `imageId`, `position`, `storageKey` and `sourceUrl` lives once, as `readPhotoSources(productIds)` in `features/products/infrastructure/photo-sources.ts` (T1, with the column it reads). It is selected by its own entry, never by the `inTransaction` flag of `readProducts`, which `lockProduct` (form saves and every variant action) also uses: `readProductInSnapshot` calls a `loadRows` variant whose photo statement is `readPhotoSources` (T5), and `readProductForWrite` calls it directly (T7). `lockProduct`, `readProducts` and the shared `loadRows` keep `prisma.productPhoto.findMany`; `readProductInSnapshot` returns, next to the `Product`, `photoSources: ReadonlyMap<ImageId, { storageKey; sourceUrl: string | null }>`. the form, the catalog and POS pay nothing. No new statement: **Ver producto** stays at 12 by id and 12 by SKU; the existing statement-count test pins it. T13 extends `readPhotoSources` alone for value photos.
2. `assistant-product-capabilities.ts` builds each photo's URL with the image storage's `getUrl(storageKey)` (no network); a failure gives `url: null` («Esta foto no se pudo obtener»).
3. `domain/photo-places.ts` (assistants, pure): `PhotoPlacement = { kind: "general"; position } | { kind: "value"; option; value; position; ambiguousValue: boolean; valueActive: boolean }` and `placeLabel(placement): string` («1.ª foto general (principal)», «2.ª foto general», «1.ª foto de Rojo (principal de Rojo)», «1.ª foto de Talla: M»); `orderPhotos` follows fotos-por-variante's gallery order without a selected value. Slice 1 produces only `general`.
4. `ProjectableProduct` gains `photos: readonly { id; placement; url: string | null }[]`; the **Ver producto** output gains `fotos: { id; lugar; direccion: string | null; nota?: "valor sin variantes activas" }[]` (`null` when the address cannot be built, the same shape as the write answers) or the line «Sin fotos», plus `fotos_sin_listar?: number` past 40 photos ([Decisions](#2-decisions), «Ver producto size»). **Buscar productos** does not change. The products module declares scopes `["products:read", "product_photos:read"]`; its paragraph mentions photos.

### 5.9 Slice 2: value photos

Designed against the fotos-por-variante technical draft (ProductOptionValuePhoto, `options[].values[].photoIds` in save with omitted = untouched for a saved value, `checkProductImages`).

- **Read (T13).** `readProductInSnapshot` already loads value photos after fotos-por-variante (`ProductOptionValue.photoIds`); value placements come from the same `readPhotoSources` statement, extended to return value photos with their option and value (one statement, the shape T7's `readProductForWrite` already consumes plus the value fields), so the statement count does not grow. `photo-places.ts` emits `value` placements, marks `ambiguousValue` when two options share the value name and `valueActive: false` when no active variant uses the value. The 40-photo listing cap applies here: general photos first, then value photos in gallery order until 40; the rest counted in `fotos_sin_listar`. The 30-variant sample (1,000-character description, 8 general photos, 4 values × 8 photos at maximum label length, one principal per value, the note on one value) is added to the validator samples; if it goes over 24 KB it loses variants, never label length. `readProductForWrite` returns value placements too, so links and identifiers of value photos resolve as `existing`.
- **Write (T14).** `editar_producto` gains `fotos_de_valores: { valor: string; fotos: uuid[] (0–8) }[]` (1–60 entries, no duplicated value). `planProductPatch` gains value lists: for each named value, its new list; an identifier taken from the general list or another value leaves it there (the source value's list is recomputed without it); a photo a value had and its new list omits is appended to the general list unless `fotos` was sent, in which case the general list is exactly `fotos` and a photo in no list is removed. `fotos` naming a value photo identifier moves it to the general list and removes it from its value. Value resolution reuses `matchVariantCombination`'s value matcher: unknown value → issue with the product's options and values; a name in two options without `Opción: valor` → issue; a product without options → issue. The patch sends `photoIds` only for values whose list changed (others untouched). `checkProductImages` and the limit of 8 per value are enforced by `saveProduct` as for the form.
- Audit: `value_photos` changes, one string per changed value, before and after.

### Meeting with fotos-por-variante

| Order of merges | Behavior of slice 1 | Adaptation |
| --- | --- | --- |
| Slice 1 in `main` before fotos-por-variante | No value photos exist; nothing to adapt. | When fotos-por-variante merges, value photos made from the form exist but **Ver producto** lists only general ones and `fotos` refuses a value photo identifier as «Esa foto no es de …» until T13 and T14 land. A link whose photo was moved to a value from the form is not resolved (`readProductForWrite` returns only general placements), so `agregar_fotos` or `fotos` with that link downloads it again as a new image: the same picture appears twice in the product, against «repeating an edit never duplicates photos», until T13 lands. The repeat rule never fires because the image id differs. `planProductPatch` omits value `photoIds`, which means untouched: no value photo is ever lost. |
| fotos-por-variante in `main` first | Same code; it compiles because `RawOption` values gain an optional field and slice 1 never builds a `ProductOptionValue`. | T13 and T14 start as soon as the coordinator sees fotos-por-variante in `main`; if that happens before the slice-1 pull request merges, they join it. |

Rule: T13 and T14 ship together, in whichever pull request merges second (the slice-1 pull request, or the first one after fotos-por-variante reaches `main`), so the duplicate-download window lasts at most until then and value photos are never listed without `fotos` being able to move them back.

## 6. Domain and typing

| Type | Where | Justification |
| --- | --- | --- |
| `AssistantScope` gains `"product_photos:read"`, `"products:write"`; `assistantScopes` (required) gains `product_photos:read`; `optionalAssistantScopes = ["products:write"]`; `grantableScopes = [...assistantScopes, ...optionalAssistantScopes]` | assistants `domain/scopes.ts` | The required set ends old connections; the optional one is the permission. |
| `AssistantPermission = "read" \| "read_write"`, `permissionOf` | assistants `domain/assistant-connection.ts` | The row's display and the read-only paragraph read the permission, not raw scopes. |
| `ToolModule` union on `access` | assistants `presentation/tool-module.ts` | A write module needs two failure texts with different meanings. |
| `PhotoLink` (branded, `parsePhotoLink`: trimmed, `https://`, at most 2,048 characters) | assistants `domain/photo-link.ts` (T3) | Links are compared exactly after trimming and stored in the audit. T4, T9 and T10 import it; `domain/photo-entries.ts` (T10) reuses it. |
| `PhotoEntry = { kind: "existing"; imageId } \| { kind: "new"; link: PhotoLink }` | same | The edit list mixes both; the transaction treats them differently. |
| `PhotoPlacement`, `placeLabel` | assistants `domain/photo-places.ts` | One definition of places for reads, answers and audit. |
| `WriteAuditEntry`, `AuditChange`, `formatAuditPrice` | assistants `domain/write-audit.ts` (T1) | The audit row's content, validated before insert and on read. |
| `createdAuditChanges`, `diffProductWrite`, `diffVariantWrite` | assistants `domain/write-diff-create.ts` (T9), `write-diff-product.ts` (T10), `write-diff-variant.ts` (T11) | One diff per tool, in its own file. |
| `WriteIssue` (union by `reason` with the data each Spanish line needs) | assistants `domain/write-issues.ts` | The capability maps `AssistantWriteIssue` onto it; the texts are presentation. |
| `AssistantWriteIssue` (T1) | products `application/assistant-write-issues.ts` | Products' plain projection of `ValidationIssue` plus the two new reasons. |
| `planProductPatch` | products `domain/product-patch.ts` | Builds the form's `SaveRequest` from the locked product and a partial change. |
| `matchVariantCombination` | products `domain/variant-match.ts` | Combination text in any order, ignoring case, accents and spaces, with «Opción: valor». |
| `PhotoLinkRefusal`, `LinkImportError` | `src/shared/images/application/link-images.ts` | Generic, not product-specific. |

| Layer | Types and authority |
| --- | --- |
| Domain (products) | All product rules; `planProductPatch`, `matchVariantCombination`; products is the authority. |
| Application (products) | `createForAssistant`, `editProductForAssistant`, `editVariantForAssistant`, prechecks, `findRecentTwin`, `readProductForWrite`. |
| Domain (assistants) | Scopes, permission, photo entries and places, audit entry and diff, write issues; no product rule. |
| Application (assistants) | The three write use cases; transaction ownership, key and twin, audit. |
| Presentation (assistants) | Tool schemas, Spanish texts, output projection. |
| Shared images | Link fetch, SSRF guards, validation, storage. |

## 7. Persistence

Migration `add_assistant_product_writes` (one migration, generated with `pnpm exec prisma migrate dev --create-only`, per `.agents/skills/database-migrations/SKILL.md`):

```prisma
model AssistantWriteAudit {
  id                 String   @id @db.Uuid
  companyId          String   @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  company            Company  @relation(fields: [companyId], references: [id], onDelete: Cascade)
  connectionId       String   @db.Uuid
  oauthClientId      String
  agentName          String?
  returnKind         String
  returnDomain       String?
  authorizedByUserId String
  operation          String
  productId          String   @db.Uuid
  variantId          String?  @db.Uuid
  variantLabel       String?
  variantSku         String?
  changes            Json
  photoSources       Json
  createdAt          DateTime @db.Timestamptz(3)

  @@index([companyId, productId, createdAt])
}

model AssistantCreateKey {
  companyId        String              @default(dbgenerated("(NULLIF(current_setting('app.company_id'::text, true), ''::text))::uuid")) @db.Uuid
  connectionId     String              @db.Uuid
  connection       AssistantConnection @relation(fields: [companyId, connectionId], references: [companyId, id], onDelete: Cascade)
  key              String
  inputFingerprint String
  productId        String              @db.Uuid
  product          Product             @relation(fields: [companyId, productId], references: [companyId, id], onDelete: Cascade)
  createdAt        DateTime            @db.Timestamptz(3)

  @@id([companyId, connectionId, key])
  @@index([companyId, productId])
}
```

- `AssistantConnection` gains `@@unique([companyId, id])` (target of the composite FK; small table) and the back-relation; `Product` gains `@@index([companyId, createdAt])` (twin lookup) and the back-relation; `Company` gains back-relations. `AssistantCreateKey (companyId, productId)` serves the cascade from `Product`.
- `Image` gains `sourceUrl String?` (adding a nullable column without default is a catalog-only change) and the check `Image_source_url_valid` `CHECK ("sourceUrl" IS NULL OR ("sourceUrl" LIKE 'https://%' AND char_length("sourceUrl") <= 2048))`, added `NOT VALID` inside the migration's `BEGIN … COMMIT`, and `VALIDATE CONSTRAINT` after that `COMMIT` in the same file, in its own `BEGIN; SET LOCAL lock_timeout = '5s'; ALTER TABLE "Image" VALIDATE CONSTRAINT "Image_source_url_valid"; COMMIT;` (the first block's `SET LOCAL` does not carry over), so the scan of the shared `Image` table takes only `SHARE UPDATE EXCLUSIVE`. The `Product (companyId, createdAt)` index is a plain `CREATE INDEX` inside the transaction (it blocks product writes while it builds, negligible with today's data; the migration says so in a comment, as the existing ones do for their locks).
- `AssistantWriteAudit` checks: `operation IN ('create_product','edit_product','edit_variant')`; `returnKind IN ('web','this_device')` and `("returnKind" = 'web') = ("returnDomain" IS NOT NULL)`; `("operation" = 'edit_variant') = ("variantId" IS NOT NULL AND "variantLabel" IS NOT NULL)`; `jsonb_typeof("changes") = 'array' AND jsonb_array_length("changes") >= 1`; `jsonb_typeof("photoSources") = 'array'`; `agentName` 1–80 characters when present.
- `AssistantCreateKey` checks: `char_length("key") BETWEEN 1 AND 100`; `"inputFingerprint" ~ '^[0-9a-f]{64}$'`.
- Both tables: RLS enabled and forced with the company policy, created and secured in the same transaction (`lock_timeout` 5 s, as the existing migrations).
- No foreign key from the audit to the connection, product or user: the record must survive all three. It cascades with the company («kept while the store exists»).
- Keys: read with `"createdAt" > now − 24 h`; each create deletes `WHERE companyId AND connectionId AND createdAt <= cutoff` and then inserts with a plain `INSERT` (the expired key of the same value is already gone and a live one returned earlier, both under the create's advisory lock on the key). The primary key serves the three. Keys of a connection that stops creating stay until the connection or the product is deleted (bounded by that connection's creates in its last 24 h of creating).
- Twin lookup: `SELECT … FROM "Product" WHERE "companyId" = $c AND "createdAt" >= $since` (served by the new `(companyId, createdAt)` index: a range of 0 to a few rows), plus its options and values in one more statement.
- Rows read (keys, audit in tests, photo sources) are parsed with `z.strictObject` schemas; invalid stored data is `INVALID_STORED_DATA`.
- No data migration (no production data). Existing connections end lazily through the new required scope.

## 8. Contracts between applications

No change: no JSON exchanged between mobile and core changes; the new contracts are the MCP tool schemas of [5.5](#55-tool-definitions).

## 9. Events and cross-feature integration

No new event. `product_photos_added` is published after the outer commit when a create or edit added photos, through the existing publisher; its consumer and recovery job are unchanged.

Cross-feature capabilities, bound only in composition:

| Composition file | Binds | To |
| --- | --- | --- |
| `src/composition/assistant-product-capabilities.ts` (modified) | `products.findForAssistant` with photo sources, image storage `getUrl` | **Ver producto** photos |
| `src/composition/assistant-photo-links.ts` (new) | `importLinkImage`, the process-wide import and decode slots, the R2 storage and image repository, budgets | `PhotoLinkPorts` |
| `src/composition/assistant-write-transaction.ts` (new, T3) | `assistantWriteTransaction` (tenant isolation, `withinTransaction` with assistant write options, the one catch and log of a transaction-ending failure), `recordWrite` (audit repository), `lockCreate` (with products' `productNameKey`) | `WriteTransaction`, `RecordWrite`, `LockCreate` |
| `src/composition/assistant-create-product-capabilities.ts` (new) | products create entry, key repository, `catalogStorefront.describe`, mappings | `createProductByAssistant` deps |
| `src/composition/assistant-edit-product-capabilities.ts` (new) | products edit entry, storefront, `catalogEmptied` | `editProductByAssistant` deps |
| `src/composition/assistant-edit-variant-capabilities.ts` (new) | products variant entry, storefront | `editVariantByAssistant` deps |

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| A link fails or an input is refused | Valid links of the call may already be stored as images without a product, like an abandoned form upload; counted as `orphanedImages` in the log | Every problem listed; no product data written |
| Images stored, transaction refused or failed | The same | Nothing written; the answer says so |
| Transaction committed, `product_photos_added` publication failed | Logged; `products:index-images` indexes later | Visual search picks the photos up later |
| Transaction committed, answer projection failed | `APPLIED_WITHOUT_ANSWER` | The agent is told the change was saved and to read the product before repeating |
| Answer lost in transit | Nothing on the server | Create retried with the same key replays; edits are idempotent |

## 10. Mobile and web screens

Mobile: no change.


| File | Change |
| --- | --- |
| `app/routes/assistant-authorize.tsx` | Block «Cambios en tus productos» with the web `Switch` (label, description, focus ring, `min-h-touch`) placed above the summary line and the buttons; title and summary follow the switch (`title`/`titleWrites`, `titleUnnamed`/`titleUnnamedWrites`, `summaryRead`/`summaryWrites`, summary in a polite live region); `canSee4` gains photos; `never` lines become the three of the product draft; the switch state is local, starts off and is posted as `allowWrites`; failed or doubtful allow keeps it. Action schema gains `allowWrites: z.literal("on").optional()`. |
| `app/routes/assistant-settings.tsx` | Intro and «Cómo conectarlo» step 3; per row a permission line (`permissionReadWrite` / `permissionRead`) under the dates; the shared reconnect hint when any row is read-only; the disconnection line in two forms (with rows / empty state); empty state text; disconnect confirmation for a writer row. |
| `features/assistants/presentation/display.ts` | Row model gains `permission`. |
| `app/locales.ts` | Every new or changed `assistants.*` key in es and pt-BR. No hardcoded user-facing string. |

## 11. Transactions and concurrency

Create:

1. `assistantWriteTransaction(companyId, work, { connectionId, tool })` (the context names the connection and tool in the failure log) with `timeout` 4 s, `maxWait` 1 s, `lockTimeoutMs` 1 s, `statementTimeoutMs` 2 s (initial values).
2. With `clave`: `SELECT pg_advisory_xact_lock(hashtextextended('assistant_create_key:' || $connectionId || ':' || $key, 0))`; then always `SELECT pg_advisory_xact_lock(hashtextextended('assistant_create_name:' || $connectionId || ':' || $nameKey, 0))` (`productNameKey(nombre)`). Always in that order, so two creates never wait on each other crosswise. A concurrent retry with the same key or a keyless retry (twins need an equal name) sees the first one's rows; creates of different products from one connection take different locks and run in parallel, so a batch of parallel creates never queues on one lock while holding pool connections. Two different names hashing to the same 64-bit value would only wait on each other. It is a PostgreSQL primitive released at commit or rollback, not a new lock system; it never touches the `AssistantConnection` row, so «Último uso» (`touchConnection`), disconnecting and re-authorizing never wait behind a create. A true retry waits at most the 1 s `lock_timeout` (which also bounds advisory locks) and then answers the nothing-applied text.
3. Key or twin re-check; `createForAssistant` (its `createProduct` joins); `deleteExpiredKeys`; key insert; audit insert.
4. Commit; then publication and answer.

Edit product: the same transaction options; `saveProduct`'s `FOR UPDATE` on the product row is the lock; `editProductForAssistant` locks and loads first to build the patch (same transaction, so the save's lock is re-entrant and its `structureVersion` matches); audit insert; commit. Two concurrent edits of one product serialize on the row; photo lists follow «last save wins».

Statement ceilings under the product lock: [5.4](#54-products-assistant-write-operations-new). The assistant edit and variant operations take `lockProduct` first and the joined `saveProduct` / `runVariantAction` lock again (re-entrant); the hold is bounded by the 4 s write transaction timeout, so a concurrent form save or POS action on the same product waits at most its own lock timeout behind an assistant write.

Edit variant: the product row lock taken by the operation before matching; `updateVariant` and `changeVariantStatus` join and lock again (same transaction); stock through `setVariantStock`; the «before» stock is the locked value; audit insert; commit.

A failed `Result` anywhere (product issue, audit insert failure) rolls back the whole transaction: the write and its audit commit together or not at all.

Duplicate policy: create with the same key and inputs replays (no write, no audit); same key, other inputs refused; keyless twin within 60 s refused; edits are idempotent (same input, same final state, empty diff answers «No había nada que cambiar» without audit).

## 12. Code organization

| File | Change | Task |
| --- | --- | --- |
| `apps/core/prisma/schema.prisma`, `prisma/migrations/<ts>_add_assistant_product_writes/` | Tables, column, unique, checks, RLS | T1 |
| `features/assistants/domain/scopes.ts` | Scope literals and sets | T1 |
| `features/assistants/infrastructure/assistant-token-verifier.ts`, `connection-rows.ts` | Parse `grantableScopes` | T1 |
| `features/assistants/domain/write-audit.ts`, `infrastructure/write-audit-repository.ts` | Audit entry, Zod row schema, insert joining the transaction | T1 |
| `features/products/application/assistant-write-issues.ts` | `AssistantWriteIssue` and the mapping from `ValidationIssue`, used by T6, T7 and T8 | T1 |
| `src/shared/infrastructure/persistance.ts` (`joinActiveTransaction`) | The join used by the products entries of T6, T7 and T8 | T1 |
| `features/products/infrastructure/photo-sources.ts` (`readPhotoSources`) | The one raw `ProductPhoto JOIN Image` statement, used by T5 and T7 | T1 |
| `features/assistants/application/authorize-assistant.ts`, `list-assistant-connections.ts`, `domain/assistant-connection.ts` (`permissionOf`), `infrastructure/connection-repository.ts`, `presentation/display.ts`, `composition.ts` (allow signature) | Permission | T2 |
| `app/routes/assistant-authorize.tsx`, `app/routes/assistant-settings.tsx`, `app/locales.ts` | Screens and texts | T2 |
| `presentation/tool-module.ts`, `presentation/tool-registry.ts`, `application/answer-tool-call.ts`, `presentation/server-instructions.ts`, `presentation/mcp-routes.ts` (access schema, read-only call), `infrastructure/assistant-config.ts`, `src/composition/assistant-server.ts`, `src/composition/assistant-tools.test.ts`, `presentation/tools/product-writes-texts.ts` | Write modules, limit, read-only call, instructions, shared write texts | T3 |
| `application/product-write-ports.ts`, `domain/write-issues.ts`, `domain/photo-link.ts`, `presentation/tools/write-issue-texts.ts`, `src/composition/assistant-write-transaction.ts` | The write framework shared by T9, T10 and T11 | T3 |
| `application/resolve-assistant-access.ts` | `AssistantAccess` gains the connection's audit data | T3 |
| `src/shared/images/application/link-images.ts`, `infrastructure/public-link-download.ts`, `infrastructure/public-address.ts`, `infrastructure/image-repository.ts` (`sourceUrl`), `src/composition/assistant-photo-links.ts` (import constants and slots) | Link import | T4 |
| `features/products/infrastructure/repository.ts` (snapshot `loadRows` variant using `readPhotoSources`), `application/find-for-assistant.ts`, `src/composition/assistant-product-capabilities.ts`, `features/assistants/domain/photo-places.ts`, `domain/product-projection.ts`, `presentation/tools/products-tools.ts`, `products-texts.ts` | **Ver producto** photos | T5 |
| `features/products/application/create-for-assistant.ts`, `product-assistant-create.ts`, `infrastructure/recent-products.ts` | Products create operation, prechecks, twin | T6 |
| `features/products/application/edit-product-for-assistant.ts`, `domain/product-patch.ts`, `product-assistant-edit.ts`, `infrastructure/write-photos.ts` | Products edit operation | T7 |
| `features/products/application/edit-variant-for-assistant.ts`, `domain/variant-match.ts`, `product-assistant-variant.ts` | Products variant operation | T8 |
| `features/assistants/application/create-product-by-assistant.ts`, `domain/write-diff-create.ts`, `infrastructure/create-key-repository.ts`, `presentation/tools/create-product-tool.ts`, `create-product-texts.ts`, `src/composition/assistant-create-product-capabilities.ts` | `crear_producto` | T9 |
| `application/edit-product-by-assistant.ts`, `domain/photo-entries.ts`, `domain/write-diff-product.ts`, `presentation/tools/edit-product-tool.ts`, `edit-product-texts.ts`, `src/composition/assistant-edit-product-capabilities.ts` | `editar_producto` | T10 |
| `application/edit-variant-by-assistant.ts`, `domain/write-diff-variant.ts`, `presentation/tools/edit-variant-tool.ts`, `edit-variant-texts.ts`, `src/composition/assistant-edit-variant-capabilities.ts` | `editar_variante` | T11 |
| `presentation/tools/product-writes-module.ts`, `src/composition/assistant-tools.ts`, `src/composition/assistant-call-budget.test.ts`, `tests/e2e/assistant-product-writes.spec.ts` | Registration, write paragraph, call budget test, E2E | T12 |
| Slice 2: `photo-sources.ts`, snapshot read, `readProductForWrite` and `photo-places.ts` value placements (T13); `product-patch.ts`, `edit-product-for-assistant.ts`, `edit-product-tool.ts`, `edit-product-texts.ts`, `photo-entries.ts`, `write-diff-product.ts` (T14) | Value photos | T13, T14 |

T9, T10 and T11 import the five shared files from T3 and never edit them. The permanent documents (`docs/assistants.md`, `docs/products.md`, `docs/images.md`) are rewritten once by the ship step from the final drafts, not by a task.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `assistant_tool_called` (existing) | info | registry, `mcp-routes` | `["companyId","connectionId","tool","outcome","durationMs"]`; outcome adds `write_limited`, `not_permitted` |
| `assistant_product_written` | info | write use cases, after commit | `["companyId","connectionId","tool","productId","variantId","auditId","changedFields","photosAdded","photosRemoved","replayed","durationMs"]` |
| `assistant_product_write_unchanged` | info | edit use cases | `["companyId","connectionId","tool","productId","variantId"]` |
| `assistant_product_write_rejected` | info | write use cases | `["companyId","connectionId","tool","errorCode","reasons","issueCount","refusedLinks","orphanedImages"]`; `orphanedImages` counts images the call stored without writing anything |
| `assistant_create_key_replayed` | info | create | `["companyId","connectionId","productId"]` |
| `assistant_create_key_conflict`, `assistant_create_twin_refused` | info | create | `["companyId","connectionId","productId"]` |
| `image_link_refused` | info | `link-images.ts` | `["companyId","reason","redirects","durationMs"]` |
| `image_link_imported` | info | `link-images.ts` | `["companyId","imageId","mimeType","bytes","width","height","redirects","durationMs"]` |
| `assistant_connection_permission_changed` | info | connection repository | `["companyId","connectionId","oauthClientId","permission"]` |
| `assistant_product_write_failed` | error | `assistantWriteTransaction` and the write use cases | `["companyId","connectionId","tool","stage","errorCode","orphanedImages","durationMs"]`; `stage` ∈ `import` (a link failed in storage or persistence), `transaction`, `audit`. The only error event of a failed write: the joined product use cases do not log `product_save_failed` or `product_variant_action_failed` on this path |
| `image_link_slots_busy` | warn | `assistant-photo-links.ts` | `["companyId","slotsInUse","storeSlotsInUse","waitedMs"]`, once per call |
| `assistant_product_answer_failed` | error | write use cases, registry | `["companyId","connectionId","tool","productId","errorCode"]` |
| `product_saved`, `product_created`, variant `completed` events (existing) | info | product entries | unchanged; logged after the outer commit through `afterTransactionCommit` |
| `product_save_rejected`, `product_variant_action_rejected` (existing) | info | product entries | unchanged; logged at once (there is no commit on a refused write), next to `assistant_product_write_rejected` |

Never logged: photo links or their hosts (a link may carry a signed token), tool inputs or outputs, product names, descriptions, SKUs, prices, stock values, category names, option values, the idempotency key or its fingerprint, the agent name, tokens. Audit rows are never logged.

## 14. Tests

### Unit (core)

T1
- `test("parses a connection row holding the write scope")`
- `test("ends a connection without the product photos scope as consent_outdated")`
- `test("keeps active a connection that lacks only the write scope")`
- `test("keeps the write scope from a verified token and drops unknown scopes")`
- `test("refuses an audit entry without changes before inserting it")`
- `test("joinActiveTransaction refuses to run outside an active transaction of the company")`

T2
- `test("stores the write scope when the owner allows with the switch on")`
- `test("stores only the read scopes when the owner allows with the switch off")`
- `test("derives read_write only from the write scope")`
- `test("shows the edit title and summary when the switch is on")` (route test)
- `test("opens with the switch off even after a previous allow with it on")`
- `test("posts allowWrites only when the switch is on")`
- `test("keeps the switch state after a failed allow")`
- `test("announces the switch label and state")`
- `test("shows the permission line under each connection row")`
- `test("shows the reconnect hint only while a read-only row exists")`
- `test("keeps only the first sentence of the disconnection line in the empty state")`
- `test("uses the writer confirmation text when disconnecting a writer")`
- `test("every new assistants text exists in Spanish and Portuguese")`

T3
- `test("derives the write annotations for a write module")`
- `test("refuses a read module that declares a write scope")`
- `test("refuses a write module without the write scope")`
- `test("allows write verbs only in write module tool names")`
- `test("refuses the 21st write of a store in one minute with the seconds to wait")`
- `test("does not count a call refused by the store limit toward the write limit")`
- `test("lets reads through while the write limit refuses writes")`
- `test("answers the answer-failure text when a write output breaks its schema")`
- `test("answers the nothing-applied text when a write run fails")`
- `test("answers the permission text to a write call from a read-only connection")`
- `test("tells a read-only connection how to grant the permission in the instructions")`
- `test("tells every connection how to reconnect after a not-authorized answer")`
- `test("instructions never assume the owner's gender")`
- `test("accepts the access of a write connection with its audit data")` (`mcp-routes` access schema)

T4
- `test("refuses an http link without connecting")`
- `test("refuses a link with credentials or a non-443 port")`
- `test("refuses a private IPv4 literal host")`
- `test("refuses an IPv4-mapped IPv6 loopback")`
- `test("refuses a host that resolves to any private address")`
- `test("refuses a redirect to a private address")`
- `test("refuses a fourth redirect")`
- `test("stops reading a body past 10 MB")`
- `test("refuses a declared length above 10 MB before reading")`
- `test("answers timeout when the download passes its deadline")`
- `test("refuses an HTML page served with an image content type")`
- `test("accepts a WebP served as application/octet-stream")`
- `test("refuses an animated WebP")`
- `test("refuses an image above 24 MP as too many pixels")`
- `test("stores the link as the image source")`
- `test("answers an upload cut by the deadline as storage unavailable, not as a link timeout")`
- `test("waits for a free import slot within the deadline")`
- `test("refuses as timeout when no import slot frees before the deadline")`
- `test("never holds more than 6 imports or 3 of one store at once")`
- `test("decodes at most 2 images at once")`
- `test("stores a valid link while another link of the call is still downloading")`
- `test("resolves hosts with the c-ares resolver, not the threadpool lookup")`

T5
- `test("labels general photos with their place and the principal")`
- `test("labels a value photo with its option when two options share the value name")`
- `test("orders photos as the gallery without a selected value")`
- `test("answers Sin fotos for a product without photos")`
- `test("lists a photo whose address cannot be built with its identifier and place")`
- `test("Ver producto output with 8 photos and 60 variants stays within 24 KB")`
- `test("lists a photo as id, place and address only")`
- `test("gives a null address when the photo address cannot be built")`

T6
- `test("creates only the listed combinations")`
- `test("refuses an option value no variant uses, naming it")`
- `test("refuses an unknown category listing the store's categories")`
- `test("matches categories ignoring case, accents and repeated spaces")`
- `test("refuses a price with three decimals instead of rounding it")`
- `test("reports a repeated combination and a used SKU together")`
- `test("creates the product hidden when en_catalogo is no")`
- `test("finds a twin created 30 seconds before across a minute boundary")`
- `test("does not find a twin created 61 seconds before")`
- `test("does not treat a product with another option value as a twin")`
- `test("looks for twins only among products created since the cutoff")`

T7
- `test("sets the sale price of every active variant and keeps inactive ones")`
- `test("never sends stock or volume prices in the patch")`
- `test("appends new photos after the current general photos")`
- `test("replaces the general photos with the listed order")`
- `test("refuses a price below a variant's first volume price naming the variant")`
- `test("replaces the categories in the order sent")`

T8
- `test("finds a variant by its values in any order ignoring case and accents")`
- `test("asks for the option when a value name is in two options")`
- `test("finds a variant by its current SKU")`
- `test("clears the SKU with null")`
- `test("writes stock through setVariantStock")`
- `test("refuses to deactivate the only variant of a product without options")`

T9
- `test("replays the create answer for the same key and inputs without writing")`
- `test("refuses the same key with other inputs naming the product")`
- `test("ignores a key older than 24 hours")`
- `test("never applies a key of another connection")`
- `test("refuses a keyless twin of the last 60 seconds with its link")`
- `test("lists every failed link with its position and reason and writes nothing")`
- `test("lists input issues and failed links together")`
- `test("refuses the same link twice in one call")`
- `test("records one audit entry with the links of the new photos")`
- `test("answers the create with each photo's place, identifier and address")`
- `test("answers in an impersonal voice")`
- `test("crear_producto worst-case output stays within 24 KB")`
- `test("counts the images stored by a refused create in the rejection log")`

T10
- `test("resolves a link that is the source of a current photo to that photo")`
- `test("resolves a photo's own Yoyos address to that photo")`
- `test("downloads again a link whose photo was removed")`
- `test("refuses an identifier of another product with the same text as an unknown one")`
- `test("answers no change and records no audit for a repeated edit")`
- `test("names each removed photo with its former place and address")`
- `test("names the new principal and warns when no general photo is left")`
- `test("lists each variant whose previous price differed")`
- `test("adds the last-visible notice only for a published catalog")`
- `test("editar_producto worst-case output stays within 24 KB")`
- `test("shows a changed description before and after cut to 1,000 characters")`
- `test("records the previous price of each changed variant and the new price")`

T11
- `test("answers stock before and after with the count found under the lock")`
- `test("answers no change and records no audit for a repeated stock")`
- `test("adds the units in stock when deactivating a variant with stock")`
- `test("names Nueva venta and the catalog when the last active variant leaves a published catalog")`
- `test("names only Nueva venta when the product was hidden")`
- `test("records the variant combination and SKU in the audit")`
- `test("editar_variante worst-case output stays within 24 KB")`

T12
- `test("the write module passes the static validator")` (`mcp:validate`)
- `test("a connection with the permission lists thirteen tools and the writes carry the write annotations")`
- `test("a read-only connection lists the ten read tools")`
- `test("the write call budget of imports, transaction and answer read stays within 30 seconds")`
- `test("the registered write tools are exactly crear_producto, editar_producto and editar_variante and no input accepts a category to create or a delete flag")`

T13
- `test("Ver producto lists value photos after the general ones in gallery order")`
- `test("marks photos of a value without active variants")`
- `test("lists at most 40 photos and counts the value photos left out")`
- `test("Ver producto output with 30 variants, a 1,000-character description and 40 photos stays within 24 KB")`

T14
- `test("assigns general photos to values and leaves the rest general")`
- `test("returns a photo left out of its value list to the end of the general photos")`
- `test("removes a photo left out of every list when fotos is sent in the same call")`
- `test("moves a value photo to the general photos with fotos and names the value's new principal")`
- `test("refuses a link inside a value list")`
- `test("refuses a ninth photo for a value")`
- `test("refuses an ambiguous value without Opción: valor")`
- `test("refuses value photos on a product without options")`

### Integration (core, real database)

- T1 `test("isolates audit rows and create keys by company")`
- T1 `test("cascades create keys when the connection is deleted and keeps audit rows")`
- T1 `test("refuses an audit row whose operation and variant fields disagree")`
- T1 `test("readPhotoSources returns each photo with its storage key and source link in one statement")`
- T2 `test("authorizes with the switch on and lists the connection as able to change products")`
- T2 `test("ends lazily a connection authorized before the photos scope")`
- T2 `test("allowing again on a forced screen with the switch off removes the write scope and keeps the connection")`
- T3 `test("a write call from a read-only connection changes nothing and answers the permission text")`
- T4 `test("imports a public https image from a local test server through the guarded agent")` (the local certificate and the resolver are passed to `createPublicLinkDownload` by the test; no environment variable or config flag can disable TLS or the public-address check)
- T5 `test("Ver producto by id and by SKU stays at 12 statements with photos")`
- T5 `test("a form save and a variant action do not read photo sources")`
- T6 `test("creates a product with variants, categories and photos inside the caller's transaction")`
- T6 `test("rolls back the product when the caller's transaction fails after the create")`
- T7 `test("edits name, price and photos through saveProduct without touching a stock sold meanwhile")`
- T7 `test("an edit with name, price and photos runs at most 36 statements under the product lock")`
- T8 `test("edits a variant's price, SKU, stock and status in one transaction")`
- T8 `test("a variant edit with price, stock and status runs at most 40 statements under the product lock")`
- T9 `test("crear_producto creates the product, the key and one audit row in one transaction")`
- T9 `test("a failing audit insert leaves no product and no key")`
- T9 `test("two concurrent creates with the same key create one product")`
- T9 `test("a create holding its lock does not block the connection's last-used update")`
- T9 `test("five parallel creates of different products from one connection all succeed")`
- T9 `test("two parallel keyless creates of the same product create one and refuse the twin")`
- T10 `test("editar_producto with agregar_fotos repeated adds no photo and no audit")`
- T10 `test("editar_producto publishes product_photos_added after the commit only")`
- T11 `test("editar_variante stock goes through setVariantStock and records the audit")`
- T12 `test("a full create, edit and variant edit through /mcp with a write connection")`
- T13 `test("Ver producto lists a value photo made from the form")` (requires fotos-por-variante)
- T14 `test("fotos_de_valores moves photos between general and value lists in one save")` (requires fotos-por-variante)

### Web E2E (happy path)

- T12 `test("the owner connects an assistant with the switch on and the row says it can change products")`

### Manual checks

- On the production host: the R2 upload time of a 10 MB image, to confirm or raise `ASSISTANT_PHOTO_STORE_TIMEOUT_MS` (5 s); and one call with 8 photos of about 5 MB from one store finishes inside the 19 s deadline (otherwise raise `ASSISTANT_LINK_IMPORT_SLOTS_PER_STORE`).
- With ChatGPT and Claude: a write tool prompts the client's own approval; a connection with the switch off lists ten tools.
- A connection authorized before deploy gets the not-authorized answer and the client reopens the normal screen with the photo line and the switch off.
- Real supplier links (a CDN image, an Instagram post page, a Drive share page, a link behind sign-in) answer as the product draft says.
- The authorization screen on a 360 px phone: every title variant fits three lines with a 20-character store name, in es and pt-BR.

## 15. Limits and checks during implementation

- Verify that `planProductSave` applies the volume-price conflict rule to sale price changes of saved variants (the form's «Editar precio»); if it only checks sent tiers, `planProductPatch`'s caller must add `salePriceConflictIssues` per changed variant (T7).
- Verify that `createProduct`, `saveProduct` and `runVariantAction` call `deps.transaction` and nothing else that opens its own transaction, so they join the outer one; the assistant entries bind `joinActiveTransaction`, which never catches, so a failure is logged once as `assistant_product_write_failed`.
- Verify that undici's `connect.lookup` (backed by `dns.resolve4`/`resolve6`) is called for every connection, including after redirects, and is not bypassed for IP literals; keep the explicit literal check either way. Verify the guarded `Agent` is passed as the dispatcher on every hop and that no global dispatcher or environment proxy (`setGlobalDispatcher`, `EnvHttpProxyAgent`, `HTTPS_PROXY`) overrides it (T4).
- Verify that the snapshot's raw `ProductPhoto JOIN Image` statement keeps **Ver producto** at 12 statements; do not enable Prisma `relationJoins` for this (T5).
- Verify the R2 adapter's request timeout bounds the upload of `importLinkImage` within `ASSISTANT_PHOTO_STORE_TIMEOUT_MS`; if the SDK takes no signal, wrap the call with a deadline that abandons the result and logs the orphan risk (T4).
- Verify how the web create action obtains the store currency and use the same source in `createForAssistant` (T6).
- Verify that the `/mcp` JSON-RPC body can be inspected before the SDK transport without consuming it (T3); batch requests are not supported by the current protocol revision.
- Out of scope: deleting anything, creating or renaming categories, changing options and values, volume prices, a download limit beyond the write limit, a history screen, undo, limits that survive a restart.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T1
Wave 2 (after T1, in parallel): T2  T3  T4  T5  T6  T7  T8
Wave 3 (in parallel): T9 (after T3, T4, T5, T6)   T10 (after T3, T4, T5, T7)   T11 (after T3, T8)
Wave 4: T12 (after T2, T9, T10, T11)
Wave 5, slice 2 (only after fotos-por-variante is merged to main; the coordinator checks main): T13
Wave 6, slice 2: T14 (after T13)
```

T9, T10 and T11 share five files that T3 creates (`application/product-write-ports.ts`, `domain/write-issues.ts`, `domain/photo-link.ts`, `presentation/tools/write-issue-texts.ts`, `src/composition/assistant-write-transaction.ts`) and only import them, so wave 3 has no handoff inside the wave. T13 and T14 ship together in whichever pull request merges second: the slice-1 pull request, or the first one after fotos-por-variante reaches `main`.

No two tasks of one wave edit the same file ([12](#12-code-organization)). Inside wave 2 the coordinator merges T3 into the integration branch before T2: until T3 widens `assistantAccessSchema`, a connection stored by T2 with `products:write` fails every `/mcp` call, which a manual check would report as a false bug. Wave 2 has seven tasks; at most four run tests at once on this machine, so the coordinator staggers them (T2, T3, T5, T6 first).

### T1. Schema, scopes and audit storage

**Scope:** migration `add_assistant_product_writes` (both tables, `AssistantCreateKey (companyId, productId)` index, `Image.sourceUrl` with its check added `NOT VALID` and then validated, `AssistantConnection @@unique([companyId, id])`, `Product (companyId, createdAt)` index as a plain `CREATE INDEX` with a lock comment, checks, RLS, and `VALIDATE CONSTRAINT` after the `COMMIT` in its own transaction with its own `lock_timeout`; if that block fails, the first is already committed and Prisma records the migration as failed: recovery is running the `VALIDATE` again and `prisma migrate resolve --applied`, as with the existing multi-`COMMIT` migrations); `joinActiveTransaction` in `persistance.ts`; `features/products/infrastructure/photo-sources.ts` (`readPhotoSources`); `write-audit.ts` holds `AuditValue`, `AuditChange` and `formatAuditPrice`; `scopes.ts` with `product_photos:read` required and `products:write` optional; verifier and connection rows parse `grantableScopes`; `domain/write-audit.ts` and `infrastructure/write-audit-repository.ts` (insert inside the active transaction, Zod-validated); `features/products/application/assistant-write-issues.ts` (`AssistantWriteIssue` with `UNKNOWN_CATEGORY` and `UNUSED_OPTION_VALUE`, and the pure mapping from `ValidationIssue`).
**Out of scope:** consent texts, permission choice, any tool.
**Acceptance criteria:**
1. After migrating, inserting an audit row and a key with company A's context is invisible from company B's context.
2. A connection row with `{orders:read, products:read}` is ended as `consent_outdated` on its next call; one with the three read scopes and no write scope stays active.
3. Deleting a connection deletes its keys and keeps its audit rows.
**Tests:** the T1 unit and integration titles in [14](#14-tests).
**Depends on:** nothing.

### T2. Write permission on the authorization screen and «Asistentes de IA»

**Scope:** `authorizeAssistant` with `allowWrites`; `saveConnection` updating only `scopes` of an active row and logging `assistant_connection_permission_changed` (question 1 → (1)); `permissionOf` and the list's `permission`; both web screens with every text of the product draft in es and pt-BR; the photo line in «Podrá ver».
**Out of scope:** tools, registry, instructions.
**Acceptance criteria:**
1. Allowing with the switch off stores the three read scopes and the row says «Solo puede ver» with the shared hint under the list; with the switch on it stores four scopes, the row says «Puede ver y cambiar productos» and no hint is shown.
2. The title and summary change with the switch and the switch is announced; reopening the screen shows it off.
3. Every new text exists in pt-BR; no user-facing literal in the routes.
**Tests:** the T2 titles.
**Depends on:** T1.

### T3. Write modules in the registry, write limit and instructions

**Scope:** `ToolModule` union, annotations, validator rules, `answerToolCall` write limit and outcomes, render texts, `writeToolNames` and the read-only call answer in `mcp-routes`, `assistantAccessSchema` in `mcp-routes` parsing `grantableScopes` and the new access fields, `AssistantAccess` with the connection's audit data, the shared write framework (`product-write-ports.ts`, `write-issues.ts`, `photo-link.ts`, `write-issue-texts.ts`, `assistant-write-transaction.ts` with `assistantWriteTransaction`, `recordWrite` and `lockCreate`), server instructions (reconnect for all, read-only paragraph), `assistant-config.ts` with `ASSISTANT_WRITE_LIMIT_PER_MINUTE`, the write transaction values and `ASSISTANT_WRITE_CALL_BUDGET_MS`, `product-writes-texts.ts` (shared write texts).
**Out of scope:** the write tools themselves.
**Acceptance criteria:**
1. A test module with `access: "write"` and the write scope passes `checkToolModules`; with `access: "read"` and a write verb it fails.
2. With a fake write tool, the 21st call in a minute answers the write-limit text with the seconds; a read in that minute answers normally.
3. A read-only connection calling the fake write tool by name gets the permission text and the tool does not run.
4. A call from a connection holding `products:write` passes `assistantAccessOf` with the audit fields.
**Tests:** the T3 titles.
**Depends on:** T1.

### T4. Photos by link

**Scope:** `importLinkImage`, guarded download (`createPublicLinkDownload`, c-ares resolver, dispatcher on every hop), `isPublicAddress`, `ImageRepository.create` with `sourceUrl`, `src/composition/assistant-photo-links.ts` holding the import deadline, upload timeout and slot counts and implementing `PhotoLinkPorts` (process-wide import slots 6 and 3 per store, decode slots 2, all through the existing `createReadSlots`, parallel imports with a shared deadline, ordered outcomes, `image_link_slots_busy`).
**Out of scope:** any tool; the images HTTP API.
**Acceptance criteria:**
1. A local https test server serving a JPEG is imported and its `Image` row has the link as `sourceUrl`.
2. `https://192.168.1.10/a.jpg`, an `http://` link and a redirect to `127.0.0.1` are refused with no connection to the private address.
3. Eight links to a server that answers slowly all end as `timeout` within the import deadline.
4. With 20 links in flight from 4 stores, at most 6 imports and 3 per store hold a slot and at most 2 decode at once; links that get no slot before the deadline end as `timeout`.
**Tests:** the T4 titles.
**Depends on:** T1.

### T5. Photos in **Ver producto**

**Scope:** `readProductInSnapshot` calls a `loadRows` variant whose photo statement is T1's `readPhotoSources` (never selected by the `inTransaction` flag); photo URLs in the product capability; `photo-places.ts`; projection with `{ id, lugar, direccion }` entries, output schema and texts; products module scopes and paragraph.
**Out of scope:** value photos (T13), writes.
**Acceptance criteria:**
1. A product with 3 photos lists «1.ª foto general (principal)», «2.ª foto general», «3.ª foto general» with identifier and address; without photos «Sin fotos».
2. The statement-count test still reads 12 by id and 12 by SKU.
**Tests:** the T5 titles.
**Depends on:** T1 (the scope literal and `readPhotoSources`).

### T6. Products: create for assistants

**Scope:** `createForAssistant`, `precheckCreateForAssistant`, `findRecentTwin` (`infrastructure/recent-products.ts`, served by the `(companyId, createdAt)` index), entry `product-assistant-create.ts` binding `joinActiveTransaction`, with deferred publication.
**Out of scope:** keys, audit, downloads, texts.
**Acceptance criteria:**
1. Called inside an open transaction, it creates «Blusa lino» with 6 variants, an existing category and 3 image ids; rolling the outer transaction back leaves nothing.
2. Talla S, M, L, XL with no XL variant is refused with `UNUSED_OPTION_VALUE` naming XL; an unknown category with `UNKNOWN_CATEGORY` and the store's categories.
**Tests:** the T6 titles.
**Depends on:** T1 (migration in the branch for integration tests); no code dependency.

### T7. Products: edit product for assistants

**Scope:** `editProductForAssistant`, `precheckEditForAssistant`, `readProductForWrite` (photos with storage key, source link and placement through T1's `readPhotoSources`), `planProductPatch`, entry `product-assistant-edit.ts` binding `joinActiveTransaction`; the statement ceiling of [5.4](#54-products-assistant-write-operations-new).
**Out of scope:** value photo lists (T14), downloads, audit.
**Acceptance criteria:**
1. A price patch on a product with an inactive variant changes only the active variants; a stock sold between the lock and the save is not overwritten.
2. `append` with one new image id ends with that image as the 4th general photo; `replace` with [3rd, 1st] removes the 2nd and makes the 3rd the principal.
**Tests:** the T7 titles.
**Depends on:** T1.

### T8. Products: edit variant for assistants

**Scope:** `editVariantForAssistant`, `matchVariantCombination`, entry `product-assistant-variant.ts` binding `joinActiveTransaction`; one variant action per kind of change sent; the statement ceiling of [5.4](#54-products-assistant-write-operations-new).
**Out of scope:** audit, texts.
**Acceptance criteria:**
1. «m / rojo» and «Rojo / M» find the same variant; «M» in Talla and Color without option is `VARIANT_AMBIGUOUS`.
2. Stock 5 (was 2), price and SKU `null` are applied in one transaction and the result carries both variant states.
**Tests:** the T8 titles.
**Depends on:** T1.

### T9. `crear_producto`

**Scope:** `createProductByAssistant` (advisory locks on (connection, key) and (connection, name key), plain key insert after the per-create delete, `orphanedImages` in the rejection log), key repository, `write-diff-create.ts`, tool, texts, worst-case sample, `assistant-create-product-capabilities.ts`.
**Out of scope:** registering the module (T12).
**Acceptance criteria:** product draft acceptance criteria 5, 6, 7, 8, 9 and 10 through a registry built in the test with the tool.
**Tests:** the T9 titles.
**Depends on:** T3, T4, T5, T6.

### T10. `editar_producto` (slice 1)

**Scope:** `editProductByAssistant`, `photo-entries.ts`, `write-diff-product.ts` (with the `precio` audit shape), the description cut in the answer, tool, texts, worst-case sample, `assistant-edit-product-capabilities.ts`.
**Out of scope:** `fotos_de_valores`, value photo moves (T14).
**Acceptance criteria:** product draft acceptance criteria 11, 12, 14, 17 (product price) and 18 (product and photo identifier).
**Tests:** the T10 titles.
**Depends on:** T3, T4, T5, T7.

### T11. `editar_variante`

**Scope:** `editVariantByAssistant`, `write-diff-variant.ts`, tool, texts, worst-case sample, `assistant-edit-variant-capabilities.ts`.
**Out of scope:** photos.
**Acceptance criteria:** product draft acceptance criteria 15, 16, 17 (variant price) and 18 (SKU).
**Tests:** the T11 titles.
**Depends on:** T3, T8.

### T12. Register the write tools and E2E

**Scope:** `product-writes-module.ts` with the write paragraph of the product draft; the entry in `assistant-tools.ts`; `mcp:validate` green; the call budget test (`src/composition/assistant-call-budget.test.ts`, importing T3's and T4's constants); E2E.
**Out of scope:** slice 2; promoting the drafts into `docs/` (the ship step does it once, from the final drafts).
**Acceptance criteria:** product draft acceptance criteria 1, 2, 3, 4 (without value photos), 21, 22, 23, 24 and 25 end to end.
**Tests:** the T12 titles.
**Depends on:** T2, T9, T10, T11.

### T13. Value photos in **Ver producto** (slice 2, read)

**Scope:** value placements in `readPhotoSources` (the one statement), the snapshot read and `readProductForWrite`; `photo-places.ts` value labels; the «valor sin variantes activas» note; the 40-photo cap with `fotos_sin_listar` and its sentence; the 30-variant value-photo sample (4 values × 8 photos, one principal per value, the note on one value; over 24 KB it loses variants, never label length).
**Out of scope:** any write.
**Acceptance criteria:** product draft acceptance criterion 4 with a photo on «Rojo» made from the form; statement count unchanged; a product with 8 general and 40 value photos lists 40 and says «Hay 8 fotos más de valores que no se listan.».
**Tests:** the T13 titles.
**Depends on:** fotos-por-variante merged to `main`; T12 merged into the integration branch. Ships with T14 in whichever pull request merges second.

### T14. `fotos_de_valores` and value photo moves (slice 2, write)

**Scope:** `planProductPatch` value lists, `fotos` moving value photos back, the input `fotos_de_valores`, value checks and texts, `value_photos` audit.
**Out of scope:** the form.
**Acceptance criteria:** product draft acceptance criteria 13, 19 and 20.
**Tests:** the T14 titles.
**Depends on:** T13 (value placements in `readProductForWrite` and the labels), and therefore fotos-por-variante in `main`. Ships in the same pull request as T13.

### Final verification

The manual checks of [14](#14-tests) on a deployed build, with results in the pull request description.

## 17. Open items and questions

No open questions. Deferred with real risk, for the founder to ask for their Todoist tasks if wanted: a history screen of assistant changes and undo of an assistant write (product draft); a cleanup of images stored by refused calls, if `orphanedImages` shows retry loops.

### Questions decided by the review gate

```
1. When a client forces the authorization screen while its connection is active and the owner allows with the switch in the other state, what happens to the connection's permission?
   Decided: (1) The permission becomes what the switch says (only the scopes change; name, dates and «Último uso» stay).
   Decided by: architecture gate, both reviewers (design and performance), in round 1; confirmed in rounds 2 and 3.
   Reason: «Permitir acceso» grants exactly what the title and summary line say at that moment; option 2 leaves write permission after a screen that said «Solo podrá ver», the unsafe direction. `resolveAssistantAccess` reads the row on every call, so the change applies on the next call.
   Discarded: (2) The connection stays as it was.
   Consequence: the screen always opens with the switch off, so a client that forces the screen on a connection that can change products drops that permission unless the owner turns the switch on again. «Never changes in place» refers to the «Asistentes de IA» row, not to this screen.

2. Where is the link a photo came from kept?
   Decided: (1) On the image record (`Image.sourceUrl`), written once at import; a link refers to a photo only while that image is a photo of the product.
   Decided by: architecture gate, both reviewers (design and performance), in round 1; confirmed in rounds 2 and 3.
   Reason: survives form saves and moves between general and value photos, one column, no change in the forms' save path; the lookup is in memory over the product's photos, so `sourceUrl` gets no index.
   Discarded: (2) On the photo rows.
   Consequence: the link stays on the image record after the photo leaves the product (unused, never logged or shown; the audit already keeps every source link).
```

Decided unless objected:

- The permission is the optional scope `products:write` on the connection; photos are the new required scope `product_photos:read`; tokens always carry every grantable scope and the connection row narrows them.
- Write annotations: `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: false`, `openWorldHint: true`, the same for the three tools.
- A direct write call from a read-only connection is answered by `/mcp` with the permission text; other unknown tools keep the SDK's answer.
- The write limit is a second in-memory limiter (20/min/store) checked after the 60/min one; a call refused by the 60 does not count toward the 20.
- Edit answers cut a changed description to 1,000 characters before and after, with «… (la descripción continúa en Yoyos)»; combinations are shown in full. Photo addresses are `direccion: string | null` in every output.
- Refused calls log how many images they stored without writing (`orphanedImages`); no cleanup job.
- Link imports are bounded per process: 6 at once, 3 per store, 2 decodes at once (at most about 60 MB of downloaded bytes held); a link that gets no slot before its deadline is refused as «tardó demasiado en descargarse»; each valid link is stored at once, so a refused call can leave stored images without a product, like an abandoned form upload.
- One transaction per write owned by the assistants use case, with the product use cases joined inside without their own catch; a failure is logged once as `assistant_product_write_failed`; `product_photos_added` deferred to after the outer commit.
- Time budget: link imports 19 s (precheck inside), each upload 5 s, write transaction 1 s wait + 4 s, answer read 1 s + 5 s, pinned ≤ 30 s by a T12 unit test; «Último uso» and the post-commit storefront read stay outside the sum, each with its existing bound (initial values, adjustable; the upload value and an 8 × 5 MB call are measured on the production host). An upload cut by a bound answers storage unavailable, never a link timeout.
- Statements under the product row lock are pinned (edit product ≤ 36, edit variant ≤ 40, measured by the T7 and T8 tests against the unchanged form use cases); the form's use cases are not changed to save the repeated loads.
- After a committed write whose answer cannot be built, the agent receives «El cambio se guardó, pero no se pudo armar la respuesta. Lee el producto con Ver producto antes de repetirlo.» (new tool text, Spanish only, not in the product draft).
- `AssistantWriteAudit` has no foreign key to connection, product or user and cascades only with the company; `AssistantCreateKey` stores an input fingerprint (sha256 of the canonical parsed input without `clave`), an exception to guide rule 6.4 required by founder decision 7.
- Expired keys are ignored on read and deleted per connection on each create, before a plain insert; no scheduled job.
- The keyless twin and key checks serialize only true retries of one connection, with transaction-scoped advisory locks on (connection, key) and (connection, name key); creates of different products from one connection run in parallel; the locks never block «Último uso», disconnecting or re-authorizing; a concurrent create from the form or another connection is not caught.
- The `Image.sourceUrl` check is added `NOT VALID` and validated after the migration's `COMMIT`, in a second transaction of the same file; `Product` gains a `(companyId, createdAt)` index for the twin lookup.
- SSRF rules: https, port 443, no userinfo, every resolved address public (reserved IPv4 and IPv6 ranges, mapped and NAT64 checked as IPv4), checked address used for the socket, at most 3 redirects each re-checked, 10 MB streamed, content sniffed; the server's `Content-Type` is ignored; no environment flag can turn the guards off.
- Photo links and their hosts are never logged.
- **Ver producto** lists at most 40 photos (every general photo first, then value photos in gallery order) and counts the rest; for a product with more than 40 photos this departs from product acceptance criterion 4 («every photo»). Write answers and **Ver producto** past their budgeted samples are sent complete, never truncated.
- Value photos are listed and movable only from T13 and T14, in the final wave after fotos-por-variante is in `main`; until then a value photo identifier is refused as not of the product and nothing is lost, but a link whose photo was moved to a value from the form downloads again and the picture is duplicated. T13 and T14 ship together in whichever pull request merges second.
- `editar_producto` `precio` uses the form's save path with every active variant's sale price changed; stock and volume prices are never sent by the patch; its audit keeps each changed variant's previous price and the one new price.
- Products gains two issue reasons only for this path: `UNKNOWN_CATEGORY` and `UNUSED_OPTION_VALUE`.
- Each products assistant operation has its own entry file next to `product-editing.ts`, so the parallel tasks never edit `features/products/composition.ts`.
- The permanent documents are rewritten by the ship step from the final drafts, not by an implementation task.
