# Access: team, roles and business features

Each person of a business enters with their own account and a role, and an administrator takes their access away in one step. Yoyos switches a feature on or off for one business. Both apply on the person's next action.

A person can also [delete their account](#account-deletion), and with it a business that nobody else administers.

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
| Delete the account («Eliminar la cuenta», «Excluir a conta») | The person's account stops existing. Only its owner does it |
| Delete the business («Eliminar el negocio», «Excluir o negócio») | Delete the account of its only active administrator and everything of the business. The interface never says «cerrar», which next to «Cerrar sesión» reads as reversible |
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
| `orders.view` | Yes | No | Seeing every order of the business, and the payment methods, delivery options and label sender that selling uses | `GET` of `orders` (not the link message), `company/payment-methods`, `delivery-settings`, `company/dispatch-sender` | Order list, count and detail |
| `orders.sell` | Yes | No | Creating and editing any order, whoever recorded it: products, delivery, customer, notes, review, checkout link | Other `orders` writes; `GET orders/:orderId/link-message` | New sale; saving an order; [in-store sale and register](cash-register.md) |
| `orders.dispatch` | Yes | No | Shipping, delivering, labels, courier files, the [store's label printer](dispatch-preparation.md#stores-printer) | Ship, deliver, shipping; `dispatch-labels`, `courier-upload-files`, `label-printer` | Ship and deliver of an order |
| `payments.record` | Yes | No | Recording, approving, rejecting and matching payments | Register, reject, wallet candidates and match | The same operations of an order |
| `sale_documents.issue` | Yes | No | Issuing, viewing and sending boletas, facturas and notas de venta | — | Sale documents of an order |
| `customers.manage` | Yes | No | Seeing and editing customers | `customers` | Customer list and detail |
| `chats.attend` | Yes | No | Linking WhatsApp, [answering buyers](whatsapp.md#answering) from the phone, answering the reader's questions, chat notices | `messages`, `contacts`, `push-devices`, `seller-notices`, `whatsapp-link/qr` and its socket | Link dialog |
| `products.view` | Yes | Yes | Products and stock movements, without cost | `GET` of `products`, variants and `stock` | Product list, product and variant pages, stock movements |
| `dashboard.view` | No | No | What to resolve and today's figures on Inicio ([Dashboard](dashboard.md)) | — | Inicio's blocks; without it the page shows only the greeting |
| `orders.cancel` | No | No | Cancelling an order | `orders/:id/cancel` | Cancel of an order |
| `payments.void` | No | No | Voiding a confirmed payment or a register expense, and seeing earlier shifts | `orders/:id/payments/:paymentId/void` | Void of an order; **Anular gasto** and «Turnos anteriores» |
| `products.manage` | No | No | Creating and editing products, variants and categories | Writes of `products` and variants | New, edit and categories; product and variant actions |
| `products.view_cost` | No | No | Seeing the purchase price | — | — |
| `stock.adjust` | No | Yes | Changing a count by hand | `POST stock/adjustments` | New adjustment |
| `settings.manage` | No | No | Payment methods, delivery, label sender, invoicing, catalog and store appearance | Writes of payment methods, delivery settings and sender; all of `catalog` and `store-appearance` | Settings pages, appearance preview and catalog cards |
| `discounts.manage` | No | No | Promotions, free delivery from a minimum and the sellers' discount cap | — | «Descuentos» |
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
| Mobile Inicio | Without **Agregar producto** and without the payment reader indicator |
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

A person deletes their own account with their password, from the app or from a public web page; nobody deletes another's. There is no undo and no grace period. It is the only exception to never deleting people or payments, and to records keeping a person's name: in daily use payments are voided, people are deactivated and nobody deactivates themselves. Reason: Google Play requires an app that creates accounts to delete them, from inside the app and from a web link, and does not accept deactivation.

What a deletion covers follows from who else is there, and is computed again under the company's lock: a person who was shown one case and no longer is in it deletes nothing (`DELETION_SCOPE_CHANGED`).

| Scope | Who | What happens at once |
| --- | --- | --- |
| `account` | No business | The account is deleted whole |
| `membership` | Anyone in a business except its only active administrator, deactivated people included | The account is emptied and the business continues |
| `company` | The only active administrator, whoever created the business | Every account of the business is emptied, deactivated ones included; pending invitations go, the catalog goes offline, its subdomain is free and the company is marked with `deletionRequestedAt` |

| Rule | Reason |
| --- | --- |
| Only the last active administrator deletes the business; while there is another, each deletes only their own account. To delete it, the others are first deactivated in «Equipo» | Nobody erases the work of others, and no owner role is needed: Yoyos does not store who created a business |
| A seller, a warehouse keeper or a deactivated person deletes only their own account. A deactivated administrator does not count as active | They must not affect the store's orders or team |
| Deleting a business deletes everything, payments, boletas and facturas included | Deleting the account deletes its data |
| The team's accounts are deleted with the business, at once, and their emails can register again, as new and empty accounts | One rule for every account and no intermediate state to explain |
| Orders, payments, totals, stock and the others' access do not change when one person leaves. Only what ran on their phone or account stops: the WhatsApp linked there, the payment reader there and their AI assistants. The store receives no notice | The person is warned before confirming, and another person links, activates or connects again |
| Pending invitations to a deleted email from other businesses stay and expire as usual | They belong to the inviting business |
| Nobody emails the team of a deleted business; signing in answers like any email without an account | The administrator warns them and the public page explains it, without revealing which emails had an account |

### Where it is asked

| Surface | Rule |
| --- | --- |
| App | «Cuenta», opened from Configuración by whoever has it and from Inicio by everyone else, shows «Eliminar mi cuenta» and «Política de privacidad». A person without a business or with deactivated access has both under «Cerrar sesión», and the access screen shows the policy before an account exists. The app has its own screen, instead of opening the web page, because it can also clear the phone and unlink WhatsApp |
| Web `/delete-account`, also per language | Public, for whoever has uninstalled the app; the privacy policy links it and Play Console receives it ([Google Play](google-play.md)). The panel does not link it. Without a session it explains who can ask, what is deleted and when, and what is kept |
| Proof | Signing in with a verified email, and the password again when confirming, so an unlocked phone is not enough. There is no form without a session: whoever cannot sign in writes to the privacy contact, who checks who they are first |

### What is warned before confirming

| Case | Also warned, only when it applies |
| --- | --- |
| Leaving a business that continues | Another administrator keeps it open, and how to delete it instead; chats of a WhatsApp linked on their phone stop; its payment reading stops; AI assistants disconnect. Conditional, as in the [team dialogs](#team) |
| Deleting a business | The term of 30 days; the team's accounts go too; boletas and facturas are deleted, SUNAT may ask for them, and where to download them one by one on the web; how many are not confirmed yet |
| App, with something unsent on the phone | Sales or messages not sent will be lost. A deactivated person is told their sales will not be sent by themselves |

Unconfirmed boletas and facturas warn and do not block: one that never settles would prevent deleting forever. Deleting the business stops sending and checking them; one already handed to the invoicing provider finishes there.

### Lost answers

A confirmation without an answer is never repeated: the only action is «Comprobar», which asks by account id whether the account still exists. A closed session is no proof, because a password reset also closes it. Nothing is sent without connection, and the screen then says the account was not deleted.

### The phone after deleting

The app clears what Yoyos keeps on the phone: the WhatsApp link, chats and native state, notices, payment reader, payment methods, unsent sales and additions, chosen branch, printer, label images and session. A step that fails does not stop the others; the confirmation then says to uninstall the app. Normal sign-out is unchanged.

Before sending the request the app saves a marker tied to that account, so a clean-up interrupted by closing the app finishes later. The marker never acts on another account:

| Moment | Behavior |
| --- | --- |
| The app starts with an unanswered request | It asks whether the account exists, and clears only when it does not. Without an answer nothing is cleared |
| Someone signs in | The marker is settled first, in one attempt, and removed before the credentials are sent. If it cannot be removed, they are not sent |
| The marker cannot be read | Nothing is cleared, and the next sign-in removes it |
| It becomes unreadable between the request and its confirmation | The session ends, nothing else is cleared and the confirmation says to uninstall |

Reason: leaving old data behind, encrypted and out of view, is better than deleting an active account's data.

Other phones of the business, and this one when the deletion was asked on the web, get a `401` and the sign-in screen; what they saved stays until the app is uninstalled. The app does not hand its data to Android's automatic backup.

### Data after the deletion

A deleted business loses access at once and its data is erased by a worker job that starts within 5 minutes and must finish within 30 days; an unfinished deletion alerts Yoyos from the third day ([Persistence](persistence.md#retention-and-cross-company-reads)). The 30 days leave room to repeat what fails, so no database copy may outlive them.

| Kept | Until when |
| --- | --- |
| A deleted person's records in a store that continues, without name or email | While the store exists |
| Diagnostic logs, with internal identifiers only | The log provider's retention |
| Boletas and facturas already sent, at SUNAT and the invoicing provider | Under their rules |
| Messages in WhatsApp and videos in TikTok | Yoyos never deletes there |
| What Yoyos holds as the seller's vendor: the sales record and the sales conversations | Deleted on request to the privacy contact; it is not data of the app |

### Core rules

| Topic | Decision and reason |
| --- | --- |
| Emptied account | The `user` row keeps id, company, role, dates and `deletedAt`, because orders, stock and register reference it. Its email becomes `deleted-<random uuid>@deleted.invalid`, so the real one can register again and nobody can take the new one beforehand |
| What goes with it | Sessions (an open one answers `401` on its next request), sign-ins, password resets, push devices, assistant connections and their tokens, branches and warehouses. An assistant's registration (`oauthClient`) stays without naming the person, because it can serve others |
| Lock | Deleting a business takes `FOR UPDATE` on `Company` from the start: it waits for sales in flight and holds new ones until the commit. The other scopes lock like a team change |
| Deleted people | They are in no list or check of the team, and neither is their access |
| Their name in records | Stored empty, and screens and tickets say «Cuenta eliminada» / «Conta excluída»: in orders, discounts, stock movements and the register. The copies kept inside stored data (discounts, their undo records and closed shift summaries) are emptied in the deletion's transaction; a feature that copies a name adds its remover to `account-deletion/infrastructure/person-names.ts`. Two deleted people cannot be told apart. A discount or a shift closing that read the name right before the deletion and is written after it keeps it ([Limits](#limits)) |
| Attempts | 10 per person in 15 minutes (`ACCOUNT_DELETION_ATTEMPTS`), in the web process memory |

| Route (`/api`) | Who | Answers |
| --- | --- | --- |
| `GET account-deletion` | Any person with a verified email, with or without business, deactivated included | The scope and what to warn about |
| `POST account-deletion` | The same | `{ deleted }`; refusals in `shared/contracts/account-deletion.ts` |
| `POST account-deletion/check` | No session | Whether the account with that id still exists, for a client that lost the answer. 30 per minute per IP |

Logs: `account_deleted`, `account_deletion_refused` and `account_deletion_failed`, with ids only.

## Business features

The list of features is closed and declared in code (`business-features/domain/feature.ts`). A feature is off for every business until Yoyos switches it on; no screen and no request can do it, and a business cannot read another's. Off means not shown, its actions refused and nothing run for it in the background; its data stays and returns when switched on. Without a person (public catalog, webhooks, workers) only the feature counts.

| Feature | What it switches on |
| --- | --- |
| `in_store_sales` («Venta en tienda») | The [in-store sale and cash register](cash-register.md): their screens and actions, the «Venta en tienda» origin filter and adding a «Tarjeta» payment method |
| `branches_and_warehouses` («Sucursales y almacenes») | [Branches and warehouses](branches.md): «Sucursales», assignments in «Equipo», the «Almacenero» role, a register per branch and stock per warehouse |
| `whatsapp_history` («Historial de WhatsApp») | Uploading the last 30 days of WhatsApp [history](whatsapp.md#history) from the seller's phone to Yoyos. No screen; [what to do before switching it on](whatsapp.md#switching-it-on-for-a-business) |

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
- The WhatsApp database and link are one per phone: deleting an account from a phone shared with another business loses that business's messages not yet sent and unlinks its active WhatsApp. Rejected: deleting one business's part of the local database, for a rare case.
- A direct phone-to-phone transfer may still copy app files; their keys stay on the old phone.
- Only Android deletes the native WhatsApp state; elsewhere the confirmation says the phone was not cleared.
- Not offered: a history of access changes, team management in the app, moving an account between businesses.
