# Simpler sales list on core web: product definition

**Status:** definition ready to implement (review gate approved, 2026-12-12). Redesign of the existing web «Ventas» list (`/orders`, `apps/core/app/routes/order-list.tsx`), approved by the founder on 2026-12-12 after comparing Shopify (Polaris), Tiendanube and WooCommerce. There is no technical draft: the implementer builds from this document. Mocks: `/home/jorge/yoyos-landing-capturas/ventas-lista/mocks-v2/` (`1-lista.png`, `2-filtros-aplicados.png`, `3-panel-filtros.png`, `4-panel-oscuro.png`, `5-angosto-oscuro.png`, `6-movil.png`; today's screen in `0-hoy.png` and `0-hoy-panel.png`), markup in `build.cjs` next to them. The mocks are the reference for everything visual; this document gives the rules, and where they differ the document wins. Known differences: in `2-filtros-aplicados.png` the title and counters still read 121, 23 and 32 and rows older than seven days appear; mocks 1, 2 and 3 still show the old texts «Por confirmar», «Público general», «Por cobrar» and «Por entregar» as drawer options, «A domicilio» and «Registrada por mí»; the narrow mocks omit the row checkbox.

## Problem and situation

The seller opens «Ventas» on the computer to see what is left to collect and to ship. Each row stacks the number, «Desde el catálogo», the state icons, «Confirmado por el comprador», the phone, the district, the date, the time and the units, so a row takes five lines and nothing stands out. The «Todos / Por cobrar / Por entregar» buttons and the drawer, with only customer and dates, look out of place, and finding «last week's home deliveries still unpaid» is not possible.

## Goal

The seller reads each sale in one glance (who, what is left to do, how much) and narrows the list with a few taps. Hypothesis: the seller uses «Por cobrar» and «Por entregar» as the starting point of the day; it would show in how often the quick filters appear in list URLs.

## First-version scope

- Core web only: desktop, narrow window and 390 px. The mobile app does not change.
- New columns and row content, the narrow-window block, quick filters with counters, the search placeholder, the drawer with seven filters and the applied-filter labels.
- Unchanged: row selection and its actions (labels, courier file, the skip warning of a selected row), «Nueva venta», the counter next to the title (sales that match), pages of 20 newest first, and what search matches (name, phone, order number).

## Out of this version

- More filters (courier, scheduled dispatch, shipped date, «Cancelado»): when the founder asks; the drawer already holds them.
- Sorting by column, saved views, export.
- The same filters on the mobile app: when the founder schedules mobile parity.
- «Por revisar» (WhatsApp order with changes to review) is no longer shown in the list; it stays in the order view. A filter for it waits until sellers ask.

## Screens

**Ventas (desktop)** — `1-lista.png`, `2-filtros-aplicados.png`

| Column | Content |
|---|---|
| Select | Checkbox, as today. |
| «Pedido» | «#1126» is the row's only link, to the order. Under it, one line with the date in Lima time: «11 dic · 3:05 p. m.»; «11 dic 2025 · 3:05 p. m.» when the year is not the current one. At 390 px the link has a touch-sized target, without containing the checkbox. |
| «Cliente» | The customer's name as plain text. A customer with a phone and no name shows the phone. A sale without a customer shows «Sin cliente» in muted text. |
| «Pago» | «Por cobrar» (no confirmed payment, warning badge), «Falta S/ 65.00» (partial, warning badge with the balance), «Pagado» (muted text with a success check). |
| «Entrega» | «Por entregar» (neutral badge), «Enviado» (info badge), «Entregado» (muted text with a success check), followed by the district in muted text when the sale has one. |
| «Total» | Right-aligned, bold. |

- A completed sale shows «Completado» (muted, with the check) in «Pago» and nothing in «Entrega».
- A cancelled sale shows «Cancelado» in «Pago», nothing in «Entrega», and the whole row is muted, total included.
- Every row takes two lines at most. A selected row may add the skip warning as today.
- No WhatsApp mark, «Desde el catálogo», «Pendiente de confirmación», «Confirmado por el comprador», «Por revisar», phone under the name, «Distrito», «Unidades» or time on its own line.

**Ventas (narrow window and 390 px)** — `5-angosto-oscuro.png`, `6-movil.png`

- Each sale is a block: customer and «#1126» on the first line with the total at the right; the payment and delivery states and the district on the second; the date on the third. A sale without a customer shows only the number on the first line.
- No labelled rows. Each block keeps its selection checkbox, as today (the mocks omit it); «Seleccionar página» stays above the list.

**Search and quick filters**

- The search field shows «Buscar por nombre, teléfono o n.º de pedido» as placeholder; its accessible name is the same text. There is no visible label. At 390 px the placeholder must not be cut off; a shorter text there is fine («Buscar por nombre, teléfono o n.º»). Products keeps its visible label.
- Next to it, two toggles: «Por cobrar 23» and «Por entregar 32». Each turns on and off independently; with none on, every sale is listed. There is no «Todos». They are toggle buttons that expose their pressed state, and an active one shows a check, not only a different fill.

**Applied filters** — `2-filtros-aplicados.png`

- Under the search row, «Filtrando por:» followed by one label per drawer filter in use, each with an X that removes it and whose accessible name says which filter («Quitar Últimos 7 días»), and **Borrar filtros**, which removes every drawer filter. Search and quick filters are not labels: they are visible in their own controls and stay.
- «Filtros» shows the number of labels: «Filtros 2».

**Filtros de ventas (drawer)** — `3-panel-filtros.png`, `4-panel-oscuro.png`

| Filter | Options | Selection |
|---|---|---|
| «Fecha» | «Hoy», «Ayer», «Últimos 7 días», «Últimos 30 días», «Este mes», «Entre dos fechas» («Desde», «Hasta») | One |
| «Pago» | «Sin pago», «Pago parcial», «Pagado» | Several |
| «Entrega» | «Sin enviar», «Enviado», «Entregado» | Several |
| «Modalidad de entrega» | «Domicilio», «Agencia», «Recojo en tienda» | Several |
| «Origen» | «Registrado por el vendedor», «WhatsApp», «Catálogo» | Several |
| «Categoría» | «Todas las categorías» and the store's categories | One |
| «Cliente» | «Todos los clientes», «Sin cliente» | One |

- Choices in the drawer apply only with the primary button, which says how many sales will match, keeping the current search and quick filters: «Ver 9 ventas», «Ver 1 venta», «Ver 0 ventas». While the count loads, or if it fails, it reads «Ver ventas» and still applies. Closing the drawer without it discards the choices.
- At 390 px the drawer is full width and **Limpiar** and «Ver N ventas» stay visible while its content scrolls.
- **Limpiar** unselects every option in the drawer; the count updates and nothing applies until the primary button.

**States**

| State | What shows |
|---|---|
| No sales yet | «Aún no hay pedidos. Crea tu primera venta para comenzar.» (today's text). |
| No results with search or filters | «No hay ventas con estos filtros.» and **Ver todas las ventas**, which clears search, quick filters and drawer filters. |
| Load error, invalid filters in the address | As today: «No se pudieron cargar las ventas» / «Filtros no válidos» with «Volver a ventas». |

## Rules

| Aspect | Behavior |
|---|---|
| Combining | Options inside one filter add up (OR); filters, quick filters and search narrow each other (AND). «Por cobrar» and «Por entregar» together list sales with both pending. |
| Quick «Por cobrar» | Today's view: not cancelled and confirmed payments below the total. Includes «Por cobrar» and «Falta S/ …» rows: a partial sale is also left to collect. |
| Quick «Por entregar» | Today's view: not cancelled and delivery «Por entregar» or «Enviado». |
| Drawer «Pago» | «Sin pago»: no confirmed payment (the row reads «Por cobrar»). «Pago parcial»: confirmed payments above zero and below the total. «Pagado»: confirmed payments cover the total (completed sales included). Reported, unconfirmed payments do not count, as everywhere. |
| Drawer «Entrega» | «Sin enviar» (the row reads «Por entregar»), «Enviado», «Entregado» match the delivery state shown in the row (completed sales match «Entregado»). |
| Cancelled sales | Never match a quick filter or a «Pago» or «Entrega» option, as their row shows neither state. They match the other filters. |
| Counters | Each counter is the number of sales the list would show with that toggle on, keeping the search, the drawer filters and the other toggle as they are. With «Por cobrar» on, its counter equals the title counter. |
| Dates | Whole days in Lima time on the creation date, as today. «Últimos 7 días» is today and the six days before; «Este mes» runs from the 1st of the current month to today. Presets are relative: a saved link to «Hoy» shows that day's sales when opened. «Entre dos fechas» includes both days; either may be empty. |
| Date label | «Hoy», «Últimos 7 días», etc.; a range reads «1 dic – 11 dic», «Desde 1 dic» or «Hasta 11 dic», with the year only when it is not the current one. |
| Other labels | Options joined by commas: «Sin pago, Pago parcial»; the category name; «Sin cliente». |
| Modalidad | Matches the delivery chosen for the sale; a sale with delivery «Por definir» matches none. |
| Origen | «Registrado por el vendedor»: sales registered in Yoyos by any user of the store (including point of sale); «WhatsApp»: created from a chat; «Catálogo»: placed from the catalog. |
| Categoría | A sale matches when any of its products currently belongs to the category. |
| Address | Search, toggles, filters and page live in the address: back, reload and a shared link keep them. Any change returns to page 1. |
| Texts | Every new text exists in Spanish and Portuguese. Muted text, including cancelled rows, keeps a contrast of at least 4.5:1 in light and dark. |

## When something fails

Showing the list has no effect, so only load failures apply: the list load fails as today (error state with «Volver a ventas»); the drawer count failing falls back to «Ver ventas». A failed count never shows a number.

## Vocabulary

- «Sin cliente»: a sale without a customer, in the list and its filter. It replaces «Público general» on this screen only.
- «Por cobrar»: something is left to collect. The quick filter and the row badge use it; the row shows «Falta S/ 65.00» instead when part is paid. The drawer option for a sale with nothing confirmed is «Sin pago».
- «Por entregar»: not delivered yet. The quick filter (pending or shipped) and the row badge (pending) use it; the drawer option for a sale not yet shipped is «Sin enviar».
- List state texts («Por cobrar», «Falta S/ …», «Por entregar», «Enviado», «Entregado», «Completado», «Cancelado») are the web list's only. The order view and the mobile app keep theirs.

## Documentation on merge

- `docs/frontend-development.md` «List filters»: the search field takes its text as placeholder plus accessible name instead of a visible label (opt-in; Products keeps its label); applied filters show as removable labels.
- `.impeccable/surfaces/apps-core-app-routes-order-list-tsx.md`: replaced by these columns and the block layout.
- `docs/orders.md` list section: the new list filters.
- `docs/order-view.md` «Status labels»: the detail keeps its labels; only the web list changes to the texts above.
- `docs/checkout.md` «Order lists», `docs/order-review.md` «Order lists», `docs/public-catalog.md` («Desde el catálogo») and `docs/message-to-order.md` (WhatsApp icon, «Público general»): these list lines now apply to mobile only; the web list shows none of them.

## Closed decisions

| Decision | Why |
|---|---|
| Six columns (checkbox included), two lines per row, the number is the only link | One-glance reading; the founder found the old list unreadable. |
| Color only for what is left to do | Done states are muted so pending work stands out. |
| Quick filters are toggles with counters, no «Todos» | Empty means everything; the counter shows the pending work. |
| Filters stay in a drawer | More filters are coming. |
| Phone, district column, units, the catalog, confirmation and review texts leave the list | They live in the order view; search still matches the phone. |

## Acceptance criteria

1. Sale #1123 of S/ 180.00 with S/ 115.00 confirmed shows «Falta S/ 65.00» in «Pago», «Por entregar» and «Majes» in «Entrega», and «10 dic · 1:33 p. m.» under the number, in two lines.
2. A completed sale shows «Completado» with a check and no delivery state; a cancelled one shows «Cancelado» with the row muted, and neither appears with «Por cobrar» or «Por entregar» on.
3. A sale created on 15/11/2025 shows «15 nov 2025 · …»; one from this year shows no year.
4. A sale without a customer shows «Sin cliente»; searching its customer's phone still finds a sale with a named customer.
5. With 23 unpaid and 32 undelivered sales and no filters, the toggles read «Por cobrar 23» and «Por entregar 32»; turning «Por cobrar» on lists 23 sales and the title shows 23.
6. With «Últimos 7 días» applied, the counters count only the last seven days.
7. With «Por cobrar» on and the search «Rosa», choosing «Pago parcial» and «Sin pago» in «Pago» lists both kinds; adding «Domicilio» keeps only home deliveries among them, and the button shows the number the list then shows.
8. Applying «Entre dos fechas» with 01/12/2026 and 11/12/2026 shows the label «1 dic – 11 dic» and «Filtros 1»; its X removes it and the list returns to page 1.
9. Choosing options and closing the drawer without the primary button leaves the list and labels unchanged.
10. A filter combination with no sales shows «No hay ventas con estos filtros.»; **Ver todas las ventas** shows every sale again, while **Borrar filtros** under the search clears only the drawer labels.
11. A sale with a product in «Polos» and another in «Shorts» appears when filtering by either category.
12. At 390 px each sale is a three-line block (customer, number and total; states; date) with its checkbox, and selecting sales still offers the label and courier actions.
13. «Registrado por el vendedor» lists a point-of-sale sale and a sale another user of the store registered; «WhatsApp» lists only sales created from a chat.
14. A sale whose buyer has not confirmed the order link shows no confirmation text in the list.
15. Reloading the page or going back from an order keeps search, toggles, filters and page.

## Questions decided by the review gate

1. Which sales show «Por confirmar»? Answer: (3), it is not shown in the list; the state stays in the order view. Decided by the coordinator because the reviewers disagreed: UX chose (1), as today, to keep the signal; product chose (3). Reason: the founder's rule was a catalog order the buyer has not confirmed, and those never reach the list; (1) would mark most sales registered by hand, the repeated text this redesign removes. Discarded: (1) every active sale not confirmed by the buyer; (2) only WhatsApp and catalog sales, in practice WhatsApp only.

## Routine decisions (accepted by the review gate)

- Options inside one filter add up; filters, toggles and search narrow each other; both toggles on list sales pending on both.
- Each counter, and «Ver N ventas», shows what the list would show, given the current search, toggles and filters.
- «Por cobrar» and «Por entregar» mean one thing each; the drawer options are «Sin pago» and «Sin enviar».
- Cancelled sales never match a payment or delivery option nor a toggle.
- Modalidad options reuse the order form's texts: «Domicilio», «Agencia», «Recojo en tienda» (not «A domicilio»).
- Origen uses «Registrado por el vendedor» (the order view's text) instead of «Registrada por mí», because a store can have several users and «por mí» would read as «registered by me».
- The «Cliente» filter's «Público general» becomes «Sin cliente», matching the row.
- A customer with a phone and no name shows the phone in «Cliente».
- «Por revisar» leaves the list; it stays in the order view.
- Drawer choices apply only with «Ver N ventas»; **Limpiar** clears the drawer without applying; **Borrar filtros** clears only the drawer filters; the empty state's **Ver todas las ventas** also clears search and toggles.
- Date presets are relative to the day the list is opened; a range label reads «1 dic – 11 dic».
- Each narrow-window block keeps its selection checkbox although the mocks omit it.
