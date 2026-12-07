# Private store theme with home content and WhatsApp (Diamond package): product definition

**Status:** draft with open questions. 2026-12-07. Builds on the storefront layouts per theme (PR #491, [Public catalog · Storefront layouts](../public-catalog.md#storefront-layouts)) and the [store appearance](../checkout.md#appearance). Extends [Public catalog](../public-catalog.md) and [Checkout · Appearance](../checkout.md#appearance); the technical design goes in `docs/drafts/paquete-diamond-tema-privado-con-layouts-technical.md`. Todoist task 6j7hXQpC7CcGMX7V.

"Diamond" is the internal name of this package and of its theme in documents and tasks only. It never appears in an identifier, a visible text, a log or the public HTML, and neither does the name of the client or of her store.

## Problem and situation

A seller paid Yoyos for a catalog that looks like a reference store she showed: a pink page with a shipping announcement on top, a large hero image with a handwritten headline, the home organized in sections per category, each with «Ver más», and a product page that shows the unit price, the payment methods she accepts and a «Pedir por WhatsApp» button. Today her catalog can only take one of the five public themes, every store opens straight into the product grid, nothing in the catalog is configurable on its own, and a buyer who wants to ask something before buying has to leave the catalog and look for the store's number in Instagram. The seller keeps answering «¿cómo pago?» and «¿tienes en M?» in the chat for products the buyer already had open.

## Goal

The seller's store renders a design made for her brand (look and structure), with an announcement, a hero image and sections per category on its home, the payment methods visible on the product page, and a WhatsApp shortcut that opens her chat with the product already written, while the cart and **Continuar** stay the main path to an order. The design is assigned by Yoyos and no other store can choose it.

Hypothesis: if it works, buyers reach a product from the home sections instead of scrolling the full grid, and the chats the seller receives from the catalog already name the product and its link. It would show in catalog orders created from product pages opened from a section and in WhatsApp chats that start with the prefilled message.

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Buyer who opened the store link from Instagram or WhatsApp, without an account | See what is new and browse by category without scrolling one long grid | Brand host home (web, phone first) |
| Buyer on a product page who has a question before buying | Write to the store about this exact product without copying its name or link | Product page, floating button |
| Seller with a design made for her store, managing her appearance | Know why the theme list no longer changes her store, and keep changing her logo | Web «Apariencia de la tienda»; mobile editor unchanged |
| Yoyos operations, setting up a paying store | Assign the private design and load the announcement, hero, sections switch and WhatsApp number | Operations script (no seller screen) |

## First-version scope

Built in this order (each slice usable on its own):

1. **Private design per store.** Yoyos can assign a private design to one store with an operations script; it overrides the store theme in the catalog, the checkout and the web editor preview. The web editor shows the «diseño a medida» notice. A store without an assigned design, or whose assigned design does not exist, renders its own public theme as today.
2. **The Diamond design.** Its look (colors, pink gradient page, frameless cards, pill buttons, price at weight 600) following the palette the client approves ([Diamond palette proposal](#diamond-palette-proposal-for-the-client)), and its own home and product layouts, where its structural style (uppercase titles, grid composition) lives.
3. **Home content per store**, loaded by operations: announcement text, hero image with its description, the sections switch and the WhatsApp number. All optional.
4. **Diamond home:** announcement bar, hero and sections per category.
5. **Diamond product page:** «Precio unitario» and the payment methods line.
6. **WhatsApp:** floating button and **Pedir por WhatsApp** on the product page.

Meeting points left for later features: a seller editor for the home content only adds a screen over the same content; a second private design is one more design plus its content and assignment, with no change to this mechanism; any public theme that later wants an announcement or WhatsApp adds those blocks to its own layouts.

## Out of this version

- Reviews and ratings, «N personas viendo», «N vendidos». Nothing in the catalog shows social proof Yoyos cannot back with data. Trigger: real reviews or sales counts the founder decides to show.
- Cookie notice, navigation menu, footer and information pages («Envíos», «Cambios y devoluciones»). Trigger: a client paying for them.
- A seller editor for the announcement, hero, sections and WhatsApp number. **Real risk:** every change the seller wants (a new campaign announcement, a seasonal hero) needs Yoyos operations, so a stale announcement can stay live («Envío gratis hasta el domingo» on Monday). Flagged so the founder decides whether to create the task.
- Any change to the mobile app. **Real risk:** the mobile theme list keeps saving a theme that does not change a store with a private design, so the seller can believe she changed her store. Mitigated by operations telling the client when the design is assigned; flagged so the founder decides whether to create the task.
- The second client's design (it reuses this mechanism; only her design and content are new).
- A seller-facing way to choose or request a private design; assignment is a manual operations step after payment.
- The home content and WhatsApp in the five public themes' layouts. Trigger: the founder deciding to offer them to every store.
- A product-page preview and the home sections in the editor preview.

## Flow

**Setting up the store (operations).**

1. The client approves the adjusted palette (separate deliverable, before the design is built).
2. Operations uploads the hero image the client delivered, already optimized, as an image of that company.
3. Operations runs the script with the store and the private design id; running it again with the same values changes nothing. The store now renders the Diamond design in its catalog and checkout.
4. Operations runs the script with the content: announcement text, hero image and its description, sections on, WhatsApp number. Any field can stay empty.
5. Operations tells the client that the theme list in the mobile app no longer changes her store.

**Buyer, usual path.**

1. The buyer opens `https://{subdomain}.yoyos.lat/` from Instagram: the announcement bar, the header with logo, store name and cart, the hero, the search field, the category row, then «Nuevo ingreso» with the 8 newest products and one section per category with its 4 newest products and **Ver más**.
2. She taps **Ver más** on «Vestidos»: the catalog filtered by Vestidos (`/?categoria=<id>`), the same grid, pages and category row as today, with the announcement bar on top.
3. She opens a dress: «Precio unitario» over «S/ 89.90», «Medios de pago: Yape · Transferencia BCP», size selector, **Agregar al carrito** and, under it, **Pedir por WhatsApp**.
4. She adds it to the cart and taps **Continuar**: the checkout opens on the same host in the Diamond colors, exactly as today otherwise.

**Alternative paths.**

- She has a question: she taps **Pedir por WhatsApp**; WhatsApp opens the store's chat with «Hola, me interesa Vestido Lila Midi en M: https://tienda.yoyos.lat/producto/…». She can still come back and use the cart.
- She types «vestido» in the search: the grid of results as today; the hero and sections are not shown while a search, a category or a page is active.
- She wants every product: **Ver más** on «Nuevo ingreso» opens every product, newest first, with today's pages.

## Screens

**Diamond home (`/` without search, category or page):**

- Top to bottom: announcement bar, header (logo plate, store name, cart button), hero, search field, category row, sections. The floating WhatsApp button sits at the bottom right.
- Sections: «Nuevo ingreso» first, with up to 8 products, newest first; then one section per category, up to 8 categories, ordered by number of offered products descending, ties A–Z ignoring accents, each with its 4 newest offered products. Each section has its title (the category name as the seller wrote it, shown uppercase by the layout) and **Ver más** at its top right. Cards are today's catalog cards in the Diamond look («Desde», «Agotado» and the primary photo behave as today).
- **Ver más** on a category opens `/?categoria=<id>`; on «Nuevo ingreso» it opens every product (`/?vista=todos`), which is today's grid with pages, newest first. Both are links, never content added under the section.
- Fallback to the grid: when the sections switch is off, or fewer than 2 categories have 4 or more offered products, or the sections cannot be read, the home shows announcement, header, hero, search, row and today's grid with its pages.
- States: a store with no products shows today's «Esta tienda todavía no tiene productos publicados» under the hero; while a search loads, today's «Cargando productos» skeleton.
- Returning from a product restores the home at the position the buyer left, as today.

**Diamond home with search, category, page or «todos»:** announcement bar, header, search, category row and today's grid with every current state and text; no hero and no sections. Address forms are today's plus `vista=todos` (combinable with `page`; a search or a category drops it).

**Announcement bar:** one line of text centered on the Diamond primary color, up to 120 characters, wrapping to a second line on a phone; never a link, never closable. Shown on every Diamond catalog page (home in every view and product page), never in the checkout. Without text, no bar and no gap.

**Hero:** the image the client delivered, with its headline and decorations drawn inside the image; no text is laid over it and no new font is loaded. Full content width on a phone, centered up to 960 px wide on a computer, never cropped, with its space reserved before it loads so the page does not jump. Its description is the image's alternative text («Nueva colección de verano. Envíos a todo el Perú»). Without an image, or when it cannot be resolved, no hero and no gap.

**Diamond product page:** today's product page (gallery, name, categories line, price, variants, quantity, **Agregar al carrito**, notices, description) in the Diamond layout, plus:

- «Precio unitario» in small text directly above the price («Precio unitario» / «S/ 89.90», or «Desde S/ 49.90» before choosing a variant).
- The payment methods line under the price: «Medios de pago: Yape · Transferencia BCP». The wallet shows the provider as the seller saved it in «Medios de cobro» («Yape», «Plin»); the transfer shows «Transferencia» followed by the bank name. Only methods the checkout offers appear (a wallet only with a valid QR), at most 2, wallet first. No numbers, QR, holder or accounts: those stay in the checkout. With no offered method, or when they cannot be read, no line and no gap.
- **Pedir por WhatsApp** under **Agregar al carrito**, as a secondary button (outlined, never filled with the primary color), only when the store has a WhatsApp number.

**Floating WhatsApp button:** a 56 px round button with the WhatsApp glyph at the bottom right of every Diamond catalog page, accessible name «Escribir por WhatsApp», only when the store has a number. It never covers the cart (which lives in the header), and the page keeps enough bottom space for the last row of cards, the pages and **Agregar al carrito** to stay reachable above it. Not shown in the checkout, «Este producto ya no está disponible», «No encontramos esta página», «Catálogo no disponible» or the load error.

**WhatsApp messages** (prefilled, the buyer can edit before sending; both open in a new tab):

| Origin | Message |
| --- | --- |
| **Pedir por WhatsApp**, a combination chosen | «Hola, me interesa {producto} en {combinación}: {link}» («Hola, me interesa Vestido Lila Midi en M: https://…»); the combination is the cart's form («M · Azul»), so it reads «en M · Azul» when there are two options |
| **Pedir por WhatsApp**, nothing chosen or a product without options | «Hola, me interesa {producto}: {link}» |
| Floating button on a product page | Same as **Pedir por WhatsApp** |
| Floating button elsewhere | «Hola, vi tu catálogo y tengo una consulta: {link de la tienda}» |

The link is the product's (or store's) address on the brand host. Price, stock and quantity are never written in the message: they can change and the cart or the chat settles them.

**Web «Apariencia de la tienda» for a store with a private design:**

- The **Tema** section shows, instead of the theme list, «Tu tienda tiene un diseño a medida» with «Tus clientes ven este diseño en tu catálogo y en tu checkout. Si quieres cambiarlo, escríbenos.». **Logo**, **Restablecer apariencia** (which only affects the logo here) and the **Publicar catálogo** card work as today.
- The preview shows the Diamond look in both views: **Catálogo** with today's preview content (header, search, first three products, cart face) in the Diamond home layout, without announcement, hero or sections; **Checkout** with today's sample data in the Diamond colors. The label reads «Diseño a medida · Tus productos» or «Diseño a medida · Datos de ejemplo».
- A store without a private design sees the editor exactly as today.

**Mobile editor:** unchanged. For a store with a private design, choosing and saving a theme there succeeds as today and does not change what buyers see.

## Rules

| Aspect | Behavior |
| --- | --- |
| Assignment | Only Yoyos assigns a private design, with the operations script, for one company at a time; no seller screen, API or app can choose one. A private design id is not one of the public theme ids, so the appearance API rejects it like any unknown theme. |
| Which design wins | A store with an assigned private design that exists renders it in catalog, checkout and editor preview, whatever its saved public theme. Without an assignment, or with an id Yoyos no longer has, it renders its saved public theme, which falls back to Clásico as today. |
| Saved public theme | Kept and still editable from mobile; it becomes visible again when the private design is removed (script with an empty value). |
| Logo | The seller's logo applies to the private design as to any theme, on the design's own logo plate. |
| Private design identity | Its id is neutral and descriptive of the look (`rosa`), never a client, store or reference name, because it appears in the public HTML and in logs. |
| Look and structure | The design's colors, fonts and shapes are theme values held to the same contrast floor and tests as the five public themes. Its structural style (uppercase titles, section grid) belongs to its layouts; no structural option is added to the public themes. |
| Checkout | Takes the private design's colors, fonts and shapes; its screens, texts and flow are unchanged, as with any theme. |
| Home content | Per company, all optional: announcement text (up to 120 characters), hero image (an image of the same company) with its description (up to 160 characters, required when there is an image), sections switch (off by default), WhatsApp number. Loaded only by operations. Read on every page load: a change shows on the buyer's next load. |
| Who renders the content | Only layouts that include the blocks: the Diamond layouts in this version. Content loaded for a store on a public theme is not shown. |
| Sections view | Only at `/` with no search, category, page or `vista`, and with the switch on. «Nuevo ingreso»: the 8 newest offered products. Categories: up to 8 with at least 4 offered products, by count descending, ties A–Z, 4 newest offered products each. Fewer than 2 such categories: today's grid. A product in two categories can appear in both sections and in «Nuevo ingreso». Uses the same «offered» rule as the grid and the counts. |
| All products | `/?vista=todos` is today's grid without category, newest first, with today's pages (`/?vista=todos&page=2`). Searching or choosing a category from there drops `vista`. In stores without the sections view it behaves exactly like `/`. |
| Payment methods line | Shows the current offered methods on every load (an instruction to act now, never copied). |
| WhatsApp number | Digits only with country code, 8 to 15 digits (`51987654321`); the script rejects any other form. The number is public by the seller's decision: it is in the page's links. |
| Main path | **Agregar al carrito** and **Continuar** stay the main actions; WhatsApp is always a secondary or floating control. A WhatsApp chat creates no order in Yoyos. |
| Hero image | Delivered by the client and uploaded by Yoyos already optimized: WebP, 1600 px wide, under 150 KB, designed phone first in 4:3 so the headline reads on a 390 px screen. It loads first, eagerly and with high priority; the cards below load as today. Its contrast inside the image is the client's design and is not checked. |
| No invented social proof | No ratings, viewers, sales counts or urgency texts in any Diamond page. |
| Texts | Every new visible text is a Spanish catalog text through the catalog's fixed Spanish translator (also present in Portuguese), like the rest of the catalog. The announcement, hero description and category names are shown as loaded. |

## When something fails

| Situation | What the user sees | What they can do |
| --- | --- | --- |
| The home content cannot be read | The page without announcement, hero, sections or WhatsApp: today's grid in the Diamond look. Logged | Browse and buy normally |
| The sections cannot be read | Announcement, hero and today's grid | Browse and buy normally |
| The hero image cannot be resolved or fails to load | No hero and no gap | — |
| The payment methods cannot be read | No payment methods line | Pay in the checkout as always |
| The assigned private design does not exist in Yoyos | The store's saved public theme (or Clásico); the editor shows the theme list as for any store. Logged | — |
| The store appearance cannot be read | Clásico without logo, as today (the private design is part of that read) | — |
| WhatsApp is not installed (computer) | WhatsApp's own web page with the same prefilled message | Continue in WhatsApp Web or come back |
| Operations script: unknown company, unknown design id, invalid number, image of another company, announcement too long | The script stops with the reason and changes nothing | Correct and run again |
| Operations script: no answer | Run it again: repeating the same values changes nothing | — |

No buyer action is new except opening WhatsApp, which leaves Yoyos; the cart, **Continuar** and the checkout keep their current outcomes.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Buyer without an account | The published catalog with its design, announcement, hero, sections, payment method names and WhatsApp number | Browse, use the cart, **Continuar**, open WhatsApp | See payment data before the checkout; learn which private designs exist or which store uses one beyond the one she is on |
| Seller with a private design | The notice, the Diamond preview, her logo | Change her logo, publish or hide the catalog, change the public theme from mobile (no visible effect) | Choose, remove or edit the private design or the home content |
| Another seller | Her own editor | Choose among the five public themes | Assign herself a private design: the API rejects any id outside the public list |
| Yoyos operations | — | Assign or remove a private design, load content, through the script under that company's context | — |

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
| The payment methods line shows only method names, at most 2; the checkout's payment block is not reused | Payment data belongs to the checkout (founder decision) |

## Acceptance criteria

1. Store A has the private design `rosa` assigned and no content: its home and its checkout render the Diamond look; its home shows header, search, category row and today's grid, with no announcement, hero, sections or WhatsApp.
2. Store A has the announcement «Envíos a todo el Perú 🚚», a hero, sections on, and products in «Vestidos» (12), «Blusas» (9), «Faldas» (4) and «Accesorios» (2): `/` shows the bar, the hero, «Nuevo ingreso» with 8 products, then Vestidos, Blusas and Faldas with 4 products each; Accesorios has no section.
3. Same store, «Faldas» drops to 3 offered products and «Blusas» to 3: only Vestidos qualifies, so `/` shows the bar, the hero and today's grid.
4. On store A, typing «vestido», opening `/?categoria=<Vestidos>` or `/?page=2` shows the bar and today's grid, without hero or sections.
5. **Ver más** on «Blusas» opens `/?categoria=<Blusas>` page 1; **Ver más** on «Nuevo ingreso» opens `/?vista=todos` with 24 products and **Siguiente**.
6. A product page on store A shows «Precio unitario» above «S/ 89.90» and «Medios de pago: Yape · Transferencia BCP»; with the wallet's QR not valid it shows «Medios de pago: Transferencia BCP»; with no offered method, no line.
7. With the number 51987654321, choosing «M» and tapping **Pedir por WhatsApp** opens `https://wa.me/51987654321` with «Hola, me interesa Vestido Lila Midi en M: https://…/producto/…»; the floating button on the home opens the store message; neither is shown when the store has no number.
8. On a 390 px phone, the floating button never covers the cart button, the last card row, the page steps or **Agregar al carrito**.
9. When the home content read fails on store A, its home renders today's grid in the Diamond look, the buyer can add to the cart and **Continuar**, and the failure is logged.
10. Store A's web editor shows «Tu tienda tiene un diseño a medida» instead of the theme list, the logo can be changed and saved, and both preview views render the Diamond look with the label «Diseño a medida · …».
11. Store B (no private design) sends `rosa` as its theme through the appearance API: rejected as an unknown theme, nothing changes; B's mobile app reads and saves its appearance as today.
12. Store A's seller saves «Boutique» from the mobile app: the save succeeds and buyers still see the Diamond design; removing the assignment with the script makes the store render Boutique.
13. Any store without private design and without content: catalog, product page, checkout and editor are identical to today.
14. The Diamond colors pass the contrast floor in the same tests as the five public themes (text 4.5:1 on every gradient stop and surface, controls 3:1), and the client's approval of the palette is recorded before the design is built.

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
| Buttons and announcement bar | #F17BBF / #FF81CA | #F17BBF | — | One pink for both, the button's |
| Text on buttons and bar | #FFFFFF | #383847 | 4.56:1 on #F17BBF | White reaches only 2.52:1; the reference dark text, a touch darker |
| Button when pointed / pressed | — | #F390CA / #F5A3D3 | 5.29:1 / 6.06:1 with #383847 | Lighter pinks, so the dark text stays readable |
| Links and pink text on the page | #F17BBF | #A9397E | 4.53:1 on #FFD6F4 | The reference pink is invisible as text on the pink page |
| Field borders, selected option, focus | #F17BBF | #CA589C | 3.0:1 on #FFD6F4 | Needs 3:1 to be seen on the page |
| Selected option surface | #FCEBF4 | #FCEBF4 | 9.74:1 with the text | Unchanged |

**Option B — white text kept, the pink darkens to magenta.** Closer to «white on pink», but the button and bar lose the light pink.

| Role | Reference | Proposal | Contrast | Why it changes |
| --- | --- | --- | --- | --- |
| Buttons and announcement bar | #F17BBF / #FF81CA | #BE4D91 | 4.51:1 with white | White reaches only 2.52:1 on the reference pink |
| Text on buttons and bar | #FFFFFF | #FFFFFF | 4.51:1 | Unchanged |
| Button when pointed / pressed | — | #B24287 / #A6377C | 5.22:1 / 6.07:1 with white | Slightly darker magentas |
| Everything else | | As option A | | |

Both options keep the error, warning and success colors of Yoyos in tones that pass on these pinks. The hero image is the client's design: its colors and headline are not adjusted by Yoyos.

## Open items and questions

Questions (answer with the option number):

1. Which palette is sent to the client for approval?
   (1) Both, with option A (pink button, dark text) recommended. Recommended: A keeps the reference pink exactly, follows the Antojo precedent, and B gives the client an informed alternative if she insists on white text.
   (2) Only option A. Shorter approval; if she rejects dark text, a second round.
   (3) Only option B. Keeps white text; the store looks more magenta than the reference.

2. What does the web «Tema» section show to a store with a private design?
   (1) The notice instead of the theme list. Recommended: the list would let her pick and save a theme that changes nothing buyers see.
   (2) The notice above the theme list, which stays usable. Same as mobile, but a saved choice still has no visible effect.

Decided unless objected:
- The private design id is `rosa`; "Diamond" stays an internal name in documents and tasks only.
- Home content is rendered only by the Diamond layouts in this version; content loaded for a store on a public theme is ignored.
- The sections view needs at least 2 categories with 4 or more offered products; «Nuevo ingreso» does not count toward that minimum.
- «Ver más» on «Nuevo ingreso» opens every product at `/?vista=todos`, today's grid with pages.
- On the home, the hero and the sections go between the header and the search field / category row as: bar, header, hero, search, row, sections; search, category, page and `vista` views show no hero.
- The announcement bar shows on every Diamond catalog page (home and product page), never in the checkout; up to 120 characters, no link, not closable.
- The hero is one image, 4:3 phone first, centered up to 960 px on a computer; its description (up to 160 characters) is required when there is an image.
- **Pedir por WhatsApp** is an outlined secondary button under **Agregar al carrito**; the floating button appears only on Diamond catalog pages, never in the checkout or error pages.
- The WhatsApp message names the product, the chosen combination when there is one and its link; never price, stock or quantity.
- The payment methods line reads «Medios de pago: {billetera} · Transferencia {banco}», wallet first, only offered methods.
- The editor preview of a store with a private design shows today's preview content in the Diamond look, without announcement, hero or sections, labelled «Diseño a medida · …».
- **Restablecer apariencia** on a store with a private design affects only the logo.
- The operations script refuses an invalid number, a too long announcement, a hero without description and an image of another company, changing nothing.
- Deferred with real risk, for the founder to decide on Todoist tasks: a seller editor for the home content (stale announcements need operations), and a mobile notice for stores with a private design (the theme list there has no visible effect).
