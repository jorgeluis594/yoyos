# Private store theme with home content and WhatsApp (Diamond package): product definition

**Status:** definition ready to implement. The review gate answered its questions (see [Questions decided by the review gate](#questions-decided-by-the-review-gate)), for the founder to confirm in the final pull request. The Diamond design is built only after the founder confirms the client approved the palette. 2026-12-07. Builds on the storefront layouts per theme (PR #491, [Public catalog · Storefront layouts](../public-catalog.md#storefront-layouts)) and the [store appearance](../checkout.md#appearance). Extends [Public catalog](../public-catalog.md) and [Checkout · Appearance](../checkout.md#appearance); the technical design goes in `docs/drafts/paquete-diamond-tema-privado-con-layouts-technical.md`. Todoist task 6j7hXQpC7CcGMX7V.

"Diamond" is the internal name of this package and of its theme in documents and tasks only. It never appears in an identifier, a visible text, a log or the public HTML, and neither does the name of the client or of her store.

## Problem and situation

A seller paid Yoyos for a catalog that looks like a reference store she showed: a pink page with a shipping announcement on top, a large hero image with a handwritten headline, the home organized in sections per category, each with «Ver más», and a product page that shows the unit price, the payment methods she accepts and a «Pedir por WhatsApp» button. Today her catalog can only take one of the five public themes, every store opens straight into the product grid, nothing in the catalog is configurable on its own, and a buyer who wants to ask something before buying has to leave the catalog and look for the store's number in Instagram. The seller keeps answering «¿cómo pago?» and «¿tienes en M?» in the chat for products the buyer already had open.

## Goal

The seller's store renders a design made for her brand (look and structure), with an announcement, a hero image and sections per category on its home, the payment methods visible on the product page, and a WhatsApp shortcut that opens her chat with the product already written, while the cart and **Continuar** stay the main path to an order. The design is assigned by Yoyos and no other store can choose it.

Hypothesis: if it works, the seller receives fewer chats asking how to pay, and the chats that come from the catalog already name the product and its link. It would show in the seller's chats: the ones that start with the prefilled message «Hola, me interesa…» followed by a product link, which the seller can see and report. Yoyos does not measure it: orders and visits do not record where the buyer came from.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Buyer who opened the store link from Instagram or WhatsApp, without an account | See what is new and browse by category without scrolling one long grid | Brand host home (web, phone first) |
| Buyer on a product page who has a question before buying | Write to the store about this exact product without copying its name or link | Product page |
| Seller with a design made for her store, managing her appearance | Know why she cannot choose a theme on web, and keep changing her logo | Web «Apariencia de la tienda»; mobile editor unchanged |
| Yoyos operations, setting up a paying store | Assign the private design and load the announcement, hero, sections switch and WhatsApp number | Operations script (no seller screen) |

## First-version scope

Built in this order (each slice usable on its own):

1. **Private design per store.** Yoyos can assign a private design to one store with an operations script; it overrides the store theme in the catalog, the checkout and the web editor preview. The web editor shows the «diseño a medida» notice instead of the theme list. A store without an assigned design, or whose assigned design does not exist, renders its own public theme as today.
2. **The Diamond design.** Its look (colors, pink gradient page, frameless cards, pill buttons, price at weight 600, Outfit font, always light) following the palette the client approves ([Diamond palette proposal](#diamond-palette-proposal-for-the-client)), and its own home and product layouts, where its structural style (uppercase titles, grid composition) lives.
3. **Home content per store**, loaded by operations: announcement text, hero image with its description, the sections switch and the WhatsApp number. All optional.
4. **Diamond home:** announcement bar, hero and sections per category.
5. **Diamond product page:** «Precio unitario» and the payment methods line.
6. **WhatsApp:** floating button and **Pedir por WhatsApp** on the product page.

Meeting points left for later features: a seller editor for the home content only adds a screen over the same content; a second private design is one more design plus its content and assignment, with no change to this mechanism; any public theme that later wants an announcement or WhatsApp adds those blocks to its own layouts.

## Out of this version

- Reviews and ratings, «N personas viendo», «N vendidos». Nothing in the catalog shows social proof Yoyos cannot back with data. Trigger: real reviews or sales counts the founder decides to show.
- Cookie notice, navigation menu, footer and information pages («Envíos», «Cambios y devoluciones»). Trigger: a client paying for them.
- A seller editor for the announcement, hero, sections and WhatsApp number. **Real risk:** every change the seller wants (a new campaign announcement, a seasonal hero) needs Yoyos operations, so a stale announcement can stay live («Envío gratis hasta el domingo» on Monday). Flagged so the founder decides whether to create the task.
- Any change to the mobile app. **Real risk:** the mobile theme list keeps saving a theme that does not change a store with a private design, so the seller can believe she changed her store. Mitigated by operations telling the client, in the chat Yoyos already has with her, when the design is assigned; flagged so the founder decides whether to create the task.
- A support channel inside the product: the editor notice has no call to action because the product has no support link or number today.
- The second client's design (it reuses this mechanism; only her design and content are new).
- A seller-facing way to choose or request a private design; assignment is a manual operations step after payment.
- The home content and WhatsApp in the five public themes' layouts. Trigger: the founder deciding to offer them to every store.
- A product-page preview and the home sections in the editor preview.
- A hero image per screen size (one for phone, one for computer). Trigger: a client whose hero does not read in both.

## Flow

**Setting up the store (operations).**

1. The client approves the adjusted palette (separate deliverable, before the design is built).
2. Operations uploads the hero image the client delivered, already optimized, as an image of that company.
3. Operations runs the script with the store and the private design id; running it again with the same values changes nothing. The store now renders the Diamond design in its catalog and checkout.
4. Operations runs the script with the content: announcement text, hero image and its description, sections on, WhatsApp number. Any field can stay empty.
5. Operations tells the client, in the chat Yoyos already has with her, that the theme list in the mobile app no longer changes her store.

**Buyer, usual path.**

1. The buyer opens `https://{subdomain}.yoyos.lat/` from Instagram: the store home, with the announcement bar, the header with logo, store name and cart, the hero, the search field, then «Nuevo ingreso» with the 8 newest products and one section per category with its 4 newest products and **Ver más**.
2. She taps **Ver más** on «Vestidos»: the product listing filtered by Vestidos (`/productos?categoria=<id>`), today's grid, pages and category row, with the announcement bar on top.
3. She opens a dress: «Precio unitario» over «S/ 89.90», «Medios de pago: Yape · Transferencia BCP», size selector, **Agregar al carrito** and, under it, **Pedir por WhatsApp**.
4. She adds it to the cart, opens the cart from the header and taps **Continuar**: the checkout opens on the same host in the Diamond colors, exactly as today otherwise.

**Alternative paths.**

- She has a question: she taps **Pedir por WhatsApp**; WhatsApp opens the store's chat in a new tab with «Hola, me interesa Vestido Lila Midi en M: https://tienda.yoyos.lat/productos/…». The catalog stays open in its tab and she can still use the cart.
- She types «vestido» in the home's search field: the listing opens at `/productos?q=vestido` with the results as today and the typed text kept in its field.
- She wants every product: **Ver más** on «Nuevo ingreso» opens the listing (`/productos`), newest first, with today's pages; from a category, the «Todos» chip does the same.

## Screens

**Addresses (every store):** the product listing with its filters (search, category row, «Ver todas» panel, pages) lives at `/productos` (`/productos?q=vestido`, `/productos?categoria=<id>`, `/productos?page=2`, combinable as today). Product pages stay at `/productos/<id>`. `/` is the store home: a store whose layout has a home renders it there; the five public themes have no home, so `/` sends the buyer to `/productos` (temporary redirect, without query). Old links with a listing filter on `/` (`/?q=…`, `/?categoria=…`, `/?page=…`) redirect permanently to `/productos` with the same filters; any other query (`/?fbclid=…` added by Instagram) is ignored and `/` behaves as without it.

**Product listing (`/productos`):** today's catalog page, unchanged in behavior and texts: search field, category row («Todos» links to `/productos` and is current there), «Ver todas» panel, grid, pages, empty and no-results states. In the Diamond layout it also shows the announcement bar on top and the floating WhatsApp button, and never the hero or the sections.

**Diamond home (`/`):**

- Top to bottom: announcement bar, header (logo plate, store name, cart button), hero, search field, sections. The floating WhatsApp button sits at the bottom right. There is no category row and no grid on the home: the sections are its way into the categories.
- Sections: «Nuevo ingreso» first, with up to 8 products, newest first; then one section per category, up to 8 categories, ordered by number of offered products descending, ties A–Z ignoring accents, each with its 4 newest offered products. Each section has its title (the category name as the seller wrote it, shown uppercase by the layout) and **Ver más** at its top right, a text link whose tappable area is at least 44 px high. Cards are today's catalog cards in the Diamond look («Desde», «Agotado» and the primary photo behave as today).
- **Ver más** on a category opens `/productos?categoria=<id>`; on «Nuevo ingreso» it opens `/productos`. Both are links, never content added under the section.
- Search field: the same field and rules as the listing's (2 to 80 characters, applied after the same 300 ms pause); applying a term opens `/productos?q=<texto>` with the text and focus kept in the listing's field.
- When the home has nothing to show, `/` sends the buyer to `/productos` (temporary redirect), as in the public themes: the sections switch is off, fewer than 2 categories have 4 or more offered products, the store has no offered products, the home content cannot be read (the switch is unknown), or the sections cannot be read. The hero is therefore seen only together with the sections.
- Returning from a product restores the home at the position the buyer left, as today for the catalog.

**Way back to the home:** the header's logo and store name stay one link to `/` in every theme, as today; in the Diamond layouts it is how a buyer on the listing returns to the sections (besides the browser's back). In the public themes `/` lands on `/productos`.

**«Volver al catálogo» on the product page:** when the buyer came from the listing or the home, it returns to that page exactly as she left it (filters, page and scroll); otherwise (a shared link) it opens `/`, the store home, which in the public themes lands on `/productos`. The text stays «Volver al catálogo».

**Announcement bar:** one centered text on the Diamond primary color with the primary text color, up to 90 characters, which takes at most 2 lines on a 390 px phone and 1 line on a computer; never a link, never closable. It is part of the page and scrolls away with it (not fixed). Shown on top of every Diamond catalog page: home, listing, product page, «Este producto ya no está disponible» and «No encontramos esta página»; never in the checkout, «Catálogo no disponible» or the load error. Without text, no bar and no gap.

**Hero:** the image the client delivered, with its headline and decorations drawn inside the image; no text is laid over it and no new font is loaded. Full content width on a phone; on a computer it is centered and at most 640 px wide (480 px tall), so the search field and the first section start within the first screen of a 1366×768 laptop. Never cropped, with its space reserved before it loads so the page does not jump. Its description is the image's alternative text («Nueva colección de verano. Envíos a todo el Perú»); it is always the loaded description, never a generic «imagen». Without an image, or when it cannot be resolved, no hero and no gap.

**Diamond product page:** today's product page (gallery, name, categories line, price, variants, quantity, **Agregar al carrito**, notices, description) in the Diamond layout, plus:

- «Precio unitario» in small text directly above the price («Precio unitario» / «S/ 89.90», or «Desde S/ 49.90» before choosing a variant). It labels the same price the page shows today: the sale price of one unit. It promises nothing for larger quantities; volume prices keep showing only in the cart, as today («S/ 8.00 c/u» from 10 units).
- The payment methods line under the price: «Medios de pago: Yape · Transferencia BCP». It lists exactly the methods the checkout offers under its rule ([Checkout · Payment](../checkout.md#payment)): the wallet only when its QR passed the check and its image URL resolves; the transfer when configured. At most 2, wallet first. The wallet shows the provider as the seller saved it in «Medios de cobro» («Yape», «Plin»); the transfer shows «Transferencia» followed by the bank name. A long provider or bank name wraps, never cut. No numbers, QR, holder or accounts: those stay in the checkout. With no offered method, or when they cannot be read, no line and no gap.
- **Pedir por WhatsApp** under **Agregar al carrito**, as a secondary button (outlined, never filled with the primary color), only when the store has a WhatsApp number. It is a link that opens WhatsApp in a new tab; its accessible name is «Pedir por WhatsApp (se abre en una pestaña nueva)».
- No floating WhatsApp button on the product page: **Pedir por WhatsApp** already sits next to the purchase.

**Floating WhatsApp button:** a 56 px round link with the WhatsApp glyph at the bottom right of the Diamond home, the Diamond listing, «Este producto ya no está disponible» and «No encontramos esta página», only when the store has a number. Accessible name «Escribir por WhatsApp (se abre en una pestaña nueva)».

- Colors: the Diamond primary as fill, the primary text color for the glyph, and a 2 px edge in the Diamond text color, so the glyph reaches 4.5:1 on the fill and the button's edge 3:1 against every stop of the page gradient and the white cards it may float over (option A: glyph #383847 on #F17BBF, 4.56:1; edge #3A3A49 on #FFD6F4, 8.6:1; option B: white glyph on #BE4D91, 4.51:1, same edge). Never WhatsApp's green. These pairs are part of the Diamond contrast test.
- Focus: the Diamond focus ring (2 px, ring color, offset 2 px), as every other Diamond control.
- Placement: it never covers the cart button (in the header). The page keeps 88 px of bottom space so the last row of cards and the page steps stay reachable above it.
- It is hidden while the cart sheet, the «Ver todas» categories panel or the photo lightbox is open, so it never covers **Continuar**, «Subtotal de productos» or a panel control.

**Cart sheet:** today's cart, which opens over the current page from the header button and renders in the Diamond colors like the rest of the catalog. There is no separate cart page. The sheet shows no announcement bar and no WhatsApp button; it adds nothing to its bottom space.

**WhatsApp messages** (prefilled, the buyer can edit before sending; both open in a new tab):

| Origin | Message |
| --- | --- |
| **Pedir por WhatsApp**, a combination chosen | «Hola, me interesa {producto} en {combinación}: {link}» («Hola, me interesa Vestido Lila Midi en M: https://…/productos/…»); the combination is the cart's form, so it reads «en M · Azul» when there are two options |
| **Pedir por WhatsApp**, nothing chosen or a product without options | «Hola, me interesa {producto}: {link}» |
| Floating button | «Hola, vi tu catálogo y tengo una consulta: {link de la tienda}» |

The product link is the product's address on the brand host (`https://{subdomain}.yoyos.lat/productos/<id>`); the store link is `https://{subdomain}.yoyos.lat/`. Price, stock and quantity are never written in the message: they can change and the cart or the chat settles them.

**Web «Apariencia de la tienda» for a store with a private design:**

- The **Tema** section is replaced by a section titled «Diseño a medida» and one notice under it: «Yoyos lo hizo para tu marca y se encarga de mantenerlo. Tus clientes lo ven en tu catálogo y en tu checkout.». There is no theme list, no second headline and no call to action. **Logo**, **Restablecer apariencia** (which only removes the logo here) and the **Publicar catálogo** card work as today.
- **Guardar cambios** on a store with a private design saves the logo and never changes the stored public theme (the editor has no theme to send), so the theme the seller chose on mobile is kept and becomes visible again if the private design is removed.
- The private design notice wins over the unknown stored theme notice: when the stored public theme is unknown, the seller of a store with a private design sees only the private design notice, because buyers see the private design.
- The preview shows the Diamond look in both views: **Catálogo** with today's preview content (header, search, first three products, cart face) in the Diamond listing layout, without announcement, hero or sections, the same as for every theme, whose preview shows its listing; **Checkout** with today's sample data in the Diamond colors. The label reads «Diseño a medida · Tus productos» or «Diseño a medida · Datos de ejemplo».
- A store without a private design, or whose assigned design does not exist, sees the editor exactly as today.

**Mobile editor:** unchanged. For a store with a private design, choosing and saving a theme there succeeds as today and does not change what buyers see.

## Rules

| Aspect | Behavior |
| --- | --- |
| Assignment | Only Yoyos assigns a private design, with the operations script, for one company at a time; no seller screen, API or app can choose one. A private design id is not one of the public theme ids, so the appearance API rejects it like any unknown theme. |
| Which design wins | A store with an assigned private design that exists renders it in catalog, checkout and editor preview, whatever its saved public theme. Without an assignment, or with an id Yoyos no longer has, it renders its saved public theme, which falls back to Clásico as today. |
| Saved public theme | Kept and still editable from mobile; it becomes visible again when the private design is removed (script with an empty value). |
| Logo | The seller's logo applies to the private design as to any theme, on the design's own logo plate. |
| Private design identity | Its id is neutral and descriptive of the look (`rosa`), never a client, store or reference name, because it appears in the public HTML and in logs. |
| Look and structure | The design's colors, fonts and shapes are theme values held to the same contrast floor and tests as the five public themes, the floating WhatsApp button's pairs included. Font: Outfit, already self-hosted for Suave, for headings and body, so no new font is downloaded. Mode: always light, whatever the buyer's system preference. Its structural style (uppercase titles, section grid) belongs to its layouts; no structural option is added to the public themes. |
| Checkout | Takes the private design's colors, fonts and shapes; its screens, texts and flow are unchanged, as with any theme. |
| Home content | Per company, all optional: announcement text (up to 90 characters), hero image (an image of the same company) with its description (up to 160 characters, required when there is an image), sections switch (off by default), WhatsApp number. Loaded only by operations. Read on every catalog page load: a change shows on the buyer's next load. The checkout never reads it, so its failure never touches the checkout. |
| Who renders the content | Only layouts that include the blocks: the Diamond layouts in this version. Content loaded for a store on a public theme is not shown. |
| Sections view | Only at `/`, and only with the switch on. «Nuevo ingreso»: the 8 newest offered products. Categories: up to 8 with at least 4 offered products, by count descending, ties A–Z, 4 newest offered products each. Fewer than 2 such categories: no home, `/` sends to `/productos`. A product in two categories can appear in both sections and in «Nuevo ingreso». Uses the same «offered» rule as the grid and the counts. A category is now also shown to the buyer as a section title. |
| Addresses | Every store: the listing and its filters at `/productos`, products at `/productos/<id>`, the home at `/`. `/` without a home (public themes, or Diamond when the home has nothing to show) redirects temporarily to `/productos`; `/` with `q`, `categoria` or `page` redirects permanently to `/productos` with the same filters, so links already shared keep showing the same products. |
| Payment methods line | The checkout's offered methods, current on every load (an instruction to act now, never copied). |
| WhatsApp number | Digits only with country code, 8 to 15 digits (`51987654321`); the script rejects any other form. The number is public by the seller's decision: it is in the page's links. |
| Main path | **Agregar al carrito** and **Continuar** stay the main actions; WhatsApp is always a secondary or floating control. A WhatsApp chat creates no order in Yoyos. |
| Hero image | Delivered by the client and uploaded by Yoyos already optimized: WebP, 1600 px wide, under 150 KB, designed phone first in 4:3 so the headline reads on a 390 px screen. It loads first, eagerly and with high priority; the cards below load as today. Its contrast inside the image is the client's design and is not checked. |
| No invented social proof | No ratings, viewers, sales counts or urgency texts in any Diamond page. |
| Catalog texts | Every new buyer text («Precio unitario», «Medios de pago: …», «Transferencia», «Nuevo ingreso», «Ver más», «Pedir por WhatsApp», the accessible names of both WhatsApp links and of the announcement bar, and the three WhatsApp message templates) is a catalog i18n key rendered through the catalog's fixed Spanish translator, with the same keys in Portuguese, like the rest of the catalog. The announcement, hero description and category names are shown as loaded. |
| Editor texts | The «Diseño a medida» section title, the notice and its description, and the preview labels «Diseño a medida · Tus productos» / «Diseño a medida · Datos de ejemplo» are seller app texts in the app's locale files (Spanish and Portuguese), rendered in the request language like the rest of «Apariencia de la tienda». |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| The home content cannot be read | `/` sends to `/productos`; every page shows no announcement or WhatsApp; today's grid in the Diamond look. Logged | Browse and buy normally |
| The sections cannot be read | `/` sends to `/productos`, with the announcement. Logged | Browse and buy normally |
| The hero image cannot be resolved or fails to load | No hero and no gap | — |
| The payment methods cannot be read | No payment methods line | Pay in the checkout as always |
| The assigned private design does not exist in Yoyos | The store's saved public theme (or Clásico); the editor shows the theme list as for any store. Logged | — |
| The store appearance cannot be read | Clásico without logo, as today (the private design is part of that read) | — |
| WhatsApp is not installed (computer) | WhatsApp's own web page with the same prefilled message, in the new tab | Continue in WhatsApp Web or return to the catalog tab |
| Operations script: unknown company, unknown design id, invalid number, image of another company, announcement over 90 characters, hero without description | The script stops with the reason and changes nothing | Correct and run again |
| Operations script: no answer | Run it again: repeating the same values changes nothing | — |

No buyer action is new except opening WhatsApp, which leaves Yoyos in a new tab; the cart, **Continuar** and the checkout keep their current outcomes.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Buyer without an account | The published catalog with its design, announcement, hero, sections, payment method names and WhatsApp number | Browse, use the cart, **Continuar**, open WhatsApp | See payment data before the checkout; learn which private designs exist or which store uses one beyond the one she is on |
| Seller with a private design | The notice, the Diamond preview, her logo | Change her logo, publish or hide the catalog, change the public theme from mobile (no visible effect) | Choose, remove or edit the private design or the home content |
| Another seller | Her own editor | Choose among the five public themes | Assign herself a private design: the API rejects any id outside the public list |
| Yoyos operations | — | Assign or remove a private design, load content, through the script under that company's context | Attach another company's image as a hero |

The private design is not secret (anyone can see a published catalog); it is exclusive. The protection is that only the operations script can assign it.

## Information that is kept

- Per company: the assigned private design (or none) and the home content (announcement, hero image and its description, sections switch, WhatsApp number). Only the latest value is kept; no history.
- Nothing is copied into orders: the design, announcement, hero, payment methods line and WhatsApp number are always shown current.
- The hero image is a company image like the logo; replacing it leaves the previous one as an orphan image, as with the logo.
- Nothing new is stored in the buyer's browser.
- Existing companies have no private design and no content: their catalog and checkout are pixel-identical to today. No transition is designed (no business operates in production).

## Vocabulary

- Private design («diseño a medida» in the interface): a store look plus its own layouts that Yoyos builds for one company and assigns by operations; it overrides the public theme. Documents and code may call it a private theme. The interface never calls it «tema», so the five public themes keep that word.
- Public theme: one of Clásico, Boutique, Antojo, Suave and Noche, chosen by the seller.
- Home content: announcement, hero, sections switch and WhatsApp number of a store.
- Announcement bar: the line of text on top of every Diamond catalog page.
- Hero: the large image under the header on the home.
- Section: a titled row of products on the home («Nuevo ingreso» or a category) with **Ver más**.

## Current documents this feature changes

On promotion, these current sentences are rewritten on purpose (the founder's decisions supersede them):

| Document | Current sentence | Becomes |
| --- | --- | --- |
| `docs/public-catalog.md` · Theme | «There is no second theming mechanism and nothing in the catalog is configurable on its own.» | A store may have a private design assigned by Yoyos that overrides its theme, and home content loaded by Yoyos; the seller still configures only link, publication, logo and theme. |
| `docs/public-catalog.md` · Scope | «One catalog per company with a layout defined by Yoyos for its theme… The seller configures only its link, whether it is published, and the store appearance» | Adds the private design and the home content, both set by Yoyos operations. |
| `docs/public-catalog.md` · Rules · Categories | «a category is shown to the buyer only in the row and in the categories line of the product page» | Also as a home section title in layouts with sections. |
| `docs/public-catalog.md` · Buyer / Theme | The description of the catalog page as header, search, row and grid | That page is the listing at `/productos`; adds the store home at `/` with the sections, the announcement bar and the hero. |
| `docs/public-catalog.md` · Scope, Categories · Filtering and address, Pages | «The catalog is served at the root of a brand host», the address `/?categoria=<categoryId>&q=<text>&page=<n>`, `?page=2`, «Todos» drops the category to `/` | The listing is served at `/productos` with the same filters; `/` is the store home or redirects to `/productos`; old `/?…` filter links redirect there. |
| `docs/public-catalog.md` · Back to the catalog | «otherwise (a shared link) it opens `/`» | Unchanged target `/`, which is the store home or redirects to `/productos`; returning to the listing keeps its filters. |
| `docs/public-catalog.md` · Storefront layouts | «No payment methods module: neither page shows payment methods» and «Not covered by layouts: private themes…» | The Diamond product page shows the payment methods line; private designs are in the registry. |
| `docs/public-catalog.md` · Decisions | «No WhatsApp contact button» | WhatsApp as a shortcut (floating button and **Pedir por WhatsApp**) in layouts that include it. |
| `docs/checkout.md` · Appearance | «Theme («Tema»): Exactly one of Clásico (default), Boutique, Antojo, Suave and Noche» and «No value of a theme… can be edited… (rejected: … per-company overrides)» | The seller still chooses one of the five; Yoyos may assign a private design that overrides it. |
| `docs/public-catalog.md` · Storefront layouts · System states | «Este producto ya no está disponible» and «No encontramos esta página» are common blocks «rendered by the route without the registry and identical in every theme» | In a store with a private design that includes them, those two screens also show the announcement bar and the floating WhatsApp button, so they need the home content too. |
| `docs/checkout.md` · Delivery choice · Hint | Reason: «the catalog and the checkout have no contact button by decision» | The hint stays; its reason becomes: the checkout has no contact button, and the catalog has one only in private designs that include WhatsApp. |
| `docs/checkout.md` · Editing and publishing | The **Tema** section and the unknown stored theme notice | The «Diseño a medida» section for stores with a private design, which wins over the unknown theme notice. |

## Closed decisions

| Decision | Why |
| --- | --- |
| Private design per store as an optional override of the saved public theme, assigned by an operations script, falling back to the public theme when empty or unknown; the public theme list, its stored values and the mobile contract do not change | Installed apps keep working, and a paid design can never be chosen by another store (founder decision) |
| Private design ids are neutral, never the client's or a reference store's name | The id is in the public HTML and in logs (founder decision) |
| The client's structure lives in the design's own home and product layouts; no structural options are added to the public themes | The public themes stay closed and tested (founder decision) |
| Home content is per company data loaded by operations in v1, all optional, read with the page; a read failure renders the store without those pieces | No seller editor in v1, and a visual failure never blocks a sale (founder decision) |
| WhatsApp is a shortcut: floating button and **Pedir por WhatsApp** with a prefilled message; **Agregar al carrito** stays the main action and the floating button never covers the cart | The order still goes through the cart and checkout (founder decision; replaces the catalog's «No WhatsApp contact button») |
| No invented social proof: no ratings, viewers or sales counts | Yoyos does not show what it cannot back (founder decision) |
| The client approves the adjusted palette before the design is built | The reference pink fails the contrast floor (founder decision) |
| The hero's headline and decorations are inside the image; no new font | No extra font weight on the first screen (founder decision) |
| **Ver más** is a link to the filtered catalog, never content appended to the section | A shared link shows the same products (founder decision) |
| Every store's listing lives at `/productos`; `/` is the store home, and stores without a home redirect it to `/productos` | One address scheme for every theme, and the home never competes with the listing (founder decision, 2026-12-07) |
| The payment methods line shows only method names, at most 2; the checkout's payment block is not reused | Payment data belongs to the checkout (founder decision) |
| Both palettes are sent to the client, option A recommended | Review gate answer (see below) |
| A store with a private design sees the «Diseño a medida» notice instead of the theme list on web | Review gate answer (see below) |

## Acceptance criteria

1. Store A has the private design `rosa` assigned and no content: `/` sends to `/productos`, which renders the Diamond look (Outfit, light, pink gradient) with header, search, category row and today's grid, with no announcement or WhatsApp; its checkout is in the Diamond colors.
2. Store A has 40 offered products, the announcement «Envíos a todo el Perú 🚚», a hero, sections on, and offered products in «Vestidos» (12), «Blusas» (9), «Faldas» (4) and «Accesorios» (2): `/` shows the bar, the hero, «Nuevo ingreso» with 8 products, then Vestidos, Blusas and Faldas with 4 products each; Accesorios has no section; there is no category row on the home.
3. Same store, «Faldas» drops to 3 offered products and «Blusas» to 3: only Vestidos qualifies, so `/` sends to `/productos`, which shows the bar and today's grid with «Todos» current.
4. On store A, typing «vestido» in the home's field opens `/productos?q=vestido` with the text kept; the old links `/?categoria=<Vestidos>` and `/?page=2` redirect to `/productos?categoria=<Vestidos>` and `/productos?page=2`; `/?fbclid=abc` shows the home.
5. **Ver más** on «Blusas» opens `/productos?categoria=<Blusas>` page 1; **Ver más** on «Nuevo ingreso» opens `/productos` with 24 products, «Todos» current and **Siguiente** to page 2 with the other 16; the header's store name returns to `/` with the sections.
5a. A store on Clásico: `/` redirects to `/productos`, which is today's catalog; `/?q=polo` redirects to `/productos?q=polo`; a product opened from a shared link has «Volver al catálogo» to `/`, which lands on `/productos`.
6. A product page on store A shows the bar on top, «Precio unitario» above «S/ 89.90» and «Medios de pago: Yape · Transferencia BCP»; with the wallet's QR not valid, or its image URL not resolving, it shows «Medios de pago: Transferencia BCP»; with no offered method, no line.
7. With the number 51987654321, choosing «M» and tapping **Pedir por WhatsApp** opens, in a new tab, `https://wa.me/51987654321` with «Hola, me interesa Vestido Lila Midi en M: https://{subdomain}.yoyos.lat/productos/<id>»; the floating button on the home and the listing opens «Hola, vi tu catálogo y tengo una consulta: https://{subdomain}.yoyos.lat/»; the product page shows no floating button; neither control exists when the store has no number.
8. On a 390 px phone, the floating button never covers the cart button, the last card row or the page steps; opening the cart sheet hides it, so **Continuar** and «Subtotal de productos» are never covered; the sheet shows no announcement bar.
9. The announcement bar shows on the home, the listing and the product page of store A and never in its checkout; a 90-character announcement takes at most 2 lines on a 390 px phone and scrolls away with the page.
10. The floating button's glyph reaches 4.5:1 on its fill and its edge 3:1 against every stop of the Diamond page gradient, checked by the same contrast test as the rest of the theme; it shows the Diamond focus ring on keyboard focus; screen readers announce «Escribir por WhatsApp (se abre en una pestaña nueva)».
11. When the home content read fails on store A, `/` sends to `/productos`, which renders today's grid in the Diamond look without bar or WhatsApp, the buyer can add to the cart and **Continuar**, and the failure is logged.
12. Store A's web editor shows the «Diseño a medida» section with its notice instead of the theme list, with no «Tema» title; the logo can be changed and saved; both preview views render the Diamond look with the label «Diseño a medida · …»; with the editor in Portuguese, the notice and labels are in Portuguese.
13. Store A with an unknown stored public theme: the editor shows only the private design notice, never «No pudimos usar tu apariencia guardada…». Verified at unit level: the database enum rejects unknown themes, so this state only exists when the code list and the enum diverge and cannot be built end to end.
14. Store B (no private design) sends `rosa` as its theme through the appearance API: rejected as an unknown theme, nothing changes; B's mobile app reads and saves its appearance as today.
15. Store A's seller saves «Boutique» from the mobile app: the save succeeds and buyers still see the Diamond design; removing the assignment with the script makes the store render Boutique.
16. Store C is on Suave and operations loaded an announcement, a hero, sections on and a WhatsApp number for it: `/` redirects to `/productos`, and its listing, product page, checkout and editor are identical to any Suave store.
17. The operations script, given a hero image of store B for store A, stops with the reason and store A's content is unchanged.
18. Any store without private design and without content: the listing at `/productos`, the product page, the checkout and the editor are identical to today's catalog, product page, checkout and editor.
19. The Diamond colors pass the contrast floor in the same tests as the five public themes (text 4.5:1 on every gradient stop and surface, controls 3:1), and the client's approval of the palette is recorded before the design is built.

## Diamond palette proposal (for the client)

This section can be sent to the client as is. Reference values are the ones the reference store's page uses today (read from its page styles on 2026-12-07). Every value that changes keeps its hue and changes only its lightness until it passes the floor: text 4.5:1 against its background, buttons' text 4.5:1 against the button, borders of fields and controls 3:1.

**What fails in the reference:** white text on the pink button (#F17BBF) reaches only 2.52:1, white on the announcement pink (#FF81CA) 2.27:1, and pink text on the pink page (#F17BBF on #FFD6F4) 1.94:1. The dark text of the reference (#3A3A49) reads very well on the page (8.6:1).

**Option A — recommended: the pink button stays, its text becomes dark.** Keeps the look of the reference: the bright pink button and bar are exactly the reference pink.

| Role | Reference | Proposal | Contrast | Why it changes |
| --- | --- | --- | --- | --- |
| Page background (gradient top) | #FFD6F4 | #FFD6F4 | — | Unchanged |
| Page background (gradient bottom) | #FCEBF4 | #FCEBF4 | — | Unchanged |
| Cards, fields, menus | #FFFFFF | #FFFFFF | — | Unchanged |
| Text, product names and prices | #3A3A49 | #3A3A49 | 8.6:1 on the page | Unchanged |
| Secondary text | — | #626272 | 4.61:1 on the page | The reference has none; a lighter tone of its text |
| Buttons, announcement bar and WhatsApp button | #F17BBF / #FF81CA | #F17BBF | — | One pink for all, the button's |
| Text and icons on them | #FFFFFF | #383847 | 4.56:1 on #F17BBF | White reaches only 2.52:1; the reference dark text, a touch darker |
| WhatsApp button edge | — | #3A3A49 | 8.6:1 on the page | The pink alone does not stand out from the pink page |
| Button when pointed / pressed | — | #F390CA / #F5A3D3 | 5.29:1 / 6.06:1 with #383847 | Lighter pinks, so the dark text stays readable |
| Links and pink text on the page | #F17BBF | #A9397E | 4.53:1 on #FFD6F4 | The reference pink is invisible as text on the pink page |
| Field borders, selected option, focus | #F17BBF | #CA589C | 3.0:1 on #FFD6F4 | Needs 3:1 to be seen on the page |
| Selected option surface | #FCEBF4 | #FCEBF4 | 9.74:1 with the text | Unchanged |

**Option B — white text kept, the pink darkens to magenta.** Closer to «white on pink», but the button and bar lose the light pink.

| Role | Reference | Proposal | Contrast | Why it changes |
| --- | --- | --- | --- | --- |
| Buttons, announcement bar and WhatsApp button | #F17BBF / #FF81CA | #BE4D91 | 4.51:1 with white | White reaches only 2.52:1 on the reference pink |
| Text and icons on them | #FFFFFF | #FFFFFF | 4.51:1 | Unchanged |
| Button when pointed / pressed | — | #B24287 / #A6377C | 5.22:1 / 6.07:1 with white | Slightly darker magentas |
| Everything else | | As option A | | |

Both options keep the error, warning and success colors of Yoyos in tones that pass on these pinks. The font is Outfit in both. The hero image is the client's design: its colors and headline are not adjusted by Yoyos.

## Questions decided by the review gate

| Question | Answer | Who decided | Reason | Discarded |
| --- | --- | --- | --- | --- |
| Which palette is sent to the client for approval? | Both, option A (pink button #F17BBF with dark text #383847) recommended. The approval deliverable shows the buttons, bar and WhatsApp button rendered, not only the HEX tables (a coordinator deliverable outside this document). | UX/UI reviewer and product reviewer, in agreement | A keeps the reference pink and follows the approved Antojo precedent; B costs three rows and avoids a second approval round if the client insists on white text | Only A (a second round if she rejects dark text); only B (the store looks more magenta than the reference) |
| What does the web «Tema» section show to a store with a private design? | The «Diseño a medida» notice instead of the theme list | UX/UI reviewer and product reviewer, in agreement | The editor shows only what buyers see; a usable list would save a choice with no visible effect | The notice above a usable theme list (reproduces the mobile problem on web) |
| Where do the listing and the home live? (raised during implementation) | For every store the listing with its filters lives at `/productos` and `/` is the store home; the public themes have no home and redirect `/` to `/productos`; «Ver más» on «Nuevo ingreso» and «Todos» go to `/productos`, «Ver más» on a category to `/productos?categoria=<id>`, the header link to `/` | Founder, 2026-12-07 | One address scheme for every theme, without an extra parameter on `/` to list every product | The home and the grid sharing `/`, with a separate parameter on `/` for every product (the earlier design) |

Review rounds: product gate round 1 (draft f691b908): UX/UI reviewer rejected with 4 blockers (floating button colors, cart sheet, editor texts translator, notice call to action), product reviewer approved with suggestions; all were applied. Round 2 (draft 64dcdc3d): both reviewers approved with no blockers; their suggestions were applied in this version.

## Decisions taken while defining

Routine decisions the founder can still object to in the final pull request:
- The private design id is `rosa`; "Diamond" stays an internal name in documents and tasks only.
- The Diamond font is Outfit (already self-hosted for Suave) and its mode is always light.
- Home content is rendered only by the Diamond layouts in this version; content loaded for a store on a public theme is ignored.
- The sections view needs at least 2 categories with 4 or more offered products; «Nuevo ingreso» does not count toward that minimum.
- Home order: bar, header, hero, search field, sections; no category row and no grid on the home. The home's search field opens `/productos?q=<texto>` after the usual 300 ms pause, keeping text and focus.
- When the Diamond home has nothing to show (switch off, fewer than 2 qualifying categories, no products, home content or sections unreadable), `/` redirects temporarily to `/productos`, as in the public themes; the hero is seen only with the sections.
- `/` with `q`, `categoria` or `page` redirects permanently to `/productos` with the same filters, for every store; other query parameters (`fbclid`) are ignored.
- The listing at `/productos` keeps today's behavior; «Todos» links to `/productos` and is current there. In the Diamond layout it shows the announcement bar and the floating button, never the hero or sections.
- «Volver al catálogo» returns to the listing or home exactly as left; from a shared link it opens `/` (which lands on `/productos` for public themes). Returning from a product restores the page and scroll as today.
- The editor preview of every theme shows its listing layout with today's preview content.
- The announcement bar is up to 90 characters (2 lines at most on a 390 px phone), scrolls away with the page, has no link and cannot be closed; it shows on every Diamond catalog page (home, listing, product page, unavailable product, page not found), never in the checkout or the cart sheet.
- The hero is one image, 4:3 phone first, at most 640 px wide (480 px tall) on a computer; its description (up to 160 characters) is required when there is an image.
- «Precio unitario» labels today's one-unit sale price; volume prices stay in the cart only.
- **Pedir por WhatsApp** is an outlined secondary button under **Agregar al carrito**; the floating button shows on the Diamond home, the Diamond listing and the themed not-found pages, never on the product page, in the checkout or over an open cart sheet, panel or lightbox.
- The floating button uses the Diamond primary fill, the primary text color for the glyph and a 2 px edge in the text color, never WhatsApp's green, and the Diamond focus ring; its pairs are in the contrast test.
- Both WhatsApp links open a new tab and say so in their accessible names.
- The WhatsApp message names the product, the chosen combination when there is one and its link; never price, stock or quantity.
- The payment methods line reads «Medios de pago: {billetera} · Transferencia {banco}», wallet first, only the methods the checkout offers.
- The editor notice has no call to action and no second headline and says Yoyos maintains the design; the section is titled «Diseño a medida», never «Tema», and wins over the unknown stored theme notice.
- The editor preview of a store with a private design shows today's preview content in the Diamond listing layout, without announcement, hero or sections, labelled «Diseño a medida · …».
- **Restablecer apariencia** on a store with a private design only removes the logo; **Guardar cambios** saves the logo and never changes the stored public theme.
- The header link to `/` stays in every layout and is the way back to the Diamond home.
- **Ver más** has a tappable area at least 44 px high.
- The checkout never reads the home content.
- Catalog texts (accessible names and WhatsApp templates included) go through the catalog's fixed Spanish translator; editor texts go through the app's locale files in the request language (Spanish and Portuguese).
- The operations script refuses an invalid number, an announcement over 90 characters, a hero without description and an image of another company, changing nothing.
- Deferred with real risk, for the founder to decide on Todoist tasks: a seller editor for the home content (stale announcements need operations), and a mobile notice for stores with a private design (the theme list there has no visible effect).
