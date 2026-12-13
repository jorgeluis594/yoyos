# Payment methods as a list: product definition

**Status:** definition ready to implement, 13/12/2026. Todoist 6j99Q9cRCFGRCHvV. The review gate answered the open questions; the founder confirms them in the final pull request ([Questions decided by the review gate](#questions-decided-by-the-review-gate)). This draft replaces the company payment settings in [Checkout · Payment methods](../checkout.md#payment-methods) (one digital wallet and one bank transfer), the method choices in [Orders · Payments](../orders.md#payments) and in [Order view](../order-view.md) (**Registrar pago** ▾ on a saved order and on a new sale), the payment methods line in [Public catalog](../public-catalog.md), and the payment method texts of the assistant tools in [Assistants](../assistants.md) (the «not supported» line, **Ver pedido** and «Por medio de pago» in **Resumen de ventas**). Those five documents are corrected when this feature is merged. No separate permanent document is created.

## Problem and situation

A seller in Lima receives money in two Yape accounts: hers and her sister's, who helps her sell. She also has a BCP account and an Interbank account. In «Medios de cobro» she can enter only one wallet and one transfer. The buyer in the checkout therefore sees only Yape and BCP, and asks in the chat for the Interbank number. When she records a S/ 120.00 payment, «Medio de pago» offers only «Yape» and «Transferencia bancaria». At night she cannot tell whether Rosa's transfer arrived at BCP or at Interbank, nor which Yape got Carla's payment. Money handed over in the store has no option at all, so she records it as a transfer. Her totals per method, which her AI assistant reads in **Resumen de ventas**, stop meaning anything. She also cannot stop showing an account to buyers for a while (for example while Interbank has it blocked) without deleting its data.

## Goal

The seller keeps a list of her payment methods: several wallets, several transfers and cash, each with a name. She chooses which ones buyers see and in what order. Every payment she records says which of her methods received it.

Hypothesis: if it works, buyers stop asking in the chat for an account the checkout did not show, and per-method totals reflect where money arrived. Two signals would show it:

- The share of companies with more than one visible method, or more than one method of the same type, one month after release.
- The share of new confirmed payments that carry a method from the list, expected above 90%. Three kinds of payment are excluded from this count: those recorded by mobile apps not yet updated, automatic confirmations in a company with two wallets of the same provider, which carry no method (see [Rules](#rules)), and payments recorded offline on a phone whose last loaded list was empty.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller setting up the store at a computer | Add her accounts, decide which ones buyers see and in what order, remove one she no longer uses | Web, Configuración → «Medios de cobro» |
| Buyer who opened the order link from WhatsApp, without an account | See the accounts the store wants to be paid in, in the store's order, with the data to pay | Checkout (store host) |
| Buyer browsing the public store | Know beforehand how the store gets paid | Public store payment methods line (only in layouts that show it) |
| Seller recording a sale or a payment, with the customer in the chat or in front of her | Say in which of her accounts the money arrived, including cash | Web: «Nueva venta», the saved order's «Pago» card, the approval form. Mobile: the «Nueva venta» payment card, the register sheet, the review sheet |
| Seller checking an order later | See which method received each payment, even after she changed or removed that method | Web and mobile order detail |
| Store owner asking her connected AI assistant | Know how much came in through each method, and with which method an order was paid | Assistant tools **Resumen de ventas** and **Ver pedido** |

## First-version scope

- Each company has a list of payment methods of three types: **digital wallet**, **bank transfer** and **cash**. Cash is for the seller only.
- Configuration is on web only, in the existing «Medios de cobro» screen: add, edit, hide or show to buyers, reorder and delete.
- The checkout offers the visible wallets and transfers in the list's order. The public store line names those same methods.
- Web and mobile offer the company's methods by name, in the list's order, including hidden ones, wherever the seller records received money: a new sale, recording a payment on a saved order, approving a buyer report.
- Each new confirmed payment keeps a reference to its method and a copy of the method's name and data at that moment.
- The assistant tools show each payment under its method's name. Cash gets its own line.
- Some payments keep showing as today («Yape», «Plin», «Billetera digital», «Transferencia bancaria»): those recorded before this feature, those sent by mobile apps not yet updated, and those recorded while the company had no methods.
- The current «Medios de cobro» configuration is discarded. Every company starts with an empty list, since no business operates in production.

Meeting points left defined:

- The [payment reader](../payment-reader.md) keeps matching by provider and amount. When it confirms a payment, it attaches the company's method only when the match is unambiguous (see [Rules](#rules)).
- Filters, screens and reports by method are another feature. Every new payment already carries its method, so that feature only reads it.

## Out of this version

- **Payment settings on mobile.** Trigger: sellers asking to hide or show an account from the phone. The natural first step is a visibility switch on mobile. Until then, the web works in the phone's browser.
- **Restoring a deleted method.** Trigger: a seller needing a removed account back. Today she adds it again.
- **The buyer telling which method they paid with when reporting «Ya pagué».** Trigger: sellers saying the approval preset is usually wrong.
- **Assigning a method to a confirmed payment that has none.** This covers automatic confirmations with two wallets of the same provider, and old payments. Trigger: sellers with two Yape accounts asking for it. Today such a payment shows the provider, and the seller can void it and record it again with the method, losing the automatic mark.
- **Matching Yape/Plin by method instead of provider.** Trigger: the same as the previous item.
- **Filters, screens or reports by method, and recalculating historical reports.** Trigger: the sales reports feature.
- **Payment gateways or online charging.** Outside the product today.
- **Cash on delivery (contraentrega) as a buyer option.** Still deferred. The cash type of this feature is for the seller only.
- **Changing the method of a confirmed payment.** It is corrected by voiding and recording again, as today.

## Flow

### Seller sets up her methods (web)

1. The seller opens Configuración → «Medios de cobro». With no methods, the screen shows the empty state and **Agregar medio de cobro**.
2. **Agregar medio de cobro** asks for the type: «Billetera digital», «Transferencia bancaria» or «Efectivo».
3. The form asks for the type's data. «Nombre» copies the provider or bank as the seller types it («Yape», «BCP»). Once she edits «Nombre» herself, it stops copying. A wallet needs its QR, checked on upload as today. A transfer needs its account number.
4. **Guardar** adds the method at the end of the list. Wallets and transfers start visible to buyers; cash is never shown to buyers.
5. Each row of the list shows:
   - the method's name and type;
   - a short detail: the holder, or the bank and the last 4 digits of the account;
   - the badge «Oculto» when the method is hidden.

   The seller reorders by dragging a row, or with **Subir** / **Bajar** in the row's ⋯ menu. She toggles «Mostrar a compradores» and opens a row to edit it. The order and the switch save at once.

Alternative paths:
- The QR is not a QR, or the checker is unavailable: the form keeps every field and says why (texts in [Screens](#screens)).
- Leaving the form with changes asks for confirmation.
- Deleting a method: a confirmation that says deletion is permanent and offers hiding as the alternative. The method disappears from the list and from every choice. Orders that used it keep showing it.

### Buyer pays (checkout)

1. The payment step lists the visible wallets and transfers by name, in the list's order, with the first one selected. With a single visible method, its data is shown directly, without options.
2. Selecting a method shows its data and the amounts. A wallet shows provider, holder and QR. A transfer shows bank, holder, account number and CCI, with copy buttons.
3. «Ya pagué» with the receipt works as today. The buyer does not declare the method.

### Seller records received money (web and mobile)

1. «Medio de pago» shows «Cargando medios de cobro…» and stays disabled until the list loads. The payment cannot be saved meanwhile.
2. Once loaded, «Medio de pago» lists the company's methods by name, in the list's order, hidden ones included. The preset depends on where the seller is:
   - In «Nueva venta» and **Registrar pago**, the first method of the list. On web, **Registrar pago** ▾ presets the item chosen in the menu.
   - With a single method, it is selected and needs no choice. This applies to «Nueva venta» and **Registrar pago** only.
   - When approving a buyer report, in this order: the single current wallet of the provider in the payment reader's notice («Recibiste S/ 20.00 por Yape…»), if the report carries one and exactly one wallet matches; otherwise the first visible wallet or transfer, the one the buyer saw selected in the checkout; otherwise nothing, and the seller must choose. An approval never presets cash, even when cash is the company's only method.
3. The seller types or confirms the amount and saves. The payment row shows the method's name.
4. Editing, hiding or deleting the method later does not change what the order shows.

Alternative paths:
- **The company has no methods yet** (the list loaded and is empty). The choices are the country catalog as today: «Yape», «Plin» and «Transferencia bancaria». Web shows **Configurar medios de cobro**. Mobile shows «Configura tus medios de cobro en la web, en Configuración → Medios de cobro.». These payments carry no method.
- **The list cannot be read.** This happens on web, and on mobile when the phone has never loaded the list. Saving the payment is blocked with «No se pudieron cargar tus medios de cobro.» and **Reintentar**, and the catalog is never offered. On web, **Registrar pago** ▾ stays disabled until the list loads. On web and mobile, the sale itself can still be saved without payments.

## Screens

**Medios de cobro (web, Configuración → Medios de cobro):**
- Title «Medios de cobro» and the description «Elige con qué cuentas te pagan y cuáles ven tus compradores.». Main action: **Agregar medio de cobro**.
- Rows follow the list's order. Each row shows:
  - the name and the type («Billetera digital», «Transferencia bancaria», «Efectivo»);
  - the detail;
  - the «Oculto» badge (text, not only color) when the method is hidden;
  - the switch «Mostrar a compradores». Cash rows have no switch and read «Solo para registrar pagos» instead;
  - a drag handle;
  - a ⋯ menu with **Editar**, **Subir**, **Bajar** and **Eliminar**. **Subir** is not offered on the first row and **Bajar** is not offered on the last. On touch screens, **Subir** and **Bajar** are the reliable way to reorder; dragging is an extra.
- Name and detail wrap onto more lines and are never cut, so a 40-character name with «Oculto» still fits on a phone browser.
- The switch, the drag handle and the ⋯ menu are at least 44 px. Their accessible names include the method's name: «Mostrar Yape Rosa a compradores», «Mover Yape Rosa», «Acciones de Yape Rosa». So do the menu items: «Subir Yape Rosa».
- Empty: «Aún no tienes medios de cobro. Agrega tu billetera, cuenta bancaria o efectivo para que tus compradores sepan cómo pagarte.» with **Agregar medio de cobro**.
- Loading: a list skeleton.
- Load error: «No se pudieron cargar tus medios de cobro.» with **Reintentar**. It never shows the empty state.
- Buyers see no method: a notice above the list, «Tus compradores no ven ningún medio de cobro. En el checkout verán: El negocio aún no ha configurado sus datos de cobro. Contacta al vendedor.». It shows whenever the list has no visible wallet or transfer: every one hidden, or only cash in the list.
- Limit: 20 methods (initial value, adjustable). At 20, **Agregar medio de cobro** is disabled with «Puedes tener hasta 20 medios de cobro. Elimina uno para agregar otro.».
- A saved reorder or switch shows the brief toast «Cambios guardados.». If it fails, the row returns to where it was and the toast reads «No se guardó el cambio. Inténtalo de nuevo.».

**Agregar / Editar medio de cobro (web, a dialog over the list):**
- When adding, the type is chosen first. When editing, the type is shown and cannot be changed: another type means another method.
- «Nombre» copies the provider or the bank only while adding and only until the seller edits it. When editing an existing method, it never fills itself.
- On wallets and transfers, «Nombre» carries the hint «Tus compradores y quienes visitan tu tienda ven este nombre.».
- Billetera digital:
  - «Nombre», «Proveedor» (free text, for example Yape or Plin) and «Titular». «Proveedor» carries the hint «Escribe Yape o Plin para que sus pagos se confirmen solos.»: only those two providers are confirmed automatically by the payment reader;
  - «QR de cobro *», with the current upload, check and texts: «Revisando QR…», «✓ QR válido», «Esta imagen no es un código QR. Sube la captura del QR de tu billetera.», «No pudimos revisar el QR. Inténtalo de nuevo.», «Usa una imagen JPG, PNG o WEBP de hasta 10 MB.».
- Transferencia bancaria:
  - «Nombre», «Banco», «Titular», «Número de cuenta *» and «CCI (opcional)»;
  - «Imagen de la cuenta (opcional)», with the help «Por ejemplo, un QR para transferir o una captura con los datos de tu cuenta.». This image is not checked.
- Efectivo: «Nombre» only, prefilled with «Efectivo».
- Wallet and transfer forms have the switch «Mostrar a compradores», on by default when adding.
- **Guardar** stays enabled. Pressing it with missing or invalid data saves nothing, shows the error under each affected field and moves focus to the first one. Errors keep everything typed: «Escribe un nombre.», «Ya tienes un medio de cobro con ese nombre.», «Sube el QR de cobro para guardar.», «Corrige el QR de cobro para guardar.» (the chosen image is not a QR), «Escribe el proveedor.», «Escribe el nombre del titular.», «Escribe el banco.», «Escribe el número de cuenta.». Every text exists in Spanish and Portuguese.
- **Guardar** is disabled only while the QR uploads or is being checked, with «Revisando QR…» visible next to the image.
- After saving, the dialog closes and the toast «Medio de cobro guardado.» shows.
- Closing with changes asks «¿Descartar los cambios?» with **Descartar cambios** and **Seguir editando**.

**Eliminar medio de cobro (web, confirmation):**
- Title: «¿Eliminar Yape Rosa?».
- Body for a wallet or transfer: «No podrás recuperarlo. Tus pedidos seguirán mostrando los pagos recibidos con este medio. Si solo quieres que tus compradores dejen de verlo, ocúltalo.». For cash, the same text without the last sentence. Plain text, no bullets.
- Buttons: **Eliminar medio** and **Conservar medio**. When done, the toast «Medio de cobro eliminado.» shows.

**Checkout payment step (buyer):**
- The method options sit in one row that wraps onto more lines when they do not fit. Each option shows the method's name. Only the selected method's data is shown, in the current compact block, which stays visible without scrolling once selected.
- With a single visible method, there is no options row: only its data.
- A wallet whose QR image does not load is left out instead of failing the page, as today.
- With no visible method, the current text shows: «El negocio aún no ha configurado sus datos de cobro. Contacta al vendedor.».
- The five themes and the «Apariencia de la tienda» preview behave the same. The preview lists exactly what buyers see. With no visible methods, it keeps its sample data and notice.

**Public store payment methods line:**
- The line shows exactly the methods the checkout offers, by name, in the list's order, separated by « · », for example «Yape Rosa · BCP · Interbank». So it follows the checkout's rules: visible wallets and transfers only, and no wallet whose QR image does not load.
- Names only. The line wraps and is never cut.
- With no offered method, or when the methods cannot be read, there is no line, as today.

**«Medio de pago» where the seller records money (web and mobile):**
- Web uses the design-system select in the «Nueva venta» payment rows and in the approval form. **Registrar pago** ▾ lists one item per method.
- Mobile shows one chip per method, in order, in the payment card, the register sheet and the review sheet. The chips wrap onto more lines. With more than 4 methods, mobile uses the app's existing option selector instead of chips. Neither offers a «sin elegir» choice that could save a payment without a method.
- Hidden methods are listed like the rest. Deleted ones are not.
- Loading: the field is disabled with «Cargando medios de cobro…». The button that saves the payment (**Guardar venta** with payment rows, «Confirmar pago», **Aprobar**) stays disabled until the list loads. Mobile with a list already on the phone shows that list at once and refreshes it in the background.
- **Registrar pago** ▾ on web (saved order and new sale) follows the same states. While loading, the button is disabled and reads «Cargando medios de cobro…». If the list cannot be read, the button stays disabled and the «Pago» card shows «No se pudieron cargar tus medios de cobro.» with **Reintentar**. Once loaded, the menu lists one item per method. With the list loaded and empty, it lists the catalog with **Configurar medios de cobro**. The menu never opens empty and never shows the catalog while the list is unknown.
- When approving with no visible wallet or transfer, nothing is preselected. **Aprobar** / «Confirmar pago» stays disabled with «Elige el medio de pago.» under the field.
- Load error, on web or on mobile without any list on the phone (also when there is no connection): «No se pudieron cargar tus medios de cobro.» with **Reintentar**. The payment cannot be saved and the catalog is not offered. «Nueva venta» can still be saved without payments, on web and on mobile.
- A confirmed payment row shows the method's name as it was when recorded («Yape Rosa», «Efectivo»), on web and mobile. A voided row keeps it.

**Assistant tools (connected AI agent):**
- **Ver pedido** shows each confirmed or voided payment with the copied name of its method («Yape Rosa», «Efectivo»). A payment without a method shows its method as today.
- **Resumen de ventas** groups «Por medio de pago» by the name shown on each payment: the copied method name («Yape Rosa», «Interbank», «Efectivo»), or today's label for payments without a method («Yape», «Plin», «Transferencia bancaria», «Billetera digital sin especificar»). Payments with the same name share a line, for example a method named «Yape» and an old «Yape» payment. Order, shares and rounding stay as today.
- Cash is no longer listed as unsupported.
- A method renamed in the middle of a period splits its total into two lines, for example «Interbank» and «Interbank soles». This is accepted in this version. The reports feature can group by method instead of by name.

## Rules

| Aspect | Behavior |
| --- | --- |
| What a method is | Configuration of the company: name, type, the type's data, «Mostrar a compradores» and position. It has no state of its own and is never verified. A payment is a separate thing, with its own amount and state. |
| Types and required data | Digital wallet: name, provider (free text), holder, and a QR that passed the check. The QR is always required, also when the wallet is hidden. Bank transfer: name, bank, holder and account number required; CCI and image optional. Cash: name only. |
| Name | Required, trimmed, at most 40 characters (initial value, adjustable). Unique among the company's current methods, compared without case, accents or spaces: «Yape rosa» and «Yape Rosa» are the same. A deleted method's name can be used again. Buyers see it for wallets and transfers. |
| Several of each | Any mix up to 20 current methods. Example: wallets «Yape Rosa» and «Yape Carla», transfers «BCP» and «Interbank», and «Efectivo». |
| Visibility | «Mostrar a compradores» only affects the checkout and the public store line. The seller sees and uses every current method, hidden or not, because she records what arrived. Cash is never shown to buyers. |
| Order | One order for the whole list. The checkout, the public store line and every seller choice follow it. A new method goes last. |
| Editing a method | Its data can change at any time; from then on the checkout shows the new data. Payments already recorded keep the copy they took. The type cannot change. |
| Deleting a method | Deleting is permanent for the seller and works the same whether or not the method has payments. The method leaves the list, the checkout, the store line and every seller choice, and its name becomes free. Yoyos keeps it only for the payments that use or will use it. There is no restore in this version. |
| Payments sent with a deleted method | A payment that references one of the company's deleted methods is accepted and keeps that method. This covers a sale queued offline, or a web form opened before the deletion. Example: the seller queues an offline sale with «Interbank», then deletes «Interbank» on web, and the sale syncs: it is saved, and its payment shows «Interbank». A payment is never rejected because its method was deleted. |
| Another company's method | A payment that references a method of another company, or one that never existed, answers as missing and records nothing. The same answer is given whether the method belongs to another company or does not exist. |
| What the seller chooses from | Once the company has at least one current method, only its current methods are offered and the country catalog is not. The catalog is offered only when the list is known to be empty. Those payments carry no method. A phone without connection whose last loaded list was empty counts as known empty and offers the catalog. The risk is accepted: a company that added methods after that phone's last load records those offline payments without a method. |
| The list could not be read | No payment can be saved until the list loads, on web and on mobile without a list on the phone. Neither the catalog nor a payment without a method is offered in its place. |
| Payment and method | Every payment the seller confirms with a method from the list keeps that method and a copy of its name and text data at that moment. This applies to new sales, manual payments and approvals. The payment's kind (wallet, transfer, cash) comes from the method. |
| Preset when recording | New sale and **Registrar pago**: the single method if there is one, otherwise the first method of the list. Approving a buyer report, in order: the single current wallet of the reader notice's provider; the first visible wallet or transfer in list order; no preset. An approval never presets cash. Example: a company whose only method is «Efectivo» approves a «Ya pagué» with nothing preset. |
| Wallet provider | A wallet whose provider is a catalog name (Yape, Plin), compared without case, accents or spaces, records that provider on its payments, as today. This keeps the payment reader and the «Yape»/«Plin» labels working. Any other provider records a wallet without provider, and its payments are never confirmed automatically; the «Proveedor» hint says so. |
| Automatic confirmation | The payment reader confirms by provider and amount, as today. It attaches the company's method when exactly one current wallet has that provider («Yape»). With none or several, the payment keeps its provider and no method, and shows the provider name. In a company with «Yape Rosa» and «Yape Carla», automatic Yape confirmations show «Yape»; the seller who needs the account voids the payment and records it again. **Es este pago** follows the same rule. |
| Buyer report | The buyer does not declare the method. Approving asks the seller for it, with the preset above. |
| Mobile apps not yet updated | They keep sending the catalog choice, and their payments are saved without a method and shown as today. They keep opening every order, including orders with a payment recorded with a method or with cash. Such a payment shows its amount and state under a label the old app knows. The label never names a wrong method: a cash payment is never shown as «Yape», «Plin» or «Transferencia bancaria», and a neutral label is preferred. The exact label is resolved in implementation and named in the pull request. An order never fails to open because of a new payment. |
| Payments that existed before | They are not rewritten and are not given a method. They keep showing «Yape», «Plin», «Billetera digital» or «Transferencia bancaria». |
| Correcting a payment's method | A confirmed payment's method does not change. The seller voids the payment and records it again with the right method. |
| Previous configuration | The current «Medios de cobro» data (one wallet and one transfer) is not carried over. Every company starts with an empty list. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| Method saved | The dialog closes, the toast «Medio de cobro guardado.» shows, and the row is in its place | Continue |
| QR not a QR on save (known rejection) | The form stays with every field. Under the QR: «Esta imagen no es un código QR. Sube la captura del QR de tu billetera.» | Change the image |
| Duplicate name, missing account number or limit reached (known rejection) | The form stays, with the message under the affected field | Correct and save again |
| QR checker unavailable on save | The form stays, with «No pudimos revisar el QR. Inténtalo de nuevo.» | Press **Guardar** again later. An unchanged QR that already passed is not checked again, so other edits are never blocked |
| Save not sent (no connection) | The form stays, with «No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.» | Retry; nothing was saved |
| Save in doubt (no response) | The form stays, with «No sabemos si se guardó. Revisa la lista antes de volver a guardar.» The list reloads behind the dialog | Check the list. If the seller saves again and the first save did go through, Yoyos recognizes it: the dialog closes with «Este medio de cobro ya estaba guardado.» and no second method is created |
| Method edited or deleted in another tab meanwhile | «Este medio de cobro cambió en otra pestaña. Recarga para ver los cambios.» Nothing is overwritten | **Recargar** |
| Reorder or switch fails | The row returns to where it was, with the toast «No se guardó el cambio. Inténtalo de nuevo.» | Repeat |
| Delete fails or is in doubt | The list reloads. If the method is still there, the toast reads «No se pudo eliminar. Inténtalo de nuevo.» | Repeat. Deleting an already deleted method answers as done |
| The «Medio de pago» list is loading | The field is disabled with «Cargando medios de cobro…» and the payment cannot be saved | Wait |
| The «Medio de pago» list cannot be read | «No se pudieron cargar tus medios de cobro.» with **Reintentar**. The payment cannot be saved, **Registrar pago** ▾ stays disabled, and every other part of the form stays intact | **Reintentar**. Save the sale without payments, on web or mobile |
| A payment is sent with a method deleted meanwhile | The payment is saved with that method. The method is gone from the choices on the next load | Nothing to do |
| Recording a payment fails for amount or order reasons | As today ([Orders · Payments](../orders.md#payments)). The chosen method stays selected | Correct and retry |
| The buyer has the checkout open while the seller hides or deletes a method | The buyer keeps seeing what loaded; the next load shows the current list. A payment made to a just-hidden account is still a real payment, which the seller approves | Report «Ya pagué» as usual |

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Seller of the company (same access as today's «Medios de cobro») | Every current method of her company, hidden ones included. On orders, the copied name of each payment's method | Add, edit, hide, reorder and delete methods on web. Choose any current method when recording money on web and mobile | See or use another company's methods |
| Buyer with the order link | The visible wallets and transfers of the order's company, with the data to pay | Report «Ya pagué» with a receipt | See hidden, deleted or cash methods, their names, or which method the seller recorded |
| Visitor of the public store | The names of the methods the checkout offers | Nothing else | See numbers, holders or QR outside the checkout |
| Store owner through her connected assistant | Per-method received totals and each payment's method name for her store | Nothing on methods: the assistant does not configure them | See another store's methods or payments |

## Information that is kept

- **Company configuration (account data):** the list of methods with their data, visibility and order. It changes freely. The checkout always shows it current, because it is an instruction to pay now.
- **Deleted methods:** kept only so that payments that use or will use them keep their method. The seller never sees them again in «Medios de cobro».
- **Copied into each payment (what happened):** the method used, plus a copy of its name, type and text data (provider, holder, bank, account number, CCI) from when the payment was confirmed. The copy does not change when the method is edited, hidden or deleted. The QR image is not copied.
- **Phone:** the last list of methods loaded for the signed-in company. It is used to choose offline and to show the list at once while refreshing. It is account data and is cleared on sign-out.
- **Not kept:** the previous «Medios de cobro» configuration, which method the buyer had open when reporting, and earlier versions of a method.
- **What already existed:** payments recorded before keep their current method text and provider, without a method from the list.

## Vocabulary

- **Medio de cobro:** one entry of the company's list (a wallet, an account or cash), with its name. Seller-facing screens say «Medios de cobro» («Meios de pagamento» in Portuguese, as today). The field where the seller picks a method keeps «Medio de pago», and buyer-facing texts keep «Medio de pago», as today.
- **Pago:** money received or reported for an order, with amount and state. A payment uses a medio de cobro; it is not one.
- **Oculto:** a method not shown to buyers. The seller still uses it.
- **Eliminar:** permanently removes a method from the seller's list. Orders that used it keep showing it.
- **Efectivo:** money handed to the seller. It is a type for recording payments and is never shown to buyers.

## Closed decisions

| Decision | Why |
| --- | --- |
| Payment methods are a per-company list, and each method has a type | Several accounts of the same kind, and knowing «which of my accounts», need an identity per method (founder) |
| A wallet requires a QR; a transfer requires an account number | A buyer cannot pay without them (founder) |
| There can be several methods, and each can be hidden | The seller shows only the accounts she wants paid now (founder) |
| The list reaches the checkout, new sale, edit order and the order's payments | Buyer and seller use one source of methods (founder) |
| The QR keeps its upload check (QR or not a QR) as form validation; a method is never «verified» | The check only prevents a useless wallet; there is no verified state (founder) |
| A method is configuration without state; a payment is the order's fact, with amount and state | They change for different reasons (founder) |
| The previous configuration is dropped, not migrated | No business configured real methods (founder) |
| Checkout payment instructions are always current; the payment keeps a copy of the method used | Instructions are for acting now; a payment describes what happened |
| Automatic Yape/Plin matching stays by provider and amount | Matching by method is a separate change |
| A payment is never saved with the catalog while the company's list is loading or unreadable | A payment without a method in a company that has methods corrupts per-method totals |

## Acceptance criteria

1. The seller adds two wallets with a valid QR, «Yape Rosa» and «Yape Carla», and two transfers with account numbers, «BCP» and «Interbank». She orders them Interbank, Yape Rosa, BCP, Yape Carla. The checkout of «Pedido #1001» offers those four in that order with Interbank selected, and the public store line reads «Interbank · Yape Rosa · BCP · Yape Carla».
2. The seller hides «BCP». On the next load it disappears from the checkout and the store line. It keeps the «Oculto» badge in «Medios de cobro», and «Nueva venta» on web and mobile still offers it.
3. Pressing **Guardar** on a wallet without a QR saves nothing and shows «Sube el QR de cobro para guardar.» under the QR. An image that is not a QR shows «Esta imagen no es un código QR. Sube la captura del QR de tu billetera.». Pressing **Guardar** then shows «Corrige el QR de cobro para guardar.», keeps the typed name, provider and holder, and saves nothing.
4. Pressing **Guardar** on a transfer without an account number saves nothing, shows «Escribe el número de cuenta.» under the field with focus on it, and keeps the other fields intact.
5. Adding a second method named «yape rosa» shows «Ya tienes un medio de cobro con ese nombre.» and saves nothing.
6. «Pedido #1002» is paid S/ 80.00 with «Interbank» and «Pedido #1003» S/ 80.00 with «BCP». Each order's payment row shows its own method name on web and mobile, and **Ver pedido** in the assistant shows «Interbank» and «BCP».
7. The seller renames «Interbank» to «Interbank soles» and later deletes it. «Pedido #1002» still shows «Interbank». The method is gone from «Medios de cobro», the checkout and every «Medio de pago» choice.
8. Deleting «Efectivo» asks «¿Eliminar Efectivo?» with «No podrás recuperarlo. Tus pedidos seguirán mostrando los pagos recibidos con este medio.». **Eliminar medio** removes it from the list. **Conservar medio** leaves it unchanged.
9. A cash method «Efectivo» is offered when recording a S/ 50.00 in-store sale on web and mobile, and the payment shows «Efectivo». The method never appears in the checkout or the store line.
10. A company with no methods records a payment from «Nueva venta». The choices are «Yape», «Plin» and «Transferencia bancaria», with **Configurar medios de cobro** on web or «Configura tus medios de cobro en la web, en Configuración → Medios de cobro.» on mobile. After the company adds its first method, those catalog choices are no longer offered.
11. An order paid before this feature with «Transferencia bancaria» shows exactly as before.
12. A mobile app of the previous version records a payment with «Yape». It is saved and shown as «Yape», without a method.
13. The payment reader confirms a S/ 25.00 Yape report:
    - In a company with one wallet «Yape Rosa» (provider Yape), the payment shows «Yape Rosa» and «Confirmado automáticamente».
    - In a company with two Yape wallets, it shows «Yape» and «Confirmado automáticamente».
14. The seller queues a sale offline with «Interbank», then deletes «Interbank» on web, and the sale syncs. The sale is saved and its payment shows «Interbank». This holds both when «Interbank» already had payments and when it had none.
15. A payment that references a method of another company, or an unknown id, answers as missing and records nothing. A seller of another company cannot see these methods.
16. Saving a method gets no response. The dialog says «No sabemos si se guardó. Revisa la lista antes de volver a guardar.» and keeps the form. Saving again after the first save went through closes the dialog with «Este medio de cobro ya estaba guardado.», and the list holds one method.
17. The seller hides every visible method. «Medios de cobro» shows «Tus compradores no ven ningún medio de cobro. En el checkout verán: El negocio aún no ha configurado sus datos de cobro. Contacta al vendedor.», and the checkout shows «El negocio aún no ha configurado sus datos de cobro. Contacta al vendedor.». A company whose only method is «Efectivo» sees the same notice.
18. Leaving the «Agregar medio de cobro» dialog with a typed name asks «¿Descartar los cambios?». **Seguir editando** keeps the typed data.
19. The list is ordered Efectivo, BCP (hidden), Yape Rosa. The seller approves a buyer report on web and mobile: «Medio de pago» is preset to «Yape Rosa». In a company whose only methods are «Efectivo» and a hidden «BCP», nothing is preset, and **Aprobar** / «Confirmar pago» stays disabled with «Elige el medio de pago.» until the seller chooses. In a company whose only method is «Efectivo», approving also presets nothing, while «Nueva venta» presets «Efectivo».
20. While the method list loads on web, «Medio de pago» shows «Cargando medios de cobro…» and **Guardar venta** with a payment row stays disabled. When the list cannot be read, the screen shows «No se pudieron cargar tus medios de cobro.» with **Reintentar**, does not offer «Yape», «Plin» or «Transferencia bancaria», and cannot save the payment.
21. A phone that loaded «Yape Rosa» and «BCP» loses its connection. «Nueva venta» still offers those two, and the sale queues with «BCP». After signing out and signing in to another company, those methods are not offered. A phone that never loaded the list and has no connection shows «No se pudieron cargar tus medios de cobro.» with **Reintentar**, never «Configura tus medios de cobro…», and can save the sale without payments.
22. Moving «BCP» up fails. The row returns to its place, with the toast «No se guardó el cambio. Inténtalo de nuevo.».
23. **Resumen de ventas** for a week with S/ 100.00 received with «Yape Rosa», S/ 50.00 with «Efectivo» and S/ 30.00 from an old «Plin» payment lists «Yape Rosa», «Efectivo» and «Plin» with their shares under «Por medio de pago».
24. The «Medios de cobro» screen, the dialog and the messages above read the same in Portuguese, with «Meios de pagamento» as the screen name.
25. On a saved order with a balance, while the method list loads, **Registrar pago** ▾ is disabled and reads «Cargando medios de cobro…». When the list cannot be read, the button stays disabled and the card shows «No se pudieron cargar tus medios de cobro.» with **Reintentar**. After **Reintentar** succeeds, the menu lists the company's methods. The menu never shows «Yape», «Plin» or «Transferencia bancaria» in a company that has methods.
26. A company with a single visible method, «Yape Rosa»: the checkout shows its provider, holder and QR directly, without an options row.
27. A company with 6 methods records a payment on mobile. The app shows its option selector instead of chips, lists the 6 in order, and offers no choice that saves a payment without a method.
28. A company with 8 visible wallets and transfers with long names: the public store line shows all 8 names, wrapping onto more lines, none cut.
29. A report carries the notice «Recibiste S/ 20.00 por Yape · hoy 10:42.». The list is ordered BCP, Yape Rosa, and Yape Rosa is the only Yape wallet. Approving presets «Yape Rosa».
30. An installed mobile app of the previous version opens an order with an «Efectivo» payment and a «Yape Rosa» payment. The order opens and shows both amounts and states, and the cash payment is not labelled «Yape», «Plin» or «Transferencia bancaria».
31. Pressing **Guardar** on a wallet with empty «Proveedor» and «Titular» shows «Escribe el proveedor.» and «Escribe el nombre del titular.» under them, with focus on «Proveedor». On a transfer with empty «Banco», it shows «Escribe el banco.».
32. On web, while the method list cannot be read, the seller saves a «Nueva venta» with no payment rows. The order is saved.
33. A wallet with provider «Yape QR» saves, and its payments are never confirmed automatically. The «Proveedor» hint reads «Escribe Yape o Plin para que sus pagos se confirmen solos.».

## Questions decided by the review gate

The founder confirms these in the final pull request.

| Question | Answer | Decided by | Reason | Discarded alternatives |
| --- | --- | --- | --- | --- |
| 1. Is cash a payment method type? This reopens the founder's decision of 28/10/2026 that «Efectivo» is not accepted | Yes, as a type for the seller only: offered when recording payments on web and mobile, never shown in the checkout or the public store | UX and product reviewers, consolidated by the coordinator | Without it, in-store cash is recorded as a transfer or wallet and every per-method total is wrong. Keeping it off the checkout avoids overlapping the deferred cash on delivery | Cash also shown to buyers (overlaps cash on delivery and does not fit «Ya pagué»); keeping the refusal |
| 2. Does «Mostrar a compradores» affect only the buyer side? | Yes: only the checkout and the public store line. The seller sees and uses hidden methods | UX and product reviewers, coordinator | The seller records what arrived, including at an account she stopped advertising | Hidden also from the seller's choices (she would have to show an account to buyers just to record a payment) |
| 3. What happens to a method with payments when it is removed? | A single **Eliminar** action, permanent, with a confirmation that says so and suggests hiding. Orders keep showing the method | UX and product reviewers, coordinator | One action, no extra screen, nothing lost on orders | A separate **Archivar** with an archived list and **Restaurar** |
| 4. Where is the list configured? | Web only. Mobile uses the list when recording money | UX and product reviewers, coordinator | Setup is rare, the QR upload and check already live on web, and recording money, which is daily, is on both platforms | Web and mobile (doubles the configuration screens) |
| 5. What happens when the company's list cannot be read while recording a payment? (UX objection, round 1) | Saving the payment is blocked with «No se pudieron cargar tus medios de cobro.» and **Reintentar**; the catalog is never offered. The sale can still be saved without payments, on web and mobile | Coordinator, accepting the UX reviewer's objection | Offering the catalog would save payments without a method in a company that has methods | Fall back to the catalog «Yape», «Plin», «Transferencia bancaria» |
| 6. Does an empty list cached on an offline phone count as known empty? (round 3) | Yes: the phone offers the catalog. Payments recorded offline after methods were added elsewhere carry no method; the risk is accepted | Writer, accepted by UX and product reviewers | An error would stop every new company from recording payments offline | Show the load error instead |
| 7. Which preset wins when approving a buyer report? (rounds 3 and 4) | The single wallet of the reader notice's provider, then the first visible wallet or transfer, then none. An approval never presets cash; the single-method preset applies only to «Nueva venta» and **Registrar pago** | Writer, product reviewer's suggestion accepted by the coordinator | A buyer's «Ya pagué» is a wallet or transfer payment; approving it as cash in one tap breaks the per-method totals | Single-method rule winning everywhere (presets cash on approvals) |
| 8. What do installed old mobile apps show for new payments? (rounds 3 and 4) | Every order opens. New payments show a label the old app knows, never a wrong method; a neutral label is preferred, decided in implementation and named in the pull request | Writer; UX and product reviewers' suggestion accepted by the coordinator | A cash payment shown as «Yape» tells the seller money reached an account | Promise only that old apps can still send payments |
| 9. How does a free-text «Proveedor» relate to automatic confirmation? (round 4) | The field stays free text; its hint says that only Yape and Plin are confirmed automatically | UX reviewer's suggestion accepted by the coordinator | The seller learns why «Yape QR» is not confirmed alone, without a new control | A combobox suggesting Yape and Plin (more work, not needed for this version) |

## Deferred items with real risk

The founder can ask for a Todoist task for any of them; none is created otherwise.

- Assigning a method to a confirmed payment that has none (automatic confirmations with two wallets of the same provider, offline payments with an empty cached list). Risk: per-method totals undercount those accounts.
- Matching Yape/Plin by method instead of provider. Risk: a company with two Yape accounts never gets the account on automatic confirmations.
- The buyer declaring the method in «Ya pagué». Risk: a wrong preset approved in one tap.
- Grouping **Resumen de ventas** by method instead of by name. Risk: a rename splits a period's total.
- Configuring methods on mobile. Risk: a seller without a computer cannot set up her accounts.

## Changes at merge

- Correct [Checkout](../checkout.md#payment-methods), [Orders](../orders.md#payments), [Order view](../order-view.md), [Public catalog](../public-catalog.md) and [Assistants](../assistants.md) as listed in the status line.
- Update the repository memories this feature supersedes: cash refused and the `digital_wallet | bank_transfer` method set (28/10/2026); one wallet and one account per business; sale methods following the payment settings, with the catalog fallback.
