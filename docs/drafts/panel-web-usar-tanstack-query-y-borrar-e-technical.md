# Panel web requests with TanStack Query: technical design

**Status:** draft with open questions (section 17). Based on [the product definition](panel-web-usar-tanstack-query-y-borrar-e.md). Base: `panel-web-usar-tanstack-query-y-borrar-e` at `2aa17cee6`, with the in-store sale and discounts already in `main`.

Paths are relative to `apps/core` unless they start with `docs/`, `shared/` or `.agents/`.

## 1. Technical goal

Every request a panel screen makes with `fetch` runs inside a TanStack Query query or mutation. The library owns loading, error, cancellation, late answers and cache; the screen owns what it says and which id it sends. The access refusals are read in one place. `app/lib/private-fetch.ts` is deleted, a lint rule keeps new code in the same form, and the seller notices nothing.

```text
page opens ──▶ React Router loader ──▶ first data (unchanged)
later      ──▶ useQuery / useMutation ──▶ requestJson ──▶ /api/* and JSON routes
                      │ error
                      └──▶ QueryCache / MutationCache onError ──▶ deactivated screen | reload with the role notice
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Library | `@tanstack/react-query` `5.108.9` (latest on 2026-12-23, accepts React 19). No devtools, persister or ESLint plugin: nothing here needs them |
| Scope | The pages inside `private-layout.tsx`. The public store, the buyer checkout and payment page, and the account pages outside the layout (`login`, `invitations`, `access-deactivated`) keep what they have |
| What stays in React Router | Loaders, actions, `<Form>`, `useSubmit`, `useRevalidator` and `useFetcher` against the loader or action of a page. They are not `fetch` calls: the router owns their state and their answer is not JSON a client can read (question 2) |
| Shared code | One file with `requestJson`, `requestFile` and `RequestError`. No hook of ours around `useQuery` or `useMutation`, no key factory, no generic client per feature |
| Retries | `retry: false` for queries and mutations. Today no read or save is retried by a library. The exceptions are written where they happen (section 5.4) |
| Without connection | `networkMode: "always"` for queries and mutations. The default (`online`) keeps a mutation paused and sends it by itself on reconnecting, which would send a charge the seller already gave up on |
| Freshness | `staleTime: 0` and `gcTime: 0` in the browser: leaving a screen drops its data, so an old price, stock or cash amount is never shown while a new read runs. On the server `gcTime` is `Infinity`, as the library asks, so no timer keeps a request alive |
| Background reads | `refetchOnWindowFocus: false`; `networkMode: "always"` already leaves `refetchOnReconnect` off. Only the payment methods of the in-store sale and an unresolved sale document opt in, as today |
| Isolation | The client is created in React state inside the private layout, one per server render and one per account in the browser. No module-level client exists |
| Session expired on a data request | `401` in JSON from `private-access.ts`, chosen by the `Accept: application/json` header that `requestJson` sends. Pages, forms and router requests do not send it and keep redirecting |
| Deactivated account on a data request | `403 ACCESS_DEACTIVATED` in JSON, from the same place (question 1) |
| Refusal texts | Same texts in the same places as today (question 4) |
| Time limit | 15 s by default in `requestJson` and `requestFile`; the requests with another limit today keep it |
| Delivery | One branch, one PR, five tasks in sequence (section 16) |

### Who owns each request

After the change there are two owners and one rule to choose between them: **data of a page (its loader and its action) is React Router; a JSON or file route is TanStack Query.** No `fetch` remains in the panel outside `requestJson` and `requestFile`.

## 3. Verified current state

### 3.1 Shared pieces

| Piece | Location | State |
| --- | --- | --- |
| `privateFetch`, `accessRefusalOf`, `accessRefusalKeys`, `deniedParam` | `app/lib/private-fetch.ts` | Leaves the page on `ACCESS_DEACTIVATED`, reloads with `?denied=role` on `PERMISSION_DENIED`, and reads an expired session from a followed redirect that ends in `/login`. 31 files import the module, tests aside |
| Guard of private pages and JSON routes | `app/private-access.ts` | Redirects for no session, deactivated, unverified, without company and wrong locale. The layout and 11 routes outside it export it |
| Refusal of a data route | `resourceRefusal` in `app/page-access.ts` | `403` with `PERMISSION_DENIED` or `FEATURE_OFF`. Used by the cash register, in-store sale and ticket routes |
| `/api/*` | `src/shared/infrastructure/api-auth-middleware.ts` | Already answers `401 UNAUTHENTICATED` and `403 ACCESS_DEACTIVATED` in JSON |
| Notice of a refused role | `app/routes/private-layout.tsx` | Reads `deniedParam`, says it once and cleans the address. Stays |
| Lost answer of a router action | `app/routes/lost-response.ts` | Used by client actions. Stays |
| Query library | — | Not installed in any app |

### 3.2 Inventory of panel requests

«Fresh» means `cache: "no-store"` and no stored copy. No read is retried by itself unless the row says so. «Unknown» is what happens when a save has no usable answer. All the keys below start with the feature name.

**Settings, team and account**

| Request | Today | Becomes |
| --- | --- | --- |
| Payment methods list, `GET /api/company/payment-methods?include=card` (`payment-methods-client.ts`, `payment-methods-screen.tsx`) | Fresh, 15 s, **Reintentar**; a failed re-read keeps the list | `useQuery(["payment-methods"])`; `data` survives a failed `refetch` |
| Create, edit, visibility, order and delete a method | 15 s. One id per opened dialog on create. Unknown (`502`, `504`, network, unreadable) is said as in doubt and the list is read; order and visibility are optimistic and go back on failure, one at a time | `useMutation` each. The optimistic list is `setQueryData` with rollback in `onError`; `invalidateQueries(["payment-methods"])` where the list is read today. The id stays in the dialog |
| QR check and QR image upload | 15 s, no automatic retry | `useMutation` |
| Team list, `GET /api/team` (`team-client.ts`, `team-screen.tsx`) | Fresh, 15 s, **Reintentar**; after a change that was made or may have been, a list that cannot be read becomes the error state | `useQuery(["team"])`; the same condition reads `refetch().isError` |
| Invite, resend, cancel, role, access | 15 s, one change per row, unknown says in doubt and the list is read | `useMutation`; the set of busy rows stays, because it blocks each row until its list is read |
| Label sender, `PUT /api/company/dispatch-sender` (`dispatch-sender-client.ts`, `dispatch-sender-card.tsx`) | No limit. Saves on blur or pause, one at a time; the last text ends saved; failure offers **Reintentar** | `useMutation` with `scope: { id: "dispatch-sender" }`, so saves queue instead of overlapping |
| Store link: availability, save, re-read (`catalog-link-client.ts`, `use-catalog-link.ts`) | 15 s. Pause of 400 ms, only the last value counts. Save is idempotent; unknown reads the settings before saying anything | `useQuery(["catalog-link", "availability", paused])`; save as `useMutation`; the re-read as `fetchQuery` |
| Sample cards of the preview (`catalog-cards-client.ts`) | Once per visit; any failure shows samples; not repeated after a save | `useQuery` with `staleTime: Infinity`; `data ?? samples` once it failed |
| Logo upload (`logo-upload.ts`) | No limit, no automatic retry; checks type and size first | `useMutation`, limit 120 s, the one of product photos |
| Agencies of a courier (`delivery-settings/infrastructure/agency-catalog-api.ts`, `agency-picker.tsx`) | Fresh, 15 s, **Reintentar** | `useQuery(["agency-catalog", courierId])` inside the component. The extra checks on the answer (courier, enabled, known district) move to its schema |

**Products, customers and dispatch**

| Request | Today | Becomes |
| --- | --- | --- |
| Variant search of stock (`stock-client.ts`, `stock-variant-combobox.tsx`) | Fresh, no limit, 300 ms, the last text wins, previous results stay | `useQuery(["stock", "variants", text])` with `keepPreviousData` |
| Stock adjustment, `POST /api/stock/adjustments` (`stock-adjustment-form.tsx`) | 15 s; one id per form; unknown locks the form and **Reintentar** sends the same body and id; `409 ADJUSTMENT_ALREADY_RECORDED` counts as saved; a late answer is ignored | `useMutation`; the limit of the request replaces the timer, the attempt counter and the controller. The id and the locked body stay |
| Product and variant photos (`shared/images/presentation/client.ts`, `product-photos-field.tsx`) | 120 s, two at a time, **Cancelar subida**, manual retry | `useMutation` with `{ file, signal }`. The queue and one `AbortController` per photo stay: cancelling an upload is an action of the seller and a mutation has no signal of its own |
| Customer search, `POST /api/customers/search` (`use-customer-search.ts`) | Fresh, no limit, 3 characters, 250 ms, the last text wins, previous results stay | `useQuery(["customers", "search", text])` with `keepPreviousData`. A `POST` that only reads is a query |
| Conflicts of a new customer, `POST /api/customers/conflicts` (`customer-form.tsx`) | Fresh; editing cancels it; without an answer the sale goes on | `fetchQuery(["customers", "conflicts", …])`; editing calls `cancelQueries` |
| Customer that matched a conflict (`saved-customer-card.tsx`) | One search by the value that matched | `fetchQuery` with the search options |
| Dispatch labels, `POST /api/dispatch-labels` (`dispatch-labels-client.ts`) | 30 s; only reads; changing the size cancels; **Reintentar** | `useQuery(["dispatch-labels", orderIds, size])`. The object URL stays in an effect that revokes it |
| Courier file, `POST /api/courier-upload-files` (`courier-upload-files-client.ts`) | 30 s; only reads; closing cancels; error by code | `useQuery` with `enabled: false` and `refetch()` on **Descargar**; unmounting cancels through `signal` |
| Count of the order filters, `orders/count` (`order-list.tsx`) | `useFetcher` against a JSON route; the last filters win | `useQuery(["orders", "count", query], enabled: open)` |

**Orders**

| Request | Today | Becomes |
| --- | --- | --- |
| Payment methods of a sale (`use-payment-methods.ts`) | Fresh, 15 s, read when the screen mounts, **Reintentar** | `usePaymentMethods` keeps its name and result and is a `useQuery(["payment-methods"])` of a few lines |
| Product picker, `GET /api/orders/catalog` (`use-catalog-search.ts`) | No limit; 250 ms; the last text wins; previous results stay; only the empty text is kept, per stock filter, until the catalog epoch changes; nothing is asked while closed | `useQuery(["orders", "catalog", epoch, text, inStock], enabled: open)` with `keepPreviousData`. The empty text has `staleTime` and `gcTime` `Infinity`; the hook removes `["orders", "catalog"]` when the page unmounts, so the next page never starts from old stock |
| Prices of kept lines (`variant-prices-client.ts`, `use-kept-pricing.ts`, `order-review-dialog.tsx`) | Fresh; each variant once per editing session; a failure keeps the stored prices | `fetchQuery(["orders", "variant-prices", ids])` from the same effects. The set of variants already asked stays: it is the rule «once per session», not a cache |
| Read payments that may match (`wallet-match-client.ts`, `wallet-candidates.tsx`) | Fresh, 15 s, **Reintentar** | `useQuery(["orders", id, "wallet-candidates", paymentId])` |
| **Es este pago**, `POST …/wallet-match` | 15 s; a second press does nothing; core never records two; unknown blocks the row and reloads the order | `useMutation`; `isPending` plus the synchronous guard of the press. The order reloads through the loader, as today |
| Sale without an answer (`order-existence.ts`, `order-new.tsx`) | One read by the sale's id: exists, missing, or cannot tell | `fetchQuery` in the same effect: `404` is missing, any other error cannot tell |
| Edit without an answer (`order-detail.tsx`), customer edit without an answer (`saved-customer-card.tsx`) | One read of the order (and its customer) compared with what was sent | `fetchQuery` in the same effects |
| Cancellation (`cancellation-client.ts`, `order-detail.tsx`) | The client action sends it and, in the same function, reads the order to confirm or to verify | The client action only sends and returns the answer or the lost cause; the component reads with `fetchQuery` and passes the result to `verifyCancellation`, which becomes a pure function. **Comprobar** repeats only that read |
| Customer of the order (`order-customer-client.ts`) | After saving; the loader's value stays until the read arrives | `useQuery(["orders", id, "customer"])` with the loader's value as `initialData` and `refetchOnMount: false`; `refetch()` after saving |
| Review of a WhatsApp order: read, confirm, undo (`order-review-client.ts`, `order-review-dialog.tsx`, `order-review-session.tsx`) | 15 s. Review and order read in parallel. Confirm and undo with no answer repeat at 1.5 s and 3 s with the same id, then say it failed | Read as `useQuery(["orders", id, "review"])` with the loader's data as `initialData` and a read on mount, which is today's behavior; confirm and undo as `useMutation` with `untilAnswered` inside `mutationFn` (question 3) |
| Trace of the link action | Best effort, repeated once with the same id | `useMutation`, repeated once with the same id (question 3) |

**Sale documents, cash register and in-store sale**

| Request | Today | Becomes |
| --- | --- | --- |
| Document card (`sale-document-client.ts`, `order-sale-document-actions.tsx`) | The loader gives the first one; read every 10 s while it waits for the tax authority and the tab is visible, and on returning to the tab; an answer older than the one shown is dropped | `useQuery(["orders", id, "sale-documents"])` with the loader's card as `initialData`, `refetchOnMount: false`, `refetchInterval` and `refetchOnWindowFocus` active only while unresolved and no check is running. A new loader card or a mutation's answer goes in with `cancelQueries` and then `setQueryData`, so a late read never puts an older state back |
| Preview of a document or note | 40 s, fresh, **Reintentar** | `useQuery`, mounted with the dialog |
| Issue a document or note | 40 s; one id per dialog; without an answer it reads the card before offering anything; the same id answers the stored document | `useMutation`; the id stays in the dialog and the read is `refetch()` of the card |
| Check with the tax authority | 40 s; failure is said | `useMutation` |
| Download a PDF or XML | 40 s; no side effect on failure | `useMutation` with `requestFile` |
| Ticket to print (`print-ticket.ts`) | 15 s, fresh; a failure is said. On touch devices it opens in a tab | `useMutation` with `requestFile`, `Accept: application/pdf, application/json`. The tab is a page navigation and keeps redirecting to sign in |
| Register state, `GET /cash-register/data` (`cash-register-client.ts`, `cash-register-screen.tsx`) | Fresh, 15 s; a failed first read is never «closed»; a failed later read keeps the screen and says it is old | `useQuery(["cash-register"])`; `verify` is `refetch()`, `null` when `isError` |
| Closed shift after an unanswered closing | Fresh, 15 s; `404` means still open or unknown | `fetchQuery(["cash-register", "shift", shiftId])` |
| Open, record expense, void expense, close | 15 s. The ids of the shift and of the expense live until they are known to be stored; a closed shift's id is dropped. Without an answer the register is read before anything is offered. Expected cash that changed is said | `useMutation` each; ids, states and texts unchanged. After any of them `refetch()` of the register, as today |
| Charge, `POST /in-store-sale/charge` (`in-store-sale-client.ts`, `in-store-sale-screen.tsx`) | 15 s; ids of sale, payments and document per attempt; never repeated; `5xx`, network or an unreadable body is «we do not know» | `useMutation`. `chargeReducer`, the ids and the texts do not change |
| Verification of a charge | Reads at once and every 2 s until 10 s after sending; `404` until the end is «not recorded», a refusal stops it | `fetchQuery(["in-store-sale", "sale", orderId])` with `retryDelay: 2_000` and `retry` true while the time lasts and the error is not a refusal. The last error decides. It replaces the loop of `verifySale` |
| Search and code lookup | Fresh, 15 s. Search: 250 ms, the last text wins. Codes: one at a time, in the order scanned | Search as `useQuery` with the typed text; the code as `fetchQuery` inside the same scan queue |
| Payment methods of the sale | Read on mount and on returning; a failed re-read keeps the list | `usePaymentMethods({ refetchOnWindowFocus: true })`, supplied by the route |
| Register state of the sale | `useFetcher` against the page loader, with a promise bridge and a client loader that turns failures into data | `useQuery` of the register with `enabled: false`; `refetch()` where it is read today. It uses `/cash-register/data`, which has the same permission and feature. The loader's state stays the first data |
| Voucher after the charge (`issue-voucher.ts`) | Preview and issue, each repeated once without an answer, with the document id created before charging | The two mutations of sale documents supplied to `issueVoucher` (question 3) |

**Requests that do not change**

| Request | Why |
| --- | --- |
| Saves sent to a page action: order edit, payments (record, approve, reject, void), cancel, ship and deliver, products, categories, discounts, invoicing settings, delivery settings, store appearance, assistants, publications, customers | React Router actions. Their lost answers keep `lostResponse` |
| Reads of a page loader through `useFetcher`: product search and pending check of discounts, category list of the product form, invoicing profile after a doubtful save, people and voucher options of the in-store sale | Question 2 |
| Session operations of `authClient`, and the socket that links WhatsApp | Not requests of a screen for data: the first is the authentication client, the second a socket |

### 3.3 Requests that stay out

| Place | Requests | How it stays out |
| --- | --- | --- |
| Public store | `app/components/catalog-cart.tsx`; `app/storefront/use-catalog-search.ts` only navigates | Outside the private layout: no provider, no import of the library, so its bundle does not grow |
| Buyer checkout and payment | `src/features/orders/presentation/buyer-payment-content.tsx`, `app/routes/checkout.tsx` | Same |
| Account pages | `joinCompany` for `app/routes/invitations.tsx`, `/api/me` in `app/routes/access-deactivated.tsx` | Same. They have no company or panel session yet. `joinCompany` moves out of `team-client.ts` to the invitations route and keeps its behavior |

The four files that call `fetch` are named in the exception list of the lint rule.

## 4. Gaps this design closes

1. A data route outside `/api` answers an expired session or a deactivated account with a redirect that `fetch` follows to an HTML page with status `200`.
2. The client reads a refusal in two places, and four screens of the cash register and the in-store sale each choose its text.
3. Four searches repeat the pause, the controller and the discard of late answers; five clients repeat the time limit and the «not sent / in doubt» reading.
4. The state of `useQuery` is rebuilt by hand in every list with loading, error and retry.
5. Nothing stops a new screen from calling `fetch`.

## 5. Use cases

No business use case is created or modified. Core's operations, their permissions and their transactions stay as they are. What follows is the browser side.

### 5.1 `app/lib/request.ts`, the shared function

```ts
/** The server's refusal, or status 0 when the browser knew it had no connection and nothing was sent. */
export class RequestError extends Error {
  constructor(readonly status: number, readonly body: unknown) { super(`Request failed (${status})`); }
}
type RequestOptions = RequestInit & Readonly<{ timeoutMs?: number }>;
export async function requestJson<T>(url: string, schema: z.ZodType<T>, options?: RequestOptions): Promise<T>;
export async function requestFile(url: string, options?: RequestOptions): Promise<Readonly<{ blob: Blob; headers: Headers }>>;
/** Method, JSON header and body of a save. */
export const jsonBody = (method: "POST" | "PUT", body: unknown): RequestInit;
```

- Both send `Accept: application/json` (a caller may add a type) and `cache: "no-store"`, join the caller's `signal` with the time limit, and throw `RequestError` with the parsed body when the answer is not correct.
- `204` is read as `null`. A body that does not match the schema throws the Zod error.
- It knows nothing about permissions, sessions or navigation.

An error that is not a `RequestError` (network, time limit, unreadable body) left the browser and has no usable answer. Each save reads errors with its own rule, the one it has today:

| Save | Nothing was saved | Unknown, so it is verified |
| --- | --- | --- |
| Charge | Status `0`, a refusal of access, a typed refusal below `500` | Any other, all `5xx` included |
| Cash register | Status `0`, a refusal of access, a typed error; `PERSISTENCE_UNAVAILABLE`, `INVALID_STORED_DATA` and `INVALID_REQUEST` | Any other |
| Sale document and note | A typed error of core | No answer, `UNAVAILABLE`, `UNREADABLE`. Status `0` stays here: today offline is not told apart |
| **Es este pago** | Status `0`, a `TypeError` of the network, a typed refusal | Time limit, `5xx`, unreadable body |
| Stock adjustment | Status `0`, or a network failure while offline; a typed stock error | A body without a stock error, network, time limit |
| Payment methods, team | Status `0`, a typed error, any other status | `502`, `504`, network, time limit, unreadable success |
| Store link | Status `0`, a typed error | `5xx`, network, time limit, unreadable body |
| Order review | A typed refusal; `404`; any other status is «not available» | Network, time limit, unreadable success, status `0` |

### 5.2 `app/lib/query-client.ts`, the global configuration

```ts
export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({ onError: leaveWhenRefused }),
    mutationCache: new MutationCache({ onError: leaveWhenRefused }),
    defaultOptions: {
      queries: { retry: false, networkMode: "always", refetchOnWindowFocus: false, gcTime: typeof window === "undefined" ? Infinity : 0 },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}
```

### 5.3 `app/lib/access-refusal.ts`, what a refusal means

| Export | Behavior |
| --- | --- |
| `deniedParam` | Moves here; `page-access.ts` and `private-layout.tsx` import it. The file imports no server code and not the library |
| `refusalOf(error)` | `signed_out` for `401`; for `403` with the API error body, `forbidden` for `PERMISSION_DENIED` and `ACCESS_DEACTIVATED`, `feature_off` for `FEATURE_OFF`; `null` for anything else |
| `accessRefusalKeys` | The text of each one, unchanged |
| `leaveWhenRefused(error)` | `ACCESS_DEACTIVATED` goes to `/access-deactivated` in the page's language; `PERMISSION_DENIED` loads the page again with `?denied=role`. Nothing else navigates |

An expired session or a feature that was switched off never leaves the screen: the person keeps the sale or the form and reads why. The register, its dialogs and the in-store sale say it with `accessRefusalKeys[refusalOf(error)]`; the other screens show their usual failure, as today.

A component must never report a refusal of access as «we do not know if it was saved»: the refusal comes before anything is stored.

### 5.4 Repeats and verifications

- A query or a mutation is never repeated by the library, except the two reads whose repetition is their rule: the verification of a charge and the interval of an unresolved document.
- Verifying is always a read, and it must start after the save ended. `refetch()` cancels a read in flight when the query has data; a one-off verification uses `fetchQuery` with a key no other query has. `fetchQuery` joins a read already in flight with the same key, which could have started before the save.
- The repeat of the verification waits while the tab is hidden and continues on returning. The dialog stays in «verifying», and the read that follows is more recent, so its verdict is at least as good.

### 5.5 Guard of data requests, `app/private-access.ts`

```text
no session   → Accept has application/json ? 401 { code: "UNAUTHENTICATED", error }     : redirect to /login
deactivated  → Accept has application/json ? 403 { code: "ACCESS_DEACTIVATED", error }  : redirect to /access-deactivated
```

Both bodies are the `apiErrorResponseSchema` that `/api` already uses, with `Cache-Control: no-store`. The other redirects do not change. A browser navigation, a form and the router's own data requests do not send that `Accept`, so the ticket opened in a tab still goes to sign in. The header, instead of a second middleware per route, covers `orders/count`, which lives inside the layout, and any data route added later.

## 6. Domain and typing

No domain type changes. New browser types: `RequestError`, because the status and the body are needed after the throw and no existing error has them; `AccessRefusal` moves with `refusalOf`.

Deleted: the `ClientResult`, `Unanswered`, `Sent`, `LinkAnswer`, `SendOutcome`, `CandidatesRead`, `Loaded` and similar unions that only repeated the state of a request. A union that says something of the business stays (`ChargeState`, `Verification`, `VoucherOutcome`, `CustomerSearchView`), built from the query or the error.

Requests are declared in place, or as a plain options object when two screens use the same one:

```ts
const register = useQuery({
  queryKey: ["cash-register"],
  queryFn: ({ signal }) => requestJson(dataPath(), registerStateSchema, { signal }),
});
```

## 9. Events and cross-feature integration

No event changes. Screens share data only through what the route supplies:

| Need | Who supplies it |
| --- | --- |
| Payment methods and register state of the in-store sale | `app/routes/in-store-sale.tsx`, which already connects both features |
| Preview and issue of the voucher | `invoicing/client-composition.ts`, as today |
| Customer search in an order | `customers/picker-composition.ts`, as today |

`app/lib` is importable from a feature's presentation, as `private-fetch.ts` is now, so no dependency rule changes. The agency request leaves `delivery-settings/infrastructure`, which removes one entry of `.dependency-cruiser-known-violations.json`.

What depends on a save is refreshed as today. Data the loader owns (order, lists, product) through `revalidate()`; data a query owns through `refetch`, `invalidateQueries` or `setQueryData`. A screen with unsaved work never calls `revalidate()` after a lost answer: a loader that fails replaces the screen with the error page.

## 11. Transactions and concurrency

Core does not change. In the browser:

1. A press while a save is in flight does nothing: `isPending` disables the button, and the money actions keep their synchronous guard because the state arrives one render later.
2. Ids against duplicates live where they live today (component state, `chargeReducer`), never in the mutation, and are renewed under the same conditions.
3. Changing the text changes the key: the old request is cancelled by its `signal` and its answer cannot reach the screen.
4. The client is created by the private layout, keyed by company and user. Signing out calls `clear()` and leaves the layout; another account mounts another client. The loader of the layout adds that key to its answer.

## 12. Code organization

| File | Change |
| --- | --- |
| `app/lib/request.ts`, `app/lib/access-refusal.ts`, `app/lib/query-client.ts` | Created |
| `app/lib/private-fetch.ts` and its test | Deleted in T5 |
| `app/private-access.ts`, `app/page-access.ts`, `app/routes/private-layout.tsx` | JSON refusals; import of `deniedParam`; provider keyed by account |
| `tests/render-with-queries.tsx` | Created: renders with a new client, for component tests |
| `eslint.config.*` | The rule of section 12.1 |
| `docs/access.md`, `docs/frontend-development.md`, `.agents/skills/implementation/SKILL.md` | The new form (T5) |
| Clients and screens | Listed in each task |

Deleted in whole because nothing is left of them: `catalog-link-client.ts`, `dispatch-sender-client.ts`, `catalog-cards-client.ts`, `logo-upload.ts` (its limits stay with the screen), `agency-catalog-api.ts`, `payment-methods-client.ts`, `team-client.ts`, `customer-client.ts`, `dispatch-labels-client.ts`, `order-customer-client.ts`, `order-existence.ts`, `variant-prices-client.ts`, `wallet-match-client.ts` and `cash-register-client.ts`. When two components use one request, its options object stays in a small file of the feature.

### 12.1 The automatic rule

ESLint, for `app/**`, `src/features/**/presentation/**` and `src/shared/**/presentation/**`, tests aside:

| Rule | Effect |
| --- | --- |
| `no-restricted-globals` and `no-restricted-properties` | Refuse `fetch`, `window.fetch`, `globalThis.fetch`, `XMLHttpRequest`, `EventSource` and `navigator.sendBeacon` |
| `no-restricted-syntax`: `CallExpression[callee.name=/^request(Json\|File)$/]:not(Property[key.name=/^(queryFn\|mutationFn)$/] *)` | Refuses `requestJson` or `requestFile` outside a `queryFn` or a `mutationFn` |

Exceptions by file name, each with its reason in a comment: `app/lib/request.ts`, the two public store and buyer files and the two account pages of section 3.3. The selector was tried on ESLint 9 with one good and one bad case of each kind. It lands in T5, when the last caller has moved.

## 13. Observability

No event is added. `access_refused` keeps being logged by the guards. The browser logs nothing: neither keys nor errors go to the console.

## 14. Tests

Component tests keep their titles and what they observe; they answer through a stubbed `fetch` inside `renderWithQueries` instead of a fake client. A test that only checked a deleted client is replaced by the behavior in its screen.

**Unit, `app/lib`**

- `test("returns the parsed body and rejects one that does not match the schema")`
- `test("throws the status and the body of an answer that is not correct")`
- `test("sends nothing and says so when the browser knows it is offline")`
- `test("stops waiting at the time limit and when the caller cancels")`
- `test("a deactivated person leaves for their screen from a query and from a mutation")`
- `test("a refused role loads the page again with its notice")`
- `test("an expired session and a feature that is off stay on the screen")`
- `test("a failed save is not sent again, by itself or on reconnecting")`
- `test("a failed read is not repeated by itself")`

**Unit, screens**

- `test("signing out empties the cache and another account starts with an empty one")`
- `test("typing fast in the product picker leaves the results of the last text")`
- `test("typing fast leaves the results of the last text in the customer, stock and in-store searches")`
- `test("opening the picker again after a save asks for the stock again")`
- `test("opening another order never shows the stock the previous one loaded")`
- `test("a charge without an answer is sent once and verified with its id")`
- `test("a charge that is missing until the time ends is not recorded and can be charged with the same ids")`
- `test("a charge refused by the session keeps the sale and says why")`
- `test("pressing Cobrar twice sends one charge")`
- `test("an expense without an answer reads the register before it is offered again, with the same id")`
- `test("a closing without an answer reads the shift before anything else is offered")`
- `test("opening with the id of a closed shift drops the id")`
- `test("coming back to Caja never shows the cash of the previous visit")`
- `test("a sale document read that started before issuing never replaces the issued one")`
- `test("an unresolved sale document is read again only while the tab is visible")`
- `test("opening an order does not read its sale document again")`
- `test("a cancellation without an answer is verified by reading the order")`
- `test("an adjustment without an answer is sent again with the same id and body")`
- `test("the sender's last text ends saved when it is typed during a save")`

**Integration, core**

- `test("a data request without a session answers 401 in JSON")`
- `test("a data request of a deactivated person answers 403 ACCESS_DEACTIVATED in JSON")`
- `test("a page, a form and the router's data request without a session still redirect to sign in")`

**E2E.** No new journey. The existing ones of orders, order review, payment methods, stock adjustments, customers, electronic invoicing, in-store sale, dispatch labels, courier files and team must pass without changes to what they observe.

**Pending manual checks:** the list at the end of section 16.

## 15. Limits and checks during implementation

- **Not changed:** the four sale document routes and the preview cards guard permissions with the page guards (`requirePagePermission`, `requireActionPermission`), not with `resourceRefusal`. Both roles may issue documents and the cards fall back to samples, so nobody sees a difference today. A future role without that permission would get a generic failure instead of the notice. It is a route change, outside this scope.
- **Return to the tab:** the library listens to `visibilitychange`, not to `focus`. The payment methods of the in-store sale are read again on returning to the tab, not on returning from another window placed beside it.
- **Unmounting a screen:** a save in flight finishes instead of being aborted, which today only the stock adjustment did.
- **New time limit:** the searches, the label sender, the customer conflicts and the kept prices waited without limit; they now stop at 15 s and show their existing failure. The logo stops at 120 s.
- **Check when installing:** `pnpm install` with the pinned version, and `knip` in T1, since the package must already be used.
- **Check on each task:** `refetch()` resolves with an error result and does not throw; `data` and `isError` can be true together, so a screen that keeps its list looks at `data` first.
- **Check in T5:** the client chunks of the public store and the checkout do not contain the library.
- **Verified against `5.108.9`** with a script: the last key wins and the previous data stays; a failed `refetch` keeps `data`; `refetch` replaces a read in flight; `networkMode: "always"` fails at once offline while the default sends on reconnecting; `gcTime: 0` empties the cache on unmounting; `initialData` with `refetchOnMount: false` asks nothing; `enabled: false` still allows `refetch()`.

## 16. Implementation plan

### Order and parallelism

`T1 → T2 → T3 → T4 → T5`, one agent at a time on this branch, by decision of the founder. Nothing runs in parallel, so there are no blocker tasks. The app works and the checks pass after each one: `privateFetch` and the library coexist only between T1 and T5, inside the branch.

Five tasks, and why not fewer: together they are some 6,000 changed lines with tests, over the 1,500 a task should hold. Each cut follows the money it touches, so each review looks at one risk: session and permissions (T1), stock (T2), orders and payments (T3), receipts and cash (T4), charging (T5). T1 carries two screens because the foundation alone shows nothing working. The closing work joins T5 because it can only be done after the last screen and is too small for a task.

Every task runs `lint`, `typecheck`, `test:unit`, `deps:check` and `knip` of `apps/core`, plus the E2E files it names. The estimates count code without tests, documents or the lockfile:

| Task | Adds | Deletes | Net |
| --- | --- | --- | --- |
| T1 | 270 | 310 | −40 |
| T2 | 300 | 520 | −220 |
| T3 | 390 | 560 | −170 |
| T4 | 380 | 520 | −140 |
| T5 | 260 | 440 | −180 |
| **Total** | **1,600** | **2,350** | **−750** |

A task that ends above its net says why in its report. The total is measured with `git diff --numstat main...HEAD -- apps/core ':!*.test.*' ':!apps/core/tests' ':!*lock*'`.

### T1. Foundation, with the team and the payment methods page

**Scope:** install the library; `request.ts`, `access-refusal.ts`, `query-client.ts`; provider in the private layout, keyed by account, and `clear()` on signing out; JSON `401` and `403` in `private-access.ts`; `renderWithQueries`; the team screen and the payment methods page with their dialogs. `private-fetch.ts` keeps working for the rest: it takes its constants from `access-refusal.ts` and reads both forms of an expired session, because some callers already send `Accept: application/json` (in-store sale, cash register, preview cards) and get the `401`, while others do not (sale documents, ticket) and keep getting the redirect until their task.
**Out of scope:** the lint rule; `usePaymentMethods` of the orders; server routes.
**Acceptance criteria:**
1. With «Equipo» open, an administrator who is deactivated and presses **Desactivar** on Ana lands on the deactivated screen; one who became a seller sees the page again with «Tu rol ya no permite esta acción.».
2. `GET /es-PE/cash-register/data` with `Accept: application/json` and no session answers `401` with `UNAUTHENTICATED`; the same address without that header redirects to `/es-PE/login`.
3. With the connection cut, saving a payment method says it was not sent, and reconnecting sends nothing.
4. Moving a payment method that core refuses puts the row back where it was.
5. After signing out and entering with another store, «Equipo» shows its loading state and then only that store's people.
6. The screens not migrated yet behave as before, also with an expired session in the in-store sale.

**Tests:** all of `app/lib`, the cache per account, the three integration ones, and the existing ones of both screens.
**Files:** modifies `package.json`, `pnpm-lock.yaml`, `app/private-access.ts`, `app/page-access.ts`, `app/lib/private-fetch.ts`, `app/routes/private-layout.tsx`, `app/routes/invitations.tsx`, `src/features/team/presentation/{team-screen,invite-dialog}.tsx`, `src/features/companies/presentation/{payment-methods-screen,payment-method-dialog}.tsx`, `src/composition/access.integration.test.ts`; creates the three `app/lib` files and `tests/render-with-queries.tsx`; deletes `team-client.ts` and `payment-methods-client.ts`. Pattern to follow: the snippets of sections 5 and 6. E2E: `team-invitations`, `payment-methods`, `auth`.
**Review:** own — session, permissions and isolation of the cache between accounts.
**Depends on:** nothing.

### T2. Settings, products, customers and dispatch

**Scope:** label sender, store link, preview cards, logo, agencies; stock search and adjustment, product and variant photos; customer search and conflicts; labels, courier file and count of the order filters.
**Out of scope:** the customer card of an order (T3); saves through page actions; the photo queue rules in `shared/product-photos`.
**Acceptance criteria:**
1. Typing «pol», «polo» and «polo r» quickly in the stock search ends with the results of «polo r», also when «pol» answers last.
2. An adjustment whose answer is lost locks the form; **Reintentar** sends the same id, and if it was already recorded it ends as saved.
3. Writing a store name and changing it before the answer never shows the verdict of the first one; a save without an answer reads the settings before saying anything.
4. **Cancelar subida** stops that photo and the next one in the queue starts.
5. Editing the phone while conflicts are being checked cancels the check, and a check without an answer lets the sale go on.
6. Closing the courier file dialog during a download saves no file.

**Tests:** the ones on stock, sender and customer search, and the existing ones of each screen.
**Files:** modifies `app/lib/use-catalog-link.ts`, `app/components/{dispatch-sender-card,agency-picker}.tsx`, `app/routes/{store-appearance-settings,order-list}.tsx`, `src/features/products/presentation/{stock-client.ts,stock-variant-combobox.tsx,stock-adjustment-form.tsx,product-photos-field.tsx}`, `src/shared/images/presentation/client.ts`, `src/features/customers/{picker-composition.ts,presentation/use-customer-search.ts,presentation/customer-form.tsx}`, `src/features/dispatch-labels/presentation/dispatch-label-print-dialog.tsx`, `src/features/courier-upload-files/presentation/{courier-upload-dialog.tsx,courier-upload-files-client.ts}`, `.dependency-cruiser-known-violations.json` (one entry less); deletes the clients of section 12 that belong to them. `saved-customer-card.tsx` changes only the import of the customer search. Pattern to follow: `team-screen.tsx` after T1. E2E: `catalog-link`, `store-appearance`, `delivery-settings`, `stock-adjustments`, `products-photo`, `customers`, `dispatch-labels`, `courier-upload-files`, `order-list`.
**Review:** own — stock adjustments: id against duplicates and the unknown answer.
**Depends on:** T1.

### T3. Orders and their payments

**Scope:** payment methods of a sale, product picker, kept prices, wallet candidates and match, lost answers of a new sale, an edit, a customer edit and a cancellation, customer of the order, WhatsApp review.
**Out of scope:** sale documents and ticket (T4); payments sent through the page action; totals and discount rules.
**Acceptance criteria:**
1. Searching quickly in the product picker leaves the results of the last text; after saving the order, opening it again asks for the stock again.
2. **Es este pago** pressed twice sends one request; without an answer the row stays blocked, the order reloads and no second payment exists.
3. A new sale whose answer is lost opens the order when it exists; when it does not, the form is intact and saving uses the same id.
4. A cancellation whose answer is lost says it is verifying, reads the order and shows it as cancelled or offers **Comprobar**, which only reads.
5. Confirming a review without an answer repeats with the same review id and, if it was recorded, ends as confirmed once.
6. Opening an order makes no request for data its loader already gave, except the read of the review when its dialog opens.

**Tests:** the ones on the picker and the cancellation, and the existing ones of `order-detail`, `order-new`, `saved-customer-card`, wallet, picker and review.
**Files:** modifies `app/routes/{order-detail,order-new}.tsx`, and in `src/features/orders/presentation/`: `use-payment-methods.ts`, `use-catalog-search.ts`, `use-kept-pricing.ts`, `wallet-candidates.tsx`, `order-payments-panel.tsx`, `cancellation-client.ts`, `saved-customer-card.tsx`, `order-review-client.ts`, `order-review-dialog.tsx`, `order-review-session.tsx`; deletes `variant-prices-client.ts`, `wallet-match-client.ts`, `order-customer-client.ts`, `order-existence.ts`. `app/routes/in-store-sale.tsx` changes only how it reads the payment methods. Pattern to follow: `use-customer-search.ts` after T2. E2E: `orders`, `order-view`, `order-review`, `order-cancellation`, `native-order-cancellation`, `seller-payment-methods`, `wallet-auto-confirmation`, `volume-prices`.
**Review:** own — payments, stock shown and duplicates.
**Depends on:** T2 (`customer-form.tsx` and the customer search).
**Implementation notes:** a customer save that is answered causes one read of the customer, not the refetch of the query plus a second read for the same change.

### T4. Sale documents, ticket and cash register

**Scope:** card, previews, issue, check and files of the documents; ticket; the «Caja» screen with opening, expenses, voiding and closing.
**Out of scope:** the in-store sale screen, except that it still compiles and works with the new exports of `client-composition.ts`, `print-ticket.ts` and `open-register-form.tsx`; server routes; invoicing settings.
**Acceptance criteria:**
1. A boleta that waits for the tax authority is read every 10 s with the tab visible, never while hidden, and stops when it is accepted. A read that was in flight when a document was issued does not replace it.
2. Issuing without an answer reads the card with the same document id and never offers a second issue while it cannot tell.
3. An expense of S/ 20 whose answer is lost is looked for in the register: if it is there it is said as recorded; if not, it is offered again with the same id.
4. Closing with an expected cash that changed shows the new amount and keeps the counted one.
5. Opening with the id of a closed shift says so and the next attempt has a new id.
6. With an expired session, each dialog says so and what was typed stays; it never says «we do not know».
7. Leaving «Caja» and returning shows the loading state, not the earlier cash.

**Tests:** the ones on documents and register, and the existing ones of both features.
**Files:** modifies `src/features/invoicing/{client-composition.ts,presentation/sale-document-client.ts,presentation/order-sale-document-actions.tsx,presentation/issue-sale-document-dialog.tsx,presentation/issue-sales-note-dialog.tsx}`, `src/features/cash-register/presentation/{cash-register-screen,open-register-form,expense-dialog,close-dialog}.tsx`, `src/features/in-store-sales/presentation/{print-ticket.ts,in-store-sale-client.ts,in-store-sale-screen.tsx}`, `app/routes/{order-detail,in-store-sale}.tsx`; creates `src/features/cash-register/presentation/register-query.ts`; deletes `cash-register-client.ts`. Pattern to follow: `payment-methods-screen.tsx` after T1. E2E: `electronic-invoicing`, `in-store-sale`.
**Review:** own — receipts and cash.
**Depends on:** T3 (`order-detail.tsx`).

### T5. In-store sale, automatic rule and closing

**Scope:** charge, verification, search, codes, voucher, register state and payment methods of the in-store sale; deletion of `private-fetch.ts` and its test; the lint rule; the documents and the guide for agents; the memories that name `privateFetch`; the check of the bundles and the measure of the diff.
**Out of scope:** `chargeReducer`, the scanner and its queue, the people and voucher options, which stay with `useFetcher`.
**Acceptance criteria:**
1. A charge of S/ 59 whose answer is lost is sent once, says it is verifying, and ends with the sale number when it is found.
2. If it is missing for 10 s it says it was not recorded; charging again uses the same ids.
3. With the session expired, the sale and the dialog stay and say so; after entering in another tab the same sale is charged.
4. If someone else closed the register, the charge is refused, the state is read again and the opening form shows over the sale, which stays.
5. Two codes scanned one after the other enter in that order.
6. A `fetch` in a panel component, or a `requestJson` outside `queryFn` and `mutationFn`, fails `lint` with a message that names `docs/frontend-development.md`. The four exceptions pass.
7. `grep -r "privateFetch\|private-fetch" apps docs .agents` finds nothing outside this draft and the product one.
8. The diff of the branch, tests and documents aside, deletes more than it adds.

**Tests:** the ones on charging and scanning, and the existing ones of the in-store sale.
**Files:** modifies `app/routes/in-store-sale.tsx`, `src/features/in-store-sales/presentation/{in-store-sale-screen.tsx,variant-search.tsx,in-store-sale-client.ts,issue-voucher.ts}`, `eslint.config.*`, `docs/access.md` (the row «Client of a private page» and the `401` of a data request), `docs/frontend-development.md` (a section «Requests from the browser»: which owner, one read and one save as example, the rules of money of section 5.4), `docs/architecture.md` only if a rule changed, `.agents/skills/implementation/SKILL.md`; deletes `app/lib/private-fetch.ts` and its test. Pattern to follow: `cash-register-screen.tsx` after T4. E2E: `in-store-sale`, and then the whole suite in CI.
**Review:** own — charges, and the rule that protects the rest.
**Depends on:** T4.
**Implementation notes:** `/cash-register/data` builds the whole summary of the shift, and the sale only needs its state. Read it from the sale only where the register is read today (after `REGISTER_CLOSED`, and after opening it or doubting the opening), never on focus, on an interval or on mount.

### Final verification

Their results go in the pull request description.

1. With two browsers: deactivate a person, change their role and switch off the in-store sale while they have an order, «Caja» and a sale open. Each one sees what the acceptance criteria say.
2. Cut the connection during a charge, an expense, a boleta and **Es este pago**; reconnect and confirm in the database that each exists at most once.
3. Open an order, «Caja», «Equipo» and the in-store sale with the network panel: the page asks nothing its loader already gave.
4. Print a ticket from a computer and open it from a phone, also with an expired session.
5. On merging, promote what stays valid to `docs/access.md` and `docs/frontend-development.md`, and delete both drafts.

## 17. Open items and questions

1. **An account deactivated while a screen is open: may its data requests answer `403` in JSON?** The definition changes only the `401`, but the same guard redirects a deactivated person to an HTML page.
   1. Yes, `403 ACCESS_DEACTIVATED`, what `/api` already answers. Recommended: without it the browser still has to guess from a followed redirect, which the definition wants to remove. Three lines in the same file.
   2. No. The shared function must recognize a redirect to `/access-deactivated`, so it stops being unaware of navigation.
2. **Do the reads that ask a page's own loader stay with `useFetcher`?** They are five: discount product search, discount pending check, categories of the product form, invoicing profile after a doubtful save, and people and voucher options of the in-store sale.
   1. Yes. Recommended: the router owns the page's data and its answer is not JSON. No server route changes, as the definition asks.
   2. No. Each needs a new JSON route with its permission and its test: some 150 lines more and a sixth task, against «do not change server routes».
3. **Do the repeats that exist today with the same id stay?** Confirming and undoing a review, issuing the voucher after a charge, and the trace of the link action repeat by themselves when there is no answer. The definition says nothing that saves is retried by itself, and also that the ids and the verification are kept.
   1. They stay as they are, written in the operation and never as a library retry. Recommended: the same id makes the repeat the way to verify, and the user notices no change.
   2. They are removed. The seller sees «we do not know» more often, and the voucher of a sale already charged can stay without issuing.
4. **Where is an expired session or a switched-off feature said?** Deactivation and lack of permission are handled whole in the global configuration.
   1. The configuration classifies the refusal and the register and the in-store sale say it inside their dialog, as today. Recommended: it is the same notice in the same place, next to what the person typed.
   2. One notice in the layout for every screen. Some 30 lines less, but the text leaves the dialog, disappears after a few seconds and appears in screens that today show another failure.
