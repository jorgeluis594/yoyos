# Administrator dashboard (what to resolve today) on web: product definition

**Status:** definition ready to implement, 24/12/2026; the review gate approved it in round 2 and answered its question (the founder confirms it in the final pull request). Extends the web Inicio page, today only a greeting. Uses the permissions of [access.md](../access.md), the sales definitions of [assistants.md](../assistants.md#sales-tools) («Sales vocabulary»), the Ventas list of [orders.md](../orders.md#web-sales-list) and the Productos list of [products.md](../products.md#screens). Todoist task 6hwh27JQcWXwGvq3. Technical design: [dashboard-del-administrador-que-resolver-technical.md](dashboard-del-administrador-que-resolver-technical.md).

## Problem and situation

The administrator of a clothing store opens Yoyos at 9 am and sees «Hola, Rosa». To know what to do they open Ventas and look order by order for payments to review, look for what had to be dispatched yesterday, open Productos to see what ran out, and add up today's sales by hand. A reported payment or a late dispatch is noticed when the buyer complains in the chat.

## Goal

The administrator opens Inicio on the web and in ten seconds knows what to resolve and how the day is going. Hypothesis: reported payments and scheduled dispatches are handled the same day; it would show in fewer reports left unreviewed and fewer late orders from one day to the next.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Administrator starting the day or checking between chats | What is pending and how today is going, without opening lists | Web Inicio, on a computer or a phone's browser |
| Administrator of a business without orders | What to do first | Web Inicio |
| Seller | Nothing new | Web Inicio, as today |

## First-version scope

- Two blocks on Inicio for the administrator: «Por resolver hoy» and «Hoy».
- First steps in their place while the business has no orders.
- The missing filters, added to the existing lists: reported payment and dispatch date in Ventas, stock level in Productos.
- Spanish and Portuguese.

Meeting points with other tasks:

- In-store sales count like any other order.
- Discounts: sold is the order total, discounts already taken off.
- Branches and warehouses (6jFQPqm6r28whQM3): when it exists, the dashboard shows the whole business together, without a selector.
- The month (6hwpJQRxPRR3rfVV) comes later and extends this same page.

## Out of this version

- Doubtful orders: discarded by the founder.
- Unanswered chats, TV screen for lives, month figures, profit, cash register, sales by live, visits and conversion, date picker, export and the mobile app: out by the task.
- **Risk to flag:** pending orders without a scheduled dispatch date are in no counter. Today that date is set only in the mobile app and is optional, so a business that never sets it does not see «Por despachar». Trigger: administrators who dispatch without scheduling.
- Seeing or setting the scheduled date on the web. Trigger: administrators asking to reschedule from the list.

## Flow

1. The administrator signs in or taps **Inicio**. Under the greeting they see «Por resolver hoy» and «Hoy».
2. They tap «3 pagos por revisar». Ventas opens with that filter applied and shows 3 orders.
3. They open an order and review its payment as today.
4. They return to Inicio, which reads the figures again: «2 pagos por revisar».

## Screens

**Inicio, administrator:** the greeting stays as today. Below it, in this order, also on a phone, where everything is in one column without horizontal scrolling:

1. «Por resolver hoy». Each counter is a single link with its number and text. The whole counter can be tapped.

| Counter | Text | Opens |
| --- | --- | --- |
| Payments | «3 pagos por revisar» | Ventas, «Pago»: «Pago por revisar» |
| Dispatch | «5 pedidos por despachar» and, when there are late ones, «2 atrasados» | Ventas, «Fecha de despacho»: «Atrasado» and «Para hoy» |
| Out of stock | «4 variantes agotadas» | Productos, «Stock»: «Agotado» |
| Low stock | «6 variantes con stock bajo» | Productos, «Stock»: «Stock bajo» |

   A counter at zero is not shown. With all at zero the block says «No tienes nada por resolver hoy.» «Atrasados» is a mark in words, not only color, and part of the same link.

2. «Hoy»:

| Figure | Content |
| --- | --- |
| «Vendido» | «S/ 320.00» and under it «Ayer: S/ 410.00» |
| «Recibido» | «S/ 200.00» and under it «De las ventas de hoy» |
| «Pedidos» | «4» |
| «Ticket promedio» | «S/ 80.00» |
| «Por cobrar» | «S/ 1,240.00» and under it «En toda la tienda · 12 pedidos». Opens Ventas with **Por cobrar** on. When nothing is owed it stays, with «S/ 0.00» and «En toda la tienda», without a number of orders and without a link |

**Inicio, business without orders:** «Primeros pasos» replaces both blocks, with three links: «Crea un producto» (new product), «Publica tu catálogo» (Apariencia de la tienda, at the **Publicar catálogo** card) and «Registra una venta» (new sale). A step already done shows a check and «Listo», and still opens its page.

**Inicio, seller:** exactly as today.

**Inicio, figures that cannot be read:** the greeting stays and one message replaces the blocks: «No pudimos cargar el resumen de tu negocio.» with **Reintentar**. Zeros or first steps are never shown for a failed read.

**Ventas:** the filters drawer gains the option «Pago por revisar» in «Pago» and a group «Fecha de despacho» with «Atrasado» and «Para hoy», several at once. They follow the drawer's rules: applied label, removal, counting button, address, paging. Rows, search and the quick toggles do not change.

**Productos:** a «Stock» selector next to «Categoría»: «Todos», «Agotado», «Stock bajo». With a level chosen, the list shows one row per variant at that level, with the product's name and its combination («Polo básico · M / Azul»), categories, SKU, price and that variant's stock; the row opens the product. A variant of a hidden product keeps the «Oculto» mark next to the name, as the product does in the list today. The title's count is the number of variants. Without a level the list is today's, one row per product. Search, category and level narrow each other; the level lives in the address and is kept when paging. Without results: «No hay variantes agotadas.», «No hay variantes con stock bajo.» or, with search or category too, «No hay variantes con estos filtros.»

### Texts

| Spanish | Portuguese |
| --- | --- |
| Por resolver hoy | Para resolver hoje |
| 1 pago por revisar / 3 pagos por revisar | 1 pagamento para revisar / 3 pagamentos para revisar |
| 1 pedido por despachar / 5 pedidos por despachar | 1 pedido para despachar / 5 pedidos para despachar |
| 1 atrasado / 2 atrasados | 1 atrasado / 2 atrasados |
| 1 variante agotada / 4 variantes agotadas | 1 variante esgotada / 4 variantes esgotadas |
| 1 variante con stock bajo / 6 variantes con stock bajo | 1 variante com estoque baixo / 6 variantes com estoque baixo |
| No tienes nada por resolver hoy. | Você não tem nada para resolver hoje. |
| Hoy | Hoje |
| Vendido · Ayer: S/ 410.00 | Vendido · Ontem: S/ 410.00 |
| Recibido · De las ventas de hoy | Recebido · Das vendas de hoje |
| Pedidos · Ticket promedio | Pedidos · Ticket médio |
| Por cobrar · En toda la tienda · 12 pedidos | A receber · Em toda a loja · 12 pedidos |
| Primeros pasos | Primeiros passos |
| Crea un producto · Publica tu catálogo · Registra una venta · Listo | Crie um produto · Publique seu catálogo · Registre uma venda · Pronto |
| No pudimos cargar el resumen de tu negocio. · Reintentar | Não foi possível carregar o resumo do seu negócio. · Tentar novamente |
| Pago por revisar | Pagamento para revisar |
| Fecha de despacho · Atrasado · Para hoy | Data de despacho · Atrasado · Para hoje |
| Stock · Todos · Agotado · Stock bajo | Estoque · Todos · Esgotado · Estoque baixo |
| No hay variantes agotadas. · No hay variantes con stock bajo. · No hay variantes con estos filtros. | Não há variantes esgotadas. · Não há variantes com estoque baixo. · Não há variantes com esses filtros. |

A term these lists already show in Portuguese keeps its current translation.

## Rules

| Aspect | Behavior |
| --- | --- |
| Counter and list | Same rule: a counter equals the total of the list it opens, over all its pages |
| Payments to review | Not cancelled orders with at least one reported payment not yet approved or rejected, fully paid ones included. Orders are counted, not reports: two reports on one order count 1 |
| To dispatch | Not cancelled orders, not shipped or delivered, scheduled for today or earlier, any delivery method. Late means scheduled before today; one scheduled for today is not late. The same orders as the assistant's dispatch list |
| Dispatch versus «Por entregar» | The existing toggle also includes shipped orders and orders without a date, so its number is different and does not change |
| Stock | Active variants at 0 («Agotado») or at 1 to 3 units («Stock bajo»), the levels Yoyos already uses. Variants of hidden products count, because they are still sold by hand. Deactivated variants do not |
| Sold, received, orders, average ticket | The definitions of «Sales vocabulary» for today, delivery included in sold. They equal the assistant's **Resumen de ventas** for the same date |
| Compared with yesterday | «Ayer» is always the calendar day before today in America/Lima, the whole day, by the same definition of sold. On 01/12/2026 it is 30/11/2026. It is not the assistant's previous period, which on the 1st of a month compares with the 1st of the month before. No percentage or arrow |
| Receivable | The balance of every not cancelled order of the store that is not fully paid, of any date. The same amount as the assistant's «por cobrar» without dates, and the orders of the **Por cobrar** list |
| Day | 00:00 to 23:59 in America/Lima, by creation date for sales |
| Unconfirmed catalog order | Does not exist, as in every Yoyos screen |
| Currencies | Never added. Each amount shows one line per currency; the number of orders is a single one. «Ticket promedio» divides what was sold in each currency by the orders in that currency, not by the number shown in «Pedidos». With one currency nothing else is shown |
| No sales today | «S/ 0.00» sold and received, «0» orders, and no average ticket |
| Business without orders | No order ever, in any date. One order, even cancelled, shows the dashboard |
| Freshness | Read each time Inicio opens. It does not refresh by itself while open |
| Speed | With 10,000 orders in the business Inicio shows its figures in under one second (initial value, adjustable) |

Example: today order #1001 for S/ 120.00 is paid, #1002 for S/ 80.00 is unpaid and #1003 for S/ 50.00 is cancelled. «Vendido» S/ 200.00, «Recibido» S/ 120.00, «Pedidos» 2, «Ticket promedio» S/ 100.00.

## When something fails

The dashboard only reads, so no action is left in doubt.

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| The figures cannot be read | Greeting and «No pudimos cargar el resumen de tu negocio.» | **Reintentar**; the menu keeps working |
| Something changed between opening Inicio and opening the list | The list shows the current orders or variants | Return to Inicio, which reads again |
| The administrator becomes a seller with Inicio open | What was loaded stays until the next request, as in every screen | — |

## Who sees and does what

| Actor | Can see | Cannot |
| --- | --- | --- |
| Administrator | The dashboard of their business | Another business's data |
| Seller | Inicio as today; the new filters in the lists they already see | The dashboard or any of its figures, also when asking the server directly |

The dashboard has its own permission, held by the administrator; Yoyos asks for it and not for the role. The risk it closes is a seller reading the store's sales and debt totals. The filters keep the permission of their lists, because they show nothing the seller does not see there today.

## Closed decisions

| Decision | Why |
| --- | --- |
| Only the administrator sees the dashboard, by a permission checked on the server | The totals belong to whoever runs the business |
| Existing sales definitions, reused | The dashboard, the lists and the assistant must give the same number |
| Missing filters go in Ventas and Productos | No new screens for something a list already shows |
| Yesterday's amount without a percentage | A day in progress against a whole day would read as a drop every morning |
| Figures are read on opening, without precomputed totals or background jobs | They always match the lists |
| One failure message for the whole dashboard | A missing part could be read as «nothing to resolve» |

## Acceptance criteria

1. An administrator with orders opens Inicio and sees both blocks; a seller of the same business sees today's Inicio, and the server's answer to them contains no dashboard data.
2. Three orders have a reported payment, one with two reports and one already paid, and a fourth, cancelled, has another: «3 pagos por revisar» opens Ventas with 3 orders.
3. With today 24/12/2026, pending orders scheduled for 22/12, 24/12 and 26/12, one without a date and one shipped scheduled for 22/12: «2 pedidos por despachar», «1 atrasado», and the list shows 2.
4. A product has S = 0, M = 2 and L = 10, and a deactivated XL = 0: «1 variante agotada» and «1 variante con stock bajo»; each list shows one row, S and M.
5. No payments to review: that counter is not shown. All counters at zero: «No tienes nada por resolver hoy.»
6. Sold, received, orders and average ticket of today equal the assistant's summary for the same date, with a discounted order, an in-store sale and a partial payment.
7. An order created and cancelled today counts in no figure.
8. An order created at 23:30 Lima on 24/12 counts on 24/12, and on 25/12 it is part of «Ayer». On 01/12/2026 «Ayer» shows the sales of 30/11/2026, not those of 01/11/2026.
9. An unpaid order from two months ago is in «Por cobrar» and not in today's figures; the list it opens has as many orders as the figure says.
10. Orders in soles and dollars show one amount per currency and never a sum.
11. A business without orders and with one product sees «Primeros pasos» with «Crea un producto» done; after its first sale it sees the dashboard.
12. Two businesses with data never see each other's figures.
13. The read fails: the message with **Reintentar** appears, without zeros or first steps.
14. At 360 px wide everything is readable and tappable without horizontal scrolling.
15. With 10,000 orders in the business Inicio shows its figures in under one second.

## Questions decided by the review gate

1. The stock counters count variants, but Productos shows one row per product. How do they match?
   - **Answer:** with the «Stock» filter on, Productos shows one row per variant.
   - **Decided by:** the product reviewer. The founder confirms it in the final pull request.
   - **Reason:** the task counts active variants and requires the counter to match the rows of the list it opens, stock levels belong to a variant, and the row names what to restock.
   - **Discarded:** counting products («2 productos con variantes agotadas»), which keeps the list's rows but no longer counts variants and makes the administrator open each product to see which one is missing.
