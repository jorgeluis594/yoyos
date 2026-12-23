# Features per business and user roles: product definition

**Status:** definition ready to implement; the review gate approved it in round 3 and answered its four questions (the founder confirms them in the pull request). 2026-12-22. Todoist task `6jFQ7xmPcXpvvCcV`, whose description fixes the scope. Today every registration creates its own company, every person of a company can do everything, and every company gets the same product. Changes the access rules stated in [assistants.md](../assistants.md), [products.md](../products.md), [orders.md](../orders.md), [social-publications.md](../social-publications.md), [payment-reader.md](../payment-reader.md) and [notifications.md](../notifications.md).

## Problem and situation

Rosa runs «Kira Store» and Ana answers the chats in the afternoon. Ana cannot have her own access: if she registers, Yoyos makes her create another company, so Rosa gives her the password of her own account. From then on Ana sees what each polo cost, can void a payment, cancel an order or change the wallet number buyers pay to, and every order says Rosa sold it. When Ana leaves, Rosa has to change the password and sign in again on every device.

Separately, Jorge cannot give a capability to the one business that needs it: whatever is released reaches every business.

## Goal

The administrator gives each person of the team their own access with a role, and takes it away in one step. Jorge switches a feature on or off for one business. Both apply on the person's next action.

Hypothesis: businesses with a team stop sharing one account. It would show in the number of businesses with two or more active people, and in orders recorded by someone other than the person who created the business.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator setting up the team | Invite, choose the role, change it, deactivate | Web, also from the phone's browser |
| Invited person with no business yet | Join the business instead of creating one | Web and mobile app |
| Seller answering a chat with the customer waiting | Sell, collect and dispatch without seeing what is not theirs | Web and mobile app |
| Person whose access was removed | Understand why nothing opens | Web and mobile app |
| Administrator who uses an AI assistant | Keep using it as today | Their AI assistant |
| Jorge, enabling a feature for one business | Switch it and see the result | Documented command |

## First-version scope

- Two fixed roles, Administrador and Vendedor, one per person.
- Team page on the web: invite by email, resend or cancel an invitation, change a role, deactivate, reactivate.
- Joining from an invitation on web and mobile.
- The seller's version of every existing screen on web and mobile.
- The role limit on AI assistants.
- Features per business: a closed list declared by Yoyos, switched per business by command. The list ships empty.
- Spanish and Portuguese for every new text.

Order of the slices: (1) the common load of person, role, business and features, with everyone as administrator and nothing changed on screen; (2) what the seller can and cannot do; (3) team and invitations; (4) switching features by command. All of them reach `main` in one pull request.

Meeting points for later work: a Despacho role is added only by stating its permissions; multi-warehouse is added only by declaring its feature and asking for it where it applies.

## Out of this version

- Despacho role, custom roles, permissions by checkbox, several roles per person, access per store, feature packages, billing, a screen to manage features, multi-warehouse. Decided in the task.
- Managing the team inside the mobile app. Trigger: administrators asking for it.
- One account in several businesses, or moving an account from one business to another. Trigger: a real person who works for two businesses. **Real risk:** someone who already registered a business with their email, or was deactivated in one, needs another email to join a different one.
- A history of role changes and deactivations. Trigger: an administrator asking who changed an access.
- Showing which seller made each sale in lists or reports. Trigger: administrators asking to compare sellers. The order already keeps its seller.
- Copying the catalog link outside Configuración. Trigger: sellers asking for it. Until then the administrator gives them the link, which is public and does not change on its own.

## Flow

**Inviting and joining (usual path)**

1. Rosa opens **Equipo** in the web menu and taps **Invitar persona**.
2. She types `ana@gmail.com`. The role is already «Vendedor». She taps **Enviar invitación**.
3. Ana receives the email «Kira Store te invitó a Yoyos». It says to enter with `ana@gmail.com` and has the button **Unirme a Kira Store**.
4. The button opens Yoyos. Ana creates her account with that email, verifies it and signs in, as in any registration today.
5. Instead of the form to create a company she sees «Kira Store te invitó como Vendedor». She taps **Unirme** and lands on Inicio.
6. In **Equipo**, Ana moves from «Invitaciones pendientes» to «Personas» with her name.

The email is a notice, not a key. What lets Ana join is having verified the invited address, so she can also install the app, register with that email and find the same invitation without opening the link.

**Alternative paths**

- **Ana already has an account without a business:** she signs in and sees step 5.
- **Ana's account already has a business:** the email's button shows «Tu cuenta ya pertenece a Moda Ana.» with «Para unirte a Kira Store, pide que te inviten con otro correo.». Nothing changes in either business. Rosa is not told: her invitation stays pending until it expires or she cancels it.
- **She opens the link with another account:** «No hay invitaciones para luis@gmail.com. Si te invitaron con otro correo, cierra sesión y entra con ese.» with **Cerrar sesión**.
- **Expired or cancelled:** the invitation is no longer offered and the page says «No hay invitaciones para ana@gmail.com. Si esperabas una, pide que te la envíen de nuevo.». On a business-less account the form to create a company follows, as today.
- **She does not want to join:** **Crear mi propia empresa** opens today's form. The invitation is not deleted while it is valid, but once she creates a company she can no longer accept it.
- **She opens the link after joining:** she lands on Inicio.
- **Two businesses invited her:** both are listed, newest first, each with its **Unirme**. Joining one ends the choice.

**Deactivating**

1. Rosa taps **Desactivar** on Ana's row. The confirmation tells her what to do first if chats or pending sales depend on Ana's phone. She confirms.
2. Ana's next action, on any device, shows «Tu acceso a Kira Store está desactivado».
3. Ana's registered orders, payments and movements stay with her name.
4. If a sale never left Ana's phone, that screen shows it and asks her to tell the administrator.

**Switching a feature**

1. Jorge runs the documented command with the business's id, the feature and on or off.
2. The command answers the business's name, the feature, and its state before and after.
3. The next request of that business, with or without a person, already follows the new state.

## Screens

### Web

**Equipo:** menu entry above «Asistentes de IA», administrators only.

- Main action **Invitar persona**.
- «Personas»: name, email, role and, when it applies, «Acceso desactivado». Active first, then by name. The administrator's own row says «Tú» and has no actions.
- Row actions: **Cambiar rol**, **Desactivar**; on a deactivated row only **Reactivar**.
- «Invitaciones pendientes»: email, role, «Vence el 29/12/2026», **Reenviar** and **Cancelar invitación**. An expired one stays listed as «Vencida» with the same actions, so the administrator notices that the person never joined. Hidden when there are none.
- States: placeholder while loading; alone, «Por ahora solo estás tú. Invita a tu equipo para que cada persona entre con su propia cuenta.»; failure, «No pudimos cargar tu equipo.» with **Reintentar**. Everyone is listed, without pages.
- Success toasts: «Ana Pérez ahora es Administrador.», «Desactivaste el acceso de Ana Pérez.», «Ana Pérez puede entrar de nuevo como Vendedor.», «Enviamos de nuevo la invitación a ana@gmail.com.», «Cancelaste la invitación de ana@gmail.com.».
- **Cancelar invitación** asks «¿Cancelar la invitación de ana@gmail.com?» with «Ya no podrá unirse a Kira Store con ella.» and the buttons **Cancelar invitación** and **Mantener invitación**. **Reenviar** does not ask.
- While an action is being sent its button shows progress and that row accepts no other.

**Invitar persona (dialog):** «Correo» and «Rol», with one line under each role: Vendedor «Atiende chats, vende, registra pagos y despacha. No ve costos ni configuración.»; Administrador «Ve y hace todo, incluso administrar el equipo.». Button **Enviar invitación**. Closing with an email typed asks before discarding.

**Cambiar rol (dialog):** the two roles with the same lines and **Guardar rol**. When an administrator becomes seller and has connected assistants it adds «Sus asistentes de IA se desconectarán.». When an administrator becomes seller in a country with payment reader it also adds «Si Yoyos lee los pagos de Yape y Plin en su celular, dejará de recibirlos. Para no perderlos, activa antes el lector de pagos en el celular de un administrador.».

**Desactivar (confirmation):** «¿Desactivar a Ana Pérez?», buttons **Desactivar a Ana Pérez** and **Mantener acceso**. Plain sentences, in this order:

- Always: «No podrá entrar a Kira Store desde ningún dispositivo. Sus ventas ya registradas se conservan.»
- Always: «Si Yoyos recibe los chats de WhatsApp desde su celular, dejará de recibirlos. Para no perderlos, vincula antes WhatsApp en el celular de otra persona del equipo.»
- When the person is an administrator, in a country with payment reader: the payment reader sentence of **Cambiar rol**.
- Always: «Antes de desactivar, pídele que abra la app con conexión para enviar las ventas que tenga pendientes.»
- When it applies, the assistants sentence.

The dialogs speak in conditional («si…») because Yoyos does not check which phone carries the chats or the payments. Reason: the administrator knows whose phone it is, and the notice is enough to act before confirming.

**Reactivar:** no confirmation. The person returns with the role they had and can be changed afterwards.

**Section without permission:** a seller who opens the address of a section that is not theirs sees «No tienes acceso a esta sección» with «Pídeselo a quien administra la tienda.» and **Ir a Inicio**. It never shows part of the section.

### Web and mobile app

**Invitation:** title «Kira Store te invitó como Vendedor», the role's line, **Unirme** and the secondary **Crear mi propia empresa**, plus **Cerrar sesión**. It takes the place of the company form while there is a valid invitation. If invitations cannot be read it says «No pudimos revisar si tienes invitaciones.» with **Reintentar**, and does not show the company form: creating a company by mistake would prevent joining. While checking it shows «Revisando si tienes invitaciones…» and never the company form first. While joining, **Unirme** shows progress and the other buttons are disabled.

**Access deactivated:** full screen, «Tu acceso a Kira Store está desactivado», «Si crees que es un error, habla con quien administra la tienda.», **Volver a intentar** and **Cerrar sesión**. **Volver a intentar** shows progress while it asks again; if there is no connection it says so and the screen stays. No menu and no data of the business, except the person's own unsent sales.

**Unsent sales in that screen (mobile app):** when the phone keeps sales of that business without confirmation, it adds «No pudimos confirmar que esta venta llegó a Kira Store» («estas 2 ventas llegaron» when several) and «Muéstrasela a quien administra la tienda para que revise si está en Pedidos y, si falta, la registre.». Each sale shows its customer, products with their combination and quantities, total and recorded payments: what is needed to register it. It offers no action to send or discard. A name the phone did not keep with the sale is left out, and a product without it reads «Producto 1», «Producto 2»; the quantities, the total and the amount of each payment are always shown. To be resolved in implementation: keeping those names with each new sale, which the phone does not do for all of them today.

### What the seller sees where something is restricted today

An action the seller cannot do is not shown, rather than shown disabled. Reason: a disabled button invites tapping and explaining; the seller's screen reads complete by itself.

| Place | Seller's version |
| --- | --- |
| Web menu | Inicio, Productos, Ventas, Clientes. No Publicaciones en redes, Entregas, Medios de cobro, facturación settings, Apariencia de la tienda, Catálogo, Equipo or Asistentes de IA |
| Mobile tabs | Inicio, Productos, Pedidos, WhatsApp. No Configuración |
| Web Inicio | Unchanged: it only greets |
| Mobile Inicio | Without **Agregar producto** and without the payment reader indicator. **Cerrar sesión** stays there |
| Product list | Same list, search and filters; without creating, **Gestionar categorías** or **Nuevo ajuste** |
| Product page | A read-only page instead of the form: photos, name, description, categories, «Oculto» when it applies, and each variant with sale price, volume prices, stock, SKU and status. Label printing stays. No «Precio de compra» label, not even empty |
| Movimientos de stock | Visible, without **Nuevo ajuste**. It carries no cost |
| Order | Without **Cancelar pedido** and **Anular pago**, also on a cancelled order. Everything else as today |
| Links from an order to settings or to creating a product | Not shown. Where the link was the remedy, the text says «Pídeselo a quien administra la tienda.» |
| Payments of an order | Under the rows, when there is a confirmed payment: «Si un pago tiene un error, pide a quien administra la tienda que lo anule.» |
| Clientes | Complete, including **Editar datos del cliente** |
| WhatsApp link screen | Its hints about missing products or photos stay, without **Ir a Productos** and with «Pídeselo a quien administra la tienda.» |
| Label printing | Without **Cambiar remitente**; prints with the current sender |

Reports have no screen of their own today: sales figures live in the assistants' sales tools and in the weekly view of Publicaciones en redes, which crosses publications with sales. Both are for administrators.

## Rules

### Roles

| Aspect | Behavior |
| --- | --- |
| Who is administrator | Every existing user and whoever creates a business. An invited person gets the role in the invitation |
| Orders | The seller sees and edits every order of the business, whoever recorded it: products, delivery, customer, notes, checkout link, shipping and delivering |
| Payments | The seller records payments and approves buyer reports. Voiding a confirmed payment is for administrators |
| Rejecting a buyer's receipt | Allowed to the seller: a reported payment is not counted yet and the buyer can send the receipt again |
| Boletas, facturas and notas de venta of an order | The seller issues, views and sends them; the fiscal data is configuration |
| Cancelling an order | Administrators only. Removing products from an order is editing it and stays allowed; an order never ends without products |
| Product cost | The variant's purchase price. It never reaches the seller's browser or phone, in any answer, including products inside orders, searches and labels. The delivery cost of an order is not product cost and stays visible, because dispatching needs it |
| Stock | The seller changes no count by hand. Selling, shipping, delivering or editing an order keeps moving stock as today |
| Data a seller needs from settings | Payment method names, delivery options and rates, and the label sender are read where selling uses them. They cannot be changed |
| Customers | The seller sees and edits them as today, in the section and in the order |
| Chats | The seller links WhatsApp on their own phone, reads and answers the reader's questions, and reviews orders as today |
| Payment reader | Administrators only, because it is configuration and because a seller's phone would send their personal Yape income to the business. A phone whose user becomes a seller stops sending read payments, and Yoyos refuses any that arrive |
| How a permission is asked | By what is being done, never by the role's name. All permissions of all roles are stated in one place |

### Team

| Aspect | Behavior |
| --- | --- |
| Own access | Nobody changes their own role nor deactivates themselves. To leave the role, another administrator does it. Reason: it keeps at least one active administrator with a rule that is easy to understand |
| Last administrator | Yoyos refuses any change that would leave the business without an active administrator, also when two administrators demote each other at the same moment: the second one is refused |
| One business per person | An account belongs to one business. Whoever already has one joins with another email |
| Invitation | One valid invitation per email and business. Inviting the same email again replaces the role and the expiry |
| Validity | 7 days, initial value. Resending starts them again. Reason: a forgotten invitation must not let someone in months later |
| Email comparison | Ignores case and surrounding spaces: `Ana@Gmail.com ` is `ana@gmail.com` |
| Email already in the team | Not invited: «Ana Pérez ya está en tu equipo.», or, when deactivated, «El acceso de Ana Pérez está desactivado.» with **Reactivar** |
| Email with another business | The administrator gets the same answer as with any email. Reason: inviting must not reveal who uses Yoyos |
| Sending limit | 20 invitation emails per business per day, resends included, initial value. Reason: Yoyos must not serve to send mail to strangers |
| Inviter who loses access | Their pending invitations stay valid: they belong to the business. Another administrator can cancel them |
| Language of the email | The one the administrator is using |

### When a change applies

| Aspect | Behavior |
| --- | --- |
| Role, deactivation, feature | From the next request, in sessions already open on every device and in connected assistants. Nobody has to sign in again |
| A screen already open | Keeps what it had loaded until the person acts, reloads or returns to the app; then it takes the new access. What was already shown cannot be withdrawn |
| An action already accepted | Finishes. Example: Ana saved a sale one second before being deactivated; the sale exists |
| Action refused because the role changed | Nothing is saved. «Tu rol ya no permite esta acción.» and the screen takes the new access |

### Sales that did not leave the phone

The mobile app keeps a sale when it was made without connection or its answer was lost, and sends it later by itself.

| Aspect | Behavior |
| --- | --- |
| Person deactivated before it is sent | Yoyos does not accept it. The app stops sending it by itself, keeps it on the phone and shows it on the access deactivated screen |
| Who is told | The administrator, before confirming, by the deactivation dialog; and the person, on opening the app, by that screen. Yoyos cannot tell the administrator that a specific sale is missing, because it never learned of it |
| How the business gets it | The administrator looks for it in Pedidos and registers it if it is missing. The answer may have been lost after saving it, so it is always looked for first |
| Person reactivated | The sale is not sent by itself: it waits in «Nueva venta», where refused sales wait today, and is saved only if the person confirms. Reason: the administrator may have registered it already. If that same sale had arrived, reviewing it opens the existing order and does not duplicate it |
| What the waiting sale says | Its card is titled «Venta sin confirmar», not «Venta no guardada», and says «Puede que ya esté registrada en Pedidos. Búscala antes de guardarla y, si ya está, descártala.». The same sentence stays visible in the review, next to the button that saves. Reason: one registered by hand is another order for Yoyos, so saving this one would repeat the order, its payments and its stock |
| Discarding it | Offered only on these sales; any other refused sale stays as today. **Descartar venta** asks «¿Descartar esta venta?» with «Hazlo solo si ya está registrada en Pedidos.» and the buttons **Descartar venta** and **Conservar venta**. Today a refused sale can only be saved; without this, one the administrator registered by hand would stay there forever, waiting to be duplicated. Discarded: «Venta descartada.» and the card disappears; nothing changes in Pedidos. If the phone cannot delete it: «No pudimos descartar la venta. Inténtalo de nuevo.» and it stays |
| Another person of the same business enters on that phone | They find it in «Nueva venta» with the same card, notice and actions |
| Phone that never learned of the deactivation | Accepted limit: if the app had no connection or was not opened during the whole deactivation, it sends the sale by itself as today, and it can repeat one registered by hand. Reason: it is infrequent, and the deactivation dialog asks to send pending sales first. An administrator corrects it: a repeated order still pending is cancelled, one already shipped or delivered cannot be cancelled; in both cases the repeated payment is voided, and the stock is corrected by hand when needed |
| Signing out | Does not delete it, as today |
| Role changed to seller | It is sent as always: recording a sale with its payments is allowed to both roles |

### AI assistants

- Only an administrator opens «Asistentes de IA», authorizes a connection or keeps one working.
- The role and the connection's own write permission are separate limits and both must allow the action. An administrator's read-only connection still cannot write.
- When the person who authorized a connection becomes a seller or is deactivated, that connection stops on its next call and ends, like one disconnected by hand. Becoming administrator again does not bring it back: it is connected again. Reason: access given to an external agent is never revived without someone authorizing it.
- Connections authorized by other administrators keep working.
- A seller who tries to connect an assistant sees, in place of the authorization, «Solo quien administra la tienda puede conectar un asistente.» and the assistant receives no access.
- An account without a business that has a valid invitation and tries to connect an assistant sees «Tienes una invitación de Kira Store. Respóndela en Yoyos antes de conectar un asistente.» with **Ver invitación**, instead of the text that asks to create a store.
- The record of what an assistant changed is kept.

### Notifications

- The only notices today are those of chat messages, sent to the phone that received the message. Both roles attend chats, so both receive them, with the same text; none carries cost.
- A deactivated person receives none. One already handed to the phone's system can still appear, as after signing out today.

### Features

| Aspect | Behavior |
| --- | --- |
| What a feature is | A complete capability the seller recognizes. Not one customer's special case, nor an existing setting such as the delivery ones |
| Starting state | Off for every business, existing and new, until Jorge switches it on |
| Who switches it | Only Jorge, with the command. No screen, no request a business can send. A business cannot read another's |
| Off | It is not shown, its actions are refused and nothing runs for it in the background. Its data stays and returns when it is switched on |
| Without a person (public catalog, webhooks, background work) | Follows the business's features. The role does not exist there |
| With a person | The feature says what the business has and the role what the person can do. If an action needs both, both must allow it |
| Buyer | A public page of a feature that is off answers as if it did not exist |
| Seller who arrives with an old link | «Esta función no está activada en tu negocio.» with **Ir a Inicio** |
| The command | Lists the declared features with their state for a business, switches one on or off, and says when nothing changed. It refuses an unknown business or feature and changes nothing |

**How on and off are proven without a real feature.** The product ships with no declared feature, so the command answers «No hay funcionalidades declaradas.» and refuses to switch any. The automated tests declare one that exists only in them and check it on and off, with a person and without one, and between two businesses. Nothing invented reaches production; multi-warehouse will be the first real one.

## States

**Person in the team**

| State | Meaning | What triggers it | What can be done |
| --- | --- | --- | --- |
| Active | Enters with their role | Creating the business, joining, reactivating | Change role, deactivate |
| Deactivated | Keeps the account and their records, enters nothing | An administrator deactivates | Reactivate |

**Invitation**

| State | Meaning | What triggers it | What can be done |
| --- | --- | --- | --- |
| Pending | Can be accepted | Inviting or resending | Accept, resend, cancel |
| Expired | 7 days passed | Time | Resend, cancel |

An accepted or cancelled invitation disappears from the list: the person in the team is the result, and nobody consults the rest. Existing users are active administrators; no invitation is created for them.

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Invitation created and email accepted for sending | «Enviamos la invitación a ana@gmail.com.» | Continue |
| Invitation created, email not sent | «Guardamos la invitación, pero no pudimos enviar el correo.» The row stays pending. | **Reenviar**, or tell Ana to register with that email |
| Invalid email | «Escribe un correo válido.» next to the field, text kept | Correct |
| Daily limit reached | «Llegaste al límite de invitaciones de hoy. Inténtalo mañana.» | Wait |
| Joining a cancelled or expired invitation while it was on screen | «Esta invitación ya no está disponible. Pide que te la envíen de nuevo.» | Ask, or create a company |
| Joining twice, or repeating after no answer | Enters the business; joined once | Continue |
| Joining while the same account just created a company on another device | «Tu cuenta ya pertenece a Moda Ana.» | Ask for an invitation to another email |
| Role change or deactivation would leave no active administrator | «La tienda necesita al menos un administrador activo.» Nothing changes | Make someone else administrator first |
| Another administrator changed that person meanwhile | The list reloads with the current state. Repeating the same change gives the same result | Continue |
| Any team action not sent | «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.» | Repeat without risk |
| Any team action without an answer | «No sabemos si se guardó.» The list is read again before allowing another action on that row | See the real state |
| Person deactivated with a sale unsent on the phone | The sale on the access deactivated screen, with what to tell the administrator | Show it; the administrator registers it if it is missing |
| Seller sends a forbidden action from an old screen | «Tu rol ya no permite esta acción.» Nothing saved, screen updated | Ask the administrator |
| Yoyos cannot read the person's role or the business's features | The service-unavailable screen of today with **Reintentar**. Never entered as administrator nor as deactivated by assumption | Retry |
| Command without a clear answer | The error, and that the state must be listed before repeating | List and repeat; repeating is harmless |

On a deactivated person's phone, the app stops receiving WhatsApp messages for the business as when signing out, and deletes nothing local. Messages that arrive meanwhile are not registered in the business, and its payment reader stops too. The business receives again when WhatsApp is linked on the phone of another active person, and the reader is on in an administrator's.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Administrator | Everything of the business | Everything they can today, plus the team | Change their own access; leave the business without administrators; see or switch features |
| Seller | Orders, customers, chats, products without cost, stock and its movements | Sell, edit orders and customers, record, approve and reject payments, issue sale documents, dispatch, print | Void payments, cancel orders, touch products or stock by hand, open reports, settings, team or assistants |
| Deactivated person | That their access is deactivated, the business's name and their own unsent sales on that phone | Try again, sign out | Anything else |
| Invited person | The name of the business and the offered role | Join or create their own | See data before joining |
| Assistant | What its connection allows, while its person is an active administrator | The same | Exceed either limit |
| Buyer | The same as today | The same | Know who the team is |
| Jorge | A business's features | Switch them by command | — |

Protections and the risk each closes:

- **The server checks every action and removes the cost before answering.** Risk: a seller calling Yoyos directly or reading the answer of a page.
- **Joining needs the invited email verified.** Risk: a forwarded email letting in someone else.
- **Expiry.** Risk: a forgotten invitation used months later.
- **Same answer for any invited email.** Risk: finding out who has an account.

## Information that is kept

- Each person's role and whether they are active: current value only.
- Each invitation while pending or expired: email, role, who sent it and until when. Removed when accepted or cancelled.
- Each business's switched-on features: current value only.
- Orders, payments, reviews and stock movements keep who made them, with the person's current name, whatever happens to their access.
- A sale not confirmed stays only on the phone where it was made, until it is saved or discarded in review.
- Nothing about roles or features is kept on the phone or reused between requests. The app may keep on screen what it last received, never to decide in place of the server.

## Vocabulary

- **Feature** («función» in the interface): something the business has. Decided by Jorge.
- **Role** («Rol»): what the person can do. Decided by an administrator. «Administrador» and «Vendedor» in both languages.
- **Permission:** one thing that can be done, such as voiding a payment. A role is a set of permissions. Not shown in the interface.
- **Team** («Equipo», «Equipe» in Portuguese): the people with access to a business.
- **Deactivate:** remove the access and keep the person and their records. Nobody is deleted.
- In the current documents «seller» means whoever uses Yoyos for the business. In this one it means the role Vendedor.

Main texts in Portuguese; the rest are translated with the same meaning.

| Spanish | Portuguese |
| --- | --- |
| Invitar persona | Convidar pessoa |
| Enviar invitación | Enviar convite |
| Kira Store te invitó como Vendedor | Kira Store convidou você como Vendedor |
| Unirme / Crear mi propia empresa | Entrar na equipe / Criar minha própria empresa |
| ¿Desactivar a Ana Pérez? | Desativar Ana Pérez? |
| Si Yoyos recibe los chats de WhatsApp desde su celular, dejará de recibirlos. | Se o Yoyos recebe as conversas do WhatsApp pelo celular dessa pessoa, deixará de recebê-las. |
| No pudimos confirmar que esta venta llegó a Kira Store | Não conseguimos confirmar que esta venda chegou à Kira Store |
| Venta sin confirmar | Venda não confirmada |
| Puede que ya esté registrada en Pedidos. Búscala antes de guardarla y, si ya está, descártala. | Ela pode já estar registrada em Pedidos. Procure antes de salvar e, se já estiver, descarte. |
| Tu acceso a Kira Store está desactivado | Seu acesso à Kira Store está desativado |
| No tienes acceso a esta sección | Você não tem acesso a esta seção |
| Tu rol ya no permite esta acción. | Sua função não permite mais esta ação. |
| La tienda necesita al menos un administrador activo. | A loja precisa de pelo menos um administrador ativo. |
| Esta función no está activada en tu negocio. | Este recurso não está ativado no seu negócio. |

## Closed decisions

| Decision | Why |
| --- | --- |
| Features and roles are separate and neither knows the other | One is what the business has, the other what the person can do |
| Both are read once per request and never reused between requests | A change must apply at once |
| Closed list of features, switched only by Jorge's command | No plugins, no screen and no self-activation in this version |
| Two fixed roles, one per person | Covers the team of today; Despacho is added later as permissions |
| Existing users are administrators | Nobody loses what they can do today |
| A person is deactivated, not deleted | Their orders and movements stay |
| The seller sees every order, not only their own | Any of the team attends any customer |
| Joining depends on the verified email, not on a secret link | No key to forward or leak, and the app finds the invitation without the link |
| A deactivated person's unsent sale is shown to them and, once the phone knows of the deactivation, is never sent by itself | It is neither lost in silence nor registered twice |
| One account, one business; whoever has one joins with another email | No data is moved or deleted |
| The team is managed on the web only | It is occasional and works in the phone's browser |
| The seller issues sale documents and rejects receipts | Both close or review a sale with the customer waiting |
| A demoted or deactivated person's assistants end instead of pausing | An external agent's access is never revived without authorizing it |

## Acceptance criteria

1. The user of a business created before this change signs in and finds every section, action and connected assistant working as before, as administrator.
2. Rosa invites `ana@gmail.com` as Vendedor. Ana registers with that email from the mobile app without opening the link, verifies it, signs in, sees «Kira Store te invitó como Vendedor», taps **Unirme** and sees Kira Store's orders. No new company exists.
3. `luis@gmail.com` opens the link meant for Ana: he sees that there are no invitations for his email and gets no access.
4. An invitation sent on 22/12/2026 is not accepted on 30/12/2026; after **Reenviar** it is.
5. Rosa cancels the invitation while Ana has it on screen. Ana taps **Unirme**, sees that it is no longer available and does not enter.
6. Rosa invites an email that already has its own business: she sees the same confirmation as always. That person keeps their business and sees why they cannot join.
7. Ana, seller, opens an order Rosa recorded, adds a product, records S/ 50.00 and marks it shipped. The order offers neither **Cancelar pedido** nor **Anular pago**.
8. Ana sends the cancellation of an order and the voiding of a payment directly to the server: both are refused and nothing changes.
9. A polo has purchase price S/ 18.00. No answer Ana's browser or phone receives, from products, orders, searches or labels, contains that price or its field with a value. Rosa sees it.
10. Ana writes the address of Medios de cobro: she sees «No tienes acceso a esta sección» and no payment data. Assigning a delivery and recording a payment still show the business's options.
11. Ana tries to edit a product, change a stock count and record an adjustment by direct request: all are refused. Shipping an order still deducts its stock.
12. With Ana signed in on web and phone, Rosa deactivates her. Ana's next action on each shows the deactivated screen. Her orders still say who recorded them. Reactivated, she enters again as Vendedor.
13. Luis, administrator, has ChatGPT connected with write permission. Rosa makes him seller: ChatGPT's next call is not authorized and the connection disappears from «Asistentes de IA». Rosa's own assistant keeps working. Luis is made administrator again and has no connection until he authorizes one.
14. An administrator's read-only connection still cannot edit a product.
15. Rosa and Luis are the only administrators and demote each other at the same moment: one change applies, the other answers that an active administrator is needed.
16. Rosa's own row offers no change of role nor deactivation, and a direct request to do it is refused.
17. A phone with the payment reader on belongs to someone who becomes a seller: a new Yape notification creates no read payment in the business.
18. A chat message needs review on Ana's phone: she is notified. Deactivated, she receives no notice for later messages.
19. With a feature that exists only in the tests, on for Kira Store and off for Moda Ana: Kira Store uses it with a person and without one; Moda Ana finds it nowhere, and cannot read Kira Store's state nor switch its own. Switched off, Kira Store's next request is refused and its data returns when switched on again.
20. In the shipped product the command lists no features, and an unknown feature or business is refused without changing anything.
21. Email sending fails when inviting: the invitation is listed as pending with the notice, and **Reenviar** sends it.
22. Ana saves a sale of S/ 120.00 without connection. Rosa deactivates her before it is sent. When Ana's phone reconnects, the business has no new order and Ana sees the sale, with its products and payments, on the access deactivated screen.
23. Rosa registers that sale by hand and reactivates Ana two days later: no second order appears by itself; Ana finds the card «Venta sin confirmar» in «Nueva venta», which tells her to look for it in Pedidos before saving. She finds it there, discards the card, and the business still has one order, one payment and one stock deduction. If Luis enters on that phone instead of Ana, he reads the same notice.
24. The sale of case 22 had been saved and only its answer was lost: Rosa finds it in Pedidos. If Ana, reactivated, opens it for review, the existing order opens and there is still one.
25. Rosa opens **Desactivar** on Ana: before confirming she reads that WhatsApp chats received on Ana's phone will stop and what to do first, and that Ana should send her pending sales. On Luis, administrator in Peru, she also reads the Yape and Plin sentence.
26. Rosa opens **Cambiar rol** on Luis and chooses Vendedor: she reads that the payments read on his phone will stop. The chats are not mentioned, because they continue.
27. The account of an invited person signs in with a slow connection: the company form does not appear before the invitation check ends.

## Questions decided by the review gate

The founder confirms them in the final pull request. The product reviewer decided them all; in the first four, the recommended option.

1. **What happens when the invited person's account already has its own business?** They join with another email. Reason: no data is moved or deleted, and it is the smallest version. Discarded: leaving their business when it has no products or orders, which adds deleting a company for a case not yet seen.
2. **Where is the team managed?** Only on the web, which also works in the phone's browser. Reason: it is occasional, like Asistentes de IA; joining, which the seller needs on the phone, is in the app. Discarded: web and mobile app, which adds the team screens to the app.
3. **Can the seller issue the boleta, factura or nota de venta of an order?** Yes. Reason: it completes the sale while the customer waits. Discarded: only the administrator, which avoids mistaken documents that Yoyos cannot void today but makes every sale depend on another person.
4. **Can the seller reject a receipt sent by the buyer?** Yes. Reason: it removes no confirmed money and the buyer can send it again. Discarded: only the administrator, which leaves a wrong receipt «Por revisar» until they enter.
5. **Who sees the notice that there are no invitations?** (Asked during implementation.) Only the person who came from the email's link, including after registering, verifying the email and signing in; they read it above the form to create a company. Everybody else without a company sees that form alone, as today, unless a valid invitation exists or invitations could not be read. Reason: a new customer never asked about invitations, and the app already works this way. Discarded: showing it to everybody without an invitation.

Decided unless objected (the product reviewer had no objections):

- The invitation goes by email, lasts 7 days and is accepted by entering with that verified email; the link is not a secret.
- Nobody changes their own role or deactivates themselves; another administrator does it.
- What the seller cannot do is hidden, not disabled.
- The seller sees a read-only product page and the stock movements, without cost.
- Publicaciones en redes counts as a report and is for administrators.
- The payment reader is for administrators only.
- The seller sees the delivery cost of an order; «cost» means the product's purchase price.
- The seller does not get the catalog link inside Yoyos, because it lives in Configuración.
- The deactivation and role dialogs warn about chats, payments and pending sales without checking whose phone carries them.
- An unsent sale of a deactivated person is shown to them and, if they return, waits for their review with a notice that it may already be registered.
- A phone that never learned of the deactivation still sends its sale by itself; the possible repeated order is accepted.
- A demoted or deactivated person's AI connections end and are authorized again if they return.
- Both roles receive the same chat notices.
- The list of features ships empty; on and off are proven with a feature that exists only in the tests.
- 20 invitation emails per business per day.
