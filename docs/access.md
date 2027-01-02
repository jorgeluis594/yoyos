# Access: team, roles and business features

Each person of a business enters with their own account and a role, and an administrator takes their access away in one step. Yoyos switches a feature on or off for one business. Both apply on the person's next action.

A person can also ask Yoyos to [delete their account](#account-deletion) or their business.

Features and roles are separate and neither knows the other: a feature says what the business has, a role what the person can do. If an action needs both, both must allow it.

Accounts that Yoyos's sales agent creates from an email, and their activation, are in [Account signup by email](account-signup.md).

In other documents «seller» or «owner» may mean whoever uses Yoyos for the business. What each person may actually do is stated here.

## Vocabulary

| Term | Meaning |
| --- | --- |
| Role («Rol») | What the person can do: «Administrador» (`admin`), «Vendedor» (`seller`) or «Almacenero» (`warehouse_keeper`, «Estoquista» in Portuguese; the others are the same in both). One per person, decided by an administrator |
| Permission | One thing that can be done, such as voiding a payment. A role is a set of permissions. Not shown in the interface |
| Team («Equipo», «Equipe») | The people with access to a business |
| Deactivate | Remove the access and keep the person and their records. It deletes nothing |
| Delete the account («Eliminar la cuenta», «Excluir a conta») | The person's account stops existing. Its owner asks for it and Yoyos does it |
| Delete the business («Eliminar el negocio», «Excluir o negócio») | Delete the business's accounts and everything of the business. The interface never says «cerrar», which next to «Cerrar sesión» reads as reversible |
| Feature («función» in the interface) | A complete capability the seller recognizes that a business has or not. Not one customer's special case, nor an existing setting such as the delivery ones |

Sources of truth: `users/domain/role-permissions.ts` (roles and permissions), `users/application/load-user-access.ts` (access of a person), `team/`, `business-features/`, all under `apps/core/src/features/`; contracts in `shared/contracts/{registration,invitations,team}.ts`; `User`, `TeamInvitation` and `BusinessFeature` in `apps/core/prisma/schema.prisma`.

## Access of a request

Every private request loads once, without a cache, the person, their role, whether their access is active, the company and its switched-on features. Reason: a change must apply at once.

```text
cookie | JWT | assistant token
      └─▶ loadUserAccess ─▶ verification_required | company_required | deactivated | ready { permissions, features }
                                                                                     └─▶ route guard: permission, feature
      no person (public page, webhook, worker) ─▶ isFeatureOn(companyId, feature)
```

| Topic | Decision and reason |
| --- | --- |
| Where role and state live | Two columns of the account (`companyRole`, `companyAccessActive`). One account belongs to one business and the row is already read on every request. Rejected: a table of members per company, for a case not yet seen |
| Company on deactivation | The account stays linked: orders, payments and movements reference the company and the user |
| Deactivated | A status of the access, not an error. It carries the company's id, name and country and nothing else |
| Linked account without a readable role, or unreadable features | The service-unavailable screen. Nobody is treated as administrator or as deactivated by assumption |
| What clients receive | `GET /api/me` answers `permissions` and `features`, never the role, and clients ignore values they do not know, so a later permission does not break an installed app |
| `401` | Means only that the session is not valid, so a refusal by role or deactivation never signs anyone out |

The creator of a business is its administrator. An invited person gets the role of the invitation.

## Roles and permissions

Permissions are asked by what is being done, never by the role's name; only the team and invitation screens show a role. All permissions of every role are stated in `role-permissions.ts`, so another role is a new entry there plus the design of its screens. A seller and a warehouse keeper also have [assigned branches or warehouses](branches.md#where-a-person-works), which limit where they act and are not permissions.

| Permission | Vendedor | Almacenero | Covers | API (`/api`) | Web pages and actions |
| --- | --- | --- | --- | --- | --- |
| `orders.view` | Yes | No | Seeing every order of the business, and the payment methods, delivery options and label sender that selling uses | `GET` of `orders` (not the link message; the ticket included), `company/payment-methods`, `delivery-settings`, `company/dispatch-sender` | Order list, count and detail |
| `orders.sell` | Yes | No | Creating and editing any order, whoever recorded it: products, delivery, customer, notes, review, checkout link | Other `orders` writes; `GET orders/:orderId/link-message`; `in-store-sales` (not the voucher) and `cash-register` (not what needs `payments.void`) | New sale; saving an order; [in-store sale and register](cash-register.md) |
| `orders.dispatch` | Yes | No | Shipping, delivering, labels, courier files, the [store's label printer](dispatch-preparation.md#stores-printer) | Ship, deliver, shipping; `dispatch-labels`, `courier-upload-files`, `label-printer` | Ship and deliver of an order |
| `payments.record` | Yes | No | Recording, approving, rejecting and matching payments | Register, reject, wallet candidates and match | The same operations of an order |
| `sale_documents.issue` | Yes | No | Issuing, viewing and sending boletas, facturas and notas de venta, and receiving the [notices about them](notifications.md#team-notices) | `POST in-store-sales/:orderId/voucher`; `orders/:id/tax-document` and `…/handed-over` | Sale documents of an order |
| `customers.manage` | Yes | No | Seeing and editing customers | `customers` | Customer list and detail |
| `chats.attend` | Yes | No | Linking WhatsApp, [answering buyers](whatsapp.md#answering) from the phone, answering the reader's questions, chat notices | `messages`, `contacts`, `push-devices`, `seller-notices`, `whatsapp-link/qr` and its socket | Link dialog |
| `products.view` | Yes | Yes | Products and stock movements, without cost | `GET` of `products`, variants and `stock` | Product list, product and variant pages, stock movements |
| `dashboard.view` | No | No | What to resolve and today's figures on Inicio ([Dashboard](dashboard.md)) | — | Inicio's blocks; without it the page shows only the greeting |
| `orders.cancel` | No | No | Cancelling an order | `orders/:id/cancel` | Cancel of an order |
| `payments.void` | No | No | Voiding a confirmed payment or a register expense, and seeing earlier shifts | `orders/:id/payments/:paymentId/void`; `cash-register/expenses/:expenseId/void`, `GET cash-register/shifts` | Void of an order; **Anular gasto** and «Turnos anteriores» |
| `products.manage` | No | No | Creating and editing products, variants and categories | Writes of `products` and variants | New, edit and categories; product and variant actions |
| `products.view_cost` | No | No | Seeing the purchase price | — | — |
| `stock.adjust` | No | Yes | Changing a count by hand | `POST stock/adjustments` | New adjustment |
| `settings.manage` | No | No | Payment methods, delivery, label sender, invoicing, [order closing](message-to-order.md#order-closing-setting), catalog and store appearance, and the [official WhatsApp connection](whatsapp.md#official-connection) | Writes of payment methods, delivery settings and sender; all of `catalog` and `store-appearance` | Settings pages (also «WhatsApp», `/settings/messaging`), appearance preview and catalog cards |
| `discounts.manage` | No | No | Promotions, free delivery from a minimum and the sellers' discount cap | `GET` and `PUT discounts/seller-cap` | «Descuentos»; the cap is a card of «Equipo» |
| `discounts.unlimited` | No | No | Giving a manual discount of any size. Without it the person is held to the sellers' cap, and can always lower or remove a discount | The discount of an order, on `orders` writes | The discount of a sale, an order and its review |
| `publications.manage` | No | No | Social publications and their sales view | — | Publications, TikTok callback |
| `payment_reader.use` | No | No | Sending the payments read on the phone | `POST wallet-payments` | — |
| `assistants.manage` | No | No | Connecting and keeping AI assistants | — | «Asistentes de IA», assistant authorization |
| `team.manage` | No | No | The team | `team` | «Equipo» |
| `branches.manage` | No | No | Branches and warehouses, and selling in any branch ([Branches](branches.md)) | `places` | «Sucursales» |

`images` (receipts and product photos share it), `GET /api/workplaces` (where the person works) and Inicio are open to any active person. The exact list of routes and pages is the table of the two coverage tests.

### Declaring a permission on a new route or page

Every private route declares a permission, also the ones every role uses, so another role is only a new entry in the map.

| What is added | How |
| --- | --- |
| API route | `requireApiPermission("…")` on the route or its router, mounted after `requireApiCompany`; `anyActivePerson` when any active person may use it. Then add the route to the table of `apps/core/src/composition/route-permissions.integration.test.ts` |
| Page | `requirePagePermission(context, "…")` in the loader and `requireActionPermission(context, request, "…")` in the action (`apps/core/app/page-access.ts`), with the route inside `private-section.tsx` in `routes.ts`. A restricted page needs a loader even with nothing to load, because a client navigation to a page without one never reaches the server. Then add it to `apps/core/src/composition/page-permissions.integration.test.ts` |
| Client of a private page | `requestJson` or `requestFile` inside a TanStack Query query or mutation ([Requests from the browser](frontend-development.md#requests-from-the-browser)), so a deactivation or role change under an open screen leaves it |
| Something a feature adds | `requireApiFeature`, `requirePageFeature` or, for a page without a person, `requirePublicFeature` |

Both coverage tests fail for a route or page that declares nothing. Permissions are enforced where a request enters core (API route, web loader, web action), not inside each use case: cancelling and voiding have only those entries, and assistants are closed as a whole by `assistants.manage`. A guard in the app only hides; core decides.

| Refusal | Answer |
| --- | --- |
| API route without the permission | `403 PERMISSION_DENIED` |
| Data request of a panel screen (`Accept: application/json`) without a session, or of a deactivated person | `401 UNAUTHENTICATED` or `403 ACCESS_DEACTIVATED` in JSON; a page or a form redirects to sign in or to the deactivated screen. A followed redirect would reach the screen as a successful HTML page |
| Page without the permission | «No tienes acceso a esta sección», «Pídeselo a quien administra la tienda.» and **Ir a Inicio**, with the menu on screen. It never shows part of the section |
| Action sent from an old screen | Nothing is saved, «Tu rol ya no permite esta acción.» and the screen takes the new access |
| Feature off, API or page | `403 FEATURE_OFF`; the page says «Esta función no está activada en tu negocio.» with **Ir a Inicio** |
| Feature off, public page | `404`, like a page that does not exist |

## What the seller sees

What the seller cannot do is hidden, not disabled: a disabled button invites tapping and explaining, and the seller's screen reads complete by itself.

| Place | Seller's version |
| --- | --- |
| Web menu | Inicio, Productos, Ventas, Clientes; with [in-store sale](cash-register.md) on, also «Venta en tienda» and «Caja» |
| Manual discount (web and mobile) | With a cap: «Tu máximo para este pedido», and a higher one is refused. Without a cap: no action to give one; an existing one can be lowered or removed |
| Mobile tabs | Inicio, Productos, Pedidos, WhatsApp; no Configuración |
| Mobile Inicio | Without **Agregar producto** and without the payment reader indicator; with [in-store sale](cash-register.md#in-the-app) on, the rows «Venta en tienda» and «Caja» |
| Product list | Same list, search and filters; without creating, **Gestionar categorías** or **Nuevo ajuste** |
| Product page | A read-only page: photos, name, description, categories, «Oculto» when it applies, and each variant with sale price, volume prices, stock, SKU and status. Label printing stays. No «Precio de compra» label |
| Movimientos de stock | Visible, without **Nuevo ajuste** |
| Order | Without **Cancelar pedido** and **Anular pago**, also on a cancelled order. With a confirmed payment it says «Si un pago tiene un error, pide a quien administra la tienda que lo anule.» |
| Links from an order to settings or to creating a product | Not shown. Where the link was the remedy, the text says «Pídeselo a quien administra la tienda.» |
| WhatsApp link screen | Its hints about missing products or photos, without **Ir a Productos** and with «Pídeselo a quien administra la tienda.» |
| Label printing | Without **Cambiar remitente**; prints with the current sender. Sets up the store's printer of their branches from the Productos header or during a print |

| Rule | Reason |
| --- | --- |
| The purchase price never reaches a seller's browser or phone in any answer: core sends it `null`. The delivery cost of an order stays visible | «Cost» is the product's purchase price; dispatching needs the delivery cost |
| A seller changes no stock count by hand; selling, shipping, delivering and editing an order move stock as usual | The count follows the sales |
| A seller may reject a buyer's receipt | A reported payment is not counted yet and the buyer can send it again |
| A seller may issue sale documents; their fiscal data is configuration | It completes the sale while the customer waits |
| Removing products from an order is editing it and stays allowed | An order never ends without products, so it is not a cancellation |

### Warehouse keeper's version

Web menu Inicio and Productos; app tabs Inicio and Productos, with an Inicio without orders. Products open read-only, without purchase price, with **Nuevo ajuste** in the stock movements, and only their warehouses' stock. They see no order, customer, payment, register or chat, type no stock count and print product labels on the printer chosen on their phone. The web menu shows Ventas only with `orders.view` and Clientes only with `customers.manage`.

## Team

The team is managed on the web only, also from a phone's browser: it is occasional work. Joining is on web and app.

| Aspect | Rule |
| --- | --- |
| Page «Equipo» | «Personas» (name, email, role, «Acceso desactivado»), active first and then by name; the own row says «Tú» and has no actions. Row actions **Editar acceso** and **Desactivar**; a deactivated row only **Reactivar**. With branches and warehouses on, a seller shows their branches, a warehouse keeper their warehouses and an administrator «Todas las sucursales» |
| Branches and warehouses | With the feature on, **Editar acceso** and the invitation ask them with the role: at least one branch for a seller («Elige al menos una sucursal.») and one warehouse for a warehouse keeper («Elige al menos un almacén.»). The only one comes chosen, and a new seller's invitation starts in the main branch. With more than one, a notice says the app needs its latest version to sell or adjust in several. An administrator keeps no assignment |
| Feature off | Places are not asked: a seller keeps theirs or gets the main branch, and «Almacenero» is offered only to whoever already is one |
| Invitations list | «Invitaciones pendientes»: email, role, expiry, **Reenviar** and **Cancelar invitación**. An expired one stays as «Vencida» so the administrator notices the person never joined |
| Own access | Nobody changes their own role or deactivates themselves; another administrator does it. It keeps an active administrator with a rule that is easy to understand |
| Last administrator | No change may leave the business without an active administrator, also when two demote each other at once: the second gets «La tienda necesita al menos un administrador activo.» |
| One business per account | Whoever already has one joins another with a different email |
| Invitation | One per email and business; inviting again replaces role and expiry. Removed when accepted or cancelled |
| Email comparison | Ignores case and surrounding spaces |
| Email already in the team | Not invited: «… ya está en tu equipo.», or the offer to **Reactivar** |
| Email with another business | Same answer as any email, so inviting does not reveal who uses Yoyos |
| Validity | 7 days (`TEAM_INVITATION_DAYS`); resending starts them again, so a forgotten invitation does not let someone in months later |
| Sending limit | 20 invitation emails per business per day, resends included (`TEAM_INVITATION_EMAILS_PER_DAY`), so Yoyos does not serve to mail strangers |
| Inviter who loses access | Their invitations stay: they belong to the business |
| Email language | The one the administrator is using. If it cannot be sent, the invitation stays pending with «Guardamos la invitación, pero no pudimos enviar el correo.» |
| Reactivating | No confirmation; the person returns with the role and the branches or warehouses they had |

The deactivation and role dialogs warn in conditional («si…»), because Yoyos does not check which phone carries the chats or the payments: a deactivation says that WhatsApp chats received on the person's phone will stop, that another person should link WhatsApp first and that pending sales should be sent first; demoting or deactivating an administrator in a country with payment reader says that the reading of Yape and Plin on their phone will stop; either change says their AI assistants will disconnect when they have any. Turning a person who attends chats into a warehouse keeper warns about their WhatsApp chats in the same way.

### Joining

The email is a notice, not a key: what lets a person join is having verified the invited address, so there is no token to forward or leak and the app finds the invitation without the link.

| Situation | What the person sees |
| --- | --- |
| Verified account without a business and a valid invitation | «Kira Store te invitó como Vendedor», the role's line, **Unirme**, **Crear mi propia empresa** and **Cerrar sesión**, in place of the company form. Several businesses are listed newest first; joining one ends the choice |
| Came from the email's link and there is none (another account, expired, cancelled) | The notice that there are no invitations for their email, above the company form. The origin survives registration, verification and sign-in |
| No invitation and did not come from the link | The company form alone |
| Invitations cannot be read | «No pudimos revisar si tienes invitaciones.» with **Reintentar** and no company form, because creating a company by mistake would prevent joining. While checking, the form never shows first |
| Account that already has a business, invited by another | «Tu cuenta ya pertenece a …» and to ask for an invitation to another email. The inviter is not told |
| Invitation no longer valid on **Unirme** | «Esta invitación ya no está disponible. Pide que te la envíen de nuevo.» |
| Joining twice, or after an answer was lost | Joined once |
| Creating a company while it has a valid invitation | Allowed; the invitation can no longer be accepted |

On web, `/invitations` is the email's link (without a session it goes to registration), `/register` with a verified account and no company goes there, and `/register?create=1` shows the company form.

## Deactivated access

A deactivated person sees «Tu acceso a Kira Store está desactivado», «Si crees que es un error, habla con quien administra la tienda.», **Volver a intentar** and **Cerrar sesión**, with no menu and no data of the business except their own unsent sales.

| Entry | Answer |
| --- | --- |
| Private pages, `/register`, TikTok callback | Redirect to `/access-deactivated`; no company form and no account connected |
| Assistant authorization | That screen's text, with no way to authorize |
| Any private API route, `POST /api/company`, `/api/invitations`, link QR socket | `403 ACCESS_DEACTIVATED` |
| `GET /api/me` | `200` with the deactivated status |
| Chat notices | None is sent to their devices; receiving resumes on reactivation |

On their phone the app stops receiving WhatsApp messages and reading payments as on sign-out, deleting nothing local. The business receives again when another active person links WhatsApp, and reads payments on an administrator's phone.

## When a change applies

| Aspect | Behavior |
| --- | --- |
| Role, deactivation, feature | From the next request, in sessions already open and in connected assistants; nobody signs in again |
| A screen already open | Keeps what it loaded until the person acts, reloads or returns to the app. What was shown cannot be withdrawn |
| A refused request of an open panel screen | A deactivation goes to the deactivated screen and a refused role loads the page again with «Tu rol ya no permite esta acción.». An expired session or a feature that is off keeps the screen and what was typed, and says why where the screen reports it: leaving would lose the person's work |
| An action already accepted | Finishes |
| App | Asks for its access again on returning to it and on a refusal by role, deactivation or feature, without unmounting the screen; a network or server failure keeps the current one |
| Open WhatsApp linking QR | Rechecked on each heartbeat, so it closes within 30 seconds; a database failure keeps it open and asks again |
| AI assistants | Only an administrator authorizes or keeps a connection. A person's connections are deleted on role change (changing only branches or warehouses keeps them), deactivation and reactivation, so access given to an external agent is never revived without authorizing it again. The connection's read or write permission still limits separately ([AI assistants](assistants.md)) |
| Payment reader of a phone that loses the permission | Turns off and clears its queue of unsent read payments, also from the background task ([Payment reader](payment-reader.md)) |

## Unsent sales of a deactivated person

The app keeps a sale made without connection or whose answer was lost, and sends it by itself later.

| Situation | Behavior |
| --- | --- |
| The phone learns of the deactivation | It marks every kept sale of the business before showing the screen, and a marked sale is never sent by itself, so it is neither lost in silence nor registered twice |
| Deactivated screen | «No pudimos confirmar que esta venta llegó a Kira Store», with each sale's customer, products, quantities, total and payments, to show the administrator, who looks in Pedidos and registers it if missing. A name the phone did not keep reads «Producto 1». No send or discard |
| Access returns | The sale waits in «Nueva venta» as «Venta sin confirmar», with «Puede que ya esté registrada en Pedidos. Búscala antes de guardarla y, si ya está, descártala.», also next to the save button. If it had arrived, reviewing it opens the existing order |
| **Descartar venta** | Offered only on these sales, after confirming; without it one registered by hand would wait forever to be duplicated |
| Another person of the business on that phone | Sees the same card |
| Sale already refused by core for another reason | Listed and marked too |
| Role changed to seller | Sent as usual: administrators and sellers record sales |

**Accepted limit:** a phone that never learned of the deactivation (no connection, app not opened) sends its sale by itself after reactivation and can repeat one registered by hand. It is infrequent and the deactivation dialog asks to send pending sales first. An administrator corrects it by cancelling the repeated order while pending, voiding its payment and fixing stock by hand if needed.

## Account deletion

Deleting an account or a business is **on request**: nobody deletes anything with an action inside Yoyos. The person writes to Yoyos, Yoyos checks who they are and a person of Yoyos deletes it by hand. Reason: an administrator can deactivate the others, so a self-service deletion would let one person erase a whole business (founder, 2026-12-29). It is the only exception to never deleting people or payments, and to records keeping a person's name: in daily use payments are voided, people are deactivated and nobody deactivates themselves.

| Surface | Rule |
| --- | --- |
| App | «Cuenta», opened from Configuración by whoever has it and from Inicio by everyone else, has «Solicitar eliminación de cuenta» and «Política de privacidad». A person without a business or with deactivated access has both under «Cerrar sesión». The link only opens the web page: no password, no call to the server, nothing deleted on the phone. Google Play requires a visible path inside an app that creates accounts, and accepts a link |
| Web | [`yoyos.lat/eliminar-cuenta`](landing.md#account-deletion-page), public: how to ask, what to send, how identity is checked, what is deleted and by when |

### The command

Run on the server, or in the Coolify terminal of `yoyos-web`, after checking who asks. No route or assistant tool reaches it. It shows what will be deleted and deletes only after the account's email or the business's name is typed back, so it needs an interactive terminal.

| Where | Command |
| --- | --- |
| Production | `docker exec -it <yoyos-web container> pnpm account:delete account <email>` or `pnpm account:delete business <companyId>` |
| Local | `docker compose exec -e MIGRATION_DATABASE_URL=postgresql://core:core@db:5432/core web pnpm account:delete business <companyId>` |

| Target | What happens |
| --- | --- |
| An account without a business | Deleted whole |
| A person of a business that continues | The account is emptied: name, email, password, sessions, sign-ins, push devices, assistant connections and assigned places go; orders, payments, totals, stock and the others' access stay |
| The only active administrator | Refused: the whole business is deleted instead, with `business` |
| A business | Everything of it: every company table, its files, its queued jobs, its accounts and the business itself, boletas and facturas included. Another business is not touched |

| Rule | Reason |
| --- | --- |
| Before a business is deleted, every administrator is told, the deactivated ones included. The preview shows each person's role, creation date and whether they are deactivated | An administrator can deactivate the others and then ask alone |
| A business is deleted in one transaction, under a `FOR UPDATE` lock on its `Company` row; files and queued jobs go first, outside it | All or nothing, and running it again finishes what a failure left. No state «being deleted» is needed |
| It uses the administrator connection `MIGRATION_DATABASE_URL`, like the features command; every statement names the company | The app role cannot delete stock history or business features |
| An emptied `user` row keeps id, company, role, dates and `deletedAt`; its email becomes `deleted-<random uuid>@deleted.invalid` | Orders, stock and register reference it, and the real address can register again |
| Deleted people are in no list or check of the team | They are not members any more |
| Their name in records is stored empty and screens and tickets say «Cuenta eliminada» / «Conta excluída». A feature that copies a name adds its remover to `account-deletion/infrastructure/person-names.ts` | The copies are personal data too |
| A new table goes into `account-deletion/infrastructure/company-tables.ts`, and a company table also needs a row in `tests/support/company-data-seed.ts` | Integration tests fail otherwise, so nothing is forgotten |

Not deleted: boletas and facturas already sent to SUNAT and the invoicing provider; messages in WhatsApp and videos in TikTok; what phones saved until the app is uninstalled; files without an `Image` row (interrupted uploads) and copies still in Cloudflare's cache; database backups, until they expire; diagnostic logs, which hold internal identifiers only; and Yoyos' own sales record of the customer, unless they also ask for it.

## Business features

The list of features is closed and declared in code (`business-features/domain/feature.ts`). A feature is off for every business until Yoyos switches it on; no screen and no request can do it, and a business cannot read another's. Off means not shown, its actions refused and nothing run for it in the background; its data stays and returns when switched on. Without a person (public catalog, webhooks, workers) only the feature counts.

| Feature | What it switches on |
| --- | --- |
| `in_store_sales` («Venta en tienda») | The [in-store sale and cash register](cash-register.md): their screens and actions, the «Venta en tienda» origin filter and adding a «Tarjeta» payment method |
| `branches_and_warehouses` («Sucursales y almacenes») | [Branches and warehouses](branches.md): «Sucursales», assignments in «Equipo», the «Almacenero» role, a register per branch and stock per warehouse |
| `official_whatsapp` («WhatsApp oficial») | The [official WhatsApp connection](whatsapp.md#official-connection): the web menu entry and page «WhatsApp», connecting and disconnecting, and applying Meta's cuts; [what to do before switching it on](whatsapp.md#switching-the-official-connection-on-for-a-business) |
| `whatsapp_history` («Historial de WhatsApp») | Uploading the last 30 days of WhatsApp [history](whatsapp.md#history) from the seller's phone to Yoyos. No screen; [what to do before switching it on](whatsapp.md#switching-it-on-for-a-business) |
| `automatic_replies` («Respuestas automáticas») | The [automatic replies](automatic-replies.md) setting and the replies in the chat; [what to check before giving it](automatic-replies.md#setting) |

The application database role can only read the features table. The command writes it with the administrator connection `MIGRATION_DATABASE_URL`, never `DATABASE_URL`, and without it changes nothing.

`list <companyId>`, `on <companyId> <feature>` and `off <companyId> <feature>` are its three forms. It answers the business's name, the feature and its state before and after, refuses an unknown business or feature, and repeating it is harmless, so list the state before repeating after an unclear answer.

| Where | Command |
| --- | --- |
| Production | On the server, or in the Coolify terminal of `yoyos-web`: `docker exec <yoyos-web container> pnpm features:switch on <companyId> <feature>`. The container already has the variable; no credential is typed or added |
| Local | `docker compose exec -e MIGRATION_DATABASE_URL=postgresql://core:core@db:5432/core web pnpm features:switch list <companyId>` |

## Team changes and concurrency

Team changes of one business (invite, resend, cancel, role and places, access) and joining run one at a time under a `FOR NO KEY UPDATE` lock on its `Company` row, which does not block sales that reference it. The rules are checked on what is read under that lock, not on the access the request loaded. Email sending and grant revocation happen after commit; a failed revocation is logged, and the deleted connection already refuses the agent.

The team repositories use the tenant client, so reads and writes of `user` (a table without row-level security) join the transaction and filter by company explicitly. Invitations of an account across businesses are read by a `SECURITY DEFINER` function that takes the account id and resolves its verified email inside the database, so it cannot be asked about another email. Joining sends only the company, which selects the tenant read; the invitation of the account's verified email is what authorizes.

## Logs

`access_refused`, `team_invitation_saved`, `team_invitation_cancelled`, `team_invitation_limit_reached`, `team_member_joined`, `team_member_changed`, `member_places_changed`, `business_feature_switched`, and `assistant_connection_ended` with reason `access_changed`. `team_member_changed` is the only trace of who changed an access: Yoyos keeps the current role and state only. Emails, names and product data are not logged.

## Limits

- The daily invitation limit lives in the web process memory: it starts again on each deploy and multiplies with more instances. It only guards against abuse. Rejected: counting it in the database, a table and a write per email.
- The sale document routes and the store appearance's catalog cards refuse with the page guards, not with the data routes' `403 PERMISSION_DENIED`. Both roles issue documents today and the cards fall back to samples; a role without the permission would read a generic failure instead of the notice.
- An account with a business, or deactivated in one, joins another business only with a different email.
- Deleting a `Company` row with linked people fails a database check: the foreign key clears `companyId` but not the role.
- A sale with a manual discount, or a register closing, that read a person's name just before they deleted their account and is saved right after it keeps the name in that discount or that closing summary. Rejected: locking open shifts, which would make deletions compete with sales.
- Not offered: a history of access changes, team management in the app, moving an account between businesses.
