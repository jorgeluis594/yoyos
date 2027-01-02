# Images

Core has one shared image API so that any feature (products, chat messages) can attach images without integrating a storage provider itself. Clients upload the file to core, receive `{ id, url }`, and then send only the `imageId` when creating or editing the entity. Core can also fetch an image from a public link ([Link imports](#link-imports)); the [AI assistants](assistants.md) use it to bring in product photos.

Code: `apps/core/src/shared/images/` (application, R2 adapter, record repository, routes; link imports in `application/link-images.ts`, `infrastructure/public-link-download.ts` and `infrastructure/public-address.ts`). Response contract: `shared/contracts/images.ts`. Schema: `Image` in `apps/core/prisma/schema.prisma`.

## Decisions

| Decision | Reason |
| --- | --- |
| Core stores a SHA-256 of the bytes of every new image; earlier images have none and are never equal to another | It tells that a photo received by [two ways](whatsapp.md#same-message-by-two-ways) is the same file. Rejected: Meta's own hash, whose encoding is not documented; hashing only chat photos, a second path to store images. |
| A photo of a chat whose order Yoyos takes is read with OCR in a separate process on Yoyos's servers, without AI ([order taking](automatic-replies.md#capture)) | Most are payment captures, and OCR costs nothing per photo |
| Entities store the internal `imageId`, never a provider URL | Image delivery can change without updating every entity. Clients must not treat the URL as permanent. |
| Cloudflare R2 behind a provider-agnostic `ImageStorage` port | Only the adapter knows the R2 S3 API; use cases receive storage and the record repository as explicit dependencies. |
| The module lives in `apps/core/src/shared/`, not the root `shared/` | It is core code used by several core features; the root `shared/` is for code shared between applications. |
| Delivery URLs are public (bucket custom domain) | Clients, including the anonymous public catalog, display the URL directly. Whoever has a URL can download the object, so this module must not store private documents without a new access contract. |
| Uploads go through core, not directly to the provider | No temporary authorization or upload confirmation flow is needed. |
| Original bytes are stored and nothing is generated; screens show product photos resized by Cloudflare at delivery ([Product photo sizes](#product-photo-sizes)) | A phone should not download an original of several MB to draw a thumbnail, and resizing at delivery needs no new data, process or library. |
| Feature rules (who may change a product photo, how many images) stay in each feature | The storage port receives no entity type or id. |
| An image imported from a link records that link in `Image.sourceUrl`; an uploaded image has none | A feature can tell that a link already refers to one of its images and repeat an edit without duplicating photos. A link refers to an image only while the image belongs to the entity that asks; the column has no index |
| Link imports never download from a private or internal address and cannot be switched off by configuration | A link chosen by someone else must not make Yoyos read its own network |
| The QR reader (`infrastructure/qr-code-reader.ts`) lives in this module; what a decoded QR means stays in each feature | It is generic, products (ruling out photos of something else) and payment settings (wallet QR) both use it, and placing it in products would create a dependency cycle between features. |

## Product photo sizes

Core answers product photos as addresses that ask Cloudflare for the photo at one of two sizes. The size limits the width: a tall photo keeps its proportion, nothing is cropped or enlarged, and the format (AVIF, WebP or JPEG) is chosen by Cloudflare for each client.

| Size | Address | Used by |
| --- | --- | --- |
| Small, up to 400 px wide | `<origin>/cdn-cgi/image/width=400,fit=scale-down,format=auto,onerror=redirect/<key>` | Product list and detail, catalog cards and preview, cart, checkout, order lines, app picker, in-store sale and the product screens of the app |
| Large, up to 1200 px wide | The same with `width=1200` | The large photo of the public product page |
| Original | `<origin>/<key>` | Enlarged photo (lightbox and seller viewer), assistants, `POST /api/images` and `GET /api/images/:id`, logo, hero, payment QR codes and receipts, and every read of the bytes |

The resize segment goes right after the origin, before any path prefix of `R2_PUBLIC_BASE_URL`. `apps/core/src/shared/images/application/photo-address.ts` is the only place that writes it and also turns it back into the original; only the storage adapter decides when the sized address is used.

- **Only production resizes.** When `NODE_ENV` is not `production`, both sizes are the original address, because development and test hosts answer 404 to the resize path. There is no variable for it.
- **Turning it on:** in the Cloudflare dashboard, **Images → Transformations**, enable transformations for the zone of the bucket's custom domain.
- **Limit:** the free plan allows 5,000 unique transformations a month, and each photo and size pair counts once, whatever its format (about 2,500 photos seen in both sizes). Past it, the cached ones keep being served and new ones redirect to the original (`onerror=redirect`); nothing is charged. Use is read under Images → Transformations; core does not see a failure of an address a client loads. See [pricing](https://developers.cloudflare.com/images/pricing/).
- **Keep the option on.** With it turned off, Cloudflare answers 404: the web asks once for the original and keeps working, but the installed app shows no product photos until it is on again.
- **Fallback on the web:** a product photo whose sized address fails is asked once for its original; if that fails too, screens show the product's initial as before.
- A photo just uploaded in a form shows the original until the product is read again.

| Decision | Reason |
| --- | --- |
| Only two sizes, the same everywhere in Yoyos; a new one is not added for one screen | Each photo and size pair counts against the monthly limit |
| Cloudflare resizes on request; Yoyos generates and stores no copies, and originals are never modified | It also covers the photos already uploaded and needs no new data, process or library |
| The server builds the sized address, in the fields responses already have | The installed mobile app gets light photos without a new APK and no shared contract changes (rejected: a new field for the original, which the web derives from the sized address) |
| Only the public product page uses the large size; the seller's product page and the app use the small one | Their biggest photos are small tiles (a 2×2 cell of a narrow grid on web, 144 dp in the app) |
| Assistants receive original addresses, and a sized address they send back is turned into the original | A model reads the photo, and a reduced copy must not be imported as a new photo |
| `POST /api/images` answers the original | It also serves logos, receipts and QR codes, which are not resized |
| Only the two exact resize segments Yoyos writes are turned back into the original | A link from another site that resizes with other options stays as sent, so it keeps matching the saved source link |
| No variable or switch enables resizing; `NODE_ENV` in the adapter is the only condition | Errors and the monthly limit are already covered by the redirect (rejected: a server switch, core probing Cloudflare, a second attempt in the app) |

## Text of a photo

`readImageText` (`infrastructure/image-text-reader.ts`) reads the Spanish text of a photo's bytes inside the server, with a free OCR engine: no AI call and no image leaves the server. Its one use today is the [shipment voucher](message-to-order.md#shipment-voucher), which has no courier reader yet.

| Decision | Reason |
| --- | --- |
| The engine runs in a child process of its own, one photo at a time, with no environment of the parent, closed when idle | Whatever ends it, the worker goes on; it holds no credential and gives its memory back |
| 8 s per photo counting the wait for the turn; a photo that passes it while read ends the process | A bounded reading cannot hold the chat's messages |
| Language files installed with the application | Nothing is downloaded at run time |

## API

| Operation | Input | Output |
| --- | --- | --- |
| `POST /api/images` | Multipart body with one file in the `file` field | `201 { id, url }` |
| `GET /api/images/:id` | Image id | `200 { id, url }` |

Both require a session and an active company. Errors use the shared `{ code, error }` envelope:

| Condition | HTTP | `code` |
| --- | --- | --- |
| Invalid multipart body, file or format | 400 | `INVALID_IMAGE` |
| File, request or resolution over the limits | 413 | `IMAGE_TOO_LARGE` |
| Request is not multipart | 415 | `UNSUPPORTED_MEDIA_TYPE` |
| Image missing or owned by another company | 404 | `NOT_FOUND` |
| Storage provider failure | 502 | `IMAGE_STORAGE_UNAVAILABLE` |
| Persistence failure | 503 | `SERVICE_UNAVAILABLE` |
| Storage configuration or invalid internal response | 500 | `INTERNAL_ERROR` |

## Rules

- The server decides the owner company from the session (for a link import, from the tenant context of the call that asks); an image of another company is reported as missing.
- Accepted files: one complete, static JPEG, PNG or WebP of at most 10 MB, positive dimensions, at most 8,000 px per side and 24 MP. The detected format must match the declared type; empty, truncated, corrupt, animated WebP and APNG files are rejected. The whole image is decoded before anything is stored, because a valid header does not prove a complete image.
- A use case that associates an `imageId` with an entity verifies that the image exists and belongs to the company. Knowing an id grants nothing.
- An upload stores the file first and then the record. If the record fails, the file is deleted as compensation; a failed compensation is logged. The provider and the database share no transaction, so an interrupted upload can leave an orphaned file.
- `413 IMAGE_TOO_LARGE` covers weight, request size and resolution alike. Clients that need to tell weight from dimensions check the byte limit (`imageUploadLimits` in `shared/contracts/images.ts`) before uploading and read any `413` for a file they sent as dimensions; mobile re-encodes photos to fit the byte limit, so its `413` is always dimensions. Reason: the split is a client rule and the contract does not change.
- A product may use up to 12 images as its photos ([Products · Photos](products.md#photos)); a photo may come from an upload or from a link import; the product's reference to an image restricts deleting that image, so a future cleanup cannot delete a photo in use.
- Replacing an image saves the new association first. Removing an association (for example removing a product photo) does not delete the file, and its public URL keeps working for whoever already has it. There is no public delete endpoint and no automatic cleanup of unassociated images; a future cleanup must not expire bucket objects indiscriminately, because associated images live in the same bucket.

## Link imports

`importLinkImage` (application) brings an image into the company's library from a link and returns the same `{ id, url }` as an upload. It is not an HTTP endpoint: a feature calls it through its own composition (today, the assistants' product writes). It downloads the link, validates the bytes with the upload rules and stores the file and the record like an upload, keeping the link in `Image.sourceUrl`.

- **Link:** `https://` only, port 443 only, no user or password, at most 2,048 characters. The link's host is never trusted: the server's `Content-Type` is ignored and the format is detected from the bytes.
- **Public addresses only (SSRF guard):** the host is resolved by the fetcher's own DNS lookup (`dns.resolve4` and `dns.resolve6`, which ignore `/etc/hosts` and stay off the libuv threadpool) and every resolved address must be public: any address in the reserved IPv4 and IPv6 ranges (loopback, private, link-local, carrier-grade NAT, documentation, multicast, unique-local and similar) refuses the link, with IPv4-mapped and NAT64 addresses checked as IPv4. The connection uses the address that was checked, with no second resolution. An IP literal in the link is checked the same way. No global or environment proxy is honored, and no environment variable or configuration flag can turn the check or TLS verification off; only tests inject a resolver and a certificate.
- **Redirects:** followed manually, at most 3, each one parsed and checked again as a new link; a fourth is refused as unreachable.
- **Limits:** at most 10 MB, announced length checked before reading and the body streamed and cut past the limit; the whole call ends at its deadline. The request carries `User-Agent: YoyosImageFetcher/1.0`, no cookies and no credentials. The accepted files are those of [Rules](#rules): JPEG, PNG or WebP, complete and static, within 8,000 px per side and 24 MP; weight and resolution give different refusals.
- **Refusals** (each with its own text for the caller): not `https`, not public, unreachable (no answer, DNS failure, connection reset, too many redirects), not a successful HTTP status, too large, too many pixels, not an image (a page, a login wall, a corrupt or animated file) and timeout. A storage or record failure is not a refusal: it is an unavailable storage, so a slow upload of ours never blames the link.
- **Concurrency:** an import holds a slot from the start of the download until the image is stored or refused, at most 6 per process and 3 per store, so at most 60 MB of downloaded bytes are held at once; decoding takes a second pool of 2 slots per process. A link that gets no slot before its deadline is refused as a timeout. Each upload is bounded to 5 seconds inside the deadline. Initial values, adjustable by environment.
- Each valid link is stored as soon as it is valid, so its bytes are released at once. When the caller then abandons the call (another link or input failed), the stored images stay without an association, exactly like an abandoned form upload, and the same orphan rule of [Rules](#rules) applies.
- The log never carries the link or its host.

## Configuration

Server environment: `R2_ENDPOINT` (`https://<account id>.r2.cloudflarestorage.com`), `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_PUBLIC_BASE_URL` (the bucket's custom domain, optionally with a path prefix). Only `R2_PUBLIC_BASE_URL` is needed to resolve URLs of existing images; uploads need all of them. Both URLs must be HTTPS in production and carry no credentials, query or fragment. Invalid configuration fails the affected operation with a configuration error, distinct from provider unavailability. Credentials never reach a client.

Setting up R2:

1. Create the bucket and S3 credentials with object read and write access limited to that bucket.
2. Connect a custom domain under **R2 → bucket → Settings → Custom Domains**; the domain must belong to a zone in the same Cloudflare account. Wait until it is active before testing a URL.
3. `r2.dev` URLs are for development only; production uses the custom domain.

References: [R2 public buckets and custom domains](https://developers.cloudflare.com/r2/buckets/public-buckets/), [R2 S3 credentials](https://developers.cloudflare.com/r2/api/tokens/).
