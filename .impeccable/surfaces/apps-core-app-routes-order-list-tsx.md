---
version: 2
slug: "apps-core-app-routes-order-list-tsx"
primary_target: "apps/core/app/routes/order-list.tsx"
related_targets: ["apps/core/app/components/ui/data-table.tsx", "apps/core/app/components/ui/filter-bar.tsx", "apps/core/app/app.css"]
---

# Order list

Shopify (Polaris) informs the scan hierarchy; Yoyos keeps its caramel design system and components. Rules live in docs/orders.md «Web sales list»; mocks in /home/jorge/yoyos-landing-capturas/ventas-lista/mocks-v2/.

Six columns: checkbox, Pedido (the number link, date and time under it), Cliente, Pago, Entrega (state then district, muted), Total (right, bold). Each row takes two lines at most. Color only marks what is left to do: Por cobrar and Falta S/ … are warning badges, Por entregar a neutral badge, Enviado an info badge; Pagado, Entregado and Completado are muted text with a success check; Cancelado mutes the whole row.

The search field carries its text as placeholder (shorter below sm) and as accessible name, with no visible label. Por cobrar and Por entregar are toggle buttons with counters in a muted segmented track; the active one gets a card fill, a check and a primary counter. Filtros opens a right sheet (full width at 390 px) with option buttons per group, two selects, and a sticky footer with Limpiar and «Ver N ventas». Applied drawer filters show under the bar as bordered labels with an X link, plus Borrar filtros.

Below a 48rem container the table hides and each sale becomes a block in one bordered card list: checkbox, then number, customer and total (the number leads so every block starts at the same place); states and district; date. The bar wraps so the search is full width and the toggles and Filtros sit under it. Evidence: apps/core/test-results/order-list-{desktop,intermediate,mobile}-{light,dark}.png, order-list-mobile-drawer.png and order-list-desktop-pt.png.
