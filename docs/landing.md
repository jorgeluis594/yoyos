# Landing

The public landing of Yoyos explains the product to sellers who sell through social media in Peru and leads them to write to sales on WhatsApp, call, or request a demo. It is a static site in Spanish (`es-PE`) with `/`, `/privacidad`, `/terminos`, [`/eliminar-cuenta`](#account-deletion-page), the [content pages](#content-pages) and the 404, plus `robots.txt`, `llms.txt`, the sitemap and the web manifest.

The approved message (founder, 2026-12-04) is «El sistema para emprendedores que venden por redes sociales»: Yoyos is presented as the system that keeps the business under control, and its functions appear only as proof, grouped in five pillars (Pedidos, Cobros, Envíos, Facturación, Publicaciones). TikTok and WhatsApp are channels, never the headline.

Code: `landing/` (independent Astro package; how to install, run, build and test it is in [`landing/README.md`](../landing/README.md)). Brand rules: the "Landing" recipe in [`DESIGN.md`](../DESIGN.md) and the tokens in [`design-tokens.json`](design-tokens.json).

## Content

The literal copy approved by the founder and Marketing lives once, in typed modules under `landing/src/content/`, and is the source of truth for every text on the pages. Components contain no copy. Changing a text means changing that module; this document holds the rules the copy must follow, not the copy itself.

| Content | Location |
| --- | --- |
| Navigation, header, footer, CTA labels, page metadata (title, description, Open Graph, Twitter) of `/`, `/privacidad`, `/terminos` and the 404 | `landing/src/content/site.ts` |
| Home sections (hero, problem, includes, catalog, testimonials, pricing, final CTA) | `landing/src/content/sections/*.ts` |
| The five pillars (name and phrase), read by the hero strip, the «Qué incluye» cards, the pricing list, the JSON-LD `featureList` and `/llms.txt` | `landing/src/content/pillars.ts` |
| `/llms.txt` section titles and audience text | `landing/src/content/llms-txt.ts` |
| FAQ questions, answers and visibility | `landing/src/content/faq.ts` |
| Demo form labels, placeholders, options, error, success and notice texts | `landing/src/content/demo-form.ts` (contract values in `demo-form-values.ts`) |
| 404 page | `landing/src/content/not-found.ts` |
| Content pages: slug, status, title, description, heading and dates | `landing/src/content/pages/registry.ts` |
| Content pages: prose and sources | `landing/src/content/pages/*.astro` |
| Columns, lists and example rows of the orders spreadsheet | `landing/src/content/orders-template.ts` |
| Privacy policy prose | `landing/src/content/privacy-policy.astro` |
| Terms of use prose | `landing/src/content/terms-of-use.astro` |
| Approved JSON-LD graph for the example configuration | `landing/src/lib/json-ld.fixture.json` |
| Open Graph image text and layout | `landing/assets-src/og-image.html` |

### Copy rules

These rules are non-negotiable for any new or changed text, metadata, Open Graph or JSON-LD:

- **Photos only.** The only promise is that the order is built when the customer sends the photo of the product. No text promises orders from text messages, and no text states that as a limitation either.
- **Nothing unimplemented.** What is not implemented is neither promised nor written as a limitation.
- **No competitors** are named. About Yoyos, «gratis» is allowed only in «gratis hasta 50 pedidos al mes» (founder, 2026-12-28). Never a free trial («prueba»), «piloto», «acceso anticipado» or any other free claim. Besides that phrase, «gratis» describes only the downloadable orders spreadsheet (founder, 2026-12-23).
- **Price:** gratis hasta 50 pedidos al mes; above 50, «S/ 50 al mes + IGV» as a monthly subscription; no commission per order, no one-time payments, with the note «Los precios no incluyen IGV.» (founder, 2026-12-28). It applies to every seller, new or established. Every order created in the month counts toward the 50, including those cancelled afterwards (founder, 2026-12-28); `/terminos` says so. Never «todo incluido», and never that the automatic Yape verification is part of the free use: it is not confirmed. The app neither counts orders nor charges yet.
- **Platforms:** «Disponible para Android. iPhone próximamente.» The iPhone is never denied and the App Store is never mentioned.
- **One seller.** Always address the seller in singular, informal Peruvian Spanish (tú). Never "equipo", "roles" or "varios vendedores".
- **Forbidden wording:** the word «oficial»; "partner de Meta", "sin riesgo", "100 % seguro", "tu número nunca será bloqueado"; absolutes such as "cualquier mensaje" or "sin copiar un solo dato"; promises about audio, photo captions, sizes or groups.
- **No claims either way** about: linking WhatsApp with a single phone, WhatsApp Business, blue ticks, delivery cost before payment, Android distribution, `noindex` of the app, visual search in production.
- **The seller shares** the checkout link; the customer does not receive it from Yoyos.
- **Labels:** «Imprime los rótulos de tus envíos en lote desde la app», without printer models. The label does not replace the courier's guide.
- No start-up time figures, no invented testimonials or metrics, no customer logos or invented social proof.
- The WhatsApp brand appears as text or a generic chat icon: its logo is not authorized. Shalom, Olva, Yape and Plin logos are authorized by the founder and live in `landing/src/assets/logos/` (Shalom and Plin PNG, Olva and Yape SVG, never recolored), with the trademark notice «WhatsApp, Shalom, Olva, Yape y Plin son marcas de sus respectivos dueños.» (the integrations section adds «Yoyos no está afiliado a ellas.»).

### Visibility rules

| Element | Rule |
| --- | --- |
| FAQ | Every entry except 6 is published, as native `<details>` with the question as H3, and every question is written as a real question (never as an objection statement). The number is a stable identifier for analytics, not the position: the page order is the order of the module. Question 6 («¿Qué pasa con mis datos y los de mis clientes?») is a hidden entry without answer: not rendered and not in the JSON-LD. Reason: `/privacidad` now covers the app, but writing and publishing this answer has not been done. |
| Testimonials (`#testimonios`) | Not rendered while there are no real testimonials with permission. Each testimonial has quote, name, business, category, city and photo, without metrics. |
| «Ingresar» (header and footer) | Rendered only when `PUBLIC_APP_LOGIN_URL` is set. |
| Demo form | Rendered only when `PUBLIC_DEMO_FORM_ACTION` is set, together with the separator «o agenda una demo» and every «Agenda una demo» button (hero and pricing). Without it the final CTA keeps only WhatsApp and the call. |
| Contact email, TikTok, Instagram | Each is rendered only when its variable is set. Without an email, the form notice says only «escribiéndonos por WhatsApp»; `/privacidad` and `/terminos` always show their own privacy email. |
| Privacy policy, Terms of use | Always linked in the footer legal line. |
| Libro de Reclamaciones | Absent from the footer until its page exists; it is added as content, not as a variable. |
| Footer legal line | «© 2026 Yoyos. Hecho en Perú.», without company name, RUC or opening hours. |
| Section pill labels | Only sections reached from the navigation carry one, reusing the literal navigation label; the hero carries its eyebrow. Reason: the content defines no other labels and no copy is invented. |

### Content pages

Pages written for searches, listed in `content/pages/registry.ts`: the free orders spreadsheet (`/plantilla-control-de-pedidos`), the Shalom and Olva shipping guide (`/enviar-por-shalom-y-olva`) and the electronic boleta guide (`/boleta-electronica-celular`).

- `/sistema-de-pedidos-por-whatsapp` uses the same registry and layout with its own closing call to action and no review date. Its two captures are real app screens from a local test store with invented customers.
- A page with `status: "draft"` is rendered only by `astro dev`, with a visible notice and `noindex`: the build does not emit it, link it or list it. Publishing it is changing that word. The boleta guide was published after an accountant's review (founder, 2026-12-29); no page says an accountant reviewed it or names anyone.
- The blog lives at `/blog`, with its posts listed in `content/blog/registry.ts` and one body per post in `content/blog/`. A post names the content pages it links to, and each of those links back. Posts use the content-page layout and carry `BlogPosting` with Yoyos as author and publisher.
- Published pages are linked from the footer of every page and from each other, and are listed in the sitemap and `/llms.txt`.
- Each has visible breadcrumbs with `BreadcrumbList`, guides add `Article`, and none carries ratings or reviews. Each ends in the WhatsApp call to action.
- Every external fact comes from the authority or the courier itself, is linked on the page and carries the day it was checked. A figure that source does not publish is left out.
- The spreadsheet is generated: after changing `content/orders-template.ts` or the generator, run `node assets-src/build-orders-template.mjs` and commit the `.xlsx`. It downloads without a form.

### Page structure

The home is, in order: `#inicio` (hero, the only H1), `#problema`, `#incluye` (the five pillars as H3 cards with one line each), `#catalogo` (presented as part of Pedidos), `#testimonios` (hidden), `#precio` (one receipt, no monthly/annual switch), `#preguntas` and `#demo` (final CTA with the form as H3). The navigation anchors are `#catalogo`, `#precio` and `#preguntas`.

The hero has one primary call to action, «Escríbenos por WhatsApp»; the call link (and «Agenda una demo» when the form is enabled) are quiet text links. Its scene is a phone drawn in HTML and CSS with the app's colors, showing illustrative figures of a week (sold, paid, to deliver), with the packed-box photo behind it and the five pillars on a paper slip below. The phone screen is an illustration, not a capture of the app. `/privacidad` has its own H1 and its fifteen numbered sections as H2; `/terminos` has its own H1 and eleven numbered sections as H2. Every page has exactly one H1 and no skipped heading level.

## Privacy policy

`/privacidad` holds the privacy policy (Ley N.º 29733 and its Reglamento, D. S. N.º 016-2024-JUS) for the demo form, the instant forms of TikTok ads, the numbers left by TikTok direct message, the sales conversations on TikTok and WhatsApp, and the Yoyos app, Android and web. It is the policy Google Play asks for ([Google Play](google-play.md)), and the app links it. It uses the landing layout, is in the sitemap and the footer, and the form's consent checkbox links to it in a new tab.

- The party responsible is a natural person without RUC. Name, address and privacy email live in `landing/src/content/legal-owner.ts`, shared with `/terminos`; they do not depend on `PUBLIC_CONTACT_EMAIL`. The WhatsApp number shown is `PUBLIC_PHONE_DISPLAY`.
- The policy does not state a registration of the personal data bank with the ANPD; add its name and code only once it exists.
- Sections 11 to 13 describe the app: what it processes and for how long, who receives it, and how an account or a business is deleted, with a link to `/eliminar-cuenta`. They state only what the code does and what has been confirmed: a change to a data flow, a retention time or a provider of the app updates them, and the Data safety answers of [Google Play](google-play.md) with them.
- The processors and countries in section 6 describe the deployment (Twenty on a Hetzner server in the United States, Cloudflare; the app on a Contabo server in the United States); update them when it changes.
- Any change to the policy text changes `consent_text_version` of the demo form.
- Choosing an analytics tool that uses cookies requires a consent notice and an update of section 10 («Cookies y analítica») of the policy.

## Account deletion page

`/eliminar-cuenta` says how to ask Yoyos to delete an account or a business: it is the address given to Play Console ([Google Play](google-play.md)), so it does not change, and the app and `/privacidad` link it. It only informs, with the contacts of the privacy policy: no form and no sign-in. What it states must match [Account deletion](access.md#account-deletion).

## Terms of use

`/terminos` holds the terms of use of the service (Peruvian law), written as a draft pending the founder's review. It uses the same layout and reader style as `/privacidad`, is in the sitemap and is linked in the footer next to the privacy policy. The TikTok for Developers app requires a public Terms of Service URL.

- Content: who we are and acceptance, description of the service, account and user responsibility, price and payments, acceptable use, content and data, limitation of liability, suspension and termination, changes, governing law and contact. The service description and price only repeat what the home already claims (gratis hasta 50 pedidos al mes, then «S/ 50 al mes + IGV» monthly, no commission per order); no free trial and no unpublished feature is mentioned.
- Name, address and email come from `legal-owner.ts`. «Última actualización» carries the date the current text was published; the WhatsApp number shown is `PUBLIC_PHONE_DISPLAY`.
- It links `/privacidad` for the web, the TikTok forms, the sales conversations and the app.

## Configuration

Every contact value, URL and switch comes from `PUBLIC_*` variables, parsed once with Zod at build time into one site configuration; pages never read the environment directly. An invalid or missing required value fails the build with `INVALID_SITE_CONFIG` naming every offending variable. Reason: a static site has no runtime to report a misconfiguration, so the build is the only boundary. The variables are resolved at build time, so changing one requires a rebuild. `landing/.env.example` documents each with an example value. Public values that are not secrets can be committed in `landing/.env.production`; the build variables of the host win over it. No phone number or site domain is written in source code, except the privacy email of the legal pages (`legal-owner.ts`).

| Variable | Required | When empty | Rule and use |
| --- | --- | --- | --- |
| `PUBLIC_SITE_URL` | Yes | — | Absolute `https` origin with no path, query or fragment; a trailing slash is removed. `http://localhost` is accepted only in `astro dev`. Canonical, hreflang, Open Graph, JSON-LD, sitemap and robots. |
| `PUBLIC_INDEXING` | No | `false` | Only `true` or `false`. Reason for the default: an unconfigured build is never indexable. Production at `yoyos.lat` builds with `true` (founder decision, 2026-10-22). |
| `PUBLIC_WHATSAPP_NUMBER` | Yes | — | Digits only, country code without `+` (8–15 digits), for the `wa.me` link. |
| `PUBLIC_WHATSAPP_DEMO_TEXT` | No | `wa.me` link without text | Prefilled chat text, URL-encoded. |
| `PUBLIC_PHONE_NUMBER` | No | `+` and the WhatsApp number | International format (`internationalPhonePattern` of `shared/phone.ts`) for the `tel:` link and the JSON-LD `telephone`. |
| `PUBLIC_PHONE_DISPLAY` | No | The call number as is | Number shown on the page, in `/privacidad`, in `/terminos` and in the «Llámanos» aria-label. |
| `PUBLIC_APP_LOGIN_URL` | No | «Ingresar» hidden | App login link. |
| `PUBLIC_DEMO_FORM_ACTION` | No | Form hidden (see visibility rules) | URL that receives the demo form `POST`. |
| `PUBLIC_CONTACT_EMAIL` | No | Hidden | Footer, form notice and JSON-LD `email`. |
| `PUBLIC_TIKTOK_URL`, `PUBLIC_INSTAGRAM_URL` | No | Hidden | `https` URLs for the footer and JSON-LD `sameAs`. |
| `PUBLIC_ANALYTICS_ENABLED` | No | `false` | `true` loads the analytics listener. |

Astro's `astro:env` schema is not used. Reason: it validates fields one by one, not the cross-field defaults (call number from WhatsApp) nor the hidden-when-empty variants, so it would be a second validator at the same boundary.

## SEO

- Every page has `lang="es-PE"`, its own title and description, a self-referencing canonical without query parameters (`{SITE}/` for the home, `{SITE}/privacidad` or `{SITE}/terminos` without slash for subpages), hreflang `es-PE` and `x-default` to the same URL, Open Graph (`website`, `es_PE`, site name «Yoyos») and Twitter `summary_large_image` tags, both `theme-color` metas from the token background colors, favicon, apple-touch-icon and manifest.
- **Indexing:** with `PUBLIC_INDEXING=true` pages carry `index, follow` and `robots.txt` allows all and names `{SITE}/sitemap-index.xml`; with `false` every page carries `noindex, nofollow` and `robots.txt` is `Disallow: /` with no sitemap line. The 404 is always `noindex, nofollow`.
- **Sitemap:** `/sitemap-index.xml` lists `/`, `/privacidad`, `/terminos`, `/eliminar-cuenta` the published content pages, the blog and its posts, never the 404 or a draft, and is generated in both indexing modes.
- **Open Graph image:** `public/og/yoyos-1200x630.png` (1200×630, under 300 KB) with the approved message, the five pillars, the logo and the packed box on kraft. Its source is the page `assets-src/og-image.html`, captured with headless Chromium (the command is at the top of the file) and shrunk by `assets-src/render-assets.mjs`, which also renders the 192/512 icons and the JSON-LD logo.
- **`/llms.txt`:** plain text at the root in the llmstxt.org layout: the approved message as the summary, who Yoyos is for, the five pillars, the price, the contact (WhatsApp without prefilled text, phone, and email and social profiles only when configured) and the site links. It is generated from the content modules and the site configuration, in both indexing modes.
- **JSON-LD of the home:** one `@graph` with `Organization` (sales `ContactPoint` with the call number, `areaServed` PE, language es), `WebSite`, `SoftwareApplication` and `FAQPage`. Rules:
  - `FAQPage` is built from the same module as the visible FAQ, so its texts equal the page by construction; it holds only the published questions.
  - There are two offers: 0 PEN described as «Gratis hasta 50 pedidos al mes», and 50.00 PEN as a monthly `UnitPriceSpecification` with `valueAddedTaxIncluded: false` for the use above 50. No `aggregateRating` or `review`. The description names the five pillars and `featureList` lists them from `pillars.ts`; orders are still described as coming from photos.
  - `operatingSystem` is `"Android"`; it becomes `"Android, iOS"` when the iPhone app is published.
  - `email` is added to `Organization` only when the contact email is set; `sameAs` only with the configured social URLs.
  - It is serialized with `<` escaped so the JSON cannot close its script element. It has no Zod schema: nothing in Yoyos parses it.
- Future SEO content (use-case pages or a blog) goes in the landing, not under the app's domain.

## Demo form contract

The «Agenda una demo» form and the endpoint that creates the lead in the CRM (Todoist 6hphgH8GpgFhjvgV) meet on this HTML form contract. The landing renders it; the endpoint validates it with its own schema and only adds behavior. Field names and option values are defined once in `landing/src/content/demo-form-values.ts` and `demo-form.ts`; no schema goes to `shared/contracts` because the landing exchanges no JSON.

| Aspect | Contract |
| --- | --- |
| Request | `POST {PUBLIC_DEMO_FORM_ACTION}`, `application/x-www-form-urlencoded`, UTF-8. Native navigation, no `fetch`, no CORS. Reason: it works without JavaScript. |
| `nombre` | Required, trimmed, 1–100 characters; a name made only of spaces is invalid. |
| `telefono` | Required. 9 national digits starting with 9, with an optional single space between the 3-3-3 groups (`9XX XXX XXX`). The visible prefix «+51» is not part of the value. With JavaScript the spaces are removed before sending; without it the value is sent as typed. The endpoint removes spaces, validates `^9\d{8}$` and stores `+51` followed by the digits. |
| `rubro` | Required: `ropa`, `zapatillas`, `joyeria_accesorios`, `mascotas`, `cosmeticos` or `otro`. |
| `contacto_preferido` | Required: `whatsapp` (checked by default) or `llamada`. |
| `consentimiento` | Required checkbox, unchecked by default, value `acepto`; absent means no consent. |
| `consent_text_version` | Hidden, `privacidad-v4-2026-12`; changes when the privacy text changes. |
| `website` | Honeypot, kept off-screen (not `display: none`), must be empty. If filled, the endpoint creates no lead and still answers success. |
| Consent time | Recorded by the endpoint at reception with the server clock; the form sends no timestamp. |
| Success | `303 See Other` to `{landing URL}/?demo=ok#demo-ok-whatsapp` or `#demo-ok-llamada`, matching `contacto_preferido`. |
| Failure (validation or technical) | `303 See Other` to `{landing URL}/?demo=error#demo-error`. |
| Return URL | Configuration of the endpoint. The form sends no return URL, so the endpoint cannot be used as an open redirect. |

The page shows the outcome without JavaScript: each fragment targets a message block that CSS `:target` reveals, and on success `:has()` hides the form. Reason: the confirmation must work with native POST and no script. If the endpoint does not answer with these redirects, the form shows no confirmation.

In the browser:

- Without JavaScript, the browser's own HTML validation blocks an invalid submit.
- With JavaScript, an enhancement module disables native validation, shows each field's literal error under it (`aria-describedby`, `aria-invalid`), focuses the first invalid field, changes the button to «Enviando…» on a valid submit and ignores repeated submits. The button stays enabled. Returning from the back/forward cache restores the button label. The module carries no copy and no personal data and stays within 2 KB, counting the chunks it imports.

## Analytics

Every CTA renders inert `data-event` and `data-location` attributes. With `PUBLIC_ANALYTICS_ENABLED=true` one listener builds typed events and forwards them to `window.yoyosAnalytics.track(name, props)` if an adapter is installed; otherwise nothing is sent. No tool is installed. Choosing one requires the founder's OK; it must be lightweight and cookieless, and nothing that costs money is activated without approval.

| Event | Trigger | Props | Locations |
| --- | --- | --- | --- |
| `whatsapp_click` | Any «Escríbenos por WhatsApp» link (opens in a new tab) | `location` | `header`, `hero`, `precio`, `cta_final`, `footer`, `404`, `guia` |
| `call_click` | «Llámanos» `tel:` links | `location` | `header`, `hero`, `cta_final`, `footer` |
| `demo_form_open` | «Agenda una demo» links to `#demo` | `location` | `hero`, `precio` |
| `demo_form_submit` | Valid submit | `rubro`, `contacto_preferido` | `cta_final` |
| `demo_form_error` | Client validation failure (`reason: validation`) or page loaded on `#demo-error` (`reason: server`) | `reason` | `cta_final` |
| `faq_open` | A FAQ `<details>` opens (once per open) | `q` (question number) | `faq` |

Events have fixed names and props. No event or log carries the name, phone, free text, the form payload, the IP or any identifier.

## Architecture decisions

| Decision | Reason |
| --- | --- |
| `landing/` at the repository root, beside `apps/` and `shared/`, not `apps/landing` | Founder's decision: the landing is a separate module of the monorepo. |
| Independent package with its own `package.json`, lockfile and single-package `pnpm-workspace.yaml` | Same pattern as `apps/core` and `apps/mobile`; there is no root workspace, and the landing builds and deploys alone. |
| Astro, `output: 'static'`, `trailingSlash: 'never'`, `build.format: 'file'`, inlined stylesheets | Fast, indexable static pages; `file` format gives `/privacidad` without slash, matching the canonical. |
| No React or other UI framework, no islands | The pages have no interactive state that needs one. |
| Zero client JavaScript by default; only two optional modules: the demo form enhancement (when the form is enabled) and the analytics listener (when analytics is enabled) | Performance budget and a page that works without scripts. The mobile menu and the FAQ use native `<details>`; the form outcome uses `:target`. |
| Shared code through the `@shared` alias (`shared/result.ts`, `shared/phone.ts`), also `@docs` for the tokens | Reuse without installing `shared`: both files import nothing. |
| One token adapter (`landing/src/styles/design-theme.ts`) builds CSS custom properties from `docs/design-tokens.json`; light theme only: the landing has no dark mode (founder decision, 2026-10-21) | Single source of brand values; token values are never copied into CSS. |
| Landing-only tokens (display and headline typography roles, spacing 64/96, pill radius, 1200 max width) added to the shared token file | Same token file and documentation rule as the apps; no existing key changed. |
| Inter Variable from the lockfile-pinned `@fontsource-variable/inter`, latin `wght` file only, `font-display: swap`, preloaded, with a metric-adjusted local fallback | Same package as core; Astro's fonts API downloads from a remote CDN instead. The fallback avoids layout shift on swap. |
| Lucide icons through `@lucide/astro`, rendered to inline SVG at build | Icon set of `DESIGN.md`, with no JavaScript. |
| Yoyos logos, favicon and apple-touch-icon copied from `apps/core` into the landing | The landing builds and deploys alone and does not reach into another app's tree. |
| Screenshots typed as provisional or real (`ScreenshotSlot`); the 12 current ones are real | A placeholder can never ship as if it were real. |
| Partner logos rendered through `astro:assets` at the control height | Images are hashed and sized without upscaling their intrinsic resolution. |
| `public/_headers` sets `Cache-Control: public, max-age=31536000, immutable` for `/_astro/*` | Hashed assets are cacheable forever; applying the file is the host's job. |
| `public/_headers` sends `Strict-Transport-Security: max-age=86400` for the landing, without `includeSubDomains` or preload | A short value can be undone in a day; it is raised once HTTPS has been stable. |
| `landing` in `.dockerignore`; no compose changes | The core image build context is not affected. |
| ESLint 10 flat config with `eslint-plugin-astro` and its strict jsx-a11y rules | `eslint-plugin-astro@3` requires ESLint 10; core stays on its own version. |
| Typecheck with `astro check` (TypeScript 6, as core) | It checks `.astro` and `.ts` with one config; `tsc` cannot read `.astro` imports, and `@astrojs/check` does not accept TypeScript 7. |

## Quality targets

- **Performance:** Lighthouse mobile at least 95 in Performance, Accessibility, Best Practices and SEO. Core Web Vitals: LCP ≤ 2.5 s on Slow 4G (internal goal 2.0 s), CLS ≤ 0.1, INP ≤ 200 ms, TTFB ≤ 0.8 s. Budget: total JavaScript ≤ 50 KB, home HTML with critical CSS and JS ≤ 100 KB gzip, first view ≤ 500 KB.
- **Images:** real images go through `astro:assets` `<Picture>` in AVIF and WebP with `widths`/`sizes` and explicit `width`/`height`, lazy below the fold. The hero image (LCP) is eager, `fetchpriority="high"`, preloaded from its `imagesrcset`, without video or carousel. No render-blocking third-party scripts.
- **Accessibility:** WCAG AA contrast, visible focus, full keyboard navigation, a skip link «Ir al contenido» first in every page, literal alt texts from the content (feature captures have no alt in the content and are decorative), aria-labels on «Llámanos» and the menu («Abrir menú» / «Cerrar menú»).
- **Responsive:** mobile first, reviewed at 360, 768 and 1280 px in the light theme. Pages reflow without horizontal page scroll at 360 px with the browser default font size at 200%: headings, paragraphs, list items, summaries and pill labels wrap long words (`overflow-wrap: anywhere`) instead of widening grid tracks. How to measure it is in the README.
- **Style:** visual reference for style only (clean SaaS look, adapted to Yoyos tokens): [Eario.ai SaaS landing](https://dribbble.com/shots/26360891-SaaS-Website-Landing-Page). Content and sections are always those of the content modules.

## Verification

Automated, in the `landing` CI job (install, lint, typecheck, unit tests, build, build-output tests):

- **Unit tests** (Vitest, colocated) cover the configuration parser, contact links, SEO helpers, the JSON-LD graph against the approved fixture, the manifest, the analytics event mapping and the token adapter.
- **Build-output tests** build two variants with explicit variables (`minimal`: required variables only, indexing off; `full`: indexing, analytics, login, form action, email and social set) and assert on `dist`: indexing modes and robots, sitemap, headings, canonical and hreflang, JSON-LD presence, referenced assets, alt and image dimensions, JavaScript and critical-byte budgets, visibility rules, the demo form contract and outcome blocks, the privacy and terms pages and the responsible person's data, and the footer legal links.
- **Source scans** forbid the sales phone number and the site domain in source, color/radius/size literals in CSS outside the token adapter, and guard the text-zoom wrapping rule.

Manual, with results in the pull request: Lighthouse mobile on the production build; Rich Results Test and validator.schema.org on the home JSON-LD; 360/768/1280 px in the light theme and the 200% text check; keyboard-only navigation; axe on `/`, `/privacidad`, `/terminos` and the 404; the demo form without and with JavaScript against a stub endpoint answering the redirects above; the WhatsApp link preview of the Open Graph image once there is a public URL.

## Known limits

- Astro also emits JavaScript chunks for components that a variant does not render (for example the form enhancement when the form is disabled). The build removes every `.js` file, and its `.map`, that no page loads through `<script src>` or an import of a loaded script, and logs the removed names as one `pruned_unreferenced_scripts` JSON line. The minimal variant therefore ships no JavaScript file, and the budget and zero-JavaScript tests run over what `dist` holds.
- The real 404 status depends on the host; Astro emits `404.html`.

## Provisional content

The app screenshots (hero, the five steps, the six feature cards) are final: 12 PNG composed at the slot ratios (hero 4:5, steps 4:3, cards 16:10), 2160 px wide (hero 1728), in `landing/src/assets/screenshots/`, wired as `kind: "image"` slots in the content modules. Replacing one means replacing the file at the same ratio. These elements are placeholders, marked as such, until the founder or Marketing supplies the real ones:

- The Open Graph image awaits Marketing's approval or replacement.
- The figures and orders on the hero phone are illustrative; a real capture of the app can replace the drawn screen.
- The text of `/terminos` and the contact email. TikTok is set in the committed `landing/.env.production`; there is no Instagram account.
