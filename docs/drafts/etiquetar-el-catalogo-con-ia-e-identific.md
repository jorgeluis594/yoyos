# Finding the product the buyer asks for (catalog tags, texts and live screenshots): product definition

**Status:** definition ready to implement; both questions decided by the coordinator (the founder asked to skip the product gate for this internal structural improvement) and to be confirmed by the founder in the pull request. 2026-12-19. Extends [image-product-search](../image-product-search.md) (photo cascade and products for the reader), [message-to-order](../message-to-order.md) and [message-reader](../message-reader.md); leaves [products · Categories](../products.md#categories) untouched. Changes them when merged. Follows the founder's nine decisions and the CTO ADR of 2026-12-19 (busqueda-contextual-capturas-live, with its «Ajustes») and the architecture diagram «Arquitectura: identificar el producto que pide el cliente». Todoist task 6jCW9Qhjw76P9MfV.

## Problem and situation

A store sells dresses in an Instagram live. The seller holds up a red, long, strappy dress she saved in Yoyos as «Modelo 015»; on the rack behind her hang eight other dresses. A buyer takes a screenshot of the live and sends it on WhatsApp with «quiero el rojo». Today Yoyos compares the whole screenshot with the catalog photos, so with nine dresses on screen it finds nothing sure and the seller gets «Producto no reconocido»; she scrolls back through the chat, guesses which dress the buyer meant and adds it by hand while ten other buyers write. The same happens with plain text: «quiero la chompa» does not find «Suéter tejido» and «el vestido rojo largo» does not find «Modelo 015», because the catalog search only compares the buyer's words with the letters of the product name. The seller named her products for herself, not for her buyers.

## Goal

Yoyos finds the product the buyer asks for when the buyer describes it in their own words, and when they point at it in a screenshot of a live with many products on display; when it is not sure, it asks or hands the message to the seller, never picks. Hypothesis: fewer «Producto no reconocido» notices for texts and screenshots of products that are in the catalog, with no more wrong products applied; it shows in the screenshot report (share of sure picks kept by the seller, share handed to the seller) and in the reader evaluation (text mentions found before and after).

## Users and surfaces

| User | Need | Surface |
| --- | --- | --- |
| Buyer watching a live who sends a screenshot, with or without a caption | That the product they point at ends up in their order without explaining it again | WhatsApp (unchanged; Yoyos never writes to the buyer) |
| Buyer who writes the product in their own words («la chompa», «el vestido rojo largo») | Same | WhatsApp |
| Seller running a live with the phone receiving messages | Orders built with the right products; a clear question when Yoyos is not sure | Order detail, review and «Por resolver» points, notices and «Pregúntale al cliente» box (web and mobile, existing) |
| Seller loading or editing products | Nothing new to do: tagging happens on its own | Product form (unchanged) |
| Founder tuning thresholds after launch | Know how many screenshot picks were right, corrected or not made | Audited CLI report |

## First-version scope

1. **Catalog tags.** Yoyos tags every product from its photos and name with a closed vocabulary: one category of the Shopify Standard Product Taxonomy (Spanish) and the values of that category's attributes (color, length, sleeve, material, pattern, …). The model only picks values of that list. A product nothing fits is tagged «otro» and keeps being found by name. Products are tagged when created and when their name or photos change; existing products are tagged once, in a batch.
2. **Texts.** The reader's extraction stage also translates what the buyer asks into the same vocabulary, choosing only among the tags that exist in that store's catalog. The catalog search adds tag matches to the name similarity it already uses. The resolution stage sees each candidate's tags, not its photos.
3. **Photos with products (screenshots).** After the QR step, a vision model reads the photo with its caption, locates the product the buyer points at, tags it and says whether it doubts; Yoyos crops it, gathers candidates by image (the crop) and by tags and name, raises products picked in other chats of the store in the last minutes, and a final vision model chooses one, none, or says it doubts. It applies to every product photo the reader receives, not only during a live.
4. **Learning in production.** Each screenshot read is kept as a case for 90 days; the seller's corrections label it; a CLI report summarizes cases by period.

Meeting point with the later live-mode task: this task leaves, for each screenshot, a decision (product, doubt between candidates with its suggested question, or handed to the seller). The live mode, where a bot answers the buyer, consumes that decision and only adds the reply.

## Out of this version

| Deferred | Trigger |
| --- | --- |
| Several products in one screenshot (it is handed to the seller) | When cases show buyers often point at more than one |
| A live product list, numbers per product, a «mostrando ahora» product the seller marks | Founder decides to ask sellers for that work |
| Text vectors or search by meaning | Production cases show misses the tags do not cover |
| Evaluating with real or synthetic screenshots before launch | None: there are no real screenshots; launch is conservative and learns from cases |
| Showing the tags to the seller or letting them edit them | Founder decides |
| A bot answering the buyer | The live-mode task, next |
| Asking for every missing option of a product in general (option completeness) | Its own task, not created yet; here a missing variant is asked as today |
| Using a buyer text sent in another message than the screenshot to locate the product | Cases show many screenshots without caption followed by a text that did not resolve the «Por resolver» point |

## Flow

### Tagging a product

1. The seller creates a product, or saves it with a changed name or changed photos, on web, mobile or through an assistant.
2. The save completes as today; tagging runs afterwards, in the background. The seller sees nothing.
3. Yoyos picks by levels: the branch of the taxonomy, then the category inside it, then the values of that category's attributes, from the product's photos and name. With nothing fitting, the product is «otro».
4. Until the product is tagged (or if tagging keeps failing), it is found by name and by image exactly as today.

Example: «Modelo 015», photo of a red long strappy dress → «Vestidos · color: rojo · largo: largo · manga: tirantes · estampado: liso».

### A text asking for a product

1. «Quiero la chompa» reaches the reader as today.
2. The extraction stage, besides the product words, returns the tags they mean: «categoría: suéteres». It chooses only among tags present in that store's catalog; no extra model call.
3. The catalog search ranks offered products by name similarity plus the count of matching tags. «Suéter tejido» enters the candidates although it shares no letter with «chompa».
4. The resolution stage chooses among the candidates seeing their names, values and tags; the checks, certainty and decision follow [message-to-order](../message-to-order.md#decision). A product found only through tags is applied by the same signals as a name match: tags only add score.

### A photo with products (screenshot)

1. QR first, unchanged: a photo with a product QR resolves by QR.
2. **Locate.** A vision model receives the photo and its caption and returns the product the buyer points at, its tags, and whether it doubts. With a caption («quiero el rojo») the caption says where to look. Without a caption it takes the product the seller holds or, if no one holds one, the one in the center. If the photo shows no product (a selfie, a payment, a chat), it is not a product, as today. If the buyer points at more than one product, or nothing stands out, the message goes to the seller.
3. **Crop** the located product.
4. **Candidates.** The nearest products by image (the crop against catalog photos) and the best by tags and name are joined. Products that a photo in another chat of the same store added in the last 15 minutes are raised.
5. **Choose.** A final vision model sees the crop, the whole photo, the caption and one photo per candidate (up to 6) and answers one candidate with a confidence, none, or a doubt between 2 to 4 candidates.
6. **Decide.**
   - One candidate at 0.8 or more → the product is identified and the message continues as any identified photo today (variant from the caption, pending if the variant is missing, item added).
   - Doubt between 2 to 4 → «Por resolver» point «Producto no claro» with those candidates and the existing suggested question naming them («¿Cuál de estos quieres: Modelo 015 o Modelo 022?»); one urgent notice, as today. A later text of the buyer («el de tirantes», «el 015») resolves it like any «Producto no claro» point.
   - None, or a choice under 0.8 → «Producto no reconocido», urgent, with «¿Me dices el nombre del producto de la foto?», as today.
   - Several products pointed at, or nothing stands out → urgent notice, the seller decides (see [Screens](#screens)).
7. The case is kept (photo, caption, crop, candidates with why each came, choice and confidence) for 90 days.

### Seller correction

1. The seller undoes the message, or in the review or the order editor removes the item the screenshot added and adds another product. The case is labelled with the product the seller left in its place; if they only removed it, the case is labelled wrong without a right product.
2. A «Producto no claro» point of a screenshot that ends completed with a product labels the case with that product.

## Screens

No new screen and no new control. Visible effects on existing surfaces:

**Order detail and review (web, mobile):** items added from a screenshot or a text look like any item added by a message. «Por resolver» points from a screenshot use the existing «Producto no claro» title and suggested question, naming catalog products only.

**«Pregúntale al cliente» box (mobile chat) and notices:**
- Doubt between candidates: notice «Producto no claro», existing suggested question with product names only, e.g. «¿Cuál de estos quieres: Modelo 015 o Modelo 022?».
- Several products pointed at, or nothing stands out: notice «Producto no reconocido», suggested question «¿Cuál de los productos de la foto quieres? ¿Me mandas una foto solo de ese?» / pt «Qual dos produtos da foto você quer? Pode me mandar uma foto só dele?».
- Nothing found: unchanged («¿Me dices el nombre del producto de la foto?»).

**Product form, product list, categories (web, mobile):** unchanged. Tags are not shown anywhere to the seller, are not in the public catalog, and are not offered to the AI assistants.

**Mobile catalog hint on the WhatsApp screen:** unchanged («Yoyos todavía no puede reconocer fotos de tus productos…» while no photo is searchable).

## Rules

| Aspect | Behavior |
| --- | --- |
| Vocabulary | A versioned Spanish subset of the Shopify Standard Product Taxonomy (MIT) kept in the repository, not editable by anyone in the app. The model only picks values from it; it never invents a word. Synonyms («chompa», «buzo», «suéter») resolve because both sides are translated to the same category, with no synonym lists. |
| What a product gets | One category and, for that category, zero or more values per attribute (a striped red and white polo gets «color: rojo, blanco»). Or «otro», with no attributes. |
| When a product is tagged | On create and on any save that changes its name or its photos (added, removed or reordered photos count). Price, stock, variants, categories, hiding or active state do not retag. The latest name and photos win: a tag from an older save never replaces a newer one. |
| Existing products | Tagged once in a batch when the feature ships, every product of every company, hidden and inactive included, so a product shown again is found at once. |
| Tags score, never exclude | A text candidate's rank is its name similarity plus its tag matches. A product with a wrong tag ranks lower but is still a candidate when its name matches: «Polo básico» wrongly tagged «camisetas sin manga» still appears for «polo básico». |
| Store vocabulary for texts | The extraction stage chooses only among the categories and attribute values that some product of that store has. A store with no tagged product gets no tags in the extraction and searches by name as today. |
| Variant | Never guessed from the image. It comes from the buyer's words (caption or text) as today; if missing, the «Falta la variante» point and question as today. A tag value («rojo») is not a variant value: «quiero el rojo» on a product with a «Color» attribute picks the variant only through the existing value resolution. |
| Candidates | Only offered products (active, not hidden, with an active variant) of the buyer's store, as today. Another store's products never appear, in tags, candidates, recent boost or cases. |
| Recent boost | A product that a photo in another chat of the same store added to an order, or left as a pending, in the last 15 minutes (initial value, adjustable) joins the screenshot's candidates if it was not already among them. It never chooses by itself: the final model still has to pick it. |
| Final choice | Up to 6 candidates per screenshot (initial value, adjustable). Sure only at confidence 0.8 or more (the current visual threshold, adjustable). A choice outside the candidates is none. A doubt never applies a product. |
| One product per screenshot | A screenshot identifies at most one product. Pointing at several hands the message to the seller. |
| Caption | The caption of the same message orients the locator. A text sent in another message does not; it can still resolve a «Producto no claro» point afterwards. |
| QR | Always first; a product QR decides and skips the rest. |
| Not a product | A photo the locator sees no sellable item in stays silent, as today (payments, selfies, chats). |
| Model calls | Two vision calls per screenshot without QR (locate, choose); none more for texts. Up to US$0.006 per screenshot. Tagging costs one batch of calls per product save that changes name or photos. Cost per tagged product, per screenshot and the time added to the text search (which stays within its 1 s budget) are measured and documented. |
| Language | Buyers write in Spanish or Portuguese; the vocabulary is Spanish and the model translates into it. Suggested questions keep following the buyer's language. |
| Seller categories | Unchanged and unrelated: the seller's categories keep grouping the public catalog; the tags only serve finding. |

## States

No new lifecycle for the seller. A screenshot case has one label that changes as the seller acts:

| Label | Meaning | What sets it |
| --- | --- | --- |
| Without label | The case was read and nobody acted on it yet | Reading the screenshot |
| Kept | The seller confirmed a review that showed the item, or the order completed with it | Review confirmed; order completed |
| Corrected | The seller undid the message or replaced or removed the item | Undo; review or order edit |
| Resolved | A doubt ended with a product in the order | The «Producto no claro» point completed with one of the candidates or another product. A hand-off the seller resolves by hand stays without label. |
| Expired | Deleted 90 days after the screenshot | Retention job |

A later label replaces an earlier one while the order is open, following the existing verdict rules ([message-reader · Change records and undo](../message-reader.md#change-records-and-undo)). Messages read before the feature have no case.

## When something fails

| Situation | What the seller sees | What happens |
| --- | --- | --- |
| Tagging a product fails | Nothing | Retried by the background queue; meanwhile the product is found by name and image as today. A product whose tagging fails for good stays untagged and is found as today; logged. |
| Tagging finishes after a newer save | Nothing | The tags of the older save are discarded; the newer save's tagging decides. |
| The extraction returns a tag outside the store's vocabulary | Nothing | That tag is ignored; the search runs with name and the valid tags. |
| The text search goes over its 1 s | As today | The mention gets no candidates and ends as today («Producto no reconocido» or the pending rules); never a retry loop. |
| Locate or choose call fails or times out | As today for the photo step | Retried with the message as today; a message that still fails ends «No pudimos revisar un mensaje». A photo is never applied with a product from a failed or partial answer. |
| Locate answers with a doubt between products | «Producto no reconocido» with the «¿Cuál de los productos de la foto…?» question | Nothing applied |
| Choose answers out of the candidates or an invalid answer | «Producto no reconocido» | Nothing applied |
| Saving the case fails | Nothing | The order change stands; the failure is logged. The case is best effort, like the reading trace. |
| Visual search disabled or no indexed photos | As today | Screenshots without QR end as today (`visual_search_disabled`, `no_indexed_products`). |

No action of the seller is added, so there is no new «in doubt» outcome for the seller.

## Who sees and does what

| Actor | Can see | Can do | Cannot |
| --- | --- | --- | --- |
| Buyer | Nothing new | Write and send photos as today | See anything of the catalog's tags |
| Seller | The items, points, notices and suggested questions that result | Undo, review and edit as today (their actions label cases) | See or edit tags; see cases or the report |
| Founder / named operators | Cases and the report | Read them through an audited CLI with a personal token, like the reading traces | Read them through any HTTP route |

Risk the CLI access closes: screenshots of a live carry names and comments of other viewers; named, recorded access and a 90-day limit bound who sees them and for how long. Tags and cases belong to one company; no other company's data enters a candidate list, a vocabulary or a report line.

## Information that is kept

| Information | Kept | Until |
| --- | --- | --- |
| Product tags | Only the latest, replaced on each retag | While the product exists |
| Screenshot case: photo, caption, crop, candidates with why each came (tags matched, name score, image score, recent boost), choice, confidence, label | Copy taken when the screenshot is read; the label updates | 90 days after the screenshot, then deleted |
| Text mentions found by tags | Only in the reading trace, as today (why each candidate came) | 90 days, as traces |
| Cost per tagged product and per screenshot | In the trace and logs, as today | As traces and logs |

Report: `pnpm` CLI, by period (from and until dates), per company or all: screenshots read; sure picks with kept and corrected counts; doubts and how many ended resolved; hand-offs (nothing found, several products); mean cost and time per screenshot. Counts only, no images or texts. Used to adjust the number of candidates and the minimum confidence, both set by environment.

There are no customers in production: the batch tags every existing product at once and no previous data is converted.

## Vocabulary

- **Tags (etiquetas):** the category and attribute values Yoyos gives a product from the taxonomy. Internal; never shown to the seller. Not the seller's **categories**, which group the public catalog.
- **Taxonomy:** the closed Spanish list of categories and attributes the tags come from.
- **Screenshot (captura):** any product photo without a product QR that a buyer sends; usually a screenshot of a live or a post.
- **Locate:** finding, in the screenshot, the product the buyer points at.
- **Final choice:** the vision model's pick among the candidates, or its doubt.
- **Case:** the record of one screenshot read, kept 90 days to learn.
- **Recent boost:** raising products other chats of the same store just asked for by photo.

## Closed decisions

| Decision | Why |
| --- | --- |
| Closed vocabulary from the Shopify taxonomy, picked by levels, never free text | Predictable and debuggable; synonyms resolve without lists. About 14,600 categories do not fit one list, so branch → category → attributes. |
| The same vocabulary for products, texts and screenshots | A buyer's words and a seller's name meet in one schema. |
| Tags score and never exclude | A wrong tag must never hide a product the name finds. |
| No text vectors in this version | Tags + name + image + final choice first; vectors only if production shows misses. |
| The seller never sees or edits tags | No new work for the seller; tags are a search aid. |
| No live product list, numbers or «mostrando ahora» | The seller marks nothing; only the screenshot and the buyer's text count. |
| One product per screenshot | Several is a later improvement; pointing at more than one goes to the seller. |
| No extra call for texts; the extraction gets only the store's tags | Cost and latency; a store's vocabulary is small enough for one call. |
| Conservative launch: on doubt ask or hand to the seller, never pick | No real screenshots to evaluate before; cases and corrections tune thresholds. |
| The external taxonomy is for tags only; seller categories stay flat and owner-named | Categories serve the buyer's catalog filter; tags serve finding. |
| The variant never comes from the image | Images identify a product; the variant comes from the buyer's words. |
| Up to US$0.006 per screenshot, two vision calls | Accepted by the founder. |
| Cases kept 90 days with audited CLI access, no HTTP route | Screenshots carry other viewers' names and comments. |

## Acceptance criteria

1. A store has «Suéter tejido» (tagged «suéteres»). The buyer writes «quiero la chompa»: «Suéter tejido» is among the candidates and is added as a plain item when it is the only candidate, like a name match.
2. «Modelo 015» with a photo of a red long dress; the buyer writes «el vestido rojo largo»: «Modelo 015» is a candidate.
3. «Polo básico» wrongly tagged «camisetas sin manga»; the buyer writes «polo básico»: it is still a candidate and is added as today.
4. The seller changes the photos of «Modelo 015» to a blue dress: it is retagged «azul»; a price change does not retag it.
5. A product created a second ago, not yet tagged, is found by its name as today.
6. A screenshot shows five dresses, the seller holding a red one; caption «quiero el rojo»: the red dress is added. With two similar red dresses: a «Producto no claro» point between them, one urgent notice and «¿Cuál de estos quieres: Modelo 015 o Modelo 022?».
7. A screenshot without caption, the seller holding a dress among others on a rack: the held dress is chosen.
8. A screenshot where the buyer circles two products: «Producto no reconocido» with «¿Cuál de los productos de la foto quieres? ¿Me mandas una foto solo de ese?»; nothing is added.
9. A photo with the product QR label resolves by QR, with no vision call.
10. A Yape payment screenshot stays silent.
11. A product another chat of the store added by photo 5 minutes ago is among the candidates of a new screenshot even if the image search did not bring it; 20 minutes later it is not raised.
12. A screenshot adds «Modelo 015»; the seller undoes the message and adds «Modelo 022» in the review: the case is labelled corrected with «Modelo 022» and the report counts it as corrected.
13. A case 91 days old is deleted.
14. A hidden product or one without active variants is never a candidate, by tags, image or recent boost; another company's product never is.
15. The reader evaluation reports text mentions found before and after; no case that is right today becomes wrong.
16. Mean cost per screenshot without QR stays at or under US$0.006; the text search stays within 1 s.

## Questions decided by the review gate

Decided by the coordinator; the founder asked to skip the product gate because this is an internal structural improvement. The founder confirms them in the pull request.

| Question | Answer | Reason | Discarded |
| --- | --- | --- | --- |
| How does the suggested question tell apart a screenshot's 2 to 4 doubtful candidates? | Product names only, as today: «¿Cuál de estos quieres: Modelo 015 o Modelo 022?» | Tags stay fully invisible to the seller (founder decision 5); no new question template. | Name plus up to 2 differing tag values in parentheses («Modelo 015 (tirantes)»): shows tag words to the seller and needs Portuguese taxonomy values. |
| Is a product found only through tags applied plain or «Con duda» during launch? | Plain, by the same signals as a name match | Tags only add score (founder decision 3); keeps scope simple. | «Con duda» with reason «Un mensaje agregó …» during launch: more marks for the seller and a launch-only rule to remove later. |

The «Decided unless objected» list was accepted as written: caption of the same message only; held product else center product without caption; several products reuse «Producto no reconocido» with «¿Cuál de los productos de la foto quieres? ¿Me mandas una foto solo de ese?»; initial values 6 candidates, 0.8, doubt between 2 to 4, 15-minute recent boost; recent boost from photos only and never picking; launch batch tags every product, hidden and inactive included, retag only on name or photo changes; case saved best effort; case labels from undo, replacement or the doubt's final product; report with counts only through the audited trace token; tags not offered to assistants nor shown in the public catalog.
