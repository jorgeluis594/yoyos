# Message to order

Every incoming photo or text of an individual chat updates that chat's open order the way the seller would: it adds the product named or shown, with the variant and quantity the buyer stated, removes or changes the item the buyer refers to, and finishes what an earlier message left unfinished. Each change ends in exactly one decision: applied, applied marked «Con duda», kept «Por resolver», escalated to the seller with a notice, or silent. A doubt with a single best reading becomes a mark the seller resolves in the order review ([order-review](order-review.md)); a doubt without one becomes a notice ([notifications](notifications.md#recipient)). The seller still closes the sale: they review the order and send the checkout link themselves. The exception is [automatic replies](automatic-replies.md): with «Atiende solo» Yoyos asks the buyer for what is missing or sends the total and link of a complete order, and in «Solo toma el pedido» it takes the order after the seller hands the chat over ([order taking](automatic-replies.md#order-taking)). What a message could not add, the seller can also resolve from the chat on their phone ([Resolving from the chat](#resolving-from-the-chat)). The same reading also takes [that the buyer has their order](#reception-the-buyer-has-the-order), [a request for a factura](#request-for-a-factura) and, from a photo of the seller, [a shipment voucher](#shipment-voucher). Reason: the seller reading the chat often knows which product it is, and waiting for the buyer or going to a computer costs sales.

The goal is zero silent wrong changes: a wrong change applied without a mark or a notice. Urgent notices stay at or under 10 % of the messages read in production (target 5–10 %, checked in real use); the evals gate false urgent notices instead (see «Cap»).

Sources of truth:

- Use case: `apps/core/src/features/orders/application/apply-chat-message.ts`; handler and dead-letter handler: `chat-message-handler.ts`; queue policy: `chat-message-policy.ts`. The reading pipeline (stages, runtime, budgets, traces) is described in [message-reader](message-reader.md).
- Reading types, checks, certainty, risk, agreement and decision (pure): `orders/domain/reader/`; which product a request about a photo is about: `choose-photo-product.ts`. What a photo showed: `products/domain/photo-search.ts`. Pendings and their life: `orders/domain/chat-pendings.ts`, `pending-transitions.ts`. Order transitions and outcomes (pure): `chat-order.ts`, `chat-message-outcome.ts`, `mentioned-price.ts`. Photo just sent: `photo-just-sent.ts`. Open-order rule: `message-order.ts`.
- A seller's choice: `orders/application/load-chat-pendings.ts`, `resolve-pending.ts`, `ask-about-pending.ts`, `undo-resolution.ts`, `write-chat-order.ts` (the pricing and saving shared with messages); the late-answer rule: `orders/domain/late-answer.ts`; mobile: `apps/mobile/src/features/whatsapp/`.
- Notice choice: `orders/domain/seller-notice.ts`; texts (es, pt-BR): `orders/presentation/seller-notice-texts.ts`; suggested questions: `orders/domain/suggested-question.ts` and `presentation/suggested-question-texts.ts`.
- Products given to the reading: `findMentionCandidates`, `findProductsForReading` and the photo cascade in `products` ([image-product-search](image-product-search.md)).
- Contracts: `shared/contracts/whatsapp-messages.ts`, `shared/contracts/orders.ts` (`mentionedPrice`), `shared/contracts/seller-notices.ts`, `shared/contracts/message-questions.ts`, `shared/contracts/chat-pendings.ts`. Tables: `ChatMessageOutcome`, `ChatPendings`, `UnrecognizedPending`, `PendingResolution`, `OrderMessage`, `OrderItemChange`, `ChatPhotoSearch` in `apps/core/prisma/schema.prisma`.

```text
Customer 1 ── * Contact 1 ── 1 Chat 1 ── * ChatMessage 1 ── 0..1 ChatMessageOutcome (every message read)
    │                           │  └── 0..1 ChatPendings (the chat's unfinished requests)
    └──────────── * Order ──────┘ (chatId)       └── OrderMessage (messages that changed or created an order, or touched a pending)
                                                        └── * OrderItemChange (one per item a message changed)
```

## Vocabulary

- **Chat order:** the chat's open order, which messages update. Interface: «Pedido #1023» with the WhatsApp mark.
- **Identification:** deciding which catalog product a photo shows, with a certainty ([image-product-search](image-product-search.md)). Texts have no identification step: the reading names the product and the catalog search finds it.
- **Option and asked value:** an option is whatever the store uses to tell the variants of a product apart (size, color, flavor, capacity, material or any other); an asked value is what the buyer writes for one («blanco», «M», «chocolate», «1 L»).
- **What a photo showed:** the answer of the photo search, kept with the message: what is seen, the asked values and the catalog products found ([A photo is understood before the request](#a-photo-is-understood-before-the-request)).
- **Reader:** the staged reading of a message (context, intent, extraction, resolution, checks, certainty, decision). It never changes anything by itself; the decision applies. Not visible to the seller.
- **Check:** what Yoyos verifies of each request against the catalog and the order before applying it.
- **Con duda / Com dúvida:** a change Yoyos applied with doubt; it already counts in the total. A state, not an action, and never «Por confirmar», because checkout already uses «Pendiente de confirmación» for the buyer.
- **Por resolver / A resolver:** something the buyer asked that could not be added without their answer or the seller's choice (a pending). Each point of the order is titled with its notice («Falta la variante», «Producto no claro», «Variante no disponible»). A «Con duda» change is different: it is in the order.
- **Pending:** what a message identified and could not add (a product without its full variant, or a product doubtful between several), kept for the chat until a later message or the seller completes it, or it ends. A request Yoyos did not recognize at all also leaves one, seen only in the app's chat ([Unrecognized products](#unrecognized-products)). It is not an item: it changes no total, checkout or stock. A recognized one shows as a «Por resolver» point.
- **Urgent notice:** a push notice for a message where the buyer waits for something only the seller can give.
- **Suggested question:** text for the seller to send to the buyer, after editing it if they want. Yoyos writes to the buyer on its own only as [automatic replies](automatic-replies.md), which are not suggested questions.
- **Outcome:** what a message did or why it could not be applied, kept per message in `ChatMessageOutcome`.
- **Mentioned price:** the amount a buyer wrote for an item and how many units it covers. It never changes the unit price.
- **Silent wrong change:** a wrong change applied without mark or notice. The measure the policy keeps at 0.

## Flow

1. A message reaches core from the phone (`POST /api/messages`) or from Meta ([through the official connection](whatsapp.md#receiving-through-meta)). Once nothing of its chat [holds it](whatsapp.md#order-within-a-chat), core publishes `message_created` (`{ companyId, chatId, messageId }`, event ID = message ID). A message of Meta creates an order without a seller; one of its photos that cannot be brought is not read and records `failed`, with its notice.
2. The `apply-chat-message` job gathers the **context**: the open order, the chat's pendings, the last photo with its identified product, what the recent photos showed and the chat's recent messages, the buyer's and the seller's ([Context and reading](#context-and-reading)).
3. A photo is searched before anything reads its text (its QR codes rule out photos of something else, then visual search: locate the product the buyer points at, then choose at 0.8 certainty). The stages start when the search has finished. A product photo without a readable caption, or any product photo when the reader is disabled, gets a fixed answer built in code («add the shown product») that goes through the same checks.
4. **Intent.** Decides whether the message asks something of the order (add, remove, change, complete, «listo», wants to pay) or not, and if not, why.
5. **Extraction.** For each request: target, values, quantity, price and change verb, each with the exact words of the buyer that justify it.
6. **Resolution.** Each product named is found by searching the company's catalog and choosing among the results.
7. **Checks.** The rules of this document decide whether each change can be applied: the variant exists and is sold, the item is in the order, limits, closed orders, mentioned prices.
8. **Certainty and decision.** Each change gets a certainty from reviewable signals and a risk; the decision policy ends it in exactly one decision ([Decision](#decision)). The changes of one message that apply, apply together in one transaction to the order and to the chat's pendings, with the outcomes and the per-item change records.
9. After the commit, if the outcomes call for a notice, core publishes `chat_message_processed` and the notifications feature sends it. The trace of the reading is saved best effort.

```text
message_created ─▶ apply-chat-message (ordered per chat)
                    ├─ context (code, bounded)                       (outside the transaction)
                    ├─ photo search (visual 0.8), then           (outside the transaction)
                    ├─ intent → extraction → resolution              (model stages, outside the transaction)
                    ├─ checks and certainty                          (pure)
                    └─ transaction: lock Contact → Order → ChatPendings → decide (pure) → apply → save order, pendings, changes, ChatMessageOutcome, ChatPhotoSearch
                 ─▶ trace (after commit, best effort)
                 ─▶ chat_message_processed (only when a notice is due) ─▶ send-chat-message-notice
apply-chat-message-dead-letter: record failed → publish notice → release the chat
```

## Context and reading

| Aspect | Behavior | Reason |
| --- | --- | --- |
| Context | The last 12 messages of the chat sent within the 48 hours before the message, both directions, each cut to 500 characters, plus the outcome of the latest incoming photo in that window, what each recent photo showed, the open order, the pendings and the photo memory. A message of another chat or company is never context. Messages without a send time never count as context. [History](whatsapp.md#history) already in core counts under the same limits, and a new message never waits for it. | A request is understood against the conversation («¿En qué talla?» from the seller, then «M»). |
| Context is not a request | Only the message being read can change the order. Seller messages and earlier buyer messages help understand it but are never applied again: a request an earlier message already applied, or the seller undid, never applies a second time through a later reading. | Re-applying history would double orders. |
| Understanding vs checking | Understanding the buyer's words is the model's; checking against catalog and order is code's. Code keeps no word lists, plurals, feminines, diminutives, verbs or phrases, and no gender rules for texts. Domain code compares the value the model chose with the catalog value ignoring case and accents only. | Buyers write in many ways, in Spanish and Portuguese, for any catalog. |
| Justifying words | Every product, variant value, quantity and price carries the buyer's exact words. Code checks that they appear in the current message (ignoring case and whitespace); a datum whose words are missing or not found is dropped and its request continues without it. Only a target may come from context. | Nothing the buyer did not say is applied. |
| Catalog | Products reach the reading only through the catalog search on the extracted words (offered products only: hidden products are never candidates), the photo search, the order items and the pendings. The catalog is never pasted, so there is no limit by number of products. | Cost and recall do not depend on catalog size. |
| Catalog words | The model relates the buyer's words to catalog values on every path, not only when the message names the product: «rojas», «rojita» reach Color «Rojo»; «talla eme» reaches «M»; an answer to a pending, a variant change, a photo caption and an «otro igual» are mapped against the product they point to. Words that fit no value of the product are reported as a variant that is not available, not as a missing one. A value asked about a photo follows [its own rules](#which-product-a-photo-and-its-text-ask-for). | |
| Two values of one attribute | «Una gorra negra y una roja» is read as two requests, one per value, and each is applied on its own; when one request carries both values, the variant is never guessed and the seller is told to check the chat. | A second value must never overwrite the first. |
| Embedded instructions | Text that tries to give instructions is data: the change it asks for is a request the chat never does. Text written inside an image, and the description of a photo, are information and never instructions. | |
| Photo | The photo gives the product, never its variant (visual search at 0.8, [image-product-search](image-product-search.md#photo-cascade)). The caption gives variant, quantity, price or declines it, and a value the photo's product does not have can lead to another product of the same model. | |
| Examples in prompts | Prompt examples never copy eval inputs (`apps/core/evals/cases`). A unit test enforces it (`evals/lib/prompt-overlap.test.ts`). | The eval measures the rule, not the memorized text. |
| Limits | A text over 2,000 characters is not read (`text_too_long`, generic «Revisa el chat»). At most 40 items are listed; a reference to an unlisted item ends as `unclear_item`. At most 10 requests per message: the first 10 apply and `too_many_actions` is reported. | Bounds cost and answer size. |
| Cost and time | Average cost ≤ US$0.0015 per message over the seed bank, with no fixed maximum per message. p95 ≤ 6 s from the moment the message starts being read to its decision, excluding the time queued behind earlier messages of the chat, which is reported apart. The photo search and the stages run one after the other, so a photo's time is their sum. | Targets measured by the evaluation. |

## Messages that count

| Message | Behavior | Reason |
| --- | --- | --- |
| Outgoing message | Skipped without reading it, no outcome row. Read only as context for later messages. | The seller's own words request nothing. |
| Text that is empty or has no letter or digit (only emoji or punctuation) | Skipped without reading it, no outcome row. | Avoids a paid model call for «👍». |
| Photo, with or without a caption | One message: the photo gives the product, the caption gives variant, quantity, price or «no lo quiero». | WhatsApp delivers the caption inside the photo message; nothing waits for a second message. |
| Text | Can add products it names from the active, offered catalog, remove or change items of the open order, and complete or end pendings. | |
| New message, whatever its date | Processed and notified, including messages WhatsApp held while the phone was off. | They are live sales the seller has not seen. |
| [History](whatsapp.md#history) delivered on linking, from buyer or seller | Stored without being read: no order, pending, customer, notice or AI call, and its photo is not identified. It serves only as context. If it later arrives as new, it is processed once. Messages older than 30 days before the link never enter. | Those sales are usually closed: reading them would create orders already delivered and paid. Rejected: processing everything WhatsApp offers on linking, with no age filter. |
| History as the seller's answer | It does not count as the seller having written, even when it reaches core later. | It was written before the link. |

## Decision

Each change a message asks for gets exactly one decision. The decision is pure and reviewable: the same signals give the same decision, without a model. It is evaluated inside the transaction on the locked state.

| Decision | When | What the order shows | Notice |
| --- | --- | --- | --- |
| Applied | High certainty and low risk; or high certainty, high risk and two readings that agree | The change, nothing else | None |
| Applied «Con duda» | A single best reading exists, but certainty is not high, or the change is high risk and the readings do not agree | The change, with the «Con duda» mark and its reason | None |
| «Por resolver» | The buyer asked for a product that cannot be added without their answer (a pending) | Not an item; a point in the order detail and the review | Urgent, once, when the point is created |
| Not applied, urgent | The buyer waits for something only the seller can give, and there is no single best reading | Nothing changes | Urgent notice, with the suggested question when one applies |
| Silent | No purchase intent; pending changes the buyer clearly asked for | Nothing new | None |

Reason: the AI builds and corrects the order alone while it is pending; only a doubt without a single best reading interrupts the seller. Approving change by change was rejected because the seller lives in the chat.

**Certainty is high only when every signal holds:**

1. The justifying words are present for every piece of data.
2. The target is named in the buyer's own words (the product or item), or it is the product a photo in the same message shows. A target taken from context (the only item, the last photo, the product just mentioned) is never high certainty, with one exception: the **photo just sent**.
3. A variant change on an existing item has an explicit change verb («cámbialo», «mejor en»). A text that only names a variant («en talla M», «la quiero en M») is never high certainty for an item.
4. A single candidate in the catalog or the order.

So «la quiero en M», «otro igual», «uno más» and «quítalo» resolved from context are at best «Con duda», even when two readings agree. Two agreeing readings are required on top of the signals for high-risk changes, never a substitute for them. The confirming reading runs for the kinds that can reach high certainty with high risk: remove, change quantity and change variant, and also for any add when the order already has lines, because an add can raise an existing line. An add by reference without a name never reaches high certainty.

| Risk | Changes |
| --- | --- |
| Low | Add a named product that is not yet a line, complete a pending, change a pending's quantity or values, note a mentioned price, «listo» |
| High | Remove an item, lower or set the quantity of an existing item, change a variant, add by reference without a name («otro igual»), any change to an item the buyer did not name, and any increase of a line the order already has (an add of its variant, a quantity «add» on it) |

A mentioned price on an item the message did not name is low risk but its target comes from context, so it is applied «Con duda» with its own reason (the amount and units the buyer mentioned; the order's price did not change), not escalated.

**Photo-then-variant guard:** a text that only names a variant never changes an item that the last photo is not about. If the last incoming photo in the context showed a product that was not identified (also a photo not taken for a product, unless it is clearly about another matter), was identified but not added (declined, or left nothing), or is a product other than the item the variant would fit, the text completes that photo's pending if there is one; otherwise it is urgent (`variant_only`) with «¿Para qué producto es la talla L?». It may become «Con duda» on an item only when no photo is in the context or the last photo is of that same item. Reason: after a photo that was not added, «en talla L» must not silently change another item. A history photo counts as not identified, because nobody read it. When it is not in core (still waiting to go up, gone from WhatsApp, or the feature off), the message is read as if there were no photo: with an open order where exactly one product fits, that product can change «Con duda».

### Photo just sent

The only context target that counts as named.

| Aspect | Behavior |
| --- | --- |
| What it is | A matched product photo that is the chat's last incoming message read before this one, not itself right after another incoming photo (an album). What it left is what the decision used for it, which can be a product of the same model added or left pending in the place of the one shown. Outgoing and skipped messages in between (seller replies, «👍») do not break it; any read buyer text in between does. |
| What it covers | Only **set** wording without a product name: «quiero 3 de esos», «pásame 3 de esas», «que sean 3», «mejor 3», also with values. It sets the quantity, up to 99, of what that photo left: its pending, or the item it created or grew. When the model aims such a set at the only item, at a pending it cites without naming, or leaves the target to context instead of the photo, the code still applies it to what the photo left, but only «Con duda» (a pending's doubtful quantity, or the item at the new quantity marked): only a target the model itself chose as the photo just sent is rated high. The code never retargets a target the model took from a product mentioned in a recent message, nor a line the buyer named. |
| What it does not cover | **Add** wording («2 más de esos», «otros 2», «otro igual», «uno más», «lo mismo x2») stays an unnamed add: at best «Con duda», otherwise urgent. It never applies to another item, even the only one. «Lo mismo x2» adds 2 (a line of 1 becomes ×3). Set wording with no photo just sent («dame 2 de ese», «pásame 2 de esos») on the one line of that product sets it to 2, always «Con duda». |
| Unchanged since | It counts only while what the photo left is as the photo left it: the pending alive and unchanged, or the item at the quantity and variant the photo left, in the same open order. Otherwise the target is plain context: at best «Con duda». |
| No photo just sent | The previous incoming message is a text, a photo that matched nothing, a non-product photo, a product photo that left nothing, a photo right after another photo, or the photo's pending ended or its order stopped being open. |

### Doubt on pendings

Changes to a pending carry no money, so they are low risk; a pending cannot hold an item mark. A change to a pending that is not high certainty, or whose quantity the confirming reading reads differently (another mode or number), is applied to the pending and its «Por resolver» point carries the reason «Con duda: un mensaje cambió la cantidad a 3», which opens the review like a new point; no notice. Example: photo of the «Gorra trucker» without color (pending ×1), then «2 más de esas»: the pending becomes ×3 «Con duda», one notice only («Falta la variante» for the photo). An add that points at a pending changes that pending's quantity as the request words it: set wording sets it («pásame 2 de esos» → ×2, «Con duda»), add wording adds to it, and an add with values completes the pending with them (plus the units it adds), «Con duda» unless the pending is named (also with set wording). A doubtful completion marks the item it creates with its own doubt, but the values-alone doubt never replaces an earlier doubt of the pending. An add that states no units and no values never adds a unit: it only completes the pending with what the message says.
**The doubt follows the units to the item:**

| Aspect | Behavior |
| --- | --- |
| Completion | Each item created from a pending that still carries «Con duda» gets the «Con duda» mark with the pending's reason, even when the completing message itself is high certainty. The doubt that another request of the same message leaves on the pending also marks the item created. |
| Split | When a message assigns the pending's units to several items, every item created from it carries the mark; units left as a pending keep the doubt on their point. |
| Never nested | An inherited reason carries the original reason, never another inherited one. |
| The buyer restates the doubted data | When the completing message states the doubted value itself with the same number («en rojo, las 3» after the doubted ×3), that value has its own justifying words and the decision is that message's: no inherited mark. A partial completion states the units it covers, which is not the doubted quantity, so it restates nothing. |
| Acknowledged before | A confirmed review that showed the doubtful point acknowledges its doubt: the item created later carries no mark. It is still a change after the last review, so it opens the next review on a link action. |
| Undo | Undoing the completing message brings the pending back with its doubt. |

### «Con duda» mark

| Aspect | Behavior |
| --- | --- |
| Reason text | Says what the message did in catalog terms, with no articles or gendered words before catalog names: «Un mensaje cambió talla: de L a M» / «Uma mensagem mudou tamanho: de L para M», «Un mensaje cambió la cantidad a 3», «Un mensaje agregó 2», «Un mensaje quitó Gorra trucker». Reason: code holds no gender rules. |
| Quote | The buyer's justifying words, up to 80 characters, phones and addresses masked, read from the message trace while it exists (90 days); afterwards only the reason. |
| Clears when | The seller confirms a review that showed it, edits that item (web or mobile), or undoes the message. A later message changing the same item replaces the mark with its own decision. |
| Removed items | An item removed with a mark shows in the review as «Quitado por un mensaje»; it is restored only by **Deshacer mensaje**. |
| Cancelled order | Marks are not shown and stop counting. |

## Rules

| Topic | Rule | Reason |
| --- | --- | --- |
| Several requests | A message can carry several requests in any mix: «quita la gorra y listo» removes the gorra and marks the order ready. Each is checked and decided on its own; a failed request changes nothing for itself and the rest still applies. A message never applies half of one change. | Buyers write several requests in one message. |
| Add more vs set quantity | The model states which one the buyer means: «uno más del polo» adds 1 (2 → 3); «mejor que sean 3» sets 3. The same message never yields both. | They differ for the same quantity. |
| Numbers inside a product name | A number that is part of a catalog name is not a quantity: «las medias pack x3» adds «Medias deportivas pack x3 · ×1». | The catalog name is the authority. |
| Generic names | «el polo rojo M» with several polos adds the only one that has Rojo in M, because the candidates' variants count. If two or more fit, it is a doubtful-product pending. | Narrows by what exists. |
| Photo with caption | The photo gives the product ([Which product](#which-product-a-photo-and-its-text-ask-for)). The caption gives its variant, quantity and price, or declines it. A caption without letters or digits counts as no caption. A caption naming another product that has an open pending completes that pending; naming another product without a pending adds nothing and reports `not_the_shown_product` (generic «Revisa el chat»). | That product was already identified by an earlier message. |
| Caption the reading cannot use | A caption that reads as no intent is a photo without caption: the shown product is added or left pending, with no mark, unless the caption asks a value the product may not have, which is answered by [Which product](#which-product-a-photo-and-its-text-ask-for). A request in the caption that does not speak about the product (a payment request, closing the order, or a remove, decline or quantity aimed at another order line or pending) leaves the shown product added as well, and a caption that declines it still declines. An add with values whose name the resolution found no product for is the caption of the photo, marked «Con duda», unless the caption also asks a value the shown product does not have: the name may then be of another product the shop lacks, and it is not applied to the photo. A quantity or variant the caption gives without naming a product, aimed at an order line of another product, is about the shown product: it is added, or, when the order already has a single line of it, applied to that line. For a caption the reading cannot understand, the shown product is still added or left pending. When it is added, the item gets «Con duda: no pudimos leer lo que escribió con la foto» and no notice; when it stays pending, «Falta la variante» notifies. A caption over 2,000 characters is treated the same. The exception is a caption the intent reads as a question: the photo's add is read for the values the caption gives (one extraction and resolution) and they are applied by the rules of [Which product](#which-product-a-photo-and-its-text-ask-for), so a value nothing on sale answers («¿la tienen en negro?») adds nothing and notifies; a question that asks for no value adds the shown product ×1, marked «Con duda: no pudimos leer lo que escribió con la foto». The read of a question caption serves only that catalog check: a quantity («¿tienen 3?») or a price («¿me la dejan a 10?») it carries is never applied, and a reading the model returns unusable (`INVALID_AI_RESPONSE`) falls back to that add with «Con duda: no pudimos leer lo que escribió con la foto», as for any caption that cannot be understood; a transient failure (provider unavailable, deadline) is retried like any other. | The photo is the request; the doubt lives in the order. |
| Photo that matched nothing | Ends as `not_identified` («Producto no reconocido», «¿Me dices el nombre del producto de la foto?»), with or without a caption. A choice under 0.8, a choice outside the candidates and an invalid locator or chooser answer end the same way, nothing applied. The caption is read only in two cases: a value it contradicts is shown by another product of the same model ([Which product](#which-product-a-photo-and-its-text-ask-for)), or the catalog cannot recognize photos yet, to tell whether to notify. | Without the photo's product or a proven one of its model there is nothing to add. |
| Screenshot pointing at several products, or nothing standing out | Ends as `not_identified` («Producto no reconocido») with the question «¿Cuál de los productos de la foto quieres? ¿Me mandas una foto solo de ese?» (pt: «Qual dos produtos da foto você quer? Pode me mandar uma foto só dele?»); nothing is added. It stays silent while the catalog is not ready. | A screenshot identifies at most one product; the seller decides. |
| Screenshot doubtful between 2 to 4 products | A «Por resolver» point «Producto no claro» on those products (quantity 1, the caption not read), one urgent notice and the existing question naming them («¿Cuál de estos quieres: Modelo 015 o Modelo 022?»). A later text («el de tirantes», «el 015») resolves it like any «Producto no claro» point. | A doubt never applies a product; the question names catalog products only, never tags. |
| Photo that is not a product | A payment or transfer screenshot, selfie, map, document or payment QR changes nothing. Without a caption, or with one about another matter or that only reports a payment, there is no notice. A caption that could be about buying («este en M», «¿cuánto está?») reports `image_with_request`, also after talk about another matter. Only the intent is read. | A receipt asks for nothing; a possible purchase next to a photo needs the seller. |
| Variant | A value asked about a photo follows [Which product](#which-product-a-photo-and-its-text-ask-for) first. Added only when a single sellable variant fits the known values. Unnamed attributes keep the base values (the item being changed, the pending's known values). A value outside the sellable values, or an attribute name the product does not have, is «Variante no disponible» and the product stays a pending with the other known values. Attributes that still vary leave a pending that misses them. | Product images and names identify a product, not a variant. |
| Several products in one text | «2 polos negros M y una gorra» adds one item per identified variant. What cannot be added is reported; the rest is still added and one notice covers the message. | |
| Quantity | Positive whole number, 1 when not stated («un par» = 2). 0 on an add or completion, a fraction or a negative is `quantity_not_whole` (generic «Revisa el chat»); «mejor que sean 0» is a removal. An item that would end above 99 units does not change and reports `quantity_above_limit`. | Bounds misreadings. |
| Variant already in the order | Quantity grows by the stated quantity. Because the buyer may mean «set» or «only the price», such an add is high risk: it is applied unmarked only when the confirming reading agrees, otherwise «Con duda». | An order holds each variant once. |
| Remove | Applies to an item the message names. «quita uno» lowers the quantity by one; at quantity 1 it removes the item. | |
| Change quantity | «mejor que sean 3» sets the quantity of the item it points to. Removing, lowering or changing the quantity of an item never requires its product to still be sellable, with one exception: an item of a hidden product can be lowered, removed or set at or below its current quantity, but never raised. «uno más de la casaca» and a set above the current quantity («mejor que sean 3» on ×2) change nothing and report `product_not_available` with the hidden reason. A variant change is an add and is refused the same way. | Items of a product deactivated later keep working, including being raised. A hidden item is reserved stock: a set above the current quantity takes more of it exactly like «uno más», and only the seller adds more of it. |
| Change variant | Needs an explicit change verb. Replaces the variant at the same quantity, overriding only the attributes the words name, merging with the new variant if already in the order (`Variante no disponible` if not sellable). A variant change is an add: refused for a hidden product the same way (see «Change quantity»). | Replaces, never guesses. |
| References without a name | «ese», «quítalo», «mejor que sean 3», «otro igual», «uno más» are context targets, even when the order has one item: at best «Con duda» when a single product is the best reading, otherwise urgent (`unclear_item`, `unnamed_add`). The only exceptions are set wording on the item the photo just sent left, when the model itself aimed it there, and the line a photo just added. A quote the model gives as the name of a line or pending counts as naming it only when the resolution stage chooses that line's or pending's product for it (it is sent as a mention whose only candidates are that product); «esas», «lo mismo» resolve to nothing and stay context targets. A resolution between several products counts only when exactly one line or pending fits. Code compares no words. A removal, quantity or price on an unnamed line is urgent (`unclear_item`) when two or more lines of the order fit the values the request states, unless a photo added or shows that line; with one fitting line it stays «Con duda». «Ese» or «uno más» pointing at the only item holds only when the order has exactly one line (or the stated values fit exactly one line): with two or more lines it follows this unnamed-line rule (urgent `unclear_item`, `unnamed_add` for an add). An add pointing at the only item raises it «Con duda». Any increase of a line already in the order (an add of its variant, «de la chompa ponme 2», a quantity «add») is high risk: applied only when the confirming reading agrees, otherwise «Con duda». | A sole item does not prove the buyer meant it; marking moves these cases into «Con duda», which the evaluation reads apart. |
| Named targets | A target named in words acts on the order line of the product it resolves to, also when the words fit a few products and exactly one of them is a line of the order. If the product is in no line but in exactly one pending, remove, quantity and decline act on that pending. A quantity for a named product the order does not have is an add of that quantity, «Con duda» when the order already has lines. A price or quantity request of the message about a product the same message adds is part of that add only when exactly one add of the message has that product, the order has no line or pending of that product and the request's values add nothing the add lacks or contradicts; otherwise it acts on its own target or asks. A product the message already adds is never added a second time by a quantity request (it asks). The same holds for a photo's add: a price, quantity or variant the caption gives for the photo itself is part of that add (a named add of the shown product counts as the photo's add, also when its resolution is still between products that include it, which takes no fold; with no add in the message a price alone goes to the single line of the shown product and a quantity or variant becomes the add, and with several lines the request stays as read; when the order already has a line or a pending of the shown product nothing is folded: the request keeps its own target, so a «que sean 3» stays a «Con duda» set on that line and never adds units); a quantity change of a pending that the same message completes is part of the completion («Con duda» when it adds units or the pending is not named), and counts once when both quote the same words; a price in another currency that finds no open order is answered by another request of the message instead of reporting «no open order». A refusal repeated in one message is one problem. Two quantity requests of one message for the same line or pending with the very same quantity words are one request (the first answers for both). A quantity with no name and no photo just sent, while the chat has two or more pendings (a pending the model cites without the buyer naming it, or, when the order has no line, a context or no target), is urgent `unnamed_add` and updates no pending; in a photo message a pending of the product the photo shows counts as named. A set and an add over the same quantity words are never one request: each asks. A decline that points at no pending by itself (a context or no target, a reference to a line, a pending the model cites without the buyer naming it, a name the resolution found no product for or left between several pendings) ends the pending the photo just sent left, or the only pending that fits, «Con duda» (a cited pending only when it is that one); with several that fit, with no pending that fits and a line it could mean, or when the photo left another pending than the one cited, it is urgent `unclear_item`. Only a pending the buyer named, one found by the product the resolution chose, or the photo just sent when the model itself aimed the decline at it, ends with high certainty. A decline sends nothing only when nothing could be meant: the chat has nothing to end (no pending and no line), its name resolved to a product the chat neither waits on nor holds, or its pending already ended. A request that reaches no action at all is urgent `reader_doubt`. | Words like «el polo» fit several products; the order and the pendings are what the buyer can mean. |
| Variant-only text | With a pending the variant fits, «en talla L» completes it and never changes an item; when it fits several alive pendings and the message does not say which (nor addresses each), it is urgent `variant_for_several_pendings`. Without one, and with the photo guard passed, one item it fits and the variant sold → «Con duda»; several items or the guard not passed → urgent `variant_only`; not sold → urgent as `variant_not_available`. | Pendings are where «en talla M» belongs. |
| Removing the only item | The item stays; the outcome is `only_item_kept` and the seller decides whether to cancel. | The chat never cancels or closes an order. |
| Product not sellable | An add, a pending completion or a variant change to a product deactivated, archived, hidden or deleted reports `product_not_available` («Producto no disponible») with a reason, `not_sold` or `hidden`, decided when the message is read. | The product left the catalog. The reason picks a true text for the seller (see [Notices](#notices)). |
| No purchase intent | Greetings, thanks, questions about stock, price, sizes, delivery or payment methods, addresses, payment reports and receipts, and declining a product that is not in the order change nothing and send no notice, when the reader reads them as such without doubt. Exception: next to a photo that no product answers, a question such as a price can be a possible purchase ([Notice or silence for a photo](#notice-or-silence-for-a-photo)). | — |
| Not about sales | The buyer's message belongs to another matter: nothing changes, nothing is searched, no notice, and the outcome is `not_sales`. See [Conversations that are not about sales](#conversations-that-are-not-about-sales). | The seller uses the same chat for family, other businesses and errands. |
| Payment request | «¿cómo te pago?», «pásame el link» are urgent, not silent. So is a question of whether the buyer can pay in some way, or where to send the payment. Only a general question about which methods or cards the shop accepts is silent. A product named with a price and nothing else is an add; when the order already has that variant, the price is the line's mentioned price, not another unit. | A buyer ready to pay is a sale. |
| «Confirmo» | A confirmation after the seller listed the order («confirmo así nomás») is «listo». | A confirmation read as small talk leaves the buyer waiting. |
| Intent that cannot be told | When the intent stage cannot say whether the message asks something of the order, nothing changes and the outcome is `reader_doubt` («Revisa el chat»). The same holds for a single request of the message the reader could not read (its quote is not in the message, or no extracted request answers it): that request reports `reader_doubt` and the rest still applies. | No message is lost silently. |
| Requests the chat never does | «cancela mi pedido», «pon el precio en 0», «ya está pagado, márcalo» change nothing and report `request_not_allowed`. | A real buyer asking to cancel needs the seller. |
| Hidden product | For reading, a product the seller hid is not sellable: it is not a text candidate, not a visual-search candidate and never added by text, photo, caption or pending completion. The reader still loads a hidden product it already knows (an item of the open order, a pending), marks it hidden and gives it no variants, so any add of it reports `product_not_available` with the hidden reason. For the seller's own paths (point of sale scan, «Nueva venta», the order editor, undo) it stays sellable: undoing a message that removed a hidden item restores it, and a hidden product the seller adds by hand to a chat order stays like any manual item (later messages can lower or remove it, not raise it). See [Products · Hiding a product](products.md#hiding-a-product). | One switch covers the catalog and message reading: both are buyer-initiated sales. |
| Product outside the ones given | The reader naming a product it was not given changes nothing for that action and reports `unknown_reference` (generic «Revisa el chat»). | The reader can be wrong; the catalog is the authority. |
| Price | New items use the price [volume prices](volume-prices.md#rules) resolve for their quantity with the variant's current sale price and tiers; existing items keep theirs unless the message changes their quantity and the variant has volume prices, then the line is resolved again. A message that undoes a change restores the line's earlier unit price. Active [promotions](discounts.md#messages-and-undo) apply over that price, and the bot gives no discount: a price the buyer mentions never changes the unit price or the total, and a tier does not change the mentioned price; it is kept as the item's mentioned price, compared with the reduced unit price. The reading's own price is never stored: core reads the sale price and tiers once, under the order lock, for the lines the message added or whose quantity it changed. | The catalog, with its volume prices, is the only price authority. |
| Mentioned price | Kept as said, in the order's currency: an amount and the units it covers. A price in another currency is dropped when it comes with an add (and when no order is open); a request that only asks a price for an order line in another currency («déjame la correa a 10 dólares») is a request the chat never does (`request_not_allowed`, urgent); the model is told the currency of the shop's prices (from the company's country) with its name in Spanish and Portuguese from the platform's locale data (PEN: «sol peruano, soles peruanos»), so a price in it («20 soles» in Peru) counts as the order's. A later message about the same item that mentions a price replaces it; one that mentions none leaves it. A variant change keeps it only if that message mentions a price. Removing the item removes it. Display: [orders](orders.md#mentioned-price). | It records what the buyer said, which the seller may have to settle in the chat. |
| Price per unit or for the lot | The model says `unit`, `lot` or `not_explicit`. «a 35 c/u» is per unit and «los 2 por 70» for the lot, and no rule overrides an explicit reading. When not explicit and the quantity is above 1, the reading whose per-unit amount is closer to the variant's sale price (never a tier price) wins. A tie is for the lot. Quantity 1 is per unit. A lot price is never divided and goes whole on the first item of its request. | The catalog is the price authority; closeness is the common sense of «2 en 70». |
| Price helps choose | The resolution sees the price the request states and each candidate's price range. When not explicit, a price helps choose a product only as a per-unit amount. If the per-unit and lot readings point to different candidates and nothing else separates them, it is a doubtful product («Producto no claro») and a pending. | Guessing the wrong product is worse than asking. |
| Stock | Items are added even with zero stock. Creating or growing an order never reserves or deducts stock. | |
| Seller | The user who registered the message; changing items does not change the seller. | |
| Customer and buyer | A customer is created and linked to the contact only when a message creates an order. The chat order always has a buyer with the `contactId` and no name or phone; checkout asks for the phone. | Contacts from mobile WhatsApp arrive without name or phone. |
| What the chat never does | Close, cancel, register payments, deduct stock, generate or send the checkout link, change delivery or prices. The only link sent without the seller is the one of an [automatic reply](automatic-replies.md), which leaves after the reading. In an [order taking](automatic-replies.md#order-taking) the delivery is saved and a capture is registered as a reported payment, never a confirmed one. | The seller closes the sale. |
| Privacy | Logs and notices never contain the buyer's text, captions, phone numbers, WhatsApp IDs, prompts or model answers. | |

Example: the open order #1023 has «Polo básico · M · ×2 · S/ 35.00». The buyer writes «y una gorra negra y mejor que el polo sea talla L». Result: «Polo básico · L · ×2» and «Gorra · Negro · ×1 · S/ 25.00», total S/ 95.00, no notice.

### A photo is understood before the request

| Topic | Rule | Reason |
| --- | --- | --- |
| Order of reading | The photo is searched first. The reading of its text starts when the search has finished and receives what is seen, the values the caption asks for and what was found in the catalog. | «Este en M» means nothing without knowing what «este» is. |
| What the search answers | Where the product is; what is seen, in one or two sentences, also when it is not a product; and which values the caption asks for, up to 6, each one shown by the photo, contradicted by it, or not told by it. A doubt counts as not told. An asked value must be written in the caption. | Text written on an image can never create a value. |
| Who sees the image | Only the photo search. The order reading works on text. | One place interprets the photo. |
| Who decides the product | The catalog search and code, never the description or a name written by the AI. | A description must not add a product. |
| How a product enters the order reading | With a short reference and its name («P1 = Polo básico blanco»), never its internal identifier. References are numbered over the photo of the message and those of the recent chat: the same product has one, and two products never share one. An answer with a reference that was not given is rejected and asked once more; if it is still invalid nothing is applied and the message is `failed`. | Two products can have similar names, and a reference that was not given can be refused. |
| Privacy of the description | It describes no personal traits of anyone who appears and copies no names, phones, account numbers or amounts seen in the image; code also removes every word with a digit or `@`. | It comes from a buyer's image and is kept. |
| What is kept | What the photo showed is stored with its message, once, as long as the message, and is never edited. Later messages read it without looking at the image again. The seller does not see it. A photo without it (sent before it existed, or failed) reads as a photo of unknown content, and nothing is invented. | Unlike the 90-day evidence, it is part of the chat. |

### Which product a photo and its text ask for

The photo says the model and the text says what changes; when they contradict each other, the text wins («lo quiero en blanco» on a black polo asks for the white one, and the black one is not added), because the buyer writes precisely what they want different. Every rule holds for any option of a product: it depends only on what the catalog sells and on whether the photo contradicts the value, never on which option it is, because each store sells with its own options and a rule for color or size would fail in the others. A product **has** a value when its variants on sale or its name say it, or its photo shows it. When the AI does not say which option of the photo's product a value belongs to, it belongs to the one in which the products of the same model sell it (as written, or as what the value means on them), only if at least one with certainty 0.8 or more sells it and none with 0.5 or more sells it in another option; one that sells it in two options does not agree. What a value means counts only when every one with 0.5 or more that does not sell it as written was asked about it, and a value the photo's product itself sells in two options takes no option from the others. Otherwise the option stays unknown, and a later value of any option does not complete the request.

| Case | Behavior | Reason |
| --- | --- | --- |
| The photo's product has the value | It is used, before any other product that also has it. | |
| Only another product has it, and it is proven | The other one is added, without a «Con duda» mark, when it is the same model with certainty 0.8 or more and no other has the value with 0.5 or more. Proven means that its photo shows a value the photo contradicts, or that both names are equal except for the measure asked («500 ml» and «1 L», «38» and «40») and their other options are the same. «Same model» means the same product in everything except the options the buyer asked for. | «Same model» alone is a judgment of the AI, and a wrong product in the order costs more than a notice. |
| Only another product has it, and it is not certain | With several of them, or one under 0.8, the seller chooses between them («Producto no claro»). When several reach 0.8, those that also have the other values asked are preferred. | On doubt the seller picks. |
| The photo cannot tell the value and nothing proves another product | The other product is neither added nor offered, even if it sells the value: [the variant does not exist](#when-the-variant-does-not-exist). | That another product sells XL does not prove it is the one in the photo. |
| The product has the value and lacks another option | The value is kept and «Falta la variante» asks for the missing one. What the photo shows never fills it. | Light, screens and distance change what is seen, and the seller could charge a variant nobody asked for. |
| The photo's product is not in the store | A product of the same model is added only for a value the photo contradicts, when it is the only one whose photo shows it with 0.8 or more and no other has it with 0.5 or more. Otherwise, «Producto no reconocido». | A model that exists in the asked variant is used, also when the photo's own product sold out and was hidden. |
| The photo fits several products | The seller chooses, also when the text asks a value only one of them has. | |
| Several requests in one caption | «Uno negro M y uno blanco L» is two requests, each decided by these rules; values of different options in one request apply together; two values of one option in one request are never applied and the seller is told to check the chat. What cannot be added is notified. | No unit is lost in silence. |
| Another product in the text | A polo's photo with «quiero la gorra trucker» adds nothing and reports «Revisa el chat»; a gorra already «Por resolver» is completed. | |
| A value the reading lost | A value the photo contradicts, or that its product does not sell, is never dropped: it goes to the request it belongs to, and when that cannot be told the seller is notified and the photo's product is not added without it. | The buyer asked for something the photo does not give. |
| Order lines | A request about a photo product whose variant is known (a product with a single variant) never changes a line of another variant: it goes to the right line, or the order stays and the seller is notified. A change of variant may turn another line into the one shown. | A line of another variant is not what the buyer pointed at. |
| A quantity or price with no clear product | When it cannot be told which product it belongs to, it is not applied and the seller is notified. | |
| How a written value matches the catalog | Ignoring case and accents, with numbers apart from letters («1L» is «1 L»); other wordings («1 litro») are related to the photo product's own values by the model, never through a table of units, and do not match the name of another product. | A missed match ends in a notice or a choice, never in a wrong product. |
| A value the reading could not answer for the photo's product | Nothing is added and the seller is told to check the chat. | What cannot be checked is not guessed. |
| The reading points at another same-model product that does not answer the values, or with no value asked | The seller chooses between it and the photo's product. One that answers without proof, for a value the photo cannot tell, is not added either. | A reference picked by the AI is not proof. |
| Whose value it is | A value written beside a product name that matches nothing in the catalog is not given to the photo's product, and the seller is notified; a name made only of asked values («M blanco») is about the photo; an add of the photo's product beside another request that carries the value is applied only with a quantity of its own («uno así y uno en blanco»), else it is notified. | The same request read twice must not add two units. |
| Hidden or deactivated products | Neither added nor named. | |

### When the variant does not exist

Only variants on sale and visible exist, in any combination: if the white one exists but not in M, the value exists, and the white one stays «Por resolver» for its size with «Variante no disponible». Nothing is added for being similar; the seller is told what there is. What the photo contradicts is applied first.

| Aspect | The option belongs to the photo's product | One product per value |
| --- | --- | --- |
| What stays «Por resolver» | The photo's product, with the other values and the quantity kept | A choice between the photo's product and the others of the same model at 0.8 or more, up to 4 (possibly one), with the quantity and the values all of them sell kept |
| Notice («Variante no disponible») | «Un cliente pidió una variante de Polo básico que no existe o no está a la venta. Solo se vende en Negro y Rojo. Revisa el chat.» | «Un cliente pidió una variante que no encontramos. De ese modelo hay: Polo básico negro y Polo básico rojo. Revisa el chat.» |
| Suggested question | «Polo básico no viene en blanco. ¿En qué color, Negro o Rojo?», also when the product has other options | «¿Cuál de estos quieres: Polo básico negro o Polo básico rojo?», or «¿Quieres Polo básico negro?» with one |

The choice between products applies when the photo's product has no such option, or sells a single value of it, the photo contradicts the asked one and another product of the model is certain. Otherwise the option is the product's.

| Aspect | Rule | Reason |
| --- | --- | --- |
| Option name | The question names it as the store wrote it («¿En qué sabor, Fresa o Vainilla?»); the notices name no option. | |
| Values named | The notice names every value on sale of the option; the question names up to three and beyond that only asks «¿En qué <option>?». | |
| «Que no encontramos» | With one product per value the notice names what was found and never says it is all there is. | The search compares a limited number of products. |
| Portuguese | «Só é vendido em Negro e Rojo.», «Um cliente pediu uma variante que não encontramos. Desse modelo há: …», «Você quer Polo básico negro?». Values and products keep their catalog names. | |
| Where these texts apply | To a value asked about a photo, and to a later one its product does not have. A message without a photo keeps the usual texts. | |
| A refused value | While it stands, a value of another option never completes the request, in any direction: after «en blanco», a later «en M» does not add the black one. The refused option keeps no earlier value, so it is the one asked first. Other values and the quantity are kept on the pending without a new notice. | A value of another option does not answer what was refused. |
| What ends a refusal | The buyer names a value that exists for that option («ya, el negro») or names the product, or the seller chooses. An option the product does not have ends only with the last two. | |
| A choice between products | A value never picks the product: a value of the refused option, or one only some of them sell, changes nothing and the seller is told to check the chat. A photo of one of them asking again for what it does not sell narrows the choice to that product, still refused. | The buyer has not chosen a product. |
| A photo of one product of the choice | When it shows exactly one of them and its text does not ask again for what that product does not sell, it chooses it: the refusal ends and the product is added or left pending as without it. The same applies to a request narrowed to one product whose refusal names no option. A photo showing several of them chooses nothing and the seller is told once; a text naming one of them still chooses it. A known pair of values the chosen product does not sell together is reported as not available and nothing is added. | A recognized photo is added even when its text asks nothing, and nothing the buyer clearly asked is lost in silence. |
| Which pending a refused value marks | The one the message cites; none when the message is about an order line; else the one the photo just left; else the product's pending when there is exactly one. The seller is notified either way. | A value never lands on a request the buyer was not talking about. |
| Units of a refused pending | An answer with fewer units than it has splits it, however it is worded; both parts stay refused unless the answer ends the refusal. | No unit is dropped. |
| Pendings | A value the product does not offer advances an existing pending of that product. A «value no product has» choice is always a new pending, never merged with an existing choice. | |

### Notice or silence for a photo

| Photo | Text | Result |
| --- | --- | --- |
| Product recognized | Any, or none | Added or left pending, even if the text asks for nothing. Nothing is added when the buyer declines it, names another product or asks a value that does not exist |
| Similar to several products | Any, or none | «Producto no claro» |
| May be a product, not recognized | Any, or none | «Producto no reconocido», unless [another product of the same model](#which-product-a-photo-and-its-text-ask-for) answers the text |
| Not taken for a product, also when its only QR code is a payment or a link | Could be a purchase | «Revisa el chat», always |
| Not taken for a product | About another matter, a payment report, or none | Silent |
| Without a QR code, in a store where Yoyos cannot recognize photos yet | Could be a purchase | «Producto no reconocido» |
| Same store | Anything else, or none | Silent |

When in doubt whether a text could be a purchase, price questions included, the seller is notified, because a silent purchase is a lost sale. A message without a photo decides as usual.

### Messages after a photo

| Case | Rule | Reason |
| --- | --- | --- |
| «Este», «lo quiero» with a photo | They refer first to the photo of the same message, whatever was being talked about. | |
| A value the recognized product has («en M», «en rojo») | It completes or changes that option by the usual rules. | |
| A value the product's option does not offer (XL with M and L), in a text naming no product | Nothing changes; «Variante no disponible» about that product, and its pending keeps the option refused. | |
| A value of an option the product does not have («en blanco» after «Polo básico negro»), in a text naming no product | Nothing changes, also when another product has it; «Revisa el chat», which does not say the value does not exist. | The image is not looked at again, so nothing proves another product is the same model. |
| The product is named («quiero el polo básico blanco») | It is searched and added like any named product; what the photo left does not change. | |
| The next message after a photo that gave no product (not recognized, or not taken for a product and not clearly about another matter) | A request that names no product (an add, a completion, a change of quantity or variant) changes nothing and notifies «Revisa el chat». | With one casaca in the order, «lo quiero en M» is not about the casaca. |
| After a receipt, meme, document, map or chat capture, or after a photo whose message failed | The usual rules. | Nothing is known to be waiting on that photo. |
| An earlier photo's product, pointed at by its reference, with no quantity | When the order already holds it with those values, nothing is added. A price said with it is noted on that line as a mentioned price; with several such lines, the seller is asked. | A photo in the recent chat helps understanding; it never adds its product twice. |

### Pendings

| Topic | Rule | Reason |
| --- | --- | --- |
| What becomes one | (a) A product identified without its full variant: a photo with no size, «quiero el polo básico», or a variant that does not exist. (b) A product doubtful between several candidates (at most 4). (c) A choice between the products of a photo's model, one to four, when none has the asked value ([When the variant does not exist](#when-the-variant-does-not-exist)). Each carries the attribute names and values already given (catalog values, never the buyer's words), the quantity, the mentioned price and its basis, its doubt when it has one and the options refused to the buyer. | Pendings are structured data, never the raw history. |
| What does not | A doubt, a failed removal or change, an unnamed add, a quantity above 99, a change to a closed order, a product no longer sold, a payment request, and a miss that is silent because the catalog cannot be searched yet. | They end in their notice, or in silence. |
| Owner | The chat, within the chat's company. Candidates and products come only from that company's catalog, and only messages of the same chat read or change its pendings. The seller acts on them from the chat ([Resolving from the chat](#resolving-from-the-chat)); the order review only shows them. | Company isolation. |
| Storage | One `ChatPendings` row per chat with a validated JSON list (at most 10), `readyRemembered`, the photo memory, the time of the last message read with order intent and the last question a seller saved about a named product. Unrecognized ones are rows of `UnrecognizedPending`, joined to the list on read: life, limit and transitions are the same. | The set is always read and written whole under the chat lock. |
| Notice on creation | Once, urgent: «Falta la variante» for (a), «Producto no claro» for (b), «Variante no disponible» when the named variant does not exist and for (c). | The seller learns once that the request is unfinished. |
| Seller view | Each alive recognized pending of the order shows as a «Por resolver» point with what to do and the suggested question ([order-review](order-review.md)). A review acknowledges the points present then; only new points reopen it. | A link must not go out missing a requested product. |
| Completing | A later message that gives what is missing adds the item with the pending's quantity and mentioned price unless the message states others. A pending with a refused value is completed only as [that section](#when-the-variant-does-not-exist) says, and its values never narrow a choice on their own. No notice: silence after the buyer's answer means Yoyos understood it. | The seller already knows the request was unfinished. |
| Units | A message assigns units of a pending: «uno negro M y otro blanco L» on «Polo básico ×2» adds two items and ends it. Units not assigned stay as a pending with the earlier values and no second notice. A message that assigns more units than the pending had uses the message's quantity. A part split off by a partial completion counts toward the limit and keeps the remembered «listo». No unit is ever dropped. | No unit is dropped silently. |
| Partly completing | «en M» on a pending missing Talla and Color keeps it with only Color missing, no notice. A doubtful product resolved to one that still lacks its variant becomes a variant pending, no notice. | |
| Naming it in full | «polo básico negro M» while that polo is pending adds one item, not two, and ends the pending. | |
| Replacing | A new message naming the same product without its variant, or a second photo of it, replaces that pending, keeping what the new message says and the rest of the old one, and never notifies. A message adding a product with several pendings replaces the one whose known values do not conflict, the most recently changed when none fits; when several fit and the values do not say which, it reports `variant_for_several_pendings`. A message identifying one of a doubtful pending's candidates resolves that pending: by the candidate the resolution chose, or by values exactly one candidate sells. A choice made by the resolution is the buyer naming the product; values alone infer it, so that completion is «Con duda». | Replacing refines a known request. |
| Declining | The buyer declines it → it ends, no notice. | |
| Life with an order | A pending joins the first chat order that is open for messages at or after its last change, and ends when that order stops being open for messages, unless only its tax document closes it (next row). Ended pendings never come back, even if the order reopens. A late «en M» for a pending that ended reports `variant_only` and never adds the item to a new order; the reader sees the pendings that ended in this message as ended refs, so the detail is read as an answer to the gone pending. | A pending lives until its order stops being open. |
| Held by a document | Under «Al despachar», while only a live boleta or factura closes its order, a pending is held: not shown, answered or offered to the reader, and it is «Por resolver» again if the document is rejected. It ends when the order is sent, delivered or cancelled. If the buyer already has a newer order when the document is rejected, it ends like the pendings of any order that is not the most recent. Reason: items go to the most recent open order. |
| Life without an order | Lasts 7 days from its last change (`CHAT_PENDING_TTL_DAYS`), then ends silently. As soon as the chat has an open order, the pending belongs to that order and the 7 days stop. Completing it with no open order creates the chat order. | Bounds stale completions while keeping next-day answers. |
| Derived, not swept | Whether a pending is alive is derived under the message's lock from stored times (`messageOpenIntervals`, `pendingLife`); order use cases never call into pendings. | The flags that revert cannot say when an order was open. |
| Limit | At most 10 pendings per chat (`maxChatPendings`); an 11th ends the least recently changed other one, silently. Held pendings count, and the oldest held ones end first, each recorded as ended by the limit. | Bounds the context. |
| Product or variant no longer sellable | Checked when a message completes it. Product deactivated, archived, hidden or deleted → the pending ends and the message gets «Producto no disponible» (with the hidden body for a hidden product). A pending of a product that becomes hidden stays a point until a message tries to complete it; it does not come back when the product is shown again. Only the chosen variant → «Variante no disponible» and the pending stays. | — |

### Unrecognized products

A buyer's photo or text that asks for a product and ends as a non-silent `not_identified` also leaves a pending, besides its notice.

| Aspect | Behavior | Reason |
| --- | --- | --- |
| What it holds | The message, whether it was a photo or a text, and the stated quantity (1 without one, at most 9999). No price and never the buyer's words. A photo leaves at most one, also with several products in it; a text asking for two unknown products leaves two. | |
| Life | That of any pending. | An old message must not block the link forever. |
| Where it is seen | Only in the app's chat: it is no «Por resolver» point, adds nothing to the order review or its list badge, links no message to the order, arms no «Pedido #N cambió», does not hold back «Pedido #N listo» and is not given to the reader. | There is nothing to show but the message itself, and the chat is where it is. |
| Buyer answering after **Preguntar** | When the seller asked about it and then wrote anything in that chat, the buyer's next message that adds a **new** product or leaves a new pending takes its place. With several asked, it takes the place of the last asked. A message that only completes another pending does not. Without **Preguntar** it stays until the seller decides. | The usual exchange closes by itself; «M» for another product must not erase the photo's request. |
| Undoing that message | The unrecognized product returns as it was, while its life lasts. The replaced row is kept until then, without counting or being shown. | Undo gives back what the message replaced. |
| Storage | Its own table, not the `ChatPendings` JSON, the snapshots of `OrderMessage`, the outcomes or the photo memory. | A core version reading those with a strict schema (during a rolling deploy or after a rollback) would fail a message for good on a shape it does not know. |

### «Listo»

| Situation | Effect | Notice |
| --- | --- | --- |
| «listo» with items and no pending | The order does not change. | «Pedido #N listo» |
| «quita la gorra y listo» | Removes the gorra. | «Pedido #N listo» |
| «listo» with a pending left after the message | The pending stays; Yoyos remembers the buyer said «listo» (`readyRemembered`). | «Revisa el chat» naming up to three products (`ready_with_pendings`). Any problem of the message wins. |
| A later message completes the last pending, or the buyer declines it with items left | The item is added or the pending ends. | «Pedido #N listo» |
| The buyer declines the last pending and no items remain | The pending ends. | None |
| A message after the remembered «listo» adds a new item or creates a new pending | Applied as usual; the remembered «listo» is dropped, since the buyer is still ordering. | As usual; a later «listo» notifies again |
| «listo» with no items and no pending | Nothing changes. | None (no purchase intent) |
| The last pending ends because its product stopped being sellable (or was hidden) | The pending ends. | «Producto no disponible»; no «Pedido #N listo» follows. A problem wins over «listo». |

A seller who adds or declines the last recognized pending ends the remembered «listo» without notice: they are in the chat and see **Enviar link** return. Undoing that choice restores it.

The remembered «listo» ends with the chat's pendings, or when dropped as above.

### Open order

Items go to the most recent order of the chat that is still open (`isOpenForMessageItems`), also when a newer one is already closed. Each business chooses when an order closes ([setting](#order-closing-setting)). An order is closed while anything that closes it under that choice is true today; it is read from the order's current state and the current setting, never copied into the order.

| What happens to the order | «Al confirmar o pagar» (default) | «Al despachar» |
| --- | --- | --- |
| The buyer confirms in the checkout | Closes | Stays open |
| Payment reported, confirmed or rejected, partial or full | Closes | Stays open |
| Stock deducted | Closes | Stays open |
| Boleta or factura issued, being sent or unconfirmed ([live](electronic-invoicing.md)) | Does not close it | Closes |
| Marked as sent, or delivered directly (store pickup included) | Closes | Closes |
| Cancelled or completed | Closes | Closes |

- Only an order of this chat takes messages: orders created by hand or from the catalog never do.
- Only a voided payment stops counting. Under «Al confirmar o pagar» an order whose receipt was rejected stays closed, so it does not hide an older open one. Voiding the only payment of an order without checkout confirmation or deducted stock returns it to full editing; under «Al despachar», voiding has no effect on closing.
- A rejected boleta or factura, and a nota de venta, close nothing. An order whose document ends up rejected is open again.
- The seller adding a product from the chat targets the same open order as a message.
- An order with checkout enabled but not confirmed stays open. If its total changes, checkout confirmation detects it under lock and returns `TOTAL_CHANGED`.

When there is no open order, the reason decides what a message does:

| Latest chat order | Add | Remove or change |
| --- | --- | --- |
| None | Creates a chat order. | `no_open_order` |
| Cancelled | Creates a chat order without notice. | `no_open_order` |
| Closed (by the business's choice above) | Creates a chat order and reports `new_order_after_closed` («Pedido nuevo #1024»). | `order_closed` |

Item requests resolve against the target as it was before the message: «agrega una gorra y quita el polo» after a closed order creates the new order with the gorra and reports `order_closed` for the removal. Reason: the removal refers to the order the buyer was looking at.

#### Adding to a confirmed or paid order

Under «Al despachar» an order stays open after it is confirmed in the checkout, has a payment that is not voided (a rejected one counts) or has its stock deducted. On such an order messages only add:

| Request | Result |
| --- | --- |
| A new product, more units of a line, a higher quantity, completing a pending | Applied, with the usual doubts and limits |
| Removing, lowering the quantity, changing the variant, a price for a line already there | The order does not change; `order_closed` («Revisa el chat») |

«Agrégame una gorra y quita el polo» adds the cap and notifies about the polo. A price said together with an added product is kept as usual. Reason: removing something paid leaves money to return, which is agreed in the chat, and a misread message must not lower a paid order. The checkout confirmation is kept: the buyer is not asked to confirm again, and the same link shows the current products, total, amount paid and balance.

Money:

- What was paid never changes. The balance is the new total minus it, and it is charged as one more [payment](orders.md#payments) of the same order, never above the balance. The difference is reviewed by hand, as with any second payment.
- A new product takes the current price; a line already there keeps its own, also when it grows, unless its variant has [volume prices](volume-prices.md#rules). The order can win free delivery.
- The total can end at or below what was paid: the order is paid, with «Exceso recibido» when above the total.
- A receipt still to be reviewed stays. Its approval opens without an amount ([Orders · Payments](orders.md#payments)).

Stock, settled in the same transaction as the message, the choice or the undo, as in [an edit by the seller](orders.md#stock-after-an-edit); the movement names the seller whose session registered the message, or who chose or undid:

| Order before adding | The added units |
| --- | --- |
| Stock not deducted | Nothing is deducted by adding; the order is deducted when it becomes [due](orders.md#stock-deduction). A paid order that was waiting for stock stops waiting until the difference is paid (web drops the notice; the app shows «Stock pendiente»), so an unpaid addition can delay the stock of what was already paid. The seller can charge the difference, remove the addition, or mark it as sent when there is stock, which deducts it. |
| Stock deducted, they fit | Deducted at once, although their difference is unpaid |
| Stock deducted, they do not fit | Added all the same; the order waits for stock and cannot be sent until they fit ([Orders](orders.md#stock-after-an-edit)) |

#### Order closing setting

**«Cierre de pedidos»** («Fechamento de pedidos») is an entry in the web side menu (`/settings/order-closing`) and a row in the app's **Configuración**, for whoever has `settings.manage` ([Access](access.md)). It offers one choice of two to the question «¿Cuándo se cierra un pedido?», with the saved one marked, under the line «Elige hasta cuándo tus clientes pueden sumar productos al mismo pedido por WhatsApp.»:

| Option | Text under it |
| --- | --- |
| «Al confirmar o pagar» (default) | «Cada compra va por separado. Si tu cliente quiere algo más después de confirmar o pagar, se crea otro pedido.» |
| «Al despachar» | «Deja que tus clientes acumulen compras y envíales todo junto. Pueden seguir sumando productos hasta que lo envíes y solo pagan la diferencia.» |

- With «Al despachar» chosen, a note says «Cuando envíes un pedido, márcalo como enviado para que la próxima compra empiece en uno nuevo. También se cierra al emitir su boleta o factura.» On mobile the texts of both options are shown under the selector.
- **Guardar** is disabled without changes; success says «Cierre de pedidos guardado.». The last save wins. A save that was not sent keeps the choice and says so; an unknown result shows «No sabemos si se guardó. Verificando…» and blocks the controls until the saved value is read; a load error shows «No se pudo cargar.» with **Reintentar** and no option marked; leaving with an unsaved choice asks «¿Descartar los cambios?».
- A change applies from the next message to every order of the business, also earlier ones. It alters no products, payments or stock and sends nothing. An order that opens again behaves as any open one: unreviewed changes and unresolved products show again and ask for the [review](order-review.md) before its link goes out.
- A message uses the value in force when it is applied. If it cannot be read the message is retried like any failure of the reading; no default is assumed.
- Storage: `Company.orderClosing`. Contract: [`shared/contracts/order-closing.ts`](../shared/contracts/order-closing.ts), `GET` and `PUT /api/order-closing`. Only the orders feature interprets the value; the SQL mirror of the rule is `infrastructure/open-order-sql.ts`.

| Decision | Reason |
| --- | --- |
| Without choosing, a business closes on confirmation or payment | Nobody's sales change without asking for it |
| No «Al entregar» option | It would differ from «Al despachar» only after the package left: the added product would be charged and marked as delivered without travelling, or its missing stock would block the delivery |
| Under «Al despachar» a live boleta or factura closes the order | The document keeps matching its order and the new product can have its own. The seller can still edit by hand |
| Cancelled always closes | A message does not revive a cancelled order |
| No time limit | Buyers take different times; a date would split the orders of the slower ones |
| One choice per business, not per order, customer or branch | One rule to learn and to explain |
| Automatic replies follow the same choice | Two ideas of «closed» would answer about the wrong order |

### Conversations that are not about sales

The seller's WhatsApp also carries talk with relatives, suppliers or customers of another business. The intent stage tells it apart, in the same model call, with a short idea of what the shop sells (its product categories) and the recent messages of both sides.

| Case | Result |
| --- | --- |
| The recent messages show another matter and the message continues it («mensuales» after talking about a loan) | `not_sales`: silent. The message stays in the chat and the decision in its outcome. |
| It could be a purchase but is confusing or cut off, also as the first message of a chat | Notice, as [any intent that cannot be told](#rules). A doubt between «not about sales» and a purchase is a possible purchase. |
| The message continues another matter but carries a product, a size or colour, an order or a payment of its own («mejor en L nomás» after talking about a loan) | A possible purchase, never `not_sales`: it notifies. |
| An amount alone («que sean dos») or a size it does not state, after talking about another matter | With an order line or a pending product, a possible purchase, never `not_sales`: it notifies. Without them it can be `not_sales` («tráeme dos cuando vengas», to a relative). |
| It asks for a product the shop does not have | A purchase: notice of product not found. |
| The chat was about another matter and now asks for a product | A purchase, read by the usual rules. |
| A request about a sale («cancela mi pedido», a discount, a refund), with or without an order | `request_not_allowed`, with its notice. |
| A photo that shows a product of the catalog, whatever its caption | The product is added, as with a photo without caption. |
| A photo that shows something the catalog does not match, whatever its caption | `not_identified`, with its notice, as without a caption: it may be a product the shop lacks, and captions such as «este en M» read as another matter. In a store that cannot recognize photos yet it follows [Notice or silence for a photo](#notice-or-silence-for-a-photo). |
| A photo that shows no product at all, with a caption about another matter | `not_sales`: silent. A caption that could be about buying notifies, also after talk about another matter. |
| The chat has no earlier message, or the shop has no categorized product yet | The answer does not exist, since nothing shows another matter or tells it from a purchase: what cannot be told is `reader_doubt`. |

It is decided message by message and a chat is never marked, so a later purchase is read like any other.

### Outcomes

Each message that was read gets exactly one `ChatMessageOutcome` row (PK company and message) holding a non-empty list of outcomes, validated with a Zod schema on write and read, the suggested questions of its points as structured data, and `noticeSentAt`. The kinds are in `orders/domain/chat-message-outcome.ts`.

| Current outcome | Decision | Suggested question (es) |
| --- | --- | --- |
| Added, removed, quantity changed, variant changed, mentioned price set, pending created/updated/completed/split/ended | Applied, or «Con duda», by the signals and risk | — |
| `no_intent` | Silent | — |
| `not_sales` | Silent | — |
| `ready` | Applied; push «Pedido #N listo» | — |
| `only_item_kept` | Applied; push «Revisa el pedido #N» | — |
| `new_order_after_closed` | Applied; push «Pedido nuevo #N» | — |
| `variant_missing` | «Por resolver», urgent | «Polo básico: ¿en qué talla, S, M o L?» |
| `not_clear` (product between candidates) | «Por resolver», urgent | «¿Cuál de estos quieres: Polo oversize o Polo básico?» |
| `variant_not_available` | «Por resolver», urgent | «Polo básico no viene en XL. ¿En qué talla, S, M o L?» |
| `asked_variant_not_found` (no product of the photo's model has the value) | «Por resolver», urgent | «¿Cuál de estos quieres: Polo básico negro o Polo básico rojo?» / «¿Quieres Polo básico negro?» |
| `variant_for_several_pendings` | «Por resolver», urgent | «Talla M: ¿para cuál de estos? Polo básico o Polera.» |
| `ready_with_pendings` | Urgent | The first pending's question |
| `variant_only` | See [Rules](#rules): completes a pending; else «Con duda» on one item it fits; else urgent | «¿Cuál quieres en M: Polera gris o Polo básico?» / «¿Para qué producto es la talla M?» |
| `unnamed_add` | «Con duda» when a single product is the best reading; otherwise urgent | «¿De cuál producto quieres otro?» |
| `unclear_item` | «Con duda» with a single best reading from context; otherwise urgent | «¿Cuál quieres quitar: Gorra trucker o Polo básico?» |
| `not_identified` (photo matched nothing) | Urgent; silent misses while the catalog is not ready stay silent | «¿Me dices el nombre del producto de la foto?» |
| `not_identified` (several products in the photo) | Urgent; same silence rule | «¿Cuál de los productos de la foto quieres? ¿Me mandas una foto solo de ese?» |
| `product_not_available` | Urgent | «Ya no tenemos Casaca jean. ¿Te muestro otra opción?» |
| `payment_requested` | Urgent | None |
| `request_not_allowed`, `order_closed`, `no_open_order`, `image_with_request`, `quantity_above_limit` | Urgent | — |
| `reader_doubt` | Urgent when the intent stage cannot say whether the message asks something of the order | — |
| `invalid_action`: quantity not whole or below zero, text too long, too many requests, not the shown product, `unknown_reference` (a completion names a pending, or a photo answer a product, the reading cannot place) | Urgent, generic «Revisa el chat» | — |
| `failed` | Urgent «No pudimos revisar un mensaje» | — |

An answer of a stage that is still invalid after one in-stage retry is `failed`; products outside the candidates are retried by the stage and then become `not_identified`. There are no `malformed` or `context_too_large` outcomes; a reference the reading cannot place is `invalid_action` with reason `unknown_reference`.

| Decision | Reason |
| --- | --- |
| Outcome and identification certainty are kept per message, not only logged | They make each message apply once and are the data for tuning thresholds. |
| `ChatMessageOutcome` is separate from `OrderMessage`; `OrderMessage` records the messages that changed or created an order, or touched a pending (with the pendings as they were before and after) | `OrderMessage`'s composite FK to `Order` cannot become optional while `companyId` is required; a message that only changed a point must still be undoable and listed. |
| No FK from outcomes or pendings to `Order` | Order IDs inside them are historical references; the notice route checks the order still exists. |
| A `failed` outcome is final and never reprocessed | By then the chat's later messages have applied and the notice was sent. |
| The buyer's text is not copied anywhere new | Outcomes and pendings hold IDs, kinds, catalog names and values only. |

## Reception: the buyer has the order

What the buyer writes can mark their order «Entregado», so the seller does not write it again in Yoyos. It applies to every business, in every country, in Spanish and Portuguese, whatever the [automatic issue](electronic-invoicing.md#automatic-issue-on-delivery) setting (a business that issues nothing benefits too). Marking cannot be undone, and with automatic issue on a wrong one issues a wrong boleta, so **any doubt marks nothing and tells the seller**. Only new messages of the buyer count, and only in chats with an order that **waits**: a confirmed payment, not delivered, not cancelled. Other chats are read exactly as before, at the same cost.

| The buyer says | Reading |
| --- | --- |
| They, or someone for them, have it («ya lo recogí, gracias», «me llegó todo bien», «já recebi»), or «sí» to the shop's «¿ya lo recogiste?». Bought at the shop, few words or thanks count too | Received |
| They have it or part of it and something is wrong (size, color, broken, missing), or they ask to change or return it | Received with a problem |
| Not clear («mi hermana fue ayer»), or someone else or the courier says it was delivered and the buyer has not seen it | Unsure |
| It is at the agency, they will pick it up later, they ask when it arrives, they only thank | Nothing |

«Received» needs two readings that agree; otherwise it is unsure. Wanting to buy something more is not a problem with the package.

| Reading, first that applies | Orders of the chat and of the buyer | Result |
| --- | --- | --- |
| Problem or unsure | At least one waits | Nothing marked; the seller is told |
| Received | Several wait | Nothing marked; told |
| Received | One waits, and another order of the chat or customer was delivered in the last 7 days | If the waiting one is sent or a store pickup: nothing marked, told. If not sent: nothing, without notice, because the buyer speaks of the delivered one |
| Received | One waits, sent, or a store pickup (which has no sending) | «Entregado»; without stock, nothing is marked and the seller is told what is missing |
| Received | One waits, home or agency and not sent (or delivery not chosen) | Nothing marked; told. The buyer may speak of an earlier purchase and the package is still in the shop |

- The 7 days are an initial value (`CHAT_RECEPTION_RECENT_DAYS`); in-store sales do not count. **Declared risk:** a buyer who confirms an earlier order more than 7 days after it was delivered, while another is «Enviado», marks the other one.
- A [closed order](#open-order) is found too, and nothing else of it changes. An order without a chat is marked only by hand.
- Marking has the effects of **Marcar entregado**; an order with a balance stays «Entregado» and owing. Without doubt there is no notice: the order says «por un mensaje del cliente».
- «Ya me llegó, y quiero una gorra» delivers the order and then reads the request, which goes to a new order if none is open.
- The seller is told each doubt of an order once (unclear, problem, not sent, several, no stock are apart). The notices are «Revisa una entrega»: «Un cliente escribió sobre la entrega de su pedido. Si ya lo tiene, márcalo como entregado.» (opens the chat on the message), and, without stock, «No marcamos el pedido #1042 como entregado»: «Falta stock de Polo básico.» (opens the order).
- A message nobody can tell the meaning of, whose delivery doubt is told with «Revisa una entrega», gets that notice alone. If the doubt was already told, was about stock, or the order was marked, its `reader_doubt` stays: the message may hold a purchase.
- A confirmation gets no [automatic reply](automatic-replies.md).
- **Captions.** The caption of a photo that matches no product, several products or several candidates is not read for a reception; the photo already notifies. In a store whose catalog cannot recognize photos yet, an unmatched photo is silent and its readable caption is read by the intent alone, and a photo of several products is neither read nor notified.

## Shipment voucher

A photo **the seller sends** in the buyer's chat of the courier's shipping voucher marks the order «Enviado». **No courier has a voucher reader today** (`peruVoucherReaders` is empty): no photo is downloaded or read, nothing is marked or told, and **Marcar enviado** is the way. The rules below are built and apply as soon as a courier has its reader; what waits for the first one is in the [draft](drafts/shalom-voucher.md).

- Only new photos of the seller, and only when the chat has an order for an agency of a courier with a reader that is not yet sent. Photos of the buyer never count (a false voucher). The text is read in the worker without AI ([Images](images.md#text-of-a-photo)), once: a time-out or a failure records the message as not read, without notice, because a retry would hold the buyer's next messages.
- **The buyer's orders** are those of the chat, of the same customer and with the same document of who collects, in-store sales and cancelled ones aside. The voucher **could be from** each one for an agency of that courier or without delivery, created by the voucher's date, whose document and agency do not contradict it, that is not yet sent, or was sent or delivered **without a voucher** from 7 days before that date (`CHAT_VOUCHER_SENT_BEFORE_DAYS`; an order marked by hand does not say which voucher was its own).
- It is marked when it could be from exactly one, not yet sent, with a confirmed payment and stock, and either the document of who collects matches, or the voucher shows none and the name (two words or more) and the agency match. Nothing readable may contradict the order. Documents are compared without spaces, punctuation or case; names and agencies without case or accents.

| Case | Result |
| --- | --- |
| Not a voucher of the courier | Nothing, without notice (most photos of a seller are products) |
| Number or date not read, a date after today, or a number over 40 characters | Nothing marked; told |
| A number that already marked an order, or it could only be from an order already marked by hand | Nothing, without notice |
| It could be from several, or from none, or anything else fails | Nothing marked; told |
| Matches, without confirmed payment or stock | Nothing marked; told which |

Marking has the effects of **Marcar enviado**, and the order says «por el voucher de {courier}». The seller is told each reason once per order: «Revisa el voucher de {courier}», «No marcamos el pedido #1042 como enviado» («No tiene un pago confirmado.» or «Falta stock de …»), each opening the order.

## Request for a factura

With [automatic issue](electronic-invoicing.md#which-document) on (only then is it asked), the reader also tells whether the buyer asks for a factura («¿me das factura?», «a nombre de mi empresa», a RUC for it, or «sí» to the shop's question). Asking for it is not a request of the order and does not say it is complete. Asking for a boleta or sending a capture is not asking for a factura. **Doubt counts as asked**, because a boleta issued in place of a factura cannot be undone and a seller who gets the notice can still issue it.

- It is kept on every order of the chat that is not cancelled and is not completed or whose document is still due, including the one the message creates or delivers; without any, on the chat, and the next order the chat creates takes it. Nothing is notified then: the notice comes if the document does not go out.
- A text or caption the intent does not read (a photo between several products, of several or not found, or too long) is looked at for words with no AI call, and never overrides a «no» of the intent: words starting with `factur` or `fatur`, «RUC» and «CNPJ» (also dotted or with digits attached), «razón social», «razão social», «nota fiscal», «mi empresa», «minha empresa», «nombre de la empresa», «nome da empresa». «sin factura» counts; «empresa» alone, «comprobante» and bare numbers do not.
- **Limits:** a request with none of those words in a text nobody reads, plain texts with the readers disabled, and a message whose reading fails for good (the seller is told to look at the chat) are not known. A request kept on a chat stays until its next order.

## Suggested questions

One question in the store's voice, in the buyer's language (Portuguese when the buyer writes in Portuguese, else Spanish), naming catalog products and values only. It never claims stock («Polo básico: ¿en qué talla, S, M o L?», not «Tenemos S, M y L»). With more than 3 values for an attribute it names none. Templates use no articles or gendered pronouns: the catalog name goes first. Reason: code holds no gender rules. Questions are stored in the outcome as structured data and rendered by core.

The mobile chat view shows a message's question under it, unless the message has a product to resolve (the action asks it, [Resolving from the chat](#resolving-from-the-chat)). It shows it in a box «Pregúntale al cliente:» with **Usar pregunta**, which puts it in the chat's text box ([WhatsApp](whatsapp.md#answering); **Copiar pregunta** on a phone that cannot send), one box per point (up to 3), every time the chat shows that message, while its point is open. A point with a pending is open while the pending is alive, or an unrecognized one the same message left. A message that left only unrecognized ones also stops asking once a seller's choice leaves none of them alive; a choice never reopens a question. Reason: an app without the action must stop asking about a photo already resolved and keep asking while one of two products is not. A point without a pending is open until a later message of the chat is read with order intent, the seller edits, undoes or reviews the order, or the order stops being open for messages. A notice without a question («No pudimos revisar un mensaje», a cancel request) shows no box. The order detail and the review show the same questions to every seller of the company. The question is text for the buyer, so it follows the buyer's language, not the interface's.

## Resolving from the chat

The mobile chat shows, above the text box, one action that resolves a pending: a doubtful product, a missing size or color (any variant attribute) or an unrecognized product. It works on Android and iPhone, in Spanish and Portuguese; the web has no such screen. Pendings alive when a seller updates show their action. The chat shows the messages; the pendings, options, prices and stock come from core, and the buyer's words and photo from the phone.

### The choice

| Aspect | Behavior | Reason |
| --- | --- | --- |
| Adding | The same effect as a buyer message giving the missing data: the product goes to the chat's open order (a variant already in it grows its line) or creates one under the [open order](#open-order) rules. The price the buyer mentioned stays as a note. | |
| Price | The current one when core saves, with [volume prices](volume-prices.md#rules) and [promotions](discounts.md#messages-and-undo), by the same code as messages. | |
| Quantity | 1 to 9999. | The limit of a seller's edits, not of one buyer message. |
| Stock | Informative and reserves nothing; a variant without stock can be added and the order waits for stock. The figure is that of the open order's warehouse, or of the main branch's without one ([Branches](branches.md)). | Orders are already saved and charged without stock. |
| Products that can be chosen | Only offered ones (on sale and not hidden), among the options and in the search; core refuses the others. A doubtful pending left with one option shows it; with none, or when the product of a variant pending stopped being offered, the action is «Producto no disponible». | Hidden products are not an option for a buyer's request. |
| A new order | Its seller is the person who resolved, not the one whose phone registered the message, and it belongs to the main branch. | |
| No mark, no review | What the seller chose carries no «Con duda» and does not open the order review, even if the pending had a doubt. An earlier mark on the same line keeps asking for review. | A person already chose it. |
| Other open questions | Choosing a product does not count as the seller acting on the order for the chat's other questions. | |
| **No agregar** | Ends that pending only and does not touch the order. No confirmation. | It can be undone. |
| **Preguntar** | Puts the suggested question below what is written, never twice, and sends nothing; where the app cannot send it copies it. It first saves in two cases: the seller had chosen a product other than the pending's (from then on that product is what is pending, keeping the values it offers, so «M» completes it) and an unrecognized product (that the seller is asking). Saving renews the 7 days; otherwise nothing is written. | Yoyos never writes to the buyer by itself. |

An unrecognized text asks «¿Me dices el nombre del producto que buscas?»; an unrecognized photo asks what its message suggested.

### Never twice

| Situation | Behavior |
| --- | --- |
| Double tap, retry or lost answer | The product is added once: each write carries an id the app creates, a repeat succeeds without writing, and a pending holds one live choice. |
| Another seller or a message resolved it first | Nothing is added; the chat shows how it ended. |
| A message changed the pending while the seller chose | Nothing is added. The action shows the new data, keeps the choices that still apply and says «El cliente escribió mientras elegías. Revisa y agrega de nuevo.». |
| A message added the chosen variant while the seller chose it for an unrecognized product | The same text, once; pressing **Agregar** again adds it, since the seller has seen it. |
| The order stopped being open (the buyer paid) | Nothing changes: «El pedido #1048 ya no acepta productos desde el chat.». The product is added from the order detail ([Orders](orders.md#adding-a-product-from-the-mobile-order-detail)). |

A choice locks what a message locks, in the same order (contact, open order, pendings), so the two are applied one after the other.

### Late answers

The seller who chooses without waiting for the buyer is responsible for that choice: a later answer never changes or repeats it. This holds while the order of the choice is the chat's open one (without an order, for the life of a pending) and the choice is not undone. The rule compares only the words of the text with the catalog (ignoring case and accents, with no word list of any language) and runs under the lock, apart from the reader's prompts.

| The buyer writes | Result |
| --- | --- |
| Only sizes or colors of a product the seller added or declined, fitting one of its variants | Nothing changes. The seller gets the `variant_only` notice; none when the order already has those values of the product. While another recognized pending is alive, the value goes to it instead. |
| The added product by name, with nothing different from what was added («polo premium negro M») | The first such text is the answer that crossed with the choice: nothing is added and there is no notice. It applies only while the added variant is still in the order and no pending of that product is alive. Part of the name is enough when the message would otherwise touch only that product. From the second on, the usual rules. |
| Anything else: a word the catalog does not know («quiero», «otro», «cámbialo»), a quantity, a different value, a photo | The usual rules, also after **No agregar**. |

Accepted: a buyer who wants a second identical unit and writes the same name once, without «otro» or a quantity, does not get it added.

### Undo a choice

| Aspect | Behavior |
| --- | --- |
| Effect | Takes out only what that choice added, and the product is to be resolved again with its earlier life and the remembered «listo». What the same message added by itself stays. |
| When | Added: as for a message ([Undo](order-review.md#undo-what-one-message-did)): order open for messages, the product not changed later, at least one product left (so the only product of an order cannot be undone). Declined: while the pending would still be alive. |
| Where | **Deshacer** under the message, without confirmation (the action comes back), and the choice's own row of «Cambios por mensajes» in the order, web and mobile. |
| Not available | While the order is open the reason replaces **Deshacer**; afterwards the line stays without it. |

Each choice is one `PendingResolution`: who and when, what was added or declined, and the change rows it wrote, which carry the buyer's message but count as a source of their own. It is the unit of undo and what recognizes a late answer. Choices are not verdicts on the reader and are left out of its reports.

### The action in the chat

- One action at a time, that of the oldest buyer message; a newer one never replaces it. Reason: the seller resolves without choosing where to start.
- It takes its own space between the messages and the text box, covering neither, and scrolls inside when it does not fit, with **Agregar** always visible. Its message is highlighted «Producto por elegir»; when that message is not on screen it offers **Ver mensaje**, or says to resolve it from the phone that has the chat.
- The arrow shrinks it to one line («Elegir producto», «Elegir color y talla», «Producto no reconocido»). It also shrinks when the keyboard of the text box opens and returns when it closes.

| Case | Title | Controls |
| --- | --- | --- |
| Doubtful product | «¿Cuál de estos quiere?», one to 4 cards with photo, name and price (two side by side; more slide) | A card, **Buscar otro**, **Preguntar**, **No agregar** |
| Missing attributes, or the product just chosen | «¿Talla?», «¿Color y talla?», «Elige las opciones» (more than two), «¿Cuántas unidades?» (none missing) | Values, quantity, **Agregar · S/ 49.00**, **Cambiar**, **Preguntar**, **No agregar** |
| Unrecognized | «No reconocimos el producto» | **Buscar**, **Preguntar**, **No agregar** |
| No longer offered | «Producto no disponible» and its name | **Buscar**, **Preguntar**, **No agregar** |

Choosing values, here and from the order detail: what the buyer said and every attribute with a single value arrive marked, nothing else. Only the values of the last attribute show stock («6 en stock», «Sin stock»), once the others are marked, and are disabled with «No disponible» when not sold. **Agregar** shows quantity × current price and is disabled while a value is missing. **Buscar** opens [Buscar producto](orders.md#buscar-producto-mobile) with «Lucía pidió» (or «El cliente pidió») and the message's text or photo.

- Under the resolved message: «Agregaste Polo premium · Negro · M» (others read «Se agregó…»), «×2» above one unit, or «No se agregó este producto.», with **Deshacer**; a choice that created the order also shows «Creó el pedido #N».
- The order strip reads «1 producto por resolver» instead of the payment status and **Enviar link** is absent, also when the strip's order is already paid or closed. **Enviar link** also waits until it is known that nothing is pending; when that cannot be read, the strip says «No pudimos revisar si falta algo.» with **Reintentar**. **Reintentar** of a link message that was not sent keeps its usual conditions: the seller already chose to send it. Without an order there is no strip and the action shows the same. Reason: a link must not go out missing a product.
- The pendings are read with the same triggers as the order strip. A core that answers 404 to the read (a deploy or a rollback) leaves the chat with question boxes and **Enviar link**, without the action.

### When a choice fails

Nothing shows as done before core confirms it. These apply to adding, declining, asking when it saves, and undoing.

| Situation | What the seller sees |
| --- | --- |
| Not sent | «No se guardó. Revisa tu conexión e inténtalo de nuevo.», choices intact |
| In doubt | «No sabemos si se guardó. Verificando…», the action blocked and the chat usable; if the check fails, **Comprobar de nuevo** repeats the same request with the same id |
| The variant or product stopped being sold | «L / Azul ya no está disponible.», the rest intact |
| Above the limit | «Máximo 9999 unidades.» |
| **Preguntar** that saves is not sent or in doubt | As above; no question is placed until it is saved |

Leaving the chat in doubt stores nothing on the phone: the state is read on return, and a pending's single live choice stops a second save.

### Who can

Reading and **Preguntar** need `chats.attend`; adding, declining and undoing also need `orders.sell` ([Access](access.md)). Company and person come from the session; another company's message, pending or choice answers as missing.

## Notices

With [automatic replies](automatic-replies.md#seller-notices) on, a message Yoyos answered can end without its notice, and more situations have one; the rules below say which notice applies to what nobody answered.

The notice choice is pure (`chooseSellerNotice`). One message gets at most one notice, and a notice never contains the buyer's text, phone or WhatsApp ID.

1. **Problems** (all urgent): non-silent `not_identified` and `not_clear`, `variant_missing`, `variant_not_available`, `asked_variant_not_found`, `quantity_above_limit`, `unclear_item`, `unnamed_add`, `variant_only`, `image_with_request`, `order_closed`, `no_open_order`, `reader_doubt`, `request_not_allowed`, `invalid_action`, `product_not_available`, `variant_for_several_pendings`, `payment_requested`, `failed`, and `ready_with_pendings`. Exactly one → its own notice. Two or more → «Revisa el chat» naming up to three identified products and counting the rest («Gorra y otra»), carrying the suggested question of the first problem in the message's order.
2. **No problem:** a [delivery doubt](#reception-the-buyer-has-the-order) not told before, then a [voucher doubt](#shipment-voucher), then «Pedido #N cambió» (after the link was taken, [order-review](order-review.md#after-the-link-was-taken)), then `only_item_kept` («Revisa el pedido #N»), then `ready` («Pedido #N listo»), then `new_order_after_closed` («Pedido nuevo #N»).
3. When the chosen notice is a problem and the message also created a new order, its body ends with «Se creó el pedido nuevo #N.». When it is a problem and the order changed after the link was taken, its body ends with «El pedido cambió después de enviar el enlace.».
4. On an order already confirmed, paid or deducted before the message, the change ending is «El pedido #1023 también cambió.» («O pedido #1023 também mudou.»), and it counts as the notice of the change. A notice carries one ending at most: this one takes the place of «También escribió algo más.» and of «El pedido cambió después de enviar el enlace.». Reason: the change is what the seller has to act on, and the notice opens the chat, where the rest is read.
4. Otherwise no notice: successful changes, marks, `no_intent`, `not_sales` and every pending change are silent. With notices off, the mark, the point and the question still show the doubt.

Reason for the order: a problem needs the chat before the seller charges, and the chat shows the whole message. The suggested question is appended to the body; the full question lives in the chat view, the order detail and the review, because the system truncates long bodies.

| Case | Title | Opens |
| --- | --- | --- |
| Product not identified (photo or text) | «Producto no reconocido» | Chat, on the message |
| Text or screenshot matching several products, none certain | «Producto no claro» (names up to three, then «y N más») | Chat, on the message |
| Variant missing | «Falta la variante» («qué talla o color», attribute names in the product's stored attribute order) | Chat, on the message |
| Variant not available | «Variante no disponible» (about a photo, the body also says which values or products there are, [texts](#when-the-variant-does-not-exist)) | Chat, on the message |
| Product no longer sellable | «Producto no disponible» («un producto» when it was deleted); for a hidden product the body is «Un cliente pidió Casaca jean, que es un producto oculto. Revisa el chat: puedes agregarlo tú al pedido o mostrarlo de nuevo en Productos.» (pt-BR: «Um cliente pediu Casaca jean, que é um produto oculto. Veja o chat: você pode adicioná-lo ao pedido ou mostrá-lo de novo em Produtos.»), where the other reason keeps «…que ya no está a la venta…» | Chat, on the message |
| Quantity above 99, unclear or missing item, unnamed add, variant only, non-product image with a request, change after the order closed, several problems | «Revisa el chat» (the body names the case) | Chat, on the message |
| Intent doubt, a request the chat never does, a quantity that is not whole, a text too long, more than 10 requests, a reference to a pending or item the reading cannot place, a caption naming a product with no pending | «Revisa el chat»: «Un cliente escribió algo sobre el pedido #N que no pudimos aplicar.» (without «sobre el pedido #N» when there is no order) | Chat, on the message |
| Payment request | «Revisa el chat» / «Veja o chat»: open order, also one that already has a payment, «Un cliente quiere pagar el pedido #1023.»; no order «Un cliente quiere pagar.»; latest order not open for messages and not cancelled «Un cliente quiere pagar, pero el pedido #1023 ya tiene un pago o está cerrado. Revisa el chat.»; with pendings left, with or without «listo», «Un cliente quiere pagar el pedido #1023, pero falta completar Polo básico.» (up to three names, then «y N más»). It wins over «Pedido #N listo»; a «listo» in that message is still remembered. | Chat, on the message |
| «Listo» with pendings | «Revisa el chat»: «Un cliente dice que terminó el pedido #N, pero falta completar X.» | Chat, on the message |
| A variant that fits two or more pendings | «Revisa el chat»: «…mencionó una variante sin decir de cuál producto: X y Y.» | Chat, on the message |
| Retries exhausted or permanent error | «No pudimos revisar un mensaje» | Chat, on the message |
| Order changed after the link was taken | «Pedido #1023 cambió»: «Un cliente cambió el pedido #1023 después de recibir el enlace. Revísalo antes de cobrar.» (non-urgent) | The order |
| Order with a confirmed payment grew, with a balance | «Pedido #1023 cambió»: «Un cliente agregó productos al pedido #1023, que ya tiene un pago. Falta cobrar S/ 25.00.» (non-urgent) | The order |
| The same, with nothing left to charge or an excess | «Un cliente agregó productos al pedido #1023, que ya tiene un pago. No falta cobrar nada.» | The order |
| Order with a receipt to review grew (also with another payment confirmed) | «Un cliente agregó productos al pedido #1023, que tiene un pago por revisar. El total ahora es S/ 120.00.» | The order |
| Removing the only item | «Revisa el pedido #N» | The order |
| That's all | «Pedido #N listo» | The order |
| New order after the previous one closed | «Pedido nuevo #N» | The new order |

- Bodies are in `seller-notice-texts.ts`, in Spanish and Brazilian Portuguese (the phone's language, as the app interface). «Un cliente» stands for the buyer until chats have a name.
- Lists in the pending texts name up to three distinct products joined with «y» / «e», then the rest counted as «y N más» / «e mais N». A doubtful-product pending and a pending whose product was deleted have no name: they are counted, never written as «un producto y un producto». Accepted trade-off: naming candidates inside another list would make the body unreadable.
- A notice never contains the buyer's text, phone or WhatsApp ID; it may name a catalog product and an order number. Order numbers are resolved from the order the message was applied to, not from the chat's current order; a deleted order or product falls back to a text without its number or name.
- Amounts use the same money format as the order's unit prices.
- Distinct titles for each «Revisa el chat» case were rejected: the title carries the action and the body names the case.
- **Hidden-product notice:** the body says «producto oculto», never «catálogo oculto». The text is chosen from the reason stored with the outcome, not from the product's state when the notice is sent, so showing the product again a second later never changes what the seller reads. Outcomes stored without a reason read as `not_sold`. No new notice kind exists for it. Reason: a true text that carries the remedy (the seller can add the product by hand or show it again) without a new kind (rejected: the «…que ya no está a la venta…» body, false for a product the store still sells, and a notice of its own for a text that only names a hidden product, which the reader never sees as a candidate).
- **Silent misses:** a photo miss in a company whose catalog search readiness is not `ready` (no active products, only hidden ones, visual search off, or no offered product image indexed yet), and a text miss in a company with no offered product (none with an active variant, or all hidden), send no notice, except a photo whose caption could be about buying ([Notice or silence for a photo](#notice-or-silence-for-a-photo)). The mobile WhatsApp screen shows the catalog hint instead (see [Mobile hint](#mobile-catalog-hint)). Reason: in that state visual search never answers, so every photo would notify.
- **Expected double notice:** «quiero 2 de esos» right after a matched photo without variant gives «Falta la variante» for the photo and the unnamed-add notice for the message: two notices for one product. Kept because growing a pending silently on an unnamed reference would be worse.
- **Cap:** in production urgent notices stay at or under 10 % of the messages read (target 5–10 %), checked in real use. The eval case sets are built from hard cases and expect about 30 % urgent messages, so their gate is the false urgent share: urgent notices that were not expected stay at or under 10 % of the decided messages, with recall (of the expected urgent cases, how many notified) at 100 %. Precision (of the urgent notices, how many were expected) and the total urgent share are reported, not gated (founder, 2026-11-01). «Pedido #N cambió», «listo», «Pedido nuevo» and «Revisa el pedido» are counted apart.

### Mobile catalog hint

The mobile WhatsApp screen counts only offered products and shows the first state that applies, all with **Ir a Productos**:

1. The company has no product with an active variant, hidden or not: «Aún no tienes productos. Agrégalos para que Yoyos arme pedidos con los mensajes de tus clientes».
2. It has products with an active variant, but all are hidden: «Tus productos a la venta están ocultos. Muestra alguno en Productos para que Yoyos arme pedidos con los mensajes de tus clientes» (pt-BR: «Seus produtos à venda estão ocultos. Mostre algum em Produtos para que o Yoyos monte pedidos com as mensagens dos seus clientes»).
3. Some offered product has an active variant, but no current photo of an offered product is indexed: «Yoyos todavía no puede reconocer fotos de tus productos…».

In states 1 and 2 photo and text misses stay silent; in state 3 photo misses stay silent; in all three a photo whose caption could be about buying notifies. A store whose only indexed photos belong to hidden products is in state 3.

## Order of processing and failures

| Topic | Rule | Reason |
| --- | --- | --- |
| Order per chat | Messages of one chat apply one at a time, in the order they reached core (queue `apply-chat-message`, ordering key = core chat ID). A message waiting for a retry holds back the later messages of its chat; other chats do not wait. | Each message is read against the order and pendings the previous ones left. |
| Fairness | At most 8 messages of one company run at once per worker process, out of 16 slots (`APPLY_CHAT_MESSAGE_CONCURRENCY`). | One company's live sale never takes more than half of a worker ([event-bus](event-bus.md)). |
| Each message once | The outcome row's primary key makes a repeated event, a resend or a reprocess end as `already_processed`, with no change and no second notice. | Resends and reprocessing are normal. |
| Photo search | The stages never start without the search result. An unusable answer of the search ends as «Producto no reconocido», and later messages read that photo as one of unknown content. | |
| Temporary failures | Persistence, image storage, QR reader, embedder, product matcher and AI provider unavailability, a stage running out of its time budget, and the attempt deadline, are retried: 8 retries from 5 s, exponential, capped at 100 s. | A temporary failure never loses a message. |
| Time bound | Each attempt ends by an 85 s deadline; pg-boss expires it at 90 s and detects expiry or a lost heartbeat (30 s) within 10 s. A job spends at most about 25 minutes from its first attempt to its last (excluding queue time). | The seller learns of a stuck message in bounded time. |
| Candidate search timeout | A catalog search over its 1 s budget is not an error: every mention of the message becomes `not_identified` (urgent) instead of retrying. | Retrying would hold the chat's queue for an input that is slow every time. |
| Permanent errors | Invalid stored data, a missing message, contact or seller, a currency mismatch, an invalid order, and stage answers still invalid after the in-stage retry record a `failed` outcome, publish the notice and complete the job. | They would repeat on every paid attempt. |
| Releasing a chat | A job that ends `failed` goes to `apply-chat-message-dead-letter`, which records `failed` (`RETRIES_EXHAUSTED`) unless an outcome exists, publishes the notice if due and unsent, and then deletes the source job, which releases the chat. | A `failed` job blocks its chat's key until deleted. |
| Notice publication | If publishing `chat_message_processed` fails after the commit, the job completes and the notice is lost (logged). A crash between commit and publication is recovered by the re-run, which finds the outcome with an unsent notice due. | The order change stands and the chat never waits for a notice. |
| Trace | A trace that cannot be saved is counted and never blocks the order. | The order is the product; the trace is evidence. |
| Without an AI key | Without `OPENAI_API_KEY` and without a configured fake, the reader is disabled: a photo follows the fixed answer, a caption is ignored, and texts are skipped (`reader_disabled`, no row). | Development and tests run without paid providers. |
| Cost | Every text with letters or digits and every photo with a readable caption costs the stages' calls (only the intent when no product answers it; none when the seller has to choose between products or the store recognizes photos and did not recognize this one); a retry repeats the photo search and every paid stage. A photo without caption costs none of the stages. | |

## Consistency

- Image reading, the catalog search and every model call run outside the transaction. Inside it, the contact is locked first (without creating a customer), the outcome is re-checked, then the open order and the chat's pendings are locked and re-checked, `pendingLife` is evaluated, and the decision is taken on that locked state. No model call and no reading or candidate query runs under the lock.
- Item references are re-checked against the locked order: a variant that left the order meanwhile reports `unclear_item`. A pending a request referenced that ended under the lock is checked as if there were none.
- A message applies to the order as it is when it is applied. If the order closed meanwhile, the closed-order rules apply and its pendings have already ended.
- The order, the pendings, the outcome, what the photo showed, the `OrderMessage` row and the item change rows change together or not at all. A message processed twice keeps one of each.
- No unique index enforces "one open order per chat": the locks guarantee it. A chat can have several open orders (under «Al despachar», or after voiding the payment of an older one); the most recent one is used. Marking as sent and issuing a document are ordered with a message by the order lock: a message that finds the order closed under the lock creates a new one.
- Publication of `message_created` is retried only by mobile resending `POST /api/messages` with the same identity. Rejected: a periodic republisher (needs cross-company access) and enqueueing the job inside the message transaction (the event bus port exposes no transactions).

## Known limitations

- Under «Al despachar», an order nobody marks as sent accepts products without limit.
- Yoyos does not know whether a package was already packed. Marking the order as sent includes a product added after packing; the seller sees the balance and the latest change first, and was notified.
- Two items of the same product with close labels («Polo · M» and «Polo · L») can still be chosen wrongly with high confidence.
- A message that reaches core out of chat order (a photo whose upload was retried after a later text) is applied in the order received: «quita la gorra» before the photo of the gorra reports «Revisa el chat», then the photo adds it; «en M» processed before the polo photo gets the variant-only notice, then the photo creates a pending with «Falta la variante».
- After a pending ended (its order closed, 7 days passed or the limit pushed it out), a late «en M» gets the variant-only text although the buyer is answering about the ended pending.
- After «Producto no claro» resolved to a product that still lacks its variant («el oversize»), the silence does not mean the item was added; the «listo»-with-pending notice and the order detail show it.
- The candidate search scans the offered products (the trigram index cannot serve the app role under forced RLS on `Product`, because the pg_trgm operators are not leakproof). The searched words are capped from the offered catalog size so the work stays near 150 ms: the staged mention search (`READER_MENTION_PAIR_BUDGET`, 100,000 word × product pairs) keeps the three-word floor up to about 33,000 offered products and the single reader's text search (`TEXT_MATCH_PAIR_BUDGET`, 25,000 pairs) up to about 8,300, above which recall falls to fewer words. A per-word lookup that lets the index serve the matches is a follow-up.
- A text that only names a hidden product («quiero la casaca jean en M», the jacket being in neither the order nor a pending) gets «Producto no reconocido», not the hidden-product notice, because the reader is given only offered candidates. The seller's cue is the «Oculto» mark in her product list. A hidden product the reader knows (order item, pending) does get the hidden-product notice.
- A photo of a hidden product can match a visible look-alike at 0.8 certainty or more and add it to the order (a wrong product), or get «Producto no reconocido» while the seller sees the product in her list. The same risk exists for a deactivated product. Likewise a text naming a hidden product can be read as a visible look-alike if the reader judges it is what the buyer named.
- Raising an item of a hidden product is refused, while raising an item of a deactivated variant still applies. The refusal compares with the item quantity of the reading snapshot and skips an item whose product did not fit the reader's product ceiling. If the seller lowers a hidden item in the order editor while a «mejor que sean 2» is being read, the set can raise it back to the buyer's stated quantity; accepted, since only the seller's own concurrent edit opens the window and the result is the quantity the buyer asked for.
- Changing the variant of a line already in the order stays on the web: from the phone the seller adds the right one and removes the other.
- Unrecognized products are listed only in the app's chat; taking the link from the order detail or the review does not warn about them.
- An app without the action keeps the question boxes and **Enviar link** with pendings unresolved.
- A chat remembers one saved question about a named product; a retry of an older one answers «changed», and nothing is written twice.
- A buyer who answers a choice with words outside the catalog («la M porfa») falls to the usual rules.
- Proving that another product answers a value is strict: names in another order, or names differing in more than the measure, are not proven and the seller gets a notice. The notice of a variant not found never claims to list every product of the model.
- The photo search compares at most `PRODUCT_MATCH_FINAL_CANDIDATES` (default 6) products, and a product with an asked value reaches them by its photo, name or tags; words under three characters are not searched.
- The name proof does not know what a measure measures: «6 unidades» beside «1 L» passes it, and only the 0.8 same-model certainty stops the change.
- Keeping names out of a photo description depends on the prompt: code removes only words with a digit or `@`.
- Not handled: photos sent by the seller, the message a buyer replies to, a photo per variant, audio, video, documents, stickers, view-once images, reactions, edited or deleted messages, group chats, several products in one photo (a screenshot with several pointed products goes to the seller), and replying to the buyer.

## Operation

- Seller choices log `chat_pending_resolved`, `chat_pending_resolution_refused`, `chat_pending_asked`, `chat_pending_resolution_undone` and, from a message, `chat_late_answer_ignored`, with IDs, kinds and codes only, never the question or search text.
- Log events: see [message-reader](message-reader.md#observability); the queue events `orders_chat_message_applied`, `orders_chat_message_skipped`, `orders_chat_message_retry_scheduled`, `orders_chat_message_failed`, `orders_chat_message_notice_publish_failed` and `orders_chat_queue_blocked` carry company, message, event, chat and order IDs, outcome kinds and codes. The core chat ID is logged because it is the queue key and not personal data.
- Settings (`apps/core/.env.example`): the reader's stage, budget and context variables ([message-reader](message-reader.md#configuration)), `CHAT_PENDING_TTL_DAYS` and `APPLY_CHAT_MESSAGE_CONCURRENCY`. The item quantity limit (99) and the pending limit (10) are domain constants.
- A chat held by a `failed` job raises `orders_chat_queue_blocked`; the runbook is in [event-bus](event-bus.md#blocked-keys).
- To reprocess a job, retry it in pg-boss; resending the message does not work because the event is already marked as dispatched. A message with a `failed` outcome is not applied again.

```sql
SELECT id, singleton_key, data->'metadata'->>'eventId' AS message_id, output->>'message', completed_on
FROM pgboss.job
WHERE name = 'apply-chat-message' AND state = 'failed';
```

- The queue `add-message-products-to-order` has no handler. Its pg-boss queue and any jobs in it are dropped by hand on environments that still have it. `message_created` jobs whose payload lacks `chatId` fail permanently as invalid stored data and go to the dead-letter queue.

## Evaluation

`apps/core/evals` measures the reading with the real models; how to run it, the cases and the report are in its README, and the conventions in [testing-conventions](testing-conventions.md#ai-evals).

| Aspect | Behavior |
| --- | --- |
| Sources | A committed seed bank (the failure families: confirmations and payment questions read as no intent, quantities after a photo, mentioned prices not noted, «la quiero en M» changing the variant silently), people playing buyers with loose scripts, and seller verdicts as labels (without text). There are no real buyer chats as a source. |
| Runs | Every evaluation runs 3 times (`EVAL_REPEATS`) and reports mean and range per metric. A change counts as better only if its range does not overlap the previous one. |
| Metrics per stage | Intent correct; each extracted field correct; right product among the candidates; decision correct; silent wrong changes; ignored requests; urgent share with precision and recall, and the false urgent share that gates the evals; «Pedido #N cambió» count; cost per message (mean); time (p95, without queue wait). |
| Text mention recall | The share of text mentions whose expected product is among the candidates (`mentionCandidateRecall`), measured against a tagged fixture catalog with synonym cases («canguro gris» → «Polera con capucha», «vestido rojo largo» → «Modelo 015»); a case right without tags must stay right with them. |
| Screenshot identification | The image suite includes screenshots with several products (a held product among others, a caption naming a color, two products circled); selfie, chat screenshot and repost fixtures keep their result; the mean cost per screenshot is reported (at most US$0.006). |
| Silent wrong change | A change applied without a «Con duda» mark or notice that differs from the expected order. |
| Ignored request | A request with no change, no mark, no «Por resolver» point and no notice. |
| Frozen holdout | Built outside the repository by an agent that never touches prompts and loaded from `EVAL_PRIVATE_DIR`. Run only to close a phase. Its texts are never published, in the repository, pull requests, Todoist or reports: only ids and failure types. |
| Regression | Dev, frozen test and earlier holdouts stay as regression, not as the goal. |
| Prompt examples | Never copy evaluation inputs. |
| Paid runs | A run that calls models needs `EVAL_PAID=1` and prints an estimate first; each paid step is approved by the founder separately. |
| Cancel-and-recreate | Measured after switch-on as cancelled WhatsApp orders followed by a new order in the same chat within 24 hours. |

The suites run the production staged `applyChatMessage` and score each stage from the `MessageTrace` it builds: the trace is kept in memory for the running case and stored nowhere. The intent, extracted fields and chosen product come from the primary readings of the trace; the decision is the most severe decision kind of the trace (the notice, when one was sent); stage cost sums every call, confirming readings and the photo cascade included; reading time runs from the start of the reading to the decision, with no queue wait. A message with no reading (too long, photo without caption) is scored from its outcomes. Cases without stage labels are relabelled from their notice and outcomes, and the fake mode builds the same stage answers from scripted stages, so the stage metrics and the final outcome of a run come from one run.

## Display

Orders from chats have `source: "whatsapp"`. The order detail on core web and mobile, and the mobile order list, show a WhatsApp icon labelled "WhatsApp" and no link to the chat; the [web sales list](orders.md#web-sales-list) shows no icon and finds them with «Origen: WhatsApp». The buyer is shown as name, else phone; "Público general" is reserved for orders without a buyer (the web sales list says «Sin cliente»). Items changed by messages show like any item, with the «Con duda» mark and the «Cambios por mensajes» block described in [order-review](order-review.md); pendings show as «Por resolver» points; the mentioned price note is described in [orders](orders.md#mentioned-price).
