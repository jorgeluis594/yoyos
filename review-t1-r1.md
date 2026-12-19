# Review T1 (Tagging products), round 1

Change: `git diff etiquetar-el-catalogo-con-ia-e-identific...HEAD` on branch `etiquetar-el-catalogo-con-ia-e-identific-t1`. Task: T1 in `docs/drafts/etiquetar-el-catalogo-con-ia-e-identific-technical.md` (§2 «Levels», §5.1, §5.2, §9, §11, §13, §16 T1).

## 1. Verdict

**REJECTED** — 3 blockers (1 is a design finding).

## 2. Findings

1. **Blocker, design finding.** `apps/core/src/features/products/infrastructure/product-tagging/product-tagger.ts:45` and `:55`, `apps/core/src/features/products/tagging-composition.ts:24`. The Decisions API rejects a choice question with more than 255 choices. I confirmed it live: 255 choices were accepted, and 256 came back as `400 Invalid 'questions[0].choices': array too long. Expected an array with maximum length 255`. The adapter puts every level and every attribute into a single question with no cap, so too many choices fail in two places:
   - **Values.** 18 attributes in the committed taxonomy have more than 254 values: «Talla» 300, «Tamaño del accesorio» 350, «Tipo de montaje» 328, «Material del juguete/juego» 291, and others. 13,074 of the 57,867 categories carry at least one of them, «Calzado» among them.
   - **Levels.** The design's `PRODUCT_TAGGER_MAX_OPTIONS=300` plus the node itself plus «other» reaches 256 to 301 choices in 26 levels. Examples: «Accesorios para teléfonos móviles y inteligentes» 286, «Uniformes y ropa de trabajo» 268, «Accesorios para reloj» 260.

   The 400 maps to `INVALID_TAGGER_RESPONSE`, which is permanent. The job dead-letters and the product gets no tags at all, not even the category already chosen and paid for. Live, «Zapatillas urbanas» and «Gorra trucker» both failed this way on the values call. Shoes and caps are core products for these stores. Design finding: the design's 300 default cannot work with the chosen provider.
2. **Blocker.** A dependency check of `scripts/ci.sh --fast` is red because of a new import cycle: `src/composition/event-handlers.ts → src/features/products/tagging-composition.ts → src/features/products/composition.ts → src/composition/event-bus.ts → src/composition/event-handlers.ts`. The cycle comes from `tagging-composition.ts:11` importing `readStoredImage` from products composition. `.dependency-cruiser.cjs` forbids adding new entries to the known-violations list.
3. **Blocker.** `apps/core/src/features/products/infrastructure/product-tagging/openai-product-tagger.ts:16` (`failureCode`) treats an aborted job signal as permanent. When the job reaches `expireInSeconds` (180 s) or a worker stops during a rolling deploy, the SDK throws `APIUserAbortError`, an `APIError` with no status. The function maps it to `INVALID_TAGGER_RESPONSE`, so the job dead-letters instead of retrying. The product stays untagged until someone runs `products:tag` by hand. §9 makes timeouts retryable. The orders adapters already handle this case: `openai-chat-reader.ts:23` and `openai-structured-model.ts:23` check `signal.aborted || cause instanceof OpenAI.APIUserAbortError`. The 180 s limit is reachable: a product can need up to 5 levels × 2 attempts × 20 s.
4. **Suggestion.** `tag-product.ts` (`chooseValues`): if the values call fails permanently, the category already chosen is thrown away. Once blocker 1 is fixed, this only happens when the model leaves out an attribute in both attempts. The product could still be saved with its category and no values. The design allows the current behavior.
5. **Suggestion.** `product-tagger.ts` (`subjectParts`): if `sharp` cannot decode one photo, every level fails with `INVALID_TAGGER_RESPONSE`. Skipping that photo, as `readPhotos` does for `IMAGE_NOT_FOUND`, would be more robust.
6. **Suggestion.** `product-tagger.ts` (`subjectParts`): every call resizes all photos again, so a product with 5 calls does 15 resizes. Resizing once per run would save that work.
7. **Suggestion.** `tagging-composition.ts` hard-codes `context.attempt > 5` instead of reading `tagProductPolicy.retries`.
8. **Suggestion.** Two comments are wrong:
   - `tag-product.ts`: the comment on `tagProductPolicy` says the module has no runtime imports, but it has them.
   - `fake-product-tagger.ts`: the comment says the fake serves «local runs without a provider», but nothing wires it in.

Declared deviations:
- (1) Offering the current node as its own option is justified: it avoids «other» for a product that is a «Vestidos» but no particular kind of dress. It adds one choice to every level, which feeds blocker 1.
- (2) One choice question per attribute was accepted live with the dress's 27 attributes. The values call used 15,420 input tokens, took 1.5 s and cost about US$0.0015. It is justified once blocker 1 is fixed.
- (3) Putting the wiring in `tagging-composition.ts` is justified, but it causes blocker 2.
- (4) `tagProduct` without the access parameter is justified: `withTenantIsolation` provides the company. `TagProductError.calls` is justified so the handler can log the cost of a failure.

Live measurement, approved by the founder through the coordinator. It ran `tagProduct` with the real OpenAI adapter, the real taxonomy, `gpt-6-luna` and in-memory persistence.

| Product | Result | Calls | Cost (US$) | Time |
| --- | --- | --- | --- | --- |
| Vestido largo de fiesta | Prendas de vestir › Vestidos › Maxivestidos, 11 values (color, pattern, neckline, sleeve, length, occasion…) | 4 levels + values | 0.00199 | 4.5 s |
| Chompa tejida | Prendas de ropa superiores › Suéteres, 7 values | 4 + 1 | 0.00160 | 3.4 s |
| Polo básico | Camisetas de manga corta, 5 values | 4 + 1 | 0.00175 | 2.4 s |
| Gorra trucker | Failed: 400 on the values call (blocker 1) | 4 + 1 | 0.00086 | 3.0 s |
| Zapatillas urbanas | Failed: 400 on the values call (blocker 1) | 3 + 1 | 0.00043 | 1.4 s |

Successful products cost about US$0.0018 each and took 2.4 to 4.5 s. Most of the cost is the values call (11k to 15k input tokens); output tokens are zero. The whole live check, including the 255/256 probe, cost under US$0.01.

## 3. Approach

**Blocker 1: keep every question within 255 choices.**
- Export `OPENAI_MAX_CHOICES = 255` from `openai-product-tagger.ts`.
- Change the schema in `tagging-composition.ts` to `PRODUCT_TAGGER_MAX_OPTIONS ….max(OPENAI_MAX_CHOICES - 2).default(250)`, so a level holds the options, the node and «other» within the limit. A value that would break the request then fails at startup. `optionsAt` does not change.
- Add a pure function `attributesToAsk(taxonomy, category, maxValues)` to `domain/tagging-levels.ts` that leaves out attributes with more than `maxValues` values.
- In `tagProduct`, `chooseValues` uses it through a new dependency `maxAttributeValues`, which composition sets to `OPENAI_MAX_CHOICES - 1` (one choice is «none»). Add the field to the `ProductTagger` Pick.
- When no attribute is left, the existing `ok([])` path saves the category without a values call.
- Do not split or cut the long value lists: splitting breaks the one-value-per-attribute rule, and cutting drops values arbitrarily. The attributes left out, such as «Talla», «Tipo de montaje» and «Tipo de madera», rarely show in photos, and in Yoyos the size is a variant.
- Record the change in the draft:
  - §2 «Levels»: 250, plus the provider limit of 255 choices counting «Otro».
  - §5.1: `maxAttributeValues`.
  - §15: known limit, the 18 attributes over 254 values are never asked.
  - §17: 300 becomes 250, as a T1 review finding for the founder to confirm.

**Blocker 2: break the cycle.**
- In `tagging-composition.ts`, read photos through the shared images entry point (`readImageBytes` from `@core/src/shared/images`), as orders and companies already do.
- Remove the `readStoredImage` export that T1 added to `products/composition.ts`. Keep `publishProductAppearanceChanged`.

**Blocker 3: an aborted job stays retryable.**
- In `failureCode`, which needs the call's signal, check `signal.aborted || cause instanceof OpenAI.APIUserAbortError` first and return `TAGGER_UNAVAILABLE`, as `openai-chat-reader.ts:23` does.
- Add a contract case: an aborted signal gives `TAGGER_UNAVAILABLE`.

**Plan, in order:**
1. Commit «Read tagging photos through shared images to break the composition cycle».
   - Check: `pnpm --dir apps/core deps:check` reports no new violation.
   - Check: `pnpm --dir apps/core typecheck`.
   - Check: `sh scripts/run-tests.sh integration src/features/products/application/tag-product.integration.test.ts src/features/products/infrastructure/product-tagging scripts/tag-products.test.ts`.
2. Commit «Keep tagger questions within the Decisions API choice limit». Covers the constant, schema and default, `attributesToAsk`, `maxAttributeValues` and `.env.example` 300 → 250.
   - New test in `openai-product-tagger.test.ts`: load the real taxonomy, build every level prompt at `optionsAt(t, node, OPENAI_MAX_CHOICES - 2)` and every values prompt with `attributesToAsk`, and assert that each question has 2 to 255 choices and each request at most 200 questions. It must fail on the current code.
   - New case in `tag-product.test.ts`: oversized attributes are skipped and the category is still saved.
   - New case for `attributesToAsk` in `tagging-levels.test.ts`.
   - Check: `pnpm --dir apps/core test:unit`.
3. Commit «Treat an aborted tagger call as retryable», with the new contract case.
4. Commit «Record the tagger choice limit in the design»: the §2, §5.1, §15 and §17 changes to the draft.
5. Final checks:
   - `scripts/ci.sh --fast etiquetar-el-catalogo-con-ia-e-identific` is green except the pre-existing logger test (see checks).
   - Re-run the live check (`tagProduct` with the real adapter on a dress, a cap and shoes). The cap and the shoes must come out tagged. Live calls are approved by the founder and cost under US$0.01.

## 4. Checks run

All from `apps/core` with `CORE_TEST_PORT=55610 MAILPIT_SMTP_PORT=11610 MAILPIT_UI_PORT=18610 CORE_E2E_PORT=4610`, Node 24.22.1 and pnpm 12.15.0.

- `scripts/ci.sh --fast etiquetar-el-catalogo-con-ia-e-identific`: **failed**.
  - Passed: lint, typecheck, country-agnostic rules and knip.
  - **Dependency rules failed** on the new cycle (blocker 2).
  - **Unit tests: 1 failed, 6,769 passed.** The failure is `src/shared/infrastructure/logger.test.ts › redacts documents…`. It is pre-existing and unrelated to T1: the test asserts that the log line does not contain `977`, and the current epoch-ms timestamp (`17977…`) contains it. It fails every run in this period, and T1 did not touch it.
- `sh scripts/run-tests.sh integration --maxWorkers 2 src/features/products src/composition scripts`: **passed** («Todo OK»). This includes `tag-product.integration.test.ts`, `tagging-repository.integration.test.ts`, `scripts/tag-products.test.ts`, save-product and the assistant writes.
- No E2E run: T1 has no UI.
- Taxonomy measurement: a script loaded `taxonomy-es.2026-11.json` and counted, with `optionsAt`, the choices per level and the values per attribute (figures in finding 1).
- Live: `tagProduct` with the OpenAI adapter on 5 products (table above), plus a `decisions.create` probe with 255 and 256 choices.
- `/code-review high`: findings checked against the code. The ones that held are 1, 3 and 4 to 8.
- `docker compose -f ../../compose.yaml --profile test down` from `apps/core` after the tests (the spec path `compose.yaml` does not exist in `apps/core`).

No UI, so the design-system rule does not apply.

## 5. Commit reviewed

`475333234917cd3655a24f10163dff07d3417bbf`
