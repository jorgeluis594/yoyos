# Store printer and direct label printing on mobile: product definition

**Status:** definition ready to implement, 27/12/2026. The mobile app already prints dispatch labels on the Brother QL-810W, Xprinter XP-420B and TPL TD402S, with the printer saved on each phone and a review before printing. This draft is a delta over [dispatch-preparation.md](../dispatch-preparation.md): what it does not mention stays as written there. Todoist task: [6jGMcjfGc7Mm6H9V](https://app.todoist.com/app/task/6jGMcjfGc7Mm6H9V), section "Cambio decidido por Jorge (2026-12-27)".

## Problem and situation

A store has one label printer and three people with phones. Today each one searches for the printer and chooses it on their own phone, and a new phone starts from zero. Then every print, even of a single order with the package already in hand, stops at a review screen that almost always says that everything is ready. The seller taps **Imprimir** twice for each label.

## Goal

The printer for order labels is set up once per store and every phone of that store uses it. **Imprimir rótulo** prints without an intermediate screen.

Hypothesis: a second phone of the same store prints its first label without searching for a printer. It would show in stores where several people print and the printer was saved only once.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Seller with one package in hand | Print its label with one tap | Order detail; new sale |
| Seller preparing the day's packages | Print twelve labels and know which ones are missing | Order list |
| Person who installs or replaces the printer | Leave it ready for everybody | Setup dialog; printer screen |
| Person with a phone that never printed | Print on the store's printer without knowing its address | Android and iPhone apps |

## First-version scope

- One printer per store for order labels, kept on the server: one per branch with branches on, one for the business otherwise.
- Direct printing of one or several orders from the three places that open the review today.
- A setup dialog that appears by itself only when no printer is detected, and then continues the pending printing.
- A printer screen to see and change the store's printer without printing.
- Product QR labels use the store's printer when it is the Brother; otherwise, the Brother saved on that phone, as today.
- Android and iPhone, in Spanish and Portuguese.

## Out of this version

| Item | What unblocks it |
| --- | --- |
| Setting up the printer from the web panel | A separate task; the web keeps printing a PDF |
| Several printers per store, or a store printer for product labels | A store asks for it |
| A print queue shared between phones | Stores where two people print at once often enough for a retry to bother them |
| Printing on another printer only once, without changing the store's | A seller asks for it |
| Removing the store's printer without choosing another | Not planned; choosing another replaces it |
| Telling the other phones that the printer changed | Not planned; they use the new one on their next print |

## What changes in the current rules

| Current rule of [dispatch-preparation.md](../dispatch-preparation.md) | Now |
| --- | --- |
| "One printer per phone, for every kind of label… Nothing about it is stored on the account" | Replaced: order labels use the store's printer, kept on the server. The phone keeps a printer only for product labels |
| "Before printing, a review lists ready orders and excluded ones" and its **Imprimir** | Replaced: it prints at once and what was left out is told at the end |
| "The review always shows the chosen printer… and the notice of which labels to load" | Replaced: the notice is in the setup dialog and the printer screen |
| "**Imprimir** without a printer opens the chooser and sends nothing; after choosing, the seller… taps **Imprimir** again" | Replaced: after choosing, the pending printing continues by itself |
| "A batch stopped by a failure offers **Elegir impresora**. After a change… sends nothing until **Continuar**" | Replaced: only a printer that is not detected leads to choosing one, and the batch then continues by itself |
| "Bluetooth permissions are requested only when searching… and printing only checks them" | Changed: printing also requests them when the store's printer is Bluetooth and the phone has not granted them |
| "The review reads the effective sender every time it opens" | Stands with a new place: it is read at every **Imprimir** |

These stand unchanged: which orders can be printed, one label per order, the label's content and sizes, the fit check per paper, no effect on the order, one print operation at a time in the app, how the search works and what it lists, the question for an unidentified printer, typed addresses, when a label counts as «Enviado», «No enviado» or «Resultado incierto», no automatic resend, a batch only in memory, and logs without the label, the buyer or the printer's address.

## Which store the printer belongs to

The printer used is that of the branch **where the seller is**, never that of the order's branch. Reason: the paper has to come out next to the person. Example: Rosa is in Surco and prints order #1001, sold in Miraflores: it comes out in Surco.

| Situation | Printer used |
| --- | --- |
| Business without branches, or that switched them off | The business's. It is the same one as the main branch's, so switching branches on keeps it for «Principal» and switching them off returns to it |
| Person with one branch | That branch's |
| Seller with several | That of the branch remembered on the phone, the same one «Nueva venta» uses. If none was chosen yet, **Imprimir** first asks «¿En qué sucursal estás?», remembers the answer and continues. Closing the question prints nothing |
| Administrator | That of the remembered branch or, without one, the main one, as in «Nueva venta» |
| Seller without a branch | None. «No tienes una sucursal asignada. Pídeselo a quien administra la tienda.» Nothing is printed. It is an exceptional case: with branches on, a seller always joins with one |
| The remembered branch is no longer the person's | It is forgotten, and the rules above apply again |

The question and the text about the missing branch appear in the sheet «Rótulos de despacho», over the screen where **Imprimir** was tapped; from the new sale, over the order just saved.

With branches on, the printing notice, the setup dialog and the printer screen name the branch. The setup dialog and the printer screen offer **Cambiar** next to it when the person has several. Reason: a seller who moved to Surco with Miraflores remembered would otherwise replace the printer of Miraflores.

## Flow

Usual path, the store already has a printer:

1. The seller taps **Imprimir rótulo** in an order, **Imprimir rótulos** with several selected, or «Rótulo · Imprimir» in the new sale, which saves the sale first, as today.
2. The app reads the store's printer, the sender and the orders, sets aside those that cannot be printed and starts sending. A notice over the current screen shows the progress, and the app stays usable.
3. It ends with a toast. If orders were left out, a sheet says which ones and why instead.

No printer detected:

1. The setup dialog opens by itself, with the reason.
2. The person loads the labels that the row of their printer indicates and taps it.
3. The printer is saved for the store and the pending labels are sent, without tapping **Imprimir** again.

Alternative paths:

- **The printer was only off:** the person turns it on and taps **Reintentar** in the dialog. The store keeps its printer.
- **It stops responding at label 5 of 12:** the same dialog opens. Labels 1 to 4 are not sent again.
- **The person closes the dialog:** nothing is saved. If no label had been sent or left uncertain, the print ends there and the orders stay selected. Otherwise the batch is stopped.
- **The person stops the batch:** **Detener tanda** opens the sheet, which says «Deteniendo. Se termina el rótulo actual.» and, when that label ends, «Tanda detenida.» with **Continuar**, which sends the rest, or **Descartar tanda**, which ends it and says which orders were left without a label.
- **No order can be printed:** the final sheet appears at once, without asking for a printer.

## Screens

**Entry points:** the same three as today, with the same names and visibility. While a print is in progress or stopped, the order detail and the order list show **Ver tanda de rótulos**, as today, and it opens the sheet of the batch. The order detail needs no new control.

**Printing notice:** a card over the current screen, on any tab, that covers neither the tab bar nor the screen's fixed bar.

| Moment | Text | Buttons |
| --- | --- | --- |
| Reading and preparing | «Preparando rótulos…» | — |
| Bluetooth printer that this phone has not used | «Conectando con Xprinter XP-420B. Acepta la vinculación si el teléfono la pide.» | — |
| Sending | «5 de 12 rótulos enviados», or «impresos» on the Brother. Below, the printer: «Xprinter XP-420B · 192.168.1.50», and with branches on «Miraflores · Xprinter XP-420B · 192.168.1.50» | With several labels, **Ver tanda** and **Detener tanda** |
| Stopped, with its sheet closed and no uncertain label | «Tanda detenida. 4 de 12 rótulos enviados.» | **Ver tanda** |
| An uncertain label with the sheet closed, or anything that needs the person, who is somewhere else | «La impresión necesita tu atención.» | **Ver tanda** |
| Finished with orders left out, and the person is somewhere else | «10 rótulos enviados. 2 pedidos no se imprimieron.» | **Ver tanda**, which opens the final summary |

- **When a sheet or the setup dialog opens by itself:** only if the person is still on the screen where the print started, without another sheet open. From the new sale, that screen is the saved order, where the app itself takes the person, so there they open by themselves too. Anywhere else the card shows one of its last two rows, and **Ver tanda** opens what was pending. Reason: it must not cover a message being written to a buyer.
- **Detener tanda** opens the sheet at once from any tab, because the person asked for it.
- If the notice of a product label is also visible, the two cards are stacked. Toasts appear above them.
- A screen reader announces the progress, as today, and also when the batch stops, needs attention or ends. The card is not a button; its buttons are.

**End without anything left out:** a toast. New printers: «12 rótulos enviados. Revisa que hayan salido.»; with one, «Rótulo enviado. Revisa que haya salido.» Brother: «12 rótulos impresos.»; with one, «Rótulo impreso.» If the person marked a label with **Ya salió**, the text is that of the new printers.

**Rótulos de despacho (batch sheet):** it appears only when there is something to decide or to tell, or when the person opens it. It keeps the list of the current batch with the state of each label.

| When it appears | What it shows |
| --- | --- |
| The person tapped **Detener tanda**, or closed the setup dialog with part already sent | «Tanda detenida.», «4 de 12 rótulos enviados» and **Continuar** |
| Uncertain label | The current texts, **Ya salió** and **Reenviar**, and then **Continuar** if labels remain |
| Open cover or no labels, reported by the printer | «Cierra la tapa de la impresora.» or «La impresora no tiene etiquetas.», with **Continuar**. It does not open the setup dialog |
| Another failure with nothing sent, such as an image that could not be prepared or the printer busy with a product label | The current text of that failure, with **Continuar** |
| The printer, the sender or the person's branches could not be read | «No pudimos leer los datos para imprimir. No se imprimió nada.», with **Reintentar** |
| End with orders left out | The final summary |

**Stopped batch:** **Continuar** is in this sheet, next to **Descartar tanda**. Closing the sheet, whatever stopped the batch, follows the same rule as closing the setup dialog: if some label was sent or left uncertain, the card stays with **Ver tanda**; if none was, the print ends and the orders stay selected. Until the batch is finished or discarded and its summary closed, another print of order labels cannot start, as today.

**Descartar tanda:** nothing else is sent, and the final summary replaces the content of the sheet. It asks for no confirmation, as today.

**Final summary:** in the same sheet, at the end of a batch with orders left out and after discarding one.

- First, what was sent: «10 rótulos enviados. Revisa que hayan salido.», «10 rótulos impresos.» on the Brother, or «No se imprimió ningún rótulo.» With no label sent and at least one uncertain, the summary of several orders does not open with that line: it shows the uncertain text and the rest of its lines.
- Then, what was not: «2 pedidos no se imprimieron.» or «1 pedido no se imprimió.» After discarding with an unresolved label, also «1 rótulo con resultado incierto. Revisa si salió.»
- One row per order without a label, with its number and reason: «#1003 · Faltan datos: teléfono», «#1007 · El contenido no cabe en el rótulo», «#1009 · No enviado» for those pending on discarding, and «#1010 · Resultado incierto». Tapping a row opens the order, where it is completed and printed.
- The reasons keep their current texts, except the order that could not be read, now «No se pudo leer el pedido.», without «Vuelve a preparar.», and the hint about preparing again, which disappears.
- With a single order there is no list: «No se imprimió el rótulo del pedido #1003.» and its reason, with **Ver pedido** only if the print started from the list. If that label is uncertain, it shows «1 rótulo con resultado incierto. Revisa si salió.» instead, never that it was not printed, with the same **Ver pedido**.
- **Cerrar** ends the batch.

**Order selection:** it is cleared when the first label is sent or left uncertain, and not again. Reason: whatever happens afterwards, stopping or discarding included, a second tap on **Imprimir rótulos** cannot repeat a label, and orders selected during the batch are kept. If nothing was sent, the selection stays.

**Impresora de la tienda (setup dialog):** the current chooser with this title, with the same list, states, search and **Escribir dirección IP**, plus what follows.

| Why it opened | Text above the list | Actions |
| --- | --- | --- |
| The store has no printer | «Tu tienda todavía no tiene impresora. Elige una y se imprimirá lo pendiente.» With branches on: «Miraflores todavía no tiene impresora…» | Choose one |
| The store has none and this phone had one saved | The same text and, first in the list, «Usada en este teléfono: Brother QL-810W · 192.168.1.40» | **Usar en la tienda**, or choose another |
| The store's printer does not respond | «No pudimos conectar con Xprinter XP-420B · 192.168.1.50. Revisa que esté encendida, cerca y que no la esté usando otro teléfono.» | **Reintentar** as the main action, or choose another |
| This phone denied the permission it needs | The current text of that permission | **Abrir ajustes** and **Reintentar** |
| iPhone, and the store's printer is Bluetooth or the Brother | «La impresora de la tienda es TPL TD402S por Bluetooth. Un iPhone no puede usarla. Imprime desde un Android o elige otra impresora para la tienda.» For the Brother, without «por Bluetooth» | Choose another, with confirmation |

- Always visible: «La impresora que elijas queda para toda la tienda.» With branches on: «… queda para Miraflores.»
- **Labels to load:** each row says which ones it uses, «Etiquetas de 100 × 150 mm» or «Rollo de 62 × 100 mm (DK-11202)», and above the list: «Coloca antes las etiquetas que indica tu impresora. La app no detecta el tamaño.» Reason: after choosing, the printing continues at once, so the notice has to be read before.
- **Changing the branch** here answers «¿En qué sucursal estás?», the current title of that list, so it is also remembered for «Nueva venta». It applies that branch's printer: if the other branch has one, the pending printing continues on it; if not, the dialog says that it has none.
- Choosing a printer closes the dialog, shows the toast «Impresora guardada para la tienda.» or «Impresora guardada para Miraflores.», and continues the pending printing. A failed connection or pairing saves nothing, as today, and the dialog stays open.

**iPhone confirmation:** «¿Cambiar la impresora de la tienda?» «Todos los teléfonos dejarán de usar TPL TD402S · Bluetooth y usarán Impresora de etiquetas · 192.168.1.50.» **Cambiar impresora** and **Conservar la actual**. Keeping it returns to the dialog, saves nothing and prints nothing.

**Printer screen:** Configuración → «Impresora de la tienda», with the current printer as its description.

The printer icon in the header of Productos depends on the person:

| Person | Android | iPhone |
| --- | --- | --- |
| Prints order labels (administrator, seller) | Opens the printer screen | Opens the printer screen; the icon is new there |
| Does not print them (warehouse keeper) | Chooses the printer saved on this phone, in the same list as the product print sheet | As today: no icon |

Reason: Configuración appears only for administrators, and sellers also set up the printer.

| State | What it shows |
| --- | --- |
| With a printer | Its name, connection and labels to load, and **Cambiar impresora** |
| Without a printer | «Tu tienda todavía no tiene impresora.» and **Elegir impresora**, with the one saved on this phone offered as in the dialog |
| Reading | «Cargando…» |
| It could not be read | «No pudimos leer la impresora de la tienda.» with **Reintentar**. It is never shown as a store without a printer |
| iPhone and a printer it cannot use | The printer and «Un iPhone no puede usarla.» Changing it asks for the confirmation |

With branches on, it starts with «Sucursal: Miraflores», the branch where the person is, and **Cambiar**, whose list is titled «¿De qué sucursal es la impresora?». Changing it here only chooses which printer is seen and set up: the remembered branch does not change, so neither «Nueva venta» nor the next print moves. The list of printers is that of the dialog. Choosing one saves it and shows the toast; it prints nothing.

**Product print sheet:** it never changes the store's printer.

| Situation | Printer used | Control |
| --- | --- | --- |
| The store's printer is the Brother | The store's: «Brother QL-810W · 192.168.1.40», with «Impresora de la tienda» | None; it is changed from the printer screen |
| The store has another printer or none | The Brother saved on this phone | **Cambiar**, or **Elegir impresora** if there is none, as today |
| Warehouse keeper, or a person without a known branch | The Brother saved on this phone | The same |
| iPhone | None: it says that the Brother and an Android phone are needed, as today | None |

- Choosing a printer here saves it only on this phone. The list shows only the Brother, the only one that prints these labels, and does not offer **Escribir dirección IP**, which is never for a Brother. If only other printers are found, it says «No se encontró una Brother QL-810W. Revisa que esté encendida y en la misma red que este teléfono.» with **Buscar de nuevo**. A phone without a Brother saved is treated as a phone without a printer.
- Without one, **Imprimir** opens that list, and choosing the Brother prints the label, as today.
- If the store's printer cannot be read, the Brother saved on this phone is used, as today. Only a phone without one says «No pudimos leer la impresora de la tienda.» with **Reintentar**.
- Copies, **Reintentar** and the warning after an uncertain result do not change. The notice of a label that fails offers **Elegir impresora** only when the phone's printer was used. The setup dialog never opens for a product label.

## Rules

| Aspect | Behavior |
| --- | --- |
| Who sets it up | Whoever can print order labels, and only for the branches where they work. Reason: they are the ones who use it |
| Fresh data | Every **Imprimir** of order labels reads the store's printer, the sender and the orders. If the printer or the sender cannot be read, nothing is printed; the phone's saved printer or the company's name never take their place |
| Order of the checks | First the orders' data, then the printer, then whether each label fits its paper. A printer is asked for only if there is something to print |
| Orders that cannot be printed | They do not stop the rest and are told at the end. Example: of 12 orders, #1003 has no phone and #1007 does not fit: 10 are printed |
| No confirmation before printing | Tapping **Imprimir** prints. A second tap while a print is in progress starts nothing |
| Copies | One label per order. Another copy is obtained by printing the order again |
| «No detectada» | Only for order labels: the store has no printer, this phone cannot use it, or it is certain that nothing of the label left because the printer did not connect. An uncertain label, an open cover, missing labels and any other failure are not «no detectada» |
| Printer changed midway | The labels already sent are not repeated. The pending ones are checked against the new paper; those that no longer fit are left out and told at the end |
| Batch in progress | It keeps the printer it started with even if another phone changes the store's. **Continuar** and **Reintentar** read the store's printer again |
| Address of a network printer | Only one of a local network is saved for the store, and each phone checks it again before sending. Reason: the label carries the buyer's data |
| Two people set up at once | The last one saved is the store's. Each print continues on the printer its own person chose |
| Two phones print at once | Each sends its own labels, which may come out interleaved. If the printer does not accept the second connection, nothing of that label was sent: the dialog says that another phone may be using it, and **Reintentar** continues. There is no queue between phones |
| Bluetooth | The store shares which printer it is; each phone pairs with it on its first print, without searching. The app asks for the permission at that moment, never when it opens |
| Brother that changed address | The app still finds it by its identity, and the new address is saved for the whole store |
| Printer saved on the phone | It never prints order labels by itself. It is offered in the setup dialog while the store, or the branch, has none; accepting it saves it for the store. It stays on the phone for product labels, if it is the Brother |
| Installed apps | They keep their own printer and their review. They neither see nor change the store's |

## When something fails

| Situation | What the seller sees | What they can do |
| --- | --- | --- |
| No connection with Yoyos when tapping **Imprimir** | «No pudimos leer los datos para imprimir. No se imprimió nada.» | **Reintentar** |
| The connection with Yoyos drops with the labels already prepared | Nothing: the sending does not need it | — |
| An order could not be read | It is left out, with «No se pudo leer el pedido.»; the rest are printed | Print it again from the order |
| The chosen printer could not be saved, or no answer came | «No se pudo guardar la impresora de la tienda.» The dialog stays open and nothing is printed | **Reintentar**, which saves the same printer, cannot duplicate anything and continues the printing |
| Printer off, far, on another network or taken by another phone | Setup dialog, «No pudimos conectar con…» | **Reintentar**, or choose another for the store |
| Pairing rejected on the first print | Setup dialog, with the current text about pairing | **Reintentar** |
| The connection drops while a label is being sent | «Resultado incierto»: the batch stops and its sheet opens | **Ya salió** or **Reenviar** |
| The printer gives no sign of having received the label | The same. With a printer that never answers it happens on every label | The same |
| The app closes midway | The progress is lost, as today, also that of a stopped batch | Check what came out and select the missing orders |

Nothing says «impreso» on the new printers, and nothing uncertain is resent by itself.

## Who sees and does what

| Actor | Can see and do | Cannot |
| --- | --- | --- |
| Administrator | See and change the printer of any branch, from Configuración, Productos and the setup dialog | — |
| Seller | See and change the printer of their branches, from Productos and the setup dialog | See Configuración, or the printer of another branch |
| Warehouse keeper | Print product labels with the printer of their phone, as today | See or change the store's printer; print order labels |
| Buyer | — | See anything about the printer |

A branch that is not the person's gets the same refusal as one that does not exist.

## Information that is kept

- **On the store (branch or business):** one printer: its name, how it connects and how to find it. Only the current one; no history.
- **On the phone:** the pairing, which belongs to the system; the remembered branch, as today; and the printer saved on it, for product labels and to offer it to a store without one.
- **On the order:** nothing.
- **Not kept:** labels, batch progress and what was printed.

## Vocabulary

- **Store's printer («impresora de la tienda»):** the one every phone of a store uses for order labels. With branches on, each branch is a store.
- **Printer not detected:** the store has none, the phone cannot use it or it did not connect, and it is certain that nothing was sent.

## Closed decisions

| Decision | Why |
| --- | --- |
| One printer per store, on the server, for order labels | Founder: it is set up once and every phone uses it |
| Product labels never change the store's printer | One QR label would move everybody's order labels to another printer and another paper |
| The warehouse keeper does not set up the store's printer | They cannot print order labels |
| **Imprimir** prints without a review, for one or several orders | Founder: the review almost always said that everything was ready |
| The setup dialog appears by itself only without a detected printer, and the printing then continues | Founder |
| The printer can be changed without printing | Founder |
| The branch is where the person is, not the order's | The label has to come out next to the package |
| An iPhone replaces the store's printer only after confirming | It would leave the Android phones without the one they use |
| Without connection to Yoyos nothing is printed | The orders and the sender are already read at that moment, and a saved copy could be out of date |
| No queue between phones | Retrying is enough and nothing was sent |

## Acceptance criteria

1. Rosa sets up a network XP-420B in a business without branches. Luis, on another phone that never printed, taps **Imprimir rótulo** in #1001: the label is sent to that printer without a review or a search.
2. With 12 orders selected, #1003 without a phone and #1007 with content that does not fit, **Imprimir rótulos** sends 10 labels and then the sheet shows «10 rótulos enviados. Revisa que hayan salido.», «2 pedidos no se imprimieron.» and both reasons.
3. With 12 complete orders, the end is the toast «12 rótulos enviados. Revisa que hayan salido.», and no sheet opens. The selection was cleared when the first label was sent.
4. The store has no printer and 3 orders are selected. The dialog opens, each row says which labels to load and, on choosing a printer, the 3 labels are sent without another tap.
5. The printer is off. The dialog opens with «No pudimos conectar con…». After turning it on, **Reintentar** sends the label and the store's printer is the same.
6. In a batch of 12, the printer stops responding before label 5. The dialog opens; on choosing a Brother, labels 5 to 12 are sent and 1 to 4 are not. One that does not fit 62 × 100 mm appears in the final summary.
7. The connection drops while label 2 of 3 is being sent. The batch sheet opens with label 2 as «Resultado incierto»; no setup dialog appears and nothing is sent until the seller decides.
8. The printer reports an open cover: «Cierra la tapa de la impresora.» appears with **Continuar**, and no setup dialog.
9. Miraflores and Surco have different printers. Rosa, with Surco remembered, prints an order of Miraflores: it comes out in Surco.
10. A seller with two branches and none remembered taps **Imprimir rótulo**: «¿En qué sucursal estás?» appears once and then it prints. «Nueva venta» then starts in that branch.
11. Rosa moved to Surco with Miraflores remembered. The dialog says that the printer of Miraflores does not connect; she changes the branch to Surco, which has one, and the label comes out there. The printer of Miraflores does not change.
12. A seller without a branch taps **Imprimir rótulo**: the text about the missing branch appears and nothing is printed.
13. The store's printer is a Bluetooth TD402S. On an Android phone that never used it, **Imprimir** asks for the permission and the pairing, and then prints without searching. On rejecting the pairing, the dialog opens and nothing was sent.
14. On an iPhone of that store, the dialog says that an iPhone cannot use it. On choosing a network printer the confirmation appears; **Conservar la actual** changes nothing, and **Cambiar impresora** saves it and prints.
15. A phone with a Brother saved before the update prints in a store without a printer: the dialog offers it first, and **Usar en la tienda** saves it for the store and prints. If the store already has a printer, that one is used and nothing is offered.
16. Without connection with Yoyos, **Imprimir** shows «No pudimos leer los datos para imprimir. No se imprimió nada.» It never says that the store has no printer.
17. The printer is chosen and saving it fails: the dialog stays open with its message and nothing is printed. **Reintentar** saves it and prints.
18. The sender changed on the web appears on the next label. If the sender cannot be read, nothing is printed.
19. Two phones save different printers in the same store: the next print of any phone uses the last one saved.
20. While one phone holds the connection, another prints: the dialog mentions that another phone may be using it, and **Reintentar** prints when it is free.
21. The store's printer is an XP-420B and Rosa's Android has a Brother saved. Her product label comes out on that Brother, and the order labels of every phone still go to the XP-420B. Choosing another Brother in the print sheet changes only her phone.
22. An administrator from Configuración, or a seller from the icon in Productos, on Android and iPhone, changes the printer without printing anything, and the toast names the store or branch.
23. The store's printer is the Brother: a product label uses it on a phone that never chose a printer, and the print sheet does not offer to change it.
24. «Rótulo · Imprimir» in the new sale saves the sale and prints without a review, and the seller lands on the order.
25. An app installed before this change keeps printing with its own printer.
26. With the app in Portuguese, every new text is in Portuguese, and the label stays in Spanish.
27. No log contains the label, the buyer or the printer's address.
28. A warehouse keeper on Android taps the icon in Productos: they choose the printer of their phone, and the store's does not change. On iPhone there is no icon.
29. In a batch of 12, **Detener tanda** during label 4 finishes it and opens the sheet: «Tanda detenida.», 4 of 12 sent. On closing the sheet and going to WhatsApp, the card remains with **Ver tanda**. **Continuar** sends labels 5 to 12.
30. The same batch came from 13 selected orders, with #1003 left out for missing data, and is discarded while stopped at 4 of 12: the summary says that 4 were sent and lists the 8 pending orders as «No enviado» and #1003 with its reason. No order is selected, so **Imprimir rótulos** cannot repeat the first 4.
31. The printer stops responding at label 5 of 12 and the person closes the setup dialog: the sheet shows the stopped batch with 4 sent, and **Continuar** tries again from label 5.
32. The printer is off and the person closes the setup dialog before any label is sent: the print ends, no card remains and the 12 orders stay selected.
33. The printer stops responding while the person writes in a WhatsApp chat: nothing covers the chat; the card says «La impresión necesita tu atención.», and **Ver tanda** opens the setup dialog.
34. The only selected order has no phone and the store has no printer: the sheet says «No se imprimió el rótulo del pedido #1003.» and the reason, and no printer is asked for.
35. The Bluetooth permission is denied on the first print: the setup dialog shows its text with **Abrir ajustes** and **Reintentar**, and nothing was sent.
36. The printer screen cannot read the store's printer: it says so with **Reintentar**, never that the store has none.
37. Without a detected printer, «Rótulo · Imprimir» in the new sale saves the sale, takes the seller to the saved order, and the setup dialog opens there by itself. On choosing a printer, the label is sent.
38. **Detener tanda** tapped from Productos opens the sheet there.
39. An uncertain label stops the batch and the person closes the sheet: the card says «La impresión necesita tu atención.», nothing is resent and another print of order labels cannot start. With an open cover before the first label, closing the sheet ends the print.
40. A batch of 12 with 2 orders left out ends while the person is in WhatsApp: the card says «10 rótulos enviados. 2 pedidos no se imprimieron.», and **Ver tanda** opens the summary.
41. In the product print sheet, with only an XP-420B turned on, the list says that no Brother was found and offers neither the XP-420B nor typing an address.
42. The store's printer cannot be read and the phone has a Brother saved: the product label comes out on it.
43. An administrator with Miraflores remembered changes the printer screen to Surco and looks at its printer: «Nueva venta» and the next label are still from Miraflores.

## Known risks

- Assumption: the XP-420B and the TD402S answer the app. Nothing was tried on a physical printer or an iPhone. If one never answers, over Bluetooth every label is uncertain and a batch stops at each one, so direct printing of several orders would not be continuous. The founder decides again after the physical test.
- A network address such as 192.168.1.50 means something only inside the store. If a phone prints from another network where another device has that address and accepts the connection, the label, with the buyer's data, may go to that device. The Brother is recognized by its identity; the new printers report none. The same risk existed with the printer saved on the phone; now it reaches every phone of the store. Deferred with real risk until the physical test shows whether they report one.

## Documents that change on merge

| Document | What changes |
| --- | --- |
| [dispatch-preparation.md](../dispatch-preparation.md) | "Mobile" review, "Choosing a printer" and "Sending and batch" |
| [products.md](../products.md) | "Printing": which printer a product label uses; the icon in Productos |
| [branches.md](../branches.md) | Each branch has its printer; the remembered branch also decides where labels come out |
| [access.md](../access.md) | Who sets up the printer |

## Questions decided by the review gate

| Question | Answer | Who and why | Discarded |
| --- | --- | --- | --- |
| Does a store that prints order labels on an Xprinter or TPL and product labels on a Brother keep one printer or two? | One per store on the server, for order labels. Product labels use it when it is the Brother; otherwise, the Brother saved on that phone | Product reviewer, confirmed by the coordinator: the request speaks only of «rótulos», and this way no store is worse than today. It narrows «la impresora se configura por tienda» to order labels, and the final pull request must say so | One printer for both kinds: a QR label would change where everybody's order labels come out. Two printers on the server: a setting nobody asked for |
| When the store's printer does not respond and the person chooses another, does it replace the store's without asking? | Yes, with **Reintentar** as the main action and a visible line saying that it stays for the whole store | Product reviewer, confirmed by the coordinator: it is the founder's rule, and a mistake is corrected from the printer screen | A confirmation each time a printer is replaced |
| Can a seller without a branch print order labels? | No | Product reviewer, confirmed by the coordinator: nobody is assumed to be in a branch, and the case is close to nonexistent | Using the main branch's printer |
| Does the setup dialog open by itself wherever the person is? | Only on the screen where the print started, which from the new sale is the saved order. Elsewhere the card says «La impresión necesita tu atención.» with **Ver tanda** | Proposed in the definition, accepted by the product reviewer and confirmed by the coordinator: covering a message to a buyer is worse than one more tap. It refines the founder's rule that the dialog appears by itself | Opening it over any screen |

The founder confirms these answers in the final pull request. Two of them refine what the founder asked for and must be named there: the store's printer is only for order labels, and the setup dialog does not open by itself over another screen.

## Routine decisions accepted by the review gate

- The printer is that of the branch where the person is, the one «Nueva venta» remembers, and not the order's.
- Without branches, the business's printer is the main branch's, so switching branches on or off loses nothing.
- Sellers do not see Configuración, so they change the store's printer from the icon in Productos, which for them also appears on iPhone.
- The progress is a notice over the screen, the end is a toast, and a sheet appears only for a problem, a stopped batch or orders left out.
- The order selection is cleared when the first label is sent or left uncertain, so that a second tap never repeats labels.
- Discarding a batch asks for no confirmation and lists the orders left without a label.
- An iPhone treats a Brother like a Bluetooth printer: it says that it cannot use it and asks before replacing it.
- If the printer cannot be saved for the store, nothing is printed until it is.
- After resolving an uncertain label, the batch still waits for **Continuar**.
- For product labels, the list of printers shows only the Brother.
- Changing the branch on the printer screen does not change the one remembered for «Nueva venta»; changing it in the setup dialog does, because there the person says where they are.
- A product label does not need the store's printer to be read if the phone has a Brother saved.
