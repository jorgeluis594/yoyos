# Features per business and user roles: technical design

**Status:** design closed, pending implementation. The architecture gate rejected round 1 and approved round 2, and answered its two questions (the founder confirms them in the pull request). 2026-12-22. Based on [funcionalidades-activables-por-negocio-y.md](funcionalidades-activables-por-negocio-y.md). Base: `funcionalidades-activables-por-negocio-y` at `c6bb7739` (main after PR #649).

## 1. Technical goal

Every private request loads, once and without a cache, the person, their role, whether their access is active, the company and the company's switched-on features. The role is turned into permissions in one module. Core refuses each route by permission, removes the purchase price before answering, and gives a deactivated person no company context. An administrator manages the team through `/api/team`; an invited account joins through `/api/invitations`. A command switches features.

```text
cookie | JWT | assistant token
      └─▶ loadUserAccess ─▶ verification_required | company_required | deactivated | ready { permissions, features }
                                                   │               │                    │
                                     /api/invitations       company name only     route guard: permission, feature
      no person (public page, worker) ─▶ isFeatureOn(companyId, feature)
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Where role and state live | Two columns on `user`: `companyRole` and `companyAccessActive`. An account has one company, `user.companyId` is already the link, and the row is already read on every request. `companyId` stays on deactivation because orders, payments and movements reference `(companyId, userId)`. |
| Role and permission | `role-permissions.ts` in the users feature is the only place that maps a role to permissions. Guards, web and mobile ask for a permission; none compares a role. The role itself is shown only by the team and invitation screens. |
| Which actions have a permission | All private routes, including those both roles can use. A new role is then a new entry in the map, and a route without a declared permission fails a test. |
| Where the permission is enforced | At the presentation entry of core: API route, web loader and web action. Use cases stay unchanged: cancelling and voiding have only those entries, and the assistant tools are closed as a whole by `assistants.manage`. |
| Access statuses | `deactivated` is a fourth status of `UserAccess`, not an error: it carries the company's id, name and country and nothing else. |
| Missing or invalid role | `INVALID_STORED_DATA`, which already gives the service-unavailable screen. Nobody is treated as administrator or as deactivated by assumption. |
| Purchase price | `toProductDetailResponse` receives whether the reader may see cost and sends `purchasePrice: null` when not. The contract does not change: the field is already nullable. |
| Clients | `GET /api/me` adds `permissions` and `features` as string lists. Clients ignore values they do not know, so a later permission does not break an installed app. |
| Features | Closed list in code, empty in production; one row per switched-on feature and company; absent row means off. `core_app`, the role of the web and the worker, can only read the table, like `Courier` and `DeliveryAgency`; the command writes it with the administrator role of `MIGRATION_DATABASE_URL`. |
| Last administrator | Team changes of a company run one at a time under a lock on its `Company` row. The rule is checked under that lock. |
| Invitation identity | One row per company and email. Joining sends the company, not a token. The verified email of the account is what authorizes it. |
| Reading invitations across companies | A `SECURITY DEFINER` function that receives the account id and resolves its verified email inside the database. It cannot be asked about another email. |
| Daily email limit | The existing in-process fixed-window limiter, `TEAM_INVITATION_EMAILS_PER_DAY`, 20 (initial value, adjustable). It starts again on each deploy. |
| Invitation validity | `TEAM_INVITATION_DAYS`, 7 (initial value, adjustable). Expired rows stay until resent or cancelled. |
| Assistants | The connections of a person are deleted in the same transaction as their role change, deactivation or reactivation, and the grants are revoked after commit. Resolving an assistant's access also asks for `assistants.manage`. |
| Unsent sales | The phone marks every kept sale of the company with the existing `rejection` field, code `ACCESS_DEACTIVATED`, when it learns of the deactivation. The queue already never sends a sale with `rejection` and already shows it in «Nueva venta». |
| Sales already refused by core | Assumption: they are shown on the deactivated screen and marked like the unconfirmed ones. The administrator may register them from that screen, so on return they need the same notice and **Descartar venta**. |
| Compatibility | Contracts change in place (no customers). An installed app that does not know `deactivated` shows its service-unavailable screen and sends nothing, because core refuses; a new APK is needed for the rest. |
| Third role | The server needs only the new map entry. Its screens are designed with it: web and mobile hide today only what the seller lacks. |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Account | `apps/core/prisma/schema.prisma` `User` (`user`) | Global table without RLS; `companyId` nullable, `@@unique([companyId, id])`; no role, no state. Better Auth declares no `additionalFields`, so its endpoints cannot write other columns |
| Access load | `src/features/users/application/{load-user-access,user-access}.ts`, `infrastructure/user-repository.ts` | Three statuses; reads the user, then the company under its tenant |
| Who loads it | `src/shared/infrastructure/current-user.ts` (web, API, sockets), `src/composition/assistant-account-access.ts` (assistants) | One load per request, no cache |
| API guard | `src/shared/infrastructure/api-auth-middleware.ts`, mounted in `src/app.ts` | `loadApiAccess`, `requireApiCompany`; every feature router is mounted after them |
| Web guard | `app/private-access.ts`, `app/private-user-context.ts`, `app/routes/private-layout.tsx` | Middleware redirects to `/login`, `/check-email` or `/register` |
| Pages that resolve access themselves | `app/routes/{social-account-callback.ts,assistant-authorize.tsx,register.tsx}`, `src/features/whatsapp-link/link-qr-socket.ts` | `register.tsx` shows the company form for any status other than `verification_required` and `ready`; the callback sends any other refusal to `/register`; the socket checks access only when it opens and has a 30 s heartbeat |
| Company creation | `src/features/companies/infrastructure/company-repository.ts` `createAndLink` | One transaction; links with `updateMany({ id, companyId: null })` |
| Purchase price output | `src/features/products/presentation/product-presenter.ts`, `shared/contracts/products.ts` (`purchasePrice: moneySchema.nullable()`) | The only contract that carries it; list, search, orders and labels do not |
| Assistant connections | `src/features/assistants/application/{resolve-assistant-access,disconnect-assistant}.ts`, `infrastructure/connection-repository.ts` `deleteAccountConnections` | Deletes all connections of an account in a store; used on password reset, with that reason fixed in its log |
| Notices | `src/features/notifications/infrastructure/push-device-repository.ts` `findForSession` | Joins the session's user to the company at sending time |
| Emails | `src/shared/emails`, `src/features/users/infrastructure/emails/` | React Email with es/pt; `sendEmail` returns a `Result` |
| Commands | `src/features/orders/presentation/{cases-command,cases-cli}.ts`, `package.json` `cases:report` | Pure command plus thin CLI, run with `tsx` |
| Database roles | `scripts/{provision-role.sql,provision-role.test.ts,deploy-migrations.ts,start.sh}`, `README.md` (Deployment with Coolify) | `provision-role.sql` gives `core_app` full DML except on an exclusion list; `Courier` and `DeliveryAgency` are read-only. The `yoyos-web` container receives `MIGRATION_DATABASE_URL` (superuser `core`); `start.sh` removes it only from the server process, so a command run inside the container has it |
| Mobile access | `apps/mobile/src/features/users/presentation/access-provider.tsx`, `composition/{access-gate,create-auth-operations}.ts` | Reads access on start, sign-in and company creation; no refresh on return or on a refusal |
| Mobile transport | `apps/mobile/src/shared/infrastructure/api-client.ts` | Unknown error codes become `API_ERROR`; `order-api.ts` reads a 403 on cancel as `UNAUTHENTICATED` |
| Unsent sales | `apps/mobile/src/features/orders/{infrastructure/pending-order-confirmation,application/order-operations}.ts`, `presentation/{pending-order-sync-provider,new-order-screen}.tsx` | Queue per company in secure storage, strict version 2; keeps the variant label but not the product or payment method name; a refused sale waits for review; `loadPendingOrderReview` opens the order when it already arrived |
| Payment reader | `apps/mobile/src/features/payment-reader/`, `composition/{payment-reader,reader-account-hooks}.ts` | Sends from a headless task too; an unknown refusal keeps the entry as `refused` |
| WhatsApp on the phone | `apps/mobile/src/features/whatsapp/presentation/whatsapp-provider.tsx`, `domain/sync-policy.ts` | Stops when the ready tree unmounts; a 403 blocks the sync without deleting |

## 4. Gaps this design closes

1. Nothing stores a role, whether access is active, an invitation or a feature (§7).
2. The access load cannot express a deactivated person, permissions or features (§5.1, §6).
3. No route asks what the person may do, and the purchase price goes to everyone (§5.2, §8).
4. There is no way for two people to belong to one company (§5.3, §5.4).
5. Nothing guarantees one active administrator under concurrency (§11).
6. An assistant connection depends only on its row and its account's company (§5.5).
7. The app never asks for its access again while open, and does not tell a refusal by role from any other error (§10).
8. The queue would send a deactivated person's sale after reactivation, and it lacks the names needed to register it by hand (§10).
9. Code without a person cannot ask whether a company has a feature (§5.6).

## 5. Use cases

All return `Result`. Persistence failures are `PERSISTENCE_UNAVAILABLE` and are not repeated below.

### 5.1 `loadUserAccess` (users, modified)

- **Input:** `userId`. **Deps:** `findUser(userId)`, now with `companyRole` and `companyAccessActive`; `findCompanyAccess(companyId): Result<{ company, features } | null>`, one read under the tenant that replaces `findCompany` here.
- **Output:** `UserAccess | null`. **Errors:** the current ones.
- **Flow:** (1) as today until the company is loaded; (2) a linked user without a valid role is `INVALID_STORED_DATA`; (3) inactive returns `deactivated` with the company; (4) active returns `ready` with `permissionsOf(role)` and the features.

`requireCompany` adds `ACCESS_DEACTIVATED`. Both callers, `resolveCurrentAccess` and `loadAccountAccess`, use the same load. `createAndLink` writes `companyRole: "admin"`.

What a deactivated person gets in each entry:

| Entry | Answer |
| --- | --- |
| Pages of the private layout and the routes that export its middleware | Redirect to `/access-deactivated` |
| `/register` | Redirect to `/access-deactivated`; the company form is shown only for `company_required`, by name and not by exclusion |
| `/tiktok/callback` | Redirect to `/access-deactivated`; the connection is not completed and the request cookie is cleared |
| `/assistants/authorize` | Page and action: state `deactivated`, with the text of the deactivated screen and no way to authorize; the assistant receives nothing |
| `POST /api/company` | `403 ACCESS_DEACTIVATED`, before the use case |
| `/api/invitations` | `403 ACCESS_DEACTIVATED` |
| Any route after `requireApiCompany`, and the link QR socket | `403 ACCESS_DEACTIVATED`; the socket is not opened |

### 5.2 Guards (presentation, new)

- `requireApiPermission(permission)`: Express middleware after `requireApiCompany`; `403 PERMISSION_DENIED`.
- `requirePagePermission(context, permission)`: for loaders; throws `data({ reason: "section_forbidden" }, { status: 403 })`.
- `requireActionPermission(context, request, permission)`: for actions; throws a redirect to the current page with `?denied=role`. The layout shows the toast «Tu rol ya no permite esta acción.», removes the parameter, and the page loads with the new access.
- `requireApiFeature(feature)`: `403 FEATURE_OFF`. `requirePageFeature(context, feature)`: throws `reason: "feature_off"`. `requirePublicFeature(companyId, feature)`: answers `404`, like a page that does not exist.

A pathless route `private-section.tsx` inside the private layout holds the `ErrorBoundary` for both reasons, so the menu stays. It rethrows any other error.

### 5.3 Team (new feature `team`)

`TeamAccess = Readonly<{ companyId: CompanyId; userId: UserId }>`; the route has already asked for `team.manage`.

**`loadTeam({}, access, deps)`**
- **Deps:** `findMembers()`, `findInvitations()`, `findAccountsWithAssistants(): Result<ReadonlySet<UserId>>` (assistants capability), `offersPaymentReader(country)` (wallet-payments capability), `clock`.
- **Output:** members ordered active first and then by name, with `isSelf` and `hasAssistants`; invitations with `expired`; `paymentReaderOffered`.

**`invitePerson({ email, role, language }, access, deps)`**
- **Output:** `{ status: "invited"; invitation; emailSent: boolean } | { status: "already_in_team"; member }`.
- **Errors:** `INVALID_EMAIL`, `INVITATION_LIMIT_REACHED`, `PERMISSION_DENIED`.
- **Flow:** (1) parse the email; (2) in the transaction, lock the company and check the actor (§11); (3) a member with that email returns `already_in_team`, active or not; (4) take an email slot; none left is `INVITATION_LIMIT_REACHED` and nothing is written; (5) upsert by `(companyId, email)` with the role, the sender and the new expiry; (6) after commit, send the email and wait for its result; a failure returns `emailSent: false`.
- An email that belongs to another company follows the same path and gives the same answer. The use case does not look it up.

**`resendInvitation({ invitationId, language }, access, deps)`**: same transaction; renews the expiry, takes a slot, sends after commit. Missing row: `INVITATION_NOT_FOUND`.

**`cancelInvitation({ invitationId }, access, deps)`**: deletes the row; a missing row is success.

**`changeMemberRole({ memberId, role }, access, deps)`** and **`setMemberAccess({ memberId, active }, access, deps)`**
- **Output:** the member as it is after the change. **Errors:** `MEMBER_NOT_FOUND`, `OWN_ACCESS`, `LAST_ADMINISTRATOR`, `PERMISSION_DENIED`.
- **Flow:** (1) `memberId === access.userId` is `OWN_ACCESS`; (2) lock the company; (3) load the company's members; (4) `applyMemberChange` (§6) decides; (5) no change returns the member; (6) write; (7) delete that person's assistant connections in the same transaction; (8) after commit, revoke their grants. A revocation failure is logged and does not undo the change, as in `disconnectAssistant`.

### 5.4 Joining (feature `team`)

Access: a verified account, `{ userId }`. A deactivated account is refused before.

**`listMyInvitations({}, access, deps)`**: `{ email, currentCompanyName: string | null, invitations: { companyId, companyName, role }[] }`, valid ones only, newest first. Invitations from the account's own company are left out.

**`joinCompany({ companyId }, access, deps)`**
- **Output:** `{ joined: boolean }`. **Errors:** `INVITATION_UNAVAILABLE`, `ALREADY_IN_COMPANY`.
- **Flow:** (1) open a transaction in the invited company's tenant and lock its row; no row is `INVITATION_UNAVAILABLE`; (2) read the user: already in that company returns `joined: false`; in another is `ALREADY_IN_COMPANY`; (3) delete the invitation that matches the user's verified, normalized email and has not expired, returning its role; none is `INVITATION_UNAVAILABLE`; (4) update the user where `companyId` is null with company, role and active access; zero rows is `ALREADY_IN_COMPANY` and everything rolls back.
- The company comes from the request, but it only selects a tenant in which one row is read, and that row must carry the account's own verified email.

### 5.5 Assistants (modified)

- `resolveAssistantAccess`: a `ready` access without `assistants.manage` is `NOT_AUTHORIZED` with reason `not_allowed`; `deactivated` stays `not_ready`.
- `authorizeAssistant` and `/settings/assistants`: ask for `assistants.manage`. `assistant-authorize.tsx` adds the screens `not_allowed` and, for an account without company that has a valid invitation, `invitation_pending` with the link to `/invitations`.
- `deleteAccountConnections` receives the end reason (`password_reset` or `access_changed`) and joins an active transaction.

A connection authorized at the same moment as a demotion can leave a row. It gives no access while the person is a seller, and a later promotion or reactivation deletes it (step 7 of §5.3).

### 5.6 Business features (new feature `business-features`)

- `isFeatureOn(companyId, feature)`: for public pages, webhooks and workers; reads the row under the tenant. A person's request uses `access.features`. This is the only repository method the application has: it writes nothing.
- `listCompanyFeatures({ companyId })` and `switchFeature({ companyId, feature, on })`, with `declared: readonly FeatureKey[]` and the store in `deps`. Errors `COMPANY_NOT_FOUND`, `UNKNOWN_FEATURE`. `switchFeature` returns `{ companyName, feature, before, after }`; equal values mean nothing changed. It inserts with `ON CONFLICT DO NOTHING` or deletes.
- `features-command.ts` parses `list <companyId>`, `on <companyId> <feature>` and `off <companyId> <feature>`. With an empty list it answers «No hay funcionalidades declaradas.». Script: `features:switch`.
- `feature-switch-store.ts` is the command's own adapter: a `pg` client opened with `MIGRATION_DATABASE_URL`, imported only by `features-cli.ts` and never by `composition.ts`. That role is a superuser and RLS does not filter it, so every statement names the `companyId`, and the switch runs in one transaction. Without the variable the command says it is required and changes nothing. It never falls back to `DATABASE_URL`.

How it is run, documented in the README:

| Where | Command |
| --- | --- |
| Production | On the server, or in the Coolify terminal of `yoyos-web`: `docker exec <yoyos-web container> pnpm features:switch on <companyId> <feature>`. The container already has the variable; no credential is typed or added |
| Local | `docker compose exec -e MIGRATION_DATABASE_URL=postgresql://core:core@db:5432/core web pnpm features:switch list <companyId>` |

## 6. Domain and typing

```ts
// users/domain/role-permissions.ts
export const roles = ["admin", "seller"] as const;
const sellerPermissions = ["orders.view", "orders.sell", "orders.dispatch", "payments.record", "sale_documents.issue",
  "customers.manage", "chats.attend", "products.view"] as const;
const adminOnlyPermissions = ["orders.cancel", "payments.void", "products.manage", "products.view_cost", "stock.adjust",
  "settings.manage", "publications.manage", "payment_reader.use", "assistants.manage", "team.manage"] as const;
export type Permission = (typeof sellerPermissions)[number] | (typeof adminOnlyPermissions)[number];
export const permissionsOf: (role: Role) => readonly Permission[];

// users/application/user-access.ts
| Readonly<{ status: "deactivated"; user: AccessUser & { emailVerified: true; companyId: string }; company: Company }>
| Readonly<{ status: "ready"; user: …; company: Company; permissions: readonly Permission[]; features: readonly string[] }>

// team/domain/team-change.ts
export type MemberChange = { kind: "role"; role: Role } | { kind: "access"; active: boolean };
export function applyMemberChange(members, actorId, memberId, change):
  Result<{ next: Member; changed: boolean }, "MEMBER_NOT_FOUND" | "OWN_ACCESS" | "LAST_ADMINISTRATOR" | "PERMISSION_DENIED">
```

- `applyMemberChange` checks in this order: own access, member exists, at least one active administrator after the change, actor still an active administrator. The third goes before the fourth because in a mutual demotion the second person must read that the store needs an administrator.
- `InvitationEmail`: branded string built by `parseInvitationEmail` (trim, lowercase, `z.email()`). The brand exists because every comparison depends on that normalization.
- `FeatureKey`: branded string created only by `defineFeature("name")`. With an empty list, a union of literals would be `never` and the guards could not be typed or tested.

### Permission of each entry

| Permission | API (`/api` prefix) | Web |
| --- | --- | --- |
| `orders.view` | `GET` of `orders`, `company/payment-methods`, `delivery-settings`, `company/dispatch-sender` | `orders`, `orders/count`, `orders/:id` |
| `orders.sell` | the other `orders` writes, including review, undo and link actions | `orders/new`; `order-detail` save |
| `orders.dispatch` | ship, deliver, shipping; `dispatch-labels`, `courier-upload-files` | `order-detail` ship and deliver |
| `payments.record` | payments: register, confirm, reject, wallet candidates and match | the same operations of `order-detail` |
| `sale_documents.issue` | — | `order-sale-documents*`, `order-sales-note` |
| `customers.manage` | `customers` | `customers`, `customers/:id` |
| `chats.attend` | `messages`, `contacts`, `push-devices`, `seller-notices`, `whatsapp-link/qr` and its socket | link dialog |
| `products.view` | `GET` of `products`, variants and `stock` | `products`, `products/:id`, `products/stock-movements` |
| `orders.cancel`, `payments.void` | `orders/:id/cancel`; `orders/:id/payments/:paymentId/void` | operations `cancel` and `void` of `order-detail` |
| `products.manage` | writes of `products` and variants | `products/new`, `:id/edit`, `categories`, variant and detail actions |
| `stock.adjust` | `POST stock/adjustments` | `products/stock-movements/new` |
| `settings.manage` | writes of payment methods (and `qr-checks`), delivery settings and dispatch sender; all of `catalog` and `store-appearance` | the five `settings/*` pages other than assistants, `store-appearance/preview` and `catalog-cards` |
| `publications.manage` | — | `social-publications`, `tiktok/callback` |
| `payment_reader.use` | `POST wallet-payments` | — |
| `assistants.manage`, `team.manage` | `team` | `settings/assistants`, `assistants/authorize`; `team` |
| Any active person | `images` (receipts and product photos share it) | `dashboard` |

The exact list of routes is the table of the coverage test (T2), which reads the route files and the routers.

## 7. Persistence

**Migration `add_roles_and_business_features` (T1).** Generated with the Prisma CLI following [the migrations skill](../../.agents/skills/database-migrations/SKILL.md).

- `CREATE TYPE "CompanyRole" AS ENUM ('admin', 'seller')`.
- `user`: `"companyRole" "CompanyRole"` nullable and `"companyAccessActive" BOOLEAN NOT NULL DEFAULT true`.
- Data step: `UPDATE "user" SET "companyRole" = 'admin' WHERE "companyId" IS NOT NULL`. `user` has no RLS, so it reaches every row.
- `CHECK "user_company_role_presence"`: `("companyId" IS NULL) = ("companyRole" IS NULL)`. It keeps an account from being linked without a role. During the deployment, the previous version cannot create a company between the migration and its replacement: that request fails and is repeated.
- `BusinessFeature`: `companyId` (tenant default), `feature TEXT` with `CHECK (feature ~ '^[a-z][a-z0-9_]{0,59}$')`, `switchedOnAt`; primary key `(companyId, feature)`; foreign key to `Company`; RLS enabled and forced.
- Grants of `BusinessFeature`: the migration revokes `INSERT`, `UPDATE` and `DELETE` from `core_app` in the transaction that creates the table, because the default privileges grant them at once. `provision-role.sql` adds the table to its read-only list, next to `Courier` and `DeliveryAgency`, because it grants again on every deploy. RLS keeps limiting which company's row is read.

**Migration `add_team_invitations` (T3).**

- `TeamInvitation`: `id UUID`, `companyId` (tenant default), `email TEXT`, `role "CompanyRole"`, `invitedByUserId TEXT`, `expiresAt`, `sentAt`, `createdAt`. Unique `(companyId, email)`; index `(email)`; `CHECK (email = lower(btrim(email)))`; foreign key `(companyId, invitedByUserId)` to `user(companyId, id)`; RLS enabled and forced.
- `account_invitations(p_user_id text)` returns `company_id`, `company_name`, `role`, `sent_at`: valid invitations whose email equals `lower(btrim(user.email))` for that user when `emailVerified`. `STABLE SECURITY DEFINER`, fixed `search_path`, `EXECUTE` revoked from `PUBLIC` and granted to `core_app`.

No other table changes and nothing is deleted. Rows are parsed with Zod in each repository. Test fixtures that create a linked user add `companyRole` (about 50 files, one line each).

## 8. Contracts between applications

| Contract | Change |
| --- | --- |
| `shared/contracts/registration.ts` `currentAccessDtoSchema` | `ready` adds `permissions: z.array(z.string())` and `features: z.array(z.string())`; new member `deactivated` with `user` and `company` like `ready` |
| `apiErrorCodeSchema` | Adds `ACCESS_DEACTIVATED`, `PERMISSION_DENIED`, `FEATURE_OFF`, `INVITATION_UNAVAILABLE`, `ALREADY_IN_COMPANY`, `INVITATION_NOT_FOUND`, `INVITATION_LIMIT_REACHED`, `MEMBER_NOT_FOUND`, `OWN_ACCESS`, `LAST_ADMINISTRATOR` |
| `shared/contracts/invitations.ts` (new, web and mobile) | `accountInvitationsResponseSchema`: `{ email, currentCompanyName, invitations: [{ companyId, companyName, role }] }`; `joinCompanyRequestSchema`: `{ companyId }`; `joinCompanyResponseSchema`: `{ joined }` |
| `shared/contracts/team.ts` (new, web only) | Team response, invite request `{ email, role, language: "es" \| "pt" }` and its two-status response, role and access requests |

| Route | Answers |
| --- | --- |
| `GET /api/me` | `200` with any status, `deactivated` included |
| Any private route of a deactivated person | `403 ACCESS_DEACTIVATED` |
| `GET /api/invitations` | `200`; `403 EMAIL_VERIFICATION_REQUIRED` |
| `POST /api/invitations/join` | `200`; `409 INVITATION_UNAVAILABLE`, `409 ALREADY_IN_COMPANY` |
| `GET /api/team` | `200` |
| `POST /api/team/invitations` | `200`; `400 INVALID_INPUT`; `429 INVITATION_LIMIT_REACHED` |
| `POST /api/team/invitations/:id/resend`, `DELETE /api/team/invitations/:id` | `200` / `204`; `404 INVITATION_NOT_FOUND` on resend; `429` on resend |
| `PUT /api/team/members/:id/role`, `PUT /api/team/members/:id/access` | `200` with the member; `404 MEMBER_NOT_FOUND`; `409 OWN_ACCESS`, `409 LAST_ADMINISTRATOR` |

`/api/invitations` is mounted between `loadApiAccess` and `requireApiCompany`. `401` keeps meaning only that the session is not valid, so a refusal never signs anyone out.

## 9. Events and cross-feature integration

There is no new event or job: every effect of a team change is either in its transaction or read on the next request.

| Capability | Owner | Used by |
| --- | --- | --- |
| `endAccountConnections(userId, reason)` in a transaction, `revokeClientGrant`, `findAccountsWithAssistants` | assistants | team |
| `offersPaymentReader(country)` | wallet-payments | team |
| `accountInvitations(userId)` | team | `assistant-authorize.tsx`, `register.tsx` |
| `isFeatureOn`, feature guards | business-features | none yet; the first real feature |

`findForSession` of notifications also requires `companyAccessActive`, so a deactivated person's device receives nothing and works again on reactivation. The link QR socket checks access again on each heartbeat, at most 30 seconds. The check has three results: allowed keeps it open, denied (session ended, deactivated or without `chats.attend`) closes it, and a load failure keeps it open and asks again on the next heartbeat. The failure is logged. Opening the socket still needs an allowed answer.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Invitation committed, process ends before the email | The row stays pending | The administrator resends |
| Email accepted, answer lost | The row is pending; the list is read again | Sees the invitation |
| Access change committed, grant revocation fails | The row is gone, so the assistant is refused | None |
| Join committed, answer lost | Repeating returns `joined: false` | Enters the company |
| Phone fails to mark the sales as held | It is retried before each **Volver a intentar** and on each start in that state | The sales are shown the same |

## 10. Mobile

| File | Change |
| --- | --- |
| `features/users/application/user-access.ts`, `contracts.ts`, `infrastructure/access-api.ts` | `deactivated`; `permissions` and `features` in `ready`; helper `can(access, permission)` |
| `shared/application/transport-error.ts`, `shared/infrastructure/api-client.ts` | Known codes `ACCESS_DEACTIVATED`, `PERMISSION_DENIED`, `FEATURE_OFF`; the client calls `onAccessRefused` when it receives one |
| `features/users/presentation/access-provider.tsx` | `refresh()`: one at a time, does not pass through `checking`, sets the state only if it changed, keeps the current one on a network or server failure. Runs on return to the app and on a refusal. `PERMISSION_DENIED` also shows the toast |
| `composition/access-gate.ts`, `features/users/presentation/access-deactivated-screen.tsx` (new) | `deactivated` is outside the ready tree, so WhatsApp and notices stop as on sign-out |
| `features/orders/infrastructure/pending-order-confirmation.ts` | Optional `productNames` by variant and `paymentNames` by payment, up to 120 characters each; `hold(companyId)` marks every entry inside the exclusive queue |
| `features/orders/application/order-operations.ts` | Saves the names with each new sale; `syncPendingOrders` stops at the first `ACCESS_DEACTIVATED`; `holdPendingOrders`; `discardHeldSale(companyId, id)`, only for a held entry |
| `features/orders/infrastructure/order-api.ts` | Cancel stops reading 403 as `UNAUTHENTICATED` |
| `features/orders/presentation/unsent-sales.tsx` (new), `new-order-screen.tsx` | List for the deactivated screen; card, notice and discard in «Nueva venta» and its review |
| `features/users/presentation/invitations-screen.tsx` (new), `access-screen.tsx`, `features/users/infrastructure/invitations-api.ts` (new) | With `company_required`, reads invitations before showing anything else; the company form only after an empty answer or **Crear mi propia empresa** |
| `components/app-tabs.tsx`, `app/(tabs)/index.tsx`, `app/(tabs)/settings/_layout.tsx` | Hide by permission; a settings route opened without it goes to Inicio |
| `features/products/presentation/*`, `features/orders/presentation/order-detail-*.tsx`, `order-delivery-screen.tsx`, `features/whatsapp/presentation/catalog-readiness-hint.tsx` | Seller's version; `product-read-only-screen.tsx` (new) |
| `composition/{payment-reader,reader-account-hooks}.ts`, `features/payment-reader/` | Without `payment_reader.use`, or deactivated, the reader is released as on sign-out |

| Situation | Decision |
| --- | --- |
| Sale queued, core answers `ACCESS_DEACTIVATED` | Stays queued; access is refreshed; the company's entries are marked before the deactivated screen appears |
| Held sale, access returns | Not sent. Review first asks core for the order: if it exists it opens and the entry is cleared |
| Held sale saved from review | Loses the mark and is sent with the same ids; without connection it waits like any other sale |
| Company has a held sale and another person enters | Same queue, same card |
| Read payment, core answers `PERMISSION_DENIED` or `ACCESS_DEACTIVATED` | New failure `not_allowed`: the drain stops, the reader turns off and its queue is cleared. It works from the headless task, without the app open |
| WhatsApp sync, `ACCESS_DEACTIVATED` | Blocked, nothing local is deleted |

## 11. Transactions and concurrency

**Team change** (invite, resend, cancel, role, access):

1. `withTenantIsolation(companyId)` and `withinTransaction`.
2. `SELECT … FROM "Company" WHERE id = $1 FOR NO KEY UPDATE`. It serializes the team changes of one company and does not block the sales that reference `Company`, which take `FOR KEY SHARE`. `withLockedForUpdate` is not used because its `FOR UPDATE` would block them. Pattern: `lockOrdersSkipLocked` in `orders/infrastructure/order-repository.ts`, without `SKIP LOCKED`.
3. Load members and apply the rule on what the lock protects. The access loaded by the request is not used for this.
4. Write, delete assistant connections, commit. Email and grant revocation go after commit: no network call runs with the lock held.

**Joining** takes the same lock, then deletes the invitation and links the user.

**Database client:** the repositories of `team` read and write `user` with the tenant client `prisma`, which joins the active transaction. `systemPrisma`, used today for every access to `user`, takes another connection: its reads would not wait for the lock and its writes would not roll back. `user` has no RLS, so each of these queries filters by `companyId`; the join, whose user has no company yet, filters by the account's id.

| At the same moment | Result |
| --- | --- |
| Two administrators demote each other | The second waits, sees one active administrator and gets `LAST_ADMINISTRATOR` |
| With a third administrator | The second gets `PERMISSION_DENIED`: that person is no longer an administrator |
| Cancel and join | Whichever locks first wins; the other finds no invitation, or a member |
| Invite and join with the same email | Invite after join finds a member and creates no row |
| Join two companies, or join and create one | Both updates require `companyId` null; one changes a row and the other rolls back. `createAndLink` already works this way |
| Deactivate and a sale being saved | A sale whose access was loaded before finishes; the next request is refused |

Repeating any change gives the same result; no idempotency record is needed.

## 12. Code organization

```text
apps/core/src/features/
  users/domain/role-permissions.ts                    roles, permissions, map
  team/domain/{team-change,invitation}.ts
  team/application/{load-team,invite-person,resend-invitation,cancel-invitation,change-member,join-company,list-my-invitations}.ts
  team/infrastructure/{team-repository,invitation-repository}.ts, emails/invitation-email.tsx
  team/presentation/{team-routes,invitation-routes,team-client}.ts, team page components
  team/composition.ts
  business-features/domain/feature.ts                 defineFeature, declaredFeatures = []
  business-features/application/{switch-feature,list-company-features}.ts
  business-features/infrastructure/business-feature-repository.ts   read only, core_app
  business-features/infrastructure/feature-switch-store.ts          the command's, administrator role
  business-features/presentation/{features-command,features-cli}.ts, feature guards
  business-features/composition.ts
apps/core/app/
  page-access.ts                                      page and action guards
  lib/private-fetch.ts                                fetch of the private pages' clients
  routes/{private-section,access-deactivated,team,invitations}.tsx
```

`private-fetch.ts` replaces `fetch` in the clients of private pages (about 14 files, one word each). On `ACCESS_DEACTIVATED`, or a redirect to `/access-deactivated`, it goes to that page; on `PERMISSION_DENIED` it reloads the current page with `?denied=role`.

Web entry pages: `/access-deactivated` is outside the private layout and its loader sends an active person to Inicio. `/invitations` is the email's link: without a session it goes to `/register`; with a company it shows «Tu cuenta ya pertenece a…» when another company invited that email, otherwise Inicio; without a company it shows the invitations, or the notice that there are none followed by today's company form. The notice appears only when the person came from the email's link, and that origin is kept through registration, email verification and sign-in; everybody else without an invitation sees the company form alone. `/register` with a verified account and no company goes to `/invitations`; **Crear mi propia empresa** opens `/register?create=1`, which shows the form.

Order links to settings and product creation become `string | null` in `OrderViewLinks`; `null` shows «Pídeselo a quien administra la tienda.».

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `team_invitation_saved` | info | team composition | `["companyId","invitationId","role","resent","emailSent"]` |
| `team_invitation_cancelled` | info | team composition | `["companyId","invitationId"]` |
| `team_member_joined` | info | team composition | `["companyId","userId","role"]` |
| `team_member_changed` | info | team composition | `["companyId","userId","actorUserId","role","active","endedConnections"]` |
| `team_invitation_limit_reached` | warn | limiter, first refusal of the window | `["companyId"]` |
| `access_refused` | info | API and page guards | `["companyId","userId","permission"]` |
| `business_feature_switched` | info | command | `["companyId","feature","before","after"]` |
| `assistant_connection_ended` | info | existing; `reason` adds `access_changed` | existing |
| `unable_to_…` per repository | error | repositories | `["companyId"]` and `err` |

`team_member_changed` is the only trace of who changed an access, because the product keeps no history. Emails, names and product data are never logged.

## 14. Tests

Titles are listed in each task of section 16. By level:

- **Unit (Vitest):** permission map, member change, email parsing, access load, use cases with fakes, command, guards.
- **Core integration:** migration-backed repositories, locks, RLS, the cross-company function and the HTTP answers of both roles.
- **Component (Vitest) and Jest:** seller's version of each screen, states of the new ones.
- **Web E2E:** one happy path, inviting and joining.

A test-only feature declared with `defineFeature("test_only")` and mounted on an Express application of the test proves on and off. Nothing of it is imported by production code. The tests switch it through the command's store with `MIGRATION_TEST_DATABASE_URL`, because the application role cannot write the table.

Manual checks: Android emulator and web, in **Final verification**.

## 15. Limits and checks during implementation

- React Router does not call the server on a client navigation to a page without a loader. `payment-settings.tsx` has none, so it gains one for its permission. The coverage test requires a loader in every restricted page.
- Confirm that an error thrown by a loader inside `private-section.tsx` keeps the private layout on screen, both on a document request and on a client navigation.
- `src/shared/emails` sets no timeout. The invitation waits at most 10 seconds (initial value, adjustable) for `sendEmail` and then reports `emailSent: false`. The email may still arrive; it carries no key, so nothing breaks.
- Secure storage on iOS warns above 2,048 bytes. Names add up to 120 characters per product and payment. Measure a sale of ten products; if a value does not save, the sale is saved without names rather than refused.
- The emails of accounts are stored in lowercase by Better Auth; the comparison normalizes both sides anyway.
- The seller's order screen, product page and any loader must pass through the presenters: no loader may return a domain product.
- `provision-role.test.ts` creates its tables by hand; it must include `BusinessFeature` and prove the read-only grant after two provisionings.
- An old installed app does not hold sales or refresh access. Only the new APK does.
- **Real risk, deferred by the product:** someone who already has a company, or was deactivated in one, needs another email to join a different one.
- Not included: history of access changes, team in the app, moving accounts between companies.

## 16. Implementation plan

### Order and parallelism

```text
Wave 1:  T1 Access load, deactivated state and features command
Wave 2:  T2 Seller in core and web   T4 Seller and invitations in the app   T5 Unsent sales      (each depends on T1)
Wave 3:  T3 Team and invitations                                                                 (depends on T1 and T2)
```

Five tasks, and why not fewer: T1 is the contract, columns and guards the others need. T2 and T3 are each near 1,500 lines. T4 and T5 are both mobile and together pass 1,500 lines; they separate by flow, access and screens on one side, the sales queue on the other. The features command does not justify a task and goes in T1.

T3 goes after T2 because it builds on what T2 leaves: the menu by permission in `private-layout.tsx`, the screens of `assistant-authorize.tsx`, `private-fetch.ts` for the team's client, and the two coverage tests, where T3 adds its own routes and pages. Moving those pieces to T1 would keep two waves but take T1 well above 1,500 lines.

The tasks of wave 2 share no file. T2 touches only core. Between T4 and T5: T4 owns `access-screen.tsx`, `create-auth-operations.ts`, `order-api.ts`, `order-detail-*` and `order-detail-translations.ts`; T5 owns `access-deactivated-screen.tsx`, `new-order-screen.tsx`, `order-operations.ts`, `composition/auth.ts` and `orders/presentation/translations.ts`. T1 leaves in `access-provider.tsx` the operation `onDeactivated(companyId)`, awaited before the deactivated screen is shown and empty until T5 connects it. T1 publishes `shared/contracts/invitations.ts`, and T4 is tested against that contract without waiting for T3; the final verification checks both together.

### T1. Access load, deactivated state and features command (about 1,500 lines)

**Scope:** first migration and fixtures; role and permission map; `loadUserAccess` with the four statuses; `/api/me`, error codes and `shared/contracts/invitations.ts`; the guards of §5.2, applied so far only by their tests; `createAndLink` as administrator; `deactivated` in every entry of the table of §5.1, `/access-deactivated`, socket, notices and assistants, including `assistants.manage` in `resolveAssistantAccess`; the `business-features` feature, its read-only grants, its command and the README steps; in mobile, the new status, codes, `refresh()` and the deactivated screen without sales.
**Out of scope:** applying permissions to existing routes, hiding anything, team, invitations, unsent sales.
**Acceptance criteria:**
1. After the migration every user with a company is `admin` and active; the existing suites pass with no change on screen (product criterion 1).
2. With Ana's access set to inactive in the database, her next request on web shows «Tu acceso a Kira Store está desactivado» and `GET /api/orders` answers `403 ACCESS_DEACTIVATED`; on the phone, returning to the app shows the same screen. Set active again, **Volver a intentar** enters.
3. A linked user without a readable role gets the service-unavailable answer.
4. Ana inactive receives no notice for a new message.
5. The test-only feature on for Kira Store and off for Moda Ana behaves as in product criterion 19, with and without a person. With Moda Ana's tenant set, `core_app` inserting, updating or deleting a row of `BusinessFeature`, its own included, gets `permission denied`.
6. `pnpm features:switch list <id>` answers «No hay funcionalidades declaradas.»; `on` with an unknown feature or company changes nothing (criterion 20). Without `MIGRATION_DATABASE_URL` it says so and changes nothing.
7. Ana, inactive, opens `/register`, `/tiktok/callback` and an assistant's authorization: she never sees the company form, no account is connected and the assistant gets no access. `POST /api/company` answers `403 ACCESS_DEACTIVATED`.

**Test titles:**
- Unit: `an administrator has every permission and a seller only the selling ones`; `a linked user without a valid role is invalid stored data`; `an inactive person gets the deactivated status with only the company`; `a ready access carries its permissions and the company's features`; `requireCompany refuses a deactivated person`; `the command lists that no features are declared`; `the command refuses an unknown feature and an unknown company`; `switching a feature to its current state reports nothing changed`; `the command refuses to run without the administrator connection`; `a seller's assistant is not authorized`.
- Core integration: `the creator of a company is its administrator`; `a user cannot be linked to a company without a role`; `GET /api/me describes a deactivated person`; `every private route refuses a deactivated person`; `a role change applies to the next request of an open session`; `a feature is on for one company and off for another, with and without a person`; `a public page of a feature that is off answers 404`; `switching a feature off keeps its data`; `a company cannot read another company's features`; `the application role cannot switch a feature, not even its own company's`; `provisioning again keeps the features table read-only` (in `provision-role.test.ts`); `the command switches only the named company`; `creating a company is refused to a deactivated person`; `the social callback of a deactivated person connects nothing`; `a deactivated person cannot authorize an assistant`; `a deactivated person's device receives no notice`; `the link QR socket closes after a deactivation`; `the link QR socket stays open when the access check fails`.
- Component: `the deactivated page names the store and offers to retry and sign out`; `register sends a deactivated person to that page and not to the company form`.
- Mobile: `returning to the app takes the new access without unmounting it`; `a failed refresh keeps the current screen`; `an ACCESS_DEACTIVATED answer shows the deactivated screen`; `retrying without connection says so and stays`.

**Files:** modifies `prisma/schema.prisma`, `src/features/users/{application/load-user-access,application/user-access,infrastructure/user-repository,index}.ts`, `src/features/companies/infrastructure/company-repository.ts`, `src/shared/infrastructure/{current-user,api-auth-middleware}.ts`, `src/composition/assistant-account-access.ts`, `src/features/assistants/application/{resolve-assistant-access,disconnect-assistant}.ts`, `src/features/notifications/infrastructure/push-device-repository.ts`, `src/features/whatsapp-link/link-qr-socket.ts`, `src/app.ts`, `app/{private-access.ts,routes.ts,locales.ts}`, `app/routes/{register,assistant-authorize}.tsx`, `app/routes/social-account-callback.ts`, `scripts/{provision-role.sql,provision-role.test.ts}`, `README.md`, `package.json`, `shared/contracts/registration.ts`, the fixtures, and in mobile the first four rows of §10. Creates the migration, `users/domain/role-permissions.ts`, `business-features/`, `app/page-access.ts`, `app/routes/{private-section,access-deactivated}.tsx`, `shared/contracts/invitations.ts`, `access-deactivated-screen.tsx`. Pattern to follow: `orders/presentation/{cases-command,cases-cli}.ts` for the command, `scripts/migrate.ts` for its connection, the `REVOKE` of `20261012022607_add_courier_catalog_and_delivery_options` for the grants, `app/routes/check-email.tsx` for the page.
**Implementation notes:**
- `findCompanyAccess` runs on every private request and every assistant call. Outside a transaction each `prisma` operation opens its own tenant transaction, so read the company and its features in one statement (one raw query with the features aggregated), not in two operations or a relation select that issues a second query.
**Review:** own — permissions, sessions, data migration and a web-mobile contract.
**Depends on:** nothing.

### T2. What the seller can and cannot do, in core and web (about 1,450 lines)

**Scope:** the permission of every API route, page and action of §6; purchase price removed by the presenter; `private-fetch.ts`, `?denied` toast and forbidden section; seller's version of the menu, products, read-only product page, stock movements, orders, payments and label printing on web; `not_allowed` in the assistant authorization.
**Out of scope:** team and invitations, mobile screens.
**Acceptance criteria:**
1. Product criteria 7 to 11 and 14, with Ana as `seller` in the database.
2. A polo with purchase price S/ 18.00: every answer to Ana, API and page data, has no `purchasePrice` with a value. Rosa sees S/ 18.00.
3. Ana opens `/settings/payments`: «No tienes acceso a esta sección», the menu stays, no payment data in the answer. In an order she still picks «Yape» and a delivery option.
4. Rosa's order is open in Ana's old administrator page; Ana cancels: nothing changes, «Tu rol ya no permite esta acción.» and the page returns without **Cancelar pedido**.
5. A new private route without a declared permission fails the coverage test.

**Test titles:**
- Core integration: `every private API route declares its permission`; `every private page declares its permission and has a loader when restricted`; `a seller is refused on each administrator route and nothing changes`; `a seller sells, records a payment, ships and issues a document on another person's order`; `no answer to a seller contains a purchase price`; `an administrator still sees the purchase price`; `shipping by a seller deducts stock`; `a seller's read payment is refused and not stored`; `an administrator's read-only connection still cannot edit a product`.
- Component: `the seller's menu shows only Inicio, Productos, Ventas and Clientes`; `the seller's order has no cancel or void and says who can void`; `a cancelled order offers no void to the seller`; `the seller's product page is read-only and has no cost label`; `links to settings become the hint to ask the administrator`; `labels print without changing the sender`; `a refused action shows the role notice and reloads the page`; `a forbidden section keeps the menu and offers Inicio`; `a seller cannot authorize an assistant`.

**Files:** modifies the routers of §6, `products/presentation/product-presenter.ts`, `app/routes/{private-layout,dashboard,order-list,order-detail,order-new,customer-list,customer-detail,product-list,product-detail,product-variant,product-new,product-edit,product-categories,stock-movements,stock-adjustment-new,payment-settings,delivery-settings,invoicing-settings,store-appearance-settings,store-appearance-preview,catalog-settings,assistant-settings,assistant-authorize,social-publications}.tsx`, `app/routes/{order-list-count,store-appearance-catalog-cards,social-account-callback,order-sale-documents*,order-sales-note}.ts`, `orders/presentation/{order-view,order-view-saved,order-payments-panel,order-delivery-card,saved-delivery-card,product-picker-dialog}.tsx`, `invoicing/presentation/{order-sale-document-actions,issue-sale-document-dialog}.tsx`, `dispatch-labels/presentation/dispatch-label-print-dialog.tsx`, the private clients, `src/app.ts` (guards on mounted routers), `app/routes.ts` (the private pages go inside `private-section.tsx`), `src/features/whatsapp-link/link-qr-socket.ts`, `app/locales.ts`. Creates `app/lib/private-fetch.ts`, the read-only product page and the two coverage tests. Pattern to follow: `app/routes/product-detail.tsx` and `api-auth-middleware.ts`.
**Review:** own — permissions and exposure of cost.
**Depends on:** T1.

### T3. Team and invitations (about 1,500 lines)

**Scope:** second migration; `team` feature; `/api/team` and `/api/invitations`; **Equipo** page with its dialogs; `/invitations` and the change in `/register`; invitation email in es and pt; end of assistant connections on each access change; `invitation_pending` in the assistant authorization.
**Out of scope:** the invitation screen of the app (T4), other sections' permissions (done in T2).
**Acceptance criteria:**
1. Product criteria 2 (on web), 3 to 6, 12, 13, 15, 16, 21, 25, 26 and 27.
2. The invitation 21 of a day answers «Llegaste al límite de invitaciones de hoy. Inténtalo mañana.» and creates no row.
3. Inviting `" Ana@Gmail.com "` twice leaves one row for `ana@gmail.com` with the last role.
4. Rosa and Luis demote each other in two open transactions: one succeeds, the other gets `LAST_ADMINISTRATOR`, and one administrator remains.

**Test titles:**
- Unit: `the last active administrator cannot be demoted or deactivated`; `nobody changes their own access`; `a person who is no longer administrator changes nothing`; `repeating a change returns the same member`; `an email is compared without case or spaces`; `a failed email leaves the invitation pending`; `the daily limit writes no invitation`; `an email with another company gives the same answer as any`.
- Core integration: `two administrators who demote each other leave one`; `inviting the same email again replaces role and expiry`; `an expired invitation cannot be accepted until it is resent`; `a cancelled invitation cannot be accepted`; `joining twice joins once`; `joining and creating a company at the same time keeps one`; `an account sees only invitations for its own verified email`; `an unverified account sees no invitations`; `an account with a company cannot join another`; `demoting ends that person's connections and not the others'`; `promoting again revives no connection`; `a deactivated person's orders keep their name`; `another company's administrator cannot see or change this team`; `an administrator demoted with Equipo open is refused and told so`; `the application role reads its invitations in a database provisioned before the migration, and after provisioning again` (in `provision-role.test.ts`, like the pgcrypto test).
- Component: `the own row says Tú and has no actions`; `an expired invitation stays listed`; `the deactivation dialog warns about chats and pending sales`; `the payment reader sentence appears only for an administrator in a country with reader`; `an answer that never came reloads the list before another action`; `the invitation replaces the company form`; `a failed invitation read does not show the company form`; `an account with a pending invitation is sent to it before connecting an assistant`.
- Web E2E: `an administrator invites a seller, who registers, joins and sees the store's orders`.

**Files:** modifies `src/app.ts`, `app/{routes.ts,locales.ts}`, `app/routes/{private-layout,register,assistant-authorize}.tsx`, the two coverage tests of T2, `scripts/provision-role.test.ts`, `assistants/{composition,infrastructure/connection-repository,application/disconnect-assistant}.ts`, `wallet-payments/composition.ts`, `prisma/schema.prisma`, `docs/email-module.md`. Creates the migration, `team/`, `app/routes/{team,invitations}.tsx`, `shared/contracts/team.ts`. Pattern to follow: `companies/presentation/{payment-method-routes,payment-methods-client}.ts` for API and client, `users/infrastructure/emails/` for the email, `lockOrdersSkipLocked` in `orders/infrastructure/order-repository.ts` for the lock.
**Implementation notes:**
- `loadTeam` reads members, invitations and accounts with assistants inside one tenant transaction, one query each and none per member. Members select only `id`, `name`, `email`, role and access. Accounts with assistants are a distinct read of `authorizedByUserId` by `companyId`, which the existing index `(companyId, authorizedByUserId)` serves.
**Review:** own — concurrency, isolation between companies, permissions and an external integration.
**Depends on:** T1 and T2.

### T4. Seller and invitations in the app (about 1,100 lines)

**Scope:** seller's version of tabs, Inicio, products with the read-only page, stock movements, orders, delivery and WhatsApp hints; refused action notice; invitation screen; release of the payment reader.
**Out of scope:** sales queue and `new-order-screen.tsx` (T5), team management.
**Acceptance criteria:**
1. Product criteria 2 (in the app), 17 and 27.
2. Ana, seller, sees Inicio, Productos, Pedidos and WhatsApp; Inicio without **Agregar producto**; a product without «Precio de compra»; an order without cancel or void.
3. Luis becomes seller with Settings open: on returning to the app, he is in Inicio without that tab.
4. The invitation read fails: «No pudimos revisar si tienes invitaciones.» with **Reintentar** and no company form.

**Test titles (Jest):** `the seller has no Settings tab`; `Inicio hides adding products and the reader indicator`; `the seller's product screen is read-only and has no cost`; `the order hides cancel and void and says who can void`; `a refused action shows the role notice and takes the new access`; `cancelling without permission is not read as a lost session`; `a settings route without permission goes to Inicio`; `invitations are checked before the company form`; `a failed check offers to retry and hides the form`; `several invitations are listed newest first`; `an unavailable invitation says so and offers to create a company`; `creating my own company opens today's form`; `losing the permission turns the reader off and clears its queue`; `a refused read payment turns the reader off from the headless task`.

**Files:** modifies `components/app-tabs.tsx`, `app/(tabs)/index.tsx`, `app/(tabs)/settings/_layout.tsx`, `app/products/*`, `features/products/presentation/{catalog-screen,product-management-screen,stock-movements-screen}.tsx`, `features/orders/presentation/{order-detail-screen,order-delivery-screen}.tsx`, `features/orders/infrastructure/order-api.ts`, `features/whatsapp/presentation/catalog-readiness-hint.tsx`, `features/users/presentation/{access-screen.tsx,translations.ts}`, `home-translations.ts`, `features/products/presentation/{translations,stock-translations}.ts`, `features/orders/presentation/order-detail-translations.ts`, `features/notifications/presentation/translations.ts` (it holds the texts of the catalog hint), `composition/{create-auth-operations,payment-reader,reader-account-hooks}.ts`, `features/payment-reader/{application/deliver-read-payments,infrastructure/wallet-payment-api}.ts`. Creates `features/products/presentation/product-read-only-screen.tsx`, `features/users/{presentation/invitations-screen.tsx,infrastructure/invitations-api.ts}`. Pattern to follow: `features/users/presentation/access-screen.tsx` and `features/users/infrastructure/access-api.ts`.
**Review:** own — a web-mobile contract, permissions and the reader of payments.
**Depends on:** T1.

### T5. Unsent sales of a deactivated person (about 750 lines)

**Scope:** names kept with each new sale; marking on deactivation; list on the deactivated screen; card, notice, review and **Descartar venta** in «Nueva venta».
**Out of scope:** any change in core; what happens with other refused sales.
**Acceptance criteria:**
1. Product criteria 22, 23 and 24.
2. A sale saved before this version is listed with «Producto 1», its quantity, the total and the amount of each payment.
3. A sale refused for stock before the deactivation is also listed and, on return, has the notice and **Descartar venta**. One refused with the access active stays as today.
4. If the phone cannot delete it: «No pudimos descartar la venta. Inténtalo de nuevo.» and the card stays.

**Test titles (Jest):** `a new sale keeps its product and payment names`; `a sale saved by the previous version is still read`; `learning of the deactivation marks every kept sale before showing the screen`; `a marked sale is not sent after reactivation`; `the sync stops at the first deactivated answer`; `the deactivated screen lists each sale with quantities, total and payments`; `a missing name reads Producto 1`; `another person of the company finds the same card`; `reviewing a sale that had arrived opens the order and clears the card`; `the notice stays next to the button that saves`; `discarding asks first and removes only that sale`; `other refused sales offer no discard`; `a failed mark is retried on Volver a intentar`; `a sale of someone who becomes seller is sent as always`.

**Files:** modifies `features/orders/{infrastructure/pending-order-confirmation,application/order-operations,application/pending-order-sync}.ts`, `features/orders/presentation/{new-order-screen,pending-order-sync-provider}.tsx`, `features/orders/presentation/translations.ts`, `features/users/presentation/access-deactivated-screen.tsx`, `composition/{access-gate,auth}.ts`. Creates `features/orders/presentation/unsent-sales.tsx`. Pattern to follow: the `rejected-sale` card and its tests in `new-order-screen.test.tsx`.
**Implementation notes:**
- `hold(companyId)` rewrites only the entries that are not marked yet: it runs again on each start and before each **Volver a intentar**, and every rewrite is a write to secure storage.
**Review:** own — money and stock: a duplicated or lost sale.
**Depends on:** T1.

### Final verification

On the integration branch, with an Android emulator and the web open: product criteria 2, 12, 13, 17, 18, 22 to 24 and 27 from start to end (27 with the emulator's network slowed down); the seller's screens in es and pt; the team dialogs on a phone-sized browser. The results and captures go in the pull request description. On merge, `docs/{assistants,products,orders,social-publications,payment-reader,notifications,domain}.md` take the new access rules and both drafts are promoted.

## 17. Questions decided by the review gate

The founder confirms them in the final pull request.

| Question | Answer | Decided by | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Where are a person's role and state kept? | In two columns of the account | Reviewer, round 1 | The product closed one account in one business, and the row is already read on every request. Moving to a table later is a direct copy | A table of members per company: about 600 more lines for a case not yet seen |
| Does the limit of 20 invitation emails per day survive a deploy? | No, it is counted in the memory of the web process | Reviewer, round 1 | It only guards against abuse, there is one web process, and a deploy gives at most 20 more emails that day | Counting it in the database: a table and a write per email |

Decided unless objected (the design reviewer had no objections):

- Every private route declares a permission, also those both roles use; a test fails when one does not.
- Permissions are checked on entering core, not inside each use case.
- The server sends the purchase price empty to the seller; the field stays in the contract.
- The app and the web receive permissions and features, not the role.
- A person without a readable role gets the service-unavailable screen.
- Team changes of one company run one at a time; sales do not wait for them.
- Joining sends the company, and the account's verified email authorizes it; there is no token.
- A person's assistant connections are deleted on role change, deactivation and reactivation.
- The application can only read the features table. The command writes it with the administrator connection that the `yoyos-web` container already has, and is run inside it.
- The open WhatsApp QR closes up to 30 seconds after a deactivation; a database failure does not close it.
- A phone whose user loses the reader permission clears the read payments not yet sent.
- On deactivation the phone shows and marks all its unsent sales, also those Yoyos had already refused.
- An unsent sale is kept without names if the phone cannot store them, rather than refused.
- Who changed an access stays only in the technical log.
- Five tasks in three waves, all with their own review.

## Deferred items

**Real risk:** someone who already has a company, or was deactivated in one, needs another email to join a different one. Decided by the product, with its trigger in [the product draft](funcionalidades-activables-por-negocio-y.md#out-of-this-version). It has no Todoist task; one is created only if the founder asks.

Improvements only: a history of access changes, managing the team in the app, and counting the invitation limit in the database when there is more than one web process.
