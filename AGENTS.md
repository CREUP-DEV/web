# CREUP Web — Agent Instructions

## Project Overview

Repository contains the public website for **CREUP** (Coordinadora de Representantes de Estudiantes de Universidades Públicas).

Goals:

- Fast, accessible, SEO-friendly public site.
- Compact admin area to manage public content shown on the site.
- Spanish-first localization strategy, scalable to additional languages without rewrites.

Current admin scope: access control, home carousel, "Qué es CREUP" hero, equality documents, newsletter campaigns and subscribers, press articles, optional per-type default press cover images (when an article has no hero image), tags, media outlets, featured links, financial reports.

---

## Tech Stack

- **Framework:** Nuxt 4 + Nitro server routes
- **UI:** Nuxt UI v4 + Tailwind CSS
- **i18n:** `@nuxtjs/i18n` (JSON message files) + `@nuxtjs/seo`
- **Accessibility:** `@nuxt/a11y`
- **Security headers:** `nuxt-security` (CSP with nonce, HSTS, XFO, referrer policy, permissions policy; rate limiter disabled for `/_ipx/**`)
- **Database:** PostgreSQL + Drizzle ORM
- **Cache / Rate limiting:** Redis
- **Auth (admin):** `better-auth` (Google OAuth), backed by Drizzle
- **Icons:** `@iconify-json/circle-flags` and `@iconify-json/tabler`
- **Concurrency:** `p-limit` (newsletter batch sends)

---

## Repository Structure

```
app/
  components/       Vue components (admin/, home/, press/, members/, team/, events/)
  composables/      Shared Vue composables
  pages/            Route pages (admin/, conocenos/, prensa/, transparencia/, etc.)
  layouts/          default.vue + admin.vue
  middleware/       admin-auth.global.ts
server/
  api/              Nitro route handlers (admin/** protected, public routes)
  middleware/       admin-auth.ts (admin API guard), admin-csrf-cookie.ts, locale.ts, ipx-rate-limit.ts,
                    legacy-redirects.ts
  plugins/          background-jobs.ts, admin-asset-publication.ts, startup-config-validation.ts
  routes/           Non-API server routes (health.ts, health/, asset proxy routes)
  services/         pressArticleService.ts, newsletterCampaignDelivery*.ts (complex mutations)
  utils/            All server helpers — see Key Helpers section below
  db/               schema/ (table modules), index.ts (Drizzle client)
shared/
  utils/            locale.ts, date.ts, config.ts, apiError.ts, adminSchemas.ts
  constants/        assetPaths.ts, pressTypes.ts
i18n/locales/       es.json, en.json, ca.json, eu.json, gl.json, val.json
drizzle/            Migrations and seed scripts
```

---

## Language & Content Rules

### Code vs UI Text

- **All code and code comments MUST be written in English**.
- **Admin UI is localized** in every site locale (`es` default), like the public site. New admin pages, layouts,
  components, and admin-facing API error messages MUST be locale-aware — no new hardcoded Spanish.
  (Migration in progress: some admin pages still hold Spanish literals pending the page-by-page
  rollout; convert them as you touch them.)

### Admin i18n (URL-prefix mechanism)

- Admin uses the **same `prefix_except_default` URL mechanism as the public site**: `/admin/...`
  for `es`, `/en/admin/...`, `/ca/admin/...` and so on for the others. Locale persists via the URL — no cookie. Do **not** add
  `defineI18nRoute(false)` to admin pages.
- The switcher lives in «Preferencias» (`app/components/admin/shell/AdminShellPreferences.vue`, opened
  from the account menu in the sidebar footer) and uses `useSwitchLocalePath()` + `navigateTo`
  (mirrors the public header). It offers every locale in `LOCALE_DEFINITIONS`, like the public site.
  Admin nav links and breadcrumbs go through `useLocalePath()` so they keep the active prefix.
- `app/middleware/admin-auth.global.ts` strips the locale prefix before its `/admin` guard so both
  `/admin/...` and `/en/admin/...` are protected; the login redirect goes through `localePath`.
  Both prefixes are excluded from indexing (`routeRules` + robots disallow).
- UI strings live under the `admin.*` i18n namespace (`admin.common.*` for shared actions,
  `admin.<page>.*` per page). The `x-request-locale` header is attached to `/api/admin/*` requests
  by `app/plugins/admin-fetch.client.ts` so the server resolves locale-aware error messages.

### Public Site i18n

- All public user-facing text MUST go through Nuxt i18n or locale-aware content selection.
- Supported locales: **`es`** (default, fallback) plus **`en`**, **`ca`**, **`eu`**, **`gl`**, **`val`** (Valencian; `code: 'val'`, hreflang `ca-ES-valencia`). Single-sourced in `LOCALE_DEFINITIONS` (`shared/constants/locales.ts`); adding one follows from that entry — never hard-code the locale list.
- **Do not hard-code binary `es/en` branching** in business logic.
- Resolve locales through shared helpers — see Locale Helpers section.
- When locale-specific resource is missing, fall back to Spanish.

### Emails

- Transactional and admin emails (contact, subscription confirmation, admin notices) remain
  **Spanish-only by design**. Do not introduce locale branching for their copy.
- **Newsletter campaigns are the exception**: they render in the subscriber's locale, falling back
  to Spanish per field. Their fixed copy lives in `server/utils/locale/newsletterEmailMessages.ts`,
  following the `apiErrorMessages.ts` pattern — server-side copy does not belong in
  `i18n/locales/*.json`.

### Database-localized Content

- Localized DB content uses translation tables (`*Translations` with `locale` column).
- Translation for default locale (`es`) is required; public reads fall back to Spanish when the requested locale is missing.
- Use shared locale helpers — never scatter raw `'es'` string checks.

---

## Key Helpers — Use These, Do Not Reinvent

### Locale Resolution (`shared/utils/locale.ts`)

```typescript
// Resolve a raw locale string (e.g. 'en-GB', 'es', 'fr') to a supported code:
resolveLocaleCode(input, locales, fallback)

// Strip region subtag (e.g. 'en-GB' → 'en'):
getBaseLanguage(value)

// Pick the right translation entry from an array:
pickLocalizedEntry(entries, locale, locales, fallbackCode)

// Pick a value from a locale-keyed object:
pickLocalizedValue(values, locale, fallbackLocale, defaultCode)

// Build hreflang alternates for a path:
buildLocalizedAlternates(path, locales, defaultLocale)
```

### Request Locale (`server/utils/locale/requestLocale.ts`)

```typescript
// Get locale from the current request context (set by server/middleware/locale.ts):
const { locale, fallbackLocale } = getRequestLocaleContext(event)
```

### Public API Error Messages (`server/utils/locale/apiErrorMessages.ts`)

All locale-aware public error messages live here. Never inline Spanish/English strings in public route handlers — add a key and use:

```typescript
// Returns the right-locale message for the request:
getPublicApiErrorMessage(event, 'articleNotFound')
```

### Admin API Error Messages (`server/utils/locale/adminApiErrorMessages.ts`)

Admin server error messages are locale-aware (mirrors the public helper). Add a key and use:

```typescript
// Returns the right-locale admin message for the request:
getAdminApiErrorMessage(event, 'duplicateRecord')
```

`throwAdminMutationError(scope, error, event)` already resolves its messages through this helper —
pass `event` so the 409/500 envelopes localize. CRUD configs, handlers, `adminReorder`, the upload
handlers (`assertUploadedFileSize`/`assertUploadRequestSize` messages) and the asset/image pipelines
all resolve their copy through this map; thread `event` to any new throw site. Admin emails,
background-job/delivery error reasons, and deep raster-metadata edge messages stay Spanish-only.

### Client-side API Error Messages (`shared/utils/apiError.ts`)

```typescript
// Extracts server's actual error message from a $fetch error, with fallback:
getApiErrorMessage(error, 'Fallback message')
```

Use this in all admin form catch blocks instead of hardcoded strings.

### Rate Limiting (`server/utils/public/rateLimit.ts`)

Redis-backed, per-IP rate limiter. Use for all public mutation endpoints:

```typescript
await enforceRateLimit(event, {
  namespace: 'my-endpoint', // unique string per endpoint
  maxRequests: 5,
  windowMs: 60 * 60 * 1000, // 1 hour
  errorMessage: 'Demasiados intentos.',
})
```

Redis is required. Limits survive restarts and apply across all Nitro instances via `NUXT_REDIS_URL`.

### Validation (`server/utils/validation/`)

**All untrusted input MUST be validated with Zod.** Use existing helpers (the admin body/input family
takes `event` first so the rejection message is locale-aware):

```typescript
validateBody(event, schema, await readBody(event))
validateQuery(event, schema)
validateRouteParams(event, schema)
validateMultipartFile(event, formData)
```

Reuse existing schemas. Add new schemas to the appropriate file under `server/utils/validation/`. **All admin zod schemas have a single definition in `shared/utils/adminSchemas.ts`** — import them directly from there (server handlers get the `validate*` helpers separately from the `server/utils/validation` barrel). Do not redefine an admin schema elsewhere.

**Validation messages are i18n keys (message-as-key).** Zod `message`s in `adminSchemas.ts` (and the
press client validator) are `admin.validation.*` keys, not literals — e.g.
`z.string().min(1, 'admin.validation.nameRequired')`. The client (`useFormValidation`) translates each
`issue.message` via `te(msg) ? t(msg) : msg` (known keys translate; stray literals pass through, never
hitting the vue-i18n compiler). The server `validateAdmin*` family (admin endpoints are
authenticated) appends the failing field path(s) + message to the locale-aware
`getAdminApiErrorMessage(event, 'invalidInput')` and attaches a structured `{ data: { issues } }`,
so client/server schema drift surfaces the offending field instead of a flat message. The
`validatePublic*` family stays generic — never leak schema internals to anonymous callers. So: add a
new `admin.validation.<key>` to `es.json` **and every other locale file** (`en`, `ca`, `eu`, `gl`, `val` — `pnpm i18n:check` enforces parity), then reference it from the schema.

Admin forms import these same zod schemas client-side and validate against them via `useFormValidation` (zod is shipped in the admin bundle, which is acceptable for the non-public panel). The one exception is the press article form: the server press schema validates rich text through a server-only sanitization helper, so it can't be single-sourced — its client validator lives co-located at `app/components/admin/pressArticleFormSchema.ts` (UX only; the server remains authoritative).

### Admin Image Upload (`server/utils/admin/adminImageUpload.ts`)

```typescript
// Process and store an image (raster → WebP, SVG sanitized):
await saveAdminImage({ data, filename, uploadDir, publicPath, maxFileSizeBytes, slug, temporary })
// temporary=true → stores in .data/admin-assets/tmp/, returns a temp storagePath
// temporary=false → writes directly to uploadDir

// After DB record is saved, finalize (move temp → public or inactive):
finalizeAdminImage({ storagePath, uploadDir, publicPath, slug, publish, replaceStoragePath })
```

### Admin Document Upload (`server/utils/admin/adminDocumentUpload.ts`)

```typescript
// Validate and store a PDF:
await saveAdminDocument({
  data,
  filename,
  uploadDir,
  publicPath,
  allowedExtensions,
  maxFileSizeBytes,
})
// Always returns a temp storagePath

finalizeAdminDocument({ storagePath, uploadDir, publicPath, slug, publish, replaceStoragePath })
```

### Admin Asset Lifecycle (temp → finalize)

This is the standard pattern for ALL admin file uploads. Never write files directly to `public/`:

1. Upload endpoint calls `saveAdminImage` or `saveAdminDocument` with `temporary: true` → returns a `storagePath` under `/api/admin/assets/tmp/`.
2. On create/update mutation, call `finalizeAdminImage` / `finalizeAdminDocument` inside the DB transaction. Pass `publish: data.active` so inactive records move to `/api/admin/assets/inactive/` instead of `public/`.
3. On publish/unpublish toggle, the asset publication plugin (`server/plugins/admin-asset-publication.ts`) handles moving assets between inactive and public directories.
4. On failure, call `cleanupAdminAssetFinalizationsSafely(cleanupTargets, ...)` to roll back: a temp upload goes back to its temp path (the form still holds it, so a resubmit works), a copy is deleted.
5. Track finalization with `trackAdminAssetFinalization(cleanupTargets, ...)`.
6. After commit, remove the record's previous file when it changed (`cleanupUnusedAdminAssetSafely`, which skips anything still referenced).

Finalize runs before the commit, so it never deletes or overwrites a file a row may still point at: a temp upload is moved, an already-stored file (rename on a slug change, publish toggle) is **copied**, and a taken name is skipped for the next `-N` suffix, claimed atomically (hard link or `COPYFILE_EXCL`). Removing the old file is always the caller's post-commit step 6.

See `server/services/pressArticleService.ts` for a full working example.

### Asset-backed CRUD Factory (`server/utils/admin/defineAssetBackedTranslatableCrud.ts`)

For simple image/document-backed resources with optional translations, do NOT hand-write the create/update choreography. Call the factory instead — it owns the full sequence (validate → finalize asset + track → transaction: delete translations, optimistic-locked update, re-insert translations, refetch → conditional unused-asset cleanup → cache invalidation → catch: rollback finalizations + `throwAdminMutationError`).

```typescript
// server/utils/admin/crud/<resource>.ts
export const <resource>Crud = defineAssetBackedTranslatableCrud({
  schema: { create, update },          // shared Zod schemas
  validate,                            // optional post-schema assertion (e.g. required ES title)
  asset: {
    uploadDir, publicPath, fallbackBaseName,
    finalize: finalizeAdminDocument,   // optional; defaults to finalizeAdminImage
    getSource: (v) => v.image,         // incoming temp storagePath, or null
    deriveSlug, getPublish,            // optional
  },
  main: { table, idColumn, updatedAtColumn, buildValues, loadExisting, refetch },
  translations: { table, fkColumn, buildRows },  // omit for single-language resources
  invalidate, messages, scope,
})
// route files are one-liners:
// index.post.ts → export default <resource>Crud.createHandler
// [id].put.ts   → export default <resource>Crud.updateHandler
```

Config modules live in `server/utils/admin/crud/` (outside `server/api/` so Nitro does not route them). Used by carousel, links, equality, financial-reports, media. Returns `{ data }` envelopes. Document-backed resources pass `finalize: finalizeAdminDocument`; response shaping (e.g. date normalization) goes in `refetch`.

For collection reorder endpoints, use `reorderCollection(event, { table, idColumn, orderColumn, invalidate, scope })` from `server/utils/admin/adminReorder.ts` — it owns the validate → row-lock → `assertCompleteReorderSet` → bulk update → invalidate sequence inside a wrapped try/catch, so reorder failures return a normalized `{ message }` error instead of a raw 500. Each `reorder.post.ts` is a one-line call.

### Runtime-served Admin Assets

When adding a new admin-managed upload location under `public/`, verify how that public path is served in production. Files uploaded after Docker build are not automatically part of Nitro's generated `.output/public`.

For any new public asset base path used by admin uploads:

1. Add it to the appropriate shared asset path constants if it may be consumed by IPX or public URLs.
2. Add a matching `server/routes/**/[...path].ts` handler using the shared public asset helpers, unless an existing route already covers that base path.
3. Add or verify route rules needed for public asset delivery, such as disabling rate limiting for image proxy paths.
4. Add the matching bind mount anywhere production or local deployment persists uploads (`docker-compose*.yml`, deployment docs, and related env examples when applicable). The container path must match the finalized public path under `/app/.output/public/...`; `deploy.sh` creates the host directories from `docker compose config`, so it needs no list of its own.
5. Add the base to `ADMIN_UPLOAD_PUBLIC_PATH_BASES` (`shared/constants/assetPaths.ts`). The `nitro:build:public-assets` hook in `nuxt.config.ts` strips those folders from the build output: the image is built from the working tree, whose gitignored local copies would otherwise land in Nitro's static manifest with their build-time size, and a file the admin later replaces under the same name would be served with that stale `Content-Length` and arrive truncated.
6. Confirm the upload preview URL and the saved public URL both work after the record is persisted and after the app container is recreated.

The press dossier is no longer an uploaded PDF but a page built from live content (`PRESS_KIT_PATH`, `/prensa/dossier`). The photo behind the cover of its downloadable PDF is the `press` / `press_kit_cover` site default image (admin "Imágenes por defecto", stored with the press default covers); the browser asks `GET /api/press-kit-cover` (`{ data: { image } }`, a versioned URL or `null`) for it only when someone downloads the PDF. Its old URL, `/prensa/dossier-prensa.pdf`, answers with a 301 to it (`server/routes/prensa/dossier-prensa.pdf.ts`); the same build hook deletes any local file at that path, which would otherwise be served as a static asset ahead of the redirect. So does the folder the uploads were stored in, `/prensa/documentos/dossier/`: the generic press documents handler (`server/routes/prensa/documentos/[...path].ts`) redirects any request whose decoded, normalized path falls in it, because the header linked those files directly, they carry personal phone numbers and they stay on the volume until deleted. Don't move that check into a separate `dossier/` route: an encoded slash or a `./` segment would reach the generic handler and serve the file.

### Rich Text Sanitization (`server/utils/press/pressTranslation.ts`)

Admin-authored rich text stored in the DB **must be sanitized before storage AND before public rendering**. Use the server-side sanitizer:

```typescript
sanitizeRichTextHtml(value) // returns cleaned HTML or null
hasMeaningfulRichTextHtml(value) // returns boolean
```

Allowed tags: `a, blockquote, br, em, h2, h3, li, ol, p, strong, ul`.
Allowed protocols in links: `http:`, `https:`, `mailto:`, `tel:`.
External links (`target="_blank"`) automatically get `rel="noopener noreferrer"`.

**Never use `v-html` with unsanitized content.** The `PressRichText` component handles safe rendering.

### SVG Sanitization (`server/utils/admin/adminImageUpload.ts`)

SVGs uploaded by admins go through a two-stage sanitizer:

1. DOMPurify with `USE_PROFILES: { svg: true }` + blocklist (`script`, `foreignobject`, `iframe`, etc.)
2. Custom attribute scanner blocking external references in `href`, `src`, `style`, `fill`, `filter`.

Max file size (5 MB) is enforced before sanitization runs.

### External API Cache (`server/utils/cache/externalApiCache.ts`)

Redis-backed stale-while-revalidate cache for external API calls. Avoids hammering external dependencies:

```typescript
await withExternalApiSWRCache(
  'cache-key',
  () => fetchSomething(),
  getExternalApiCacheOptions(event)
)
```

Cache is shared through Redis and coordinates refreshes with Redis locks so stale values can be served while one request refreshes upstream data. When the refresh fails, the last valid value is served for up to 24 h past `staleSeconds`, and upstream is not asked again for 30 s: a fetcher must throw on failure, never return an empty value that would be cached over it. Admin syncs and "refresh from source" actions pass `getLiveExternalApiCacheOptions(event)`, so an outage is reported instead of hidden.

Call the Intranet through `fetchIntranetJson(endpoint)` (`server/utils/external/intranetFetch.ts`), which sets the deadline a bare `$fetch` lacks.

### Public Content Caching & Invalidation

Public CMS content (press, home, tags, equality, financial reports, about, activity) is cached at three layers. When adding a public read or an admin mutation, wire **all** of them or content goes stale.

1. **Server route cache.** Public GET handlers use `defineCachedEventHandler(handler, publicRouteCacheOptions(PUBLIC_CMS_CACHE_SCOPES.<scope>, { queryKeys, keyParts }))` (`server/utils/cache/publicRouteCache.ts`). The scope becomes the Nitro cache `name`, so entries live under `nitro:handlers:<scope>:`; the varying part of the key (locale, route params, query) is hashed. Never hand-build a `getKey` string: Nitro strips every non-word character from custom keys (`escapeKey`), which is how invalidation silently stopped matching anything. The `cache` storage base is mounted to Redis by `server/plugins/runtime-cache-storage.ts`, so entries and purges are shared across all Nitro instances — never leave the route cache on the in-memory default.
2. **Server invalidation.** Every admin create/update/delete/reorder that changes public output MUST call the matching `invalidate*` from `server/utils/admin/adminCacheInvalidation.ts` (e.g. `invalidatePressRelatedCaches`, `invalidateHomeDataCache`). The asset-backed CRUD + reorder factories already do this via their `invalidate` config; bespoke handlers must call it explicitly. A new CMS scope goes into `PUBLIC_CMS_CACHE_SCOPES` and into every invalidator whose data it embeds. Invalidators never throw (the save already committed) and purge twice, a few seconds apart, to drop entries a request in flight wrote back. Content shown by pages under `swr` route rules (HTML cached as `nitro:routes`, payload as `nuxt:payload`) also purges those bases; it is purged on startup too, since cached HTML points at the previous build's assets. Date-gated press content goes live through the `public-content.day-rollover` job at 00:00:30 Europe/Madrid.
3. **Client cache.** Public reads pass `getCachedData: publicCmsCachedData` (`app/utils/publicCmsCachedData.ts`) and a stable, locale-aware key whose prefix is in `PUBLIC_CMS_ASYNC_DATA_KEY_PREFIXES` (`shared/constants/publicAsyncDataKeys.ts`). Navigation reuses a read for up to 60s; explicit refreshes, watch triggers and failed fetches always go to the network (a miss drops the cached value, so a 404 never revives it). On the admin success path, call a `usePublicCmsCacheRefresh()` function (`refreshAllClientAsyncData`, or the scoped `refreshHomeData` / `refreshAboutPage`): it expires every cached read in this tab and, over a BroadcastChannel (`app/plugins/public-cms-cache-sync.client.ts`), in the site's other open tabs, which refetch what is on screen. `experimental.payloadExtraction` stays off: with no prerendering it only made the client fetch `swr` pages' payload as `_payload.json` with `force-cache`, under a URL that only changes per deploy. Adding a new public read without `getCachedData: publicCmsCachedData` reintroduces the stale-after-edit bug.

### Public Detail Slugs, Previews and Duplicates (press articles, activity entries)

- Slugs follow the Spanish title and month on every save (`server/utils/core/slug.ts`), so an old URL must keep working: the slug a save replaces goes into `press_article_slug_history` / `activity_entry_slug_history` (`recordPressSlugChange` / `recordActivitySlugChange`, same transaction). Slug generation treats another entity's former slugs as taken; history rows go with their entity when it is deleted.
- The public detail endpoints resolve a former slug to the current entity, and the pages redirect (301) to the canonical path, also when a press URL names the wrong type section: `usePublicDetailCanonical`. Detail payloads are built in `server/utils/press/pressArticleDetail.ts` / `server/utils/activity/activityEntryDetail.ts`, shared with the admin previews so the two cannot drift.
- Admin previews (`ADMIN_ROUTES.pressPreview` / `activityPreview` + `/<id>`, endpoints `GET /api/admin/{press,activity}/:id/preview`) render an item as the public page would whatever its status; admin "view on web" links point there while the item is not public (`shared/utils/publicVisibility.ts`).
- Creating an item whose title and month match an existing one answers 409 with `data.code === 'possibleDuplicate'` (`shared/utils/possibleDuplicate.ts`); the create page confirms and resends with `confirmDuplicate: true`.
- Newsletter click redirects resolve the item's current URL at click time instead of the path frozen in the snapshot.

### Newsletter Subscriber Privacy (`server/utils/newsletter/newsletterErasure.ts`)

- Unsubscribing through the email link erases the address, IP and browser: the row keeps `erased:<id>` as its email (campaign totals and repeated one-click requests need the row) and every subscription event keeps a keyed hash of the address. Deleting a subscriber hashes the events and removes the row. Any new way of unsubscribing or deleting goes through these functions, inside its transaction.
- An administrator's "deactivate" and the bounce rule keep the address, so they can be undone.
- `age_confirmed` is only true when the person was asked. No form asks today: never set it to true.

### Newsletter Campaign Delivery (`server/services/newsletterCampaignDelivery*.ts`)

The only delivery pipeline; the PDF-edition one was removed. Lease/batch/heartbeat shape, plus the
rules `newsletter_campaigns` enforces with CHECK constraints:

- `sent_at` means **finished with nothing pending**. The lease only claims campaigns with
  `sent_at IS NULL`, so a run that ends with failed or still-queued deliveries finishes in `failed`,
  never `sent` — that is what keeps "resend to the failures" possible.
- The status and the worker token are bound by biconditionals
  (`(status='sent') = (sent_at is not null)`, `(worker_token is not null) = (status in ('queued','sending'))`),
  so **both move in the same UPDATE**. Claiming the lease and setting the status afterwards violates
  the constraint mid-transaction.
- Transitions: `draft → queued` (send: validate, freeze snapshot and claim, all in one transaction),
  `queued → sending`, `sending → sent | failed`, `queued|sending → paused` (cancel),
  `paused|failed → queued` (resume). `sent` is terminal. The release is always conditioned on the
  token so a late finish cannot overwrite a cancellation.
- Send commits to PostgreSQL first and enqueues to BullMQ after. An enqueue failure is logged and
  left alone: the campaign stays `queued` with its token, and the periodic
  `newsletter.campaign-recovery` job (`processPendingNewsletterCampaignDeliveries`) runs it in-process.
- A failed delivery only counts towards unsubscribing its recipient when the server refused the
  mailbox for good (`isPermanentRecipientRejection`, checked by `pnpm check:smtp-rejections`);
  `last_error` then starts with `recipient-rejected: `. SMTP outages, login, sender and content
  failures never do.
- One render per locale, cached for the whole run (never per batch), with `{{UNSUBSCRIBE_URL}}`
  substituted per recipient in HTML **and** plain text. Rendering lives in
  `server/utils/email/newsletterCampaignRender.ts` and is shared by the mailer, the preview endpoint
  and the test send, so a preview cannot drift from what is delivered.
- Image paths frozen into `newsletter_campaign_items.snapshot` are protected twice:
  `adminAssetReferences` blocks their deletion (`snapshot -> 'assetPaths' ? $1`), and
  `adminAssetPublication` computes the whole protected set before reconciling anything and treats
  those paths as published whatever the owning entity's `active` says.

Campaign sending and maintenance scheduling run through BullMQ via
`server/plugins/background-jobs.ts`, which initializes schedulers with retry (`max 5` attempts,
exponential backoff from `1s` up to `30s`) and re-triggers initialization on worker `ready` events
when startup timing races occur.

### Optimistic Locking (Admin Mutations)

Edits send the `updatedAt` the client last read; the server answers `409` with the resource's locale-aware optimistic-lock message if the row changed since. Use the helpers in `server/utils/admin/optimisticLock.ts`:

- `assertOptimisticLock(clientUpdatedAt, row.updatedAt, message)` for an early check.
- The write itself must be conditional, or two concurrent saves both pass that check: `.where(and(eq(table.id, id), buildExpectedVersionCondition(table.updatedAt, clientUpdatedAt, loaded.updatedAt)))`, then `409` when no row matched. Without a client version it guards on the version the server just read. Never compare with `eq(table.updatedAt, date)`: the column keeps microseconds and a JS `Date` only milliseconds, so it never matches.
- Deletes accept an optional `?updatedAt=` (`optimisticDeleteQuerySchema`) and go through `deleteWithOptimisticLock`, which answers 404 (gone) or 409 (changed).
- Reorders bump `updatedAt` on every row: `reorderCollection` returns the new values and the client applies them with `applyAdminReorder` (`app/utils/adminReorder.ts`), or the next edit of those rows fails as a conflict.

---

## Frontend Composables — Use These, Do Not Reinvent

### Admin Collection State (`app/composables/useAdminCollectionState.ts`)

Manages create/edit modal state, delete confirmation, and drag-to-reorder for any list-based admin resource:

```typescript
const {
  openCreate,
  openEdit,
  closeModal,
  confirmDelete,
  closeDeleteModal,
  editingItem,
  showModal,
  showDeleteModal,
  itemToDelete,
  localItems,
  hasOrderChanges,
  isSavingOrder,
  listRef,
  cancelOrderChanges,
  persistOrder,
} = useAdminCollectionState({ items, persistOrder, prepareCreate, prepareEdit })
```

Use this for any admin page with a list + create/edit modal pattern.

### Admin Newsletter Campaigns (`app/composables/admin/useAdminNewsletterCampaigns.ts`)

Types and shared presentation for the campaign admin: the `AdminCampaign*` interfaces, the API base
paths (`CAMPAIGNS_API_BASE`, `CAMPAIGN_CONTENT_API`), `campaignEditorPath`, the
`useAdminCampaignPresentation()` label/colour/icon helpers, and `extractUnavailableCampaignItems`
for the 409 body returned when a send is blocked by unpublished content.

`useAdminCampaignEditor.ts` holds the editor state for a single campaign: per-locale translations,
item ordering and overrides, and the save/send flows.

### Admin File Upload (`app/composables/useAdminFileUpload.ts`)

Handles file picker, upload POST, preview, and error toasts:

```typescript
const { inputRef, preview, isUploading, triggerFileDialog, handleFileSelect } = useAdminFileUpload({
  endpoint: '/api/admin/press/upload',
  successMessage: 'Imagen subida correctamente',
  errorMessage: 'No se pudo subir la imagen',
  onUploaded: (storagePath) => {
    form.image = storagePath
  },
  getFallbackPreview: () => form.image || null,
})
```

### Zod Form Validation (`app/composables/admin/useFormValidation.ts`)

Client-side Zod validation with per-field error display:

```typescript
const { validate, getFieldError, formErrors, clearErrors } = useFormValidation()

// In submit handler:
if (!validate(mySchema, payload)) return
```

`getFieldError(path)` feeds a specific field's `:error`. `formErrors` is the flat, de-duplicated
list of every active message — render it through `<AdminFormErrorSummary :errors="formErrors" />`
so a validation failure on a path no field surfaces (e.g. `_form`, a bare `translations` root, or a
field only shown for another form variant) can never dead-end the submit button silently. Add the
summary to every admin form.

Use this pattern for admin forms and internal tooling flows — pass the shared zod schema from `shared/utils/adminSchemas.ts` directly (its `safeParse` plugs into `validate`). `validate` translates each issue message through `te()?t():literal`, so schema messages must be `admin.validation.*` i18n keys (see Validation). For **public** pages under strict CSP, keep Zod at the server boundary and use CSP-safe manual client checks for UX feedback instead of importing Zod into the public bundle.

Admin toasts: use `useAdminToast()` (not `useToast()`) — its `add()` auto-assigns a colored icon from the toast `color`. Wrap admin navigation targets in `useLocalePath()` so links keep the active `/en` prefix.

### Locale Composables (`app/composables/useLocales.ts`)

```typescript
const {
  availableLocales,
  localeConfigs,
  defaultLocale,
  fallbackLocale,
  isDefaultLocale,
  getLocaleConfig,
  getLocaleFlag,
  getLanguageTag,
  getLocaleName,
  getTranslation,
  getTranslationValue,
  getDefaultTranslation,
  getDefaultTranslationValue,
  createEmptyTranslations,
  mapTranslationsToForm,
  filterNonEmptyTranslations,
} = useLocales()
```

Use `createEmptyTranslations` to initialize form translation arrays. Use `filterNonEmptyTranslations(array, 'title')` before submitting — strips empty optional-locale entries.

### Paginated Content Transition (`app/composables/usePaginatedTransition.ts`)

Handles the loading/refreshing state split for paginated lists so skeleton only shows on initial load and existing content dims in-place on page change:

```typescript
const { resultsRef, isLoading, isRefreshing } = usePaginatedTransition(pending, items, error)
```

- `isLoading` — `true` only when `pending && items.length === 0 && !error` (first load, nothing to show yet)
- `isRefreshing` — `true` when `pending && items.length > 0` (page change, old items still visible)
- `resultsRef` — attach to the wrapper `div` to get smooth height animation when new page data arrives

Template pattern:

```html
<div ref="resultsRef" aria-live="polite" :aria-busy="pending || undefined">
  <div v-if="isLoading" aria-hidden="true"><!-- skeletons --></div>
  <div v-else-if="error"><!-- error state --></div>
  <div v-else-if="!items.length"><!-- empty state --></div>
  <TransitionGroup v-else :class="isRefreshing ? 'opacity-60 transition-opacity duration-200' : ''"
    ><!-- items --></TransitionGroup
  >
</div>
```

Use for any public page with a `useFetch` + `UPagination` list. **Do not re-implement inline** — see `PolicyDocumentList.vue` and `informes-economicos.vue` as reference.

---

## Server/API Conventions

### Route Handler Size

`server/api/**` files should primarily:

- Parse params, query, body
- Validate input (always via Zod helpers)
- Enforce auth if needed
- Call a utility or perform a DB query
- Return a small, stable JSON payload

If handler exceeds ~50 lines of logic, extract to `server/utils/` or `server/services/`.

### Response Envelopes

- New JSON endpoints must use `{ data }` for single resources and `{ data, meta }` for lists or paginated results.
- Do not mass-change existing endpoint payloads in isolation — keep churn isolated to tasks that already touch those files.
- **Touch-and-clean rule:** when you modify an admin endpoint that still returns legacy duplicate keys (e.g. `{ data: item, item }` or `{ data: items, items, total, meta }`), remove the redundant top-level keys in the same change and update any frontend consumer in the same commit. This is the only safe migration path.
- Admin pages should read `data.value?.data` and `data.value?.meta`. Do not add new top-level aliases like `item`, `items`, or `total`.

### Admin Auth

- `/api/admin/**` protected globally by `server/middleware/admin-auth.ts` (session, same-origin and
  CSRF). It matches the prefix on the path as h3 routes it (`getRoutedRequestPath` in
  `server/utils/core/requestPath.ts`: percent-decoded, slashes collapsed, lower-cased), never on the
  raw URL, which once let `/api/%61dmin/...` reach the handlers anonymously. Any other middleware
  that gates a path prefix uses the same helper. `pnpm check:admin-auth` asserts the 401 against the
  built server, encoded spellings included.
- `server/middleware/admin-csrf-cookie.ts` issues the admin CSRF cookie on the admin pages' own
  responses: during SSR, `Set-Cookie` from the internal `/api/admin` fetches never reaches the
  browser.
- `requireAuth(event)` returns the verified session inside handlers — do not re-check auth per route.
- Session cached on `event.context.adminSession`.
- Better Auth cookie session cache is intentionally disabled for admin auth. Admin session checks must read from the DB so revoked sessions and allowlist changes take effect immediately.
- **Authorization**: an account is its Google `sub`, never its address. `checkAdminIdentity` (`server/utils/admin/adminAccess.ts`) decides, in this order: the address is in `NUXT_ADMIN_EMAILS` (comma/whitespace separated, the reserve way in, always grants); an active `admin_access` row is bound to the `sub` (`google_sub`), whose shown email then follows the account (an unbound row that already has the new address decides instead: inactive it refuses, active the two merge into it, so an account never keeps a second row that lets it in); an active row has the address and no `google_sub`, and binds to it. A row bound to another account never grants by address. Always pass it `loadAdminIdentity(userId)`, never `session.user.email`; for env-only actions use `requireEnvAdmin` / `isEnvAdminCaller`.
- `google_sub` never leaves the server: select `adminAccessPublicColumns` for responses.
- **«Volver a vincular»** (`POST /api/admin/access/[id]/relink`, `relinkAdminAccess` in `server/utils/auth/accountSessions.ts`) is for an account deleted and created again in Google: it deletes the users of that entry through better-auth's `internalAdapter` (nothing else references `users`, and it clears their Redis sessions) and empties `google_sub`.
- `POST /api/internal/sessions/revoke` (`{ google_sub }` → `{ matched }`) closes every session of an account for the Intranet. It is outside `/api/admin` and guarded by `assertServiceToken` (`SESSION_REVOKE_TOKEN`); NGINX answers 404 to `/api/internal/` from outside. The contract is the same in `asambleas` and `recuento`. Sessions live in Redis only: always close them through `internalAdapter`, never with SQL.
- No email domain allowlist. Do not re-introduce domain-based checks.
- **OAuth-time gate**: better-auth's `user.validateUserInfo` (`validateGoogleIdentity`, `server/utils/auth/googleIdentity.ts`) runs before any user, account or session is written. It refuses accounts without access (`?error=admin_access_required`) and an address another Google account holds here (`?error=identity_conflict`; a `NUXT_ADMIN_EMAILS` one is relinked on the spot instead). `databaseHooks.session.create.before` checks again what was stored. `overrideUserInfoOnSignIn` depends on that guard: never keep the first without the second. Do not add a `callbacks: { signIn }` block; it is a NextAuth pattern silently ignored by better-auth.

### Upload Handlers

Every upload handler must:

1. Require `Content-Length` and reject with `411` if it is missing/invalid; reject with `413` if it exceeds the route cap (before reading body).
2. Call `saveAdminImage` or `saveAdminDocument` — never write files directly.
3. Return the `storagePath` for the frontend to pass back during create/update.

Production deployments should also enforce the outer body-size limit at the reverse proxy (NGINX `client_max_body_size` or equivalent). App-level checks are defense in depth, not the primary protection.

See `server/api/admin/press/upload.post.ts` for reference.

### Error Handling

- Use `createError({ statusCode, message })` — never throw plain errors in handlers.
- Public endpoint errors: use `getPublicApiErrorMessage(event, key)`.
- Public unexpected errors: use `throwSafePublicError(event, scope, error)` from `server/utils/publicErrors.ts` to log internals and return a safe localized `500`.
- Admin endpoint errors: Spanish strings are acceptable. Complex admin resources may use `throwAdminMutationError`.
- 409 Conflict for optimistic locking violations.
- 413 for oversized uploads.
- 429 for rate limit violations (thrown automatically by `enforceRateLimit`).

### Health Check

`GET /health` — checks DB connectivity, Redis (`PING`), external API reachability, and SMTP (`verify`), returns `{ status: 'ok' | 'degraded' | 'error', timestamp, checks }` with 200/503. DB failure sets overall `error`; Redis/External API/SMTP failures set `degraded` when DB is healthy. The probes run in parallel, each with its own timeout.

`GET /health/ready` — the image's `HEALTHCHECK`, which `deploy.sh` waits for: 200 only when both the database and Redis answer, 503 otherwise. `GET /health/live` — 200 while the process answers, no dependencies checked.

All three reject requests that carry an `X-Forwarded-For` header (404) so only direct health checks reach them. Shared probes live in `server/utils/core/healthProbes.ts`.

---

## Database & Drizzle

### Schema Conventions

- All tables use CUID2 as primary key (`text('id').primaryKey().$defaultFn(cuid)`).
- Instant timestamps (`createdAt`, `updatedAt`, expirations, delivery timestamps, etc.) use `timestamp(..., { withTimezone: true, mode: 'date' })`.
- `updatedAt` uses `.$onUpdate(() => sql\`now()\`)` so writes stay in the DB timezone instead of mixing app-side clocks.
- Use `date(...)` only for true date-only values.
- Locale columns always have a CHECK constraint against `SUPPORTED_LOCALE_CODES`.
- Localized content uses a separate translation table, never JSON columns.
- Unique constraint on `(locale, parentId)` in all translation tables.

### Translation Table Pattern

```typescript
// Parent table
export const widgets = pgTable('widgets', { id, ..., updatedAt })

// Translation table
export const widgetTranslations = pgTable('widget_translations', {
  id,
  locale,
  name,
  createdAt,
  updatedAt,
  widgetId,
}, (t) => [
  unique().on(t.locale, t.widgetId),
  check('widget_translations_locale_check', buildSupportedLocaleCheck(t.locale)),
  index('idx_widget_translations_widget_id').on(t.widgetId),
])
```

### JSONB Shape Validation

- `organization_members.socials` is stored as JSONB and does not have a DB-level shape CHECK.
- Shape is validated at the app boundary via Zod schemas before write operations.
- Treat this as an accepted tradeoff for JSONB flexibility unless explicit DB constraints are required.

### Migration Workflow

1. Edit the relevant table module under `server/db/schema/`.
2. `pnpm db:generate` — creates migration file under `drizzle/`.
3. `pnpm db:migrate` — applies migrations via the project runner, which loads `.env`, logs progress, acquires the advisory lock, and creates required PostgreSQL extensions (currently `pg_trgm`) before running Drizzle migrations.
4. `pnpm db:seed` — if seed data needs updating. In development it runs without confirmation; in production it requires `--confirm` and `ALLOW_PRODUCTION_SEED=true`. **Destructive** (wipes and recreates content tables).
5. `pnpm db:seed:content` — idempotent backfill of the seed-originated content translations (tags, carousel, featured links, equality documents) onto existing rows via `onConflictDoNothing`. Non-destructive; this is the tool for adding a new locale's content translations to a live DB, and it runs automatically on deploy after migrations (`ops/seed-content.mjs`). Source of truth: `drizzle/seed/data/seedContentTranslations.ts`.

Never edit existing migration files.

### i18n Key Parity

Run `pnpm i18n:check` to verify that every non-base locale file (`en`, `ca`, `eu`, `gl`, `val`) has identical leaf keys and placeholders to the base `es.json`. The locale list derives from `LOCALE_DEFINITIONS`, so new locales are checked automatically. This script fails with a non-zero exit code if keys diverge; it runs in CI to catch parity regressions early.

---

## SEO & i18n Conventions

### hreflang on Detail Pages

The default layout injects hreflang alternates for all configured locales via `useLocaleHead`. But if a detail page's content only exists in one locale, the other-locale URL would return fallback content with a valid hreflang pointing to it — which confuses search engines.

Pattern for locale-dependent detail pages:

1. Include `translatedLocales: string[]` in the API response (list of locales that have real translations).
2. Compute `hasNativeTranslation` by checking if current locale's base code is in `translatedLocales`.
3. If false: inject `<meta name="robots" content="noindex,follow">` and override layout hreflang with only the locales that have real content.

See `app/pages/prensa/comunicados/[slug].vue` for full reference implementation.

**Ownership:** split the `useLocaleHead({ seo: true })` output between the two files so nothing is emitted twice:

- `app/app.vue` owns `htmlAttrs` and the locale **meta** (`og:locale`, `og:locale:alternate` — already in correct OG format from `useLocaleHead`; do not add them manually). It drops `canonical` and `alternate` **links** from its spread.
- `app/layouts/default.vue` owns the i18n canonical + `rel="alternate"` hreflang **links** only (returns just `link`, never `...resolvedHead`), so the detail-page alternate override (`seo-alternate-links-override`) wins and ES-only pages don't leak a `hreflang="en"` entry.

### Public Page SEO

- `useSeoMeta` for title, description, og:image.
- `useI18n().t(...)` for all static copy.
- Canonical URLs handled automatically by `@nuxtjs/seo`.

### Student Rights Guide (`/politica/tus-derechos`)

A static page (no admin, no DB) that explains the Estatuto del Estudiantado Universitario (Real Decreto 855/2026) as cards, one section per theme.

- The structure (sections, untranslated anchors, icons, and the keys of the rights in each) is `STUDENT_RIGHTS_SECTIONS` in `shared/constants/studentRightsGuide.ts`, next to the route and the BOE link. The page chrome (title, lead, buttons, notice) is under `studentRights.*` in the locale files; the 96 rights themselves are **not** i18n messages but plain data, one file per language in `app/content/studentRights/<locale>.json` (`<section>.title` and `<section>.rights.<rightKey>.{title,description,article}`), loaded per locale by `loadStudentRightsText` (`app/utils/studentRightsText.ts`).
- Why not the locale files: the i18n compiler turns every message into code for the client and the Nitro build, and the ~1,900 messages of the guide pushed `nuxt build` over the 4 GB heap the Dockerfile allows (and they would load on every page). Don't move the text back into `i18n/locales/*.json`.
- Adding or removing a right means editing the key in `STUDENT_RIGHTS_SECTIONS` and its entry in all six content files. `StudentRightsText` is derived from that constant and each file is checked against it, so `pnpm typecheck` (not `pnpm i18n:check`, which only sees the chrome) fails when a language misses a section or a right. A new locale needs its content file too: the loader map must cover every `SupportedLocaleCode`.
- The home featured link to the guide (`STUDENT_RIGHTS_PATH`) is database content managed from admin → Enlaces. The seed creates it on a fresh database; migration `0020_featured_link_student_rights_guide` repointed the existing 2010 Estatuto link to it (matched by its old `to`, replacing only titles that still equal the seeded ones, so admin edits survive). The home route cache lasts 5 minutes, so the button changes at most that long after a deploy.

### Policy Archive (`/politica/archivo`)

Documents and campaigns kept published once their moment passed. The index (`app/pages/politica/archivo/index.vue`) is static: its cards are `POLICY_ARCHIVE_ENTRIES` in `shared/constants/policyArchive.ts` (route, date, icon, newest first), with their text under `policyArchive.entries.<key>` in the locale files. Archiving a page means moving it under `app/pages/politica/archivo/` with its date in the slug, adding its entry, taking it out of the header menu (which links the archive, last under Política Universitaria) and redirecting its old URL (301, every locale prefix) in `nuxt.config.ts`.

### 2026 General Election Proposals (`/politica/archivo/elecciones-generales-29-noviembre-2026`)

A static page (no admin, no DB) with CREUP's proposals for the 29 November 2026 general election ("La universidad que merecemos"), built on the same pattern as the student rights guide. Archived after the election: it opens with an archive notice, and its campaign URL `/politica/elecciones-generales-2026` (`ELECTION_PROPOSALS_FORMER_PATH`) and former share image redirect to the new ones (`electionProposalsMovedRouteRules`). The document text in `app/content/electionProposals/` is kept as it was presented; only the page chrome speaks of the election in the past.

- The structure (blocks, untranslated anchors, icons, the proposal keys of each block and the header's key figures) is `ELECTION_PROPOSALS_SECTIONS` / `ELECTION_PROPOSALS_HIGHLIGHTS` in `shared/constants/electionProposals.ts`, next to the route. The page chrome is under `electionProposals.*` in the locale files; the document itself (intro, key figures, each block's context paragraphs and proposals, closing) is plain data in `app/content/electionProposals/<locale>.json`, loaded per locale by `loadElectionProposalsText` (`app/utils/electionProposalsText.ts`). Proposals are numbered in display order across the whole document.
- `ElectionProposalsText` is derived from the constants, so `pnpm typecheck` fails when a language misses a block or a proposal. Adding or removing one means editing its key in the constant and its entry in all six content files.
- It is no longer in the header menu; it is reached from the archive. An announcement press article linking to its former URL is admin content, served through the redirect.
- Its share image is a static file, `public/politica/archivo/elecciones-generales-29-noviembre-2026-compartir.jpg` (`ELECTION_PROPOSALS_SHARE_IMAGE_PATH`). A page's own `ogImage` must not live under `/og`: that is the admin upload base for the site default image, stripped from the build.

---

## Web Archives (Wayback Machine)

Crawlers that archive the site store the server-rendered HTML and what it references directly, but not what the app fetches once it boots (`_payload.json`, `/_i18n/` messages, chunks imported on demand, `/api/*`). Booting inside a replay therefore swapped archived pages for the error page with raw i18n keys. The site now stays static inside an archive, so **anything that only exists after JavaScript runs does not exist there**, and crawlers that never open a menu never find the links behind it.

- `app/plugins/web-archive-replay.client.ts` (order `-100`, ahead of every plugin) detects a replay and never resolves, so the app is not mounted. Detection keys on the replay engine's `script[src*="/wombat.js"]` or the Wayback toolbar `#wm-ipp-base`; never on `window`/`location`, which the replay proxies to the original site. Before halting it wires the few things a native element cannot do: the colour mode button (`data-color-mode-toggle`) and the detail popovers (below).
- The `archived:` CSS variant (`app/assets/css/main.css`) keys on the same signals through `:has()`, so it applies from the first paint with no script. Use `archived:block` / `archived:hidden!` to swap a no-JS stand-in in for a control that needs the app.
- Header: `AppHeader.vue` server-renders the menu sections and the locale switch as native `<details>` (sharing `name="archive-navigation"`), shown only `archived:`. A new menu entry belongs in `usePublicHeaderNavigation` `items`, which feeds both menus.
- Detail modals: a card that opens a modal also takes `archivePopoverId`, and the page renders one `LazyArchiveDetailPopover` per entity with `hydrate-never` (`app/pages/conocenos/equipo/index.vue`, `equipo/historico/[slug].vue`, `miembros.vue`; the historic page keys them by assignment, since one person can hold several posts in a mandate). The live site downloads the markup but no script and, as its images are lazy, no hidden image. Emails stay out of these popovers: the live site only reveals them on demand.
- The team page's view tabs (`?view=area`) are swapped for `archived:` links, so each view is its own capture.
- New navigation or content reachable only through a JS-driven dropdown, modal or client-only fetch needs an SSR link or an `archived:` stand-in. Test it by loading the page's HTML with a `<script src=".../wombat.js">` added at the top of `<head>`.
- Captures taken before this existed replay their own archived JavaScript and cannot be fixed from here.

---

## Skeleton Loaders & Error States

Every page/section that loads async data must have:

1. `v-if="pending"` — skeleton block using `USkeleton` components, matching the layout of real content.
2. `v-else-if="error"` — `UAlert` or text error message.
3. `v-else` — actual content.

`PublicAgenda.vue` and `app/pages/conocenos/equipo/index.vue` are reference implementations. Do not show empty states during loading — always use skeletons to prevent layout shift.

---

## Public Page Layout

- Left-aligned body text (intros, section context paragraphs) spans the page's content column. Don't cap it with `max-w-2xl`/`max-w-3xl` inside a wider `max-w-5xl`/`max-w-6xl` article: on wide screens it stops at two thirds of the column, short of the card grids and section rules around it, and leaves an empty band on the right.
- A narrow measure is fine where the block is centred (`mx-auto text-center` page headers) or shares a row with something else (a header lead next to its stats, a closing card's text next to its button).

---

## Admin UI Patterns

### Shell and Page Anatomy

- `app/layouts/admin.vue` is a `UDashboardGroup`: a collapsible, resizable `UDashboardSidebar` (a
  drawer on phones) with the brand, the grouped navigation and the account menu
  (`app/components/admin/shell/*`), and `<main>` holding the page. The window never scrolls; each
  page's panel body does. Folded state and width persist in the functional `admin-dashboard-sidebar-admin` cookie
  (listed on the legal page).
- **Every admin page renders exactly one `<AdminPage>`** (`app/components/admin/AdminPage.vue`) as
  its root, directly or through the one form/detail component it renders: `title` (the navbar's
  `<h1>` and the document title), `description` (one muted line), `#actions` (one or two main
  actions in the navbar, labels `sr-only` below `sm`; several «create» variants go in one «Nuevo»
  dropdown, rare actions in a «Más» menu), `#toolbar` / `#toolbar-right` (search, filters, result
  count) and the body. Never hand-write a page `<h1>`, header row or sticky save bar.
- Breadcrumbs are automatic (`adminBreadcrumbAncestors` in `app/utils/adminNavigation.ts`, from the
  route and `ADMIN_SECTION_DEFINITIONS`); a page with nothing above it gets no row. Never add a
  «Volver» button that goes up the hierarchy.
- Sections are single-sourced in `ADMIN_SECTION_DEFINITIONS` (`shared/constants/adminSections.ts`):
  group, route, icon, `envOnly` and sub-pages (`children`, the first one being the section's landing
  page). The sidebar, the dashboard's section cards and the breadcrumbs all read it; names and
  descriptions are `admin.nav.<key>.*` i18n keys. Add a section there, never in a component.
- Full-page editors: the form component renders `AdminPage`; its submit button sits in `#actions`
  with `:form="formId"` (`useId()`), beside «Cancelar» and the view/preview link, so it is always in
  view. Asides that follow the scroll use `xl:sticky xl:top-0` (the panel body is the scroller).
  The page wrapper guards unsaved work with `useUnsavedChangesGuard`, keeping its
  `allowNavigationWithoutPrompt` flag in the predicate so a save that redirects does not prompt.
- Errors use `UAlert` with a «Reintentar» entry in `actions`; empty lists use `UEmpty`.
- Use Nuxt UI's semantic colour classes (`bg-default`, `bg-elevated`, `text-muted`,
  `text-inverted`…). `bg-surface`, `bg-background` and `text-*-foreground` are not defined in this
  theme and compile to nothing.

### Form Mutations (Modal-based)

Pattern used across links, media, carousel, tags, etc.:

```
submit → call $fetch → on success: toast.add({ color: 'success' }) + closeModal() + refresh()
                      on error: toast.add({ title: getApiErrorMessage(e, fallback), color: 'error' })
```

Never redirect from a modal form. Use `closeModal()` + `refresh()` instead.

### Protected Records

The built-in `all` meta-tag (`RESERVED_TAG_SLUG` in `shared/constants/tags.ts`) is protected: it cannot be created with that slug, edited, or deleted. The guard is server-side and authoritative — `assertTagMutable` (`server/utils/admin/tagMutations.ts`) reads the stored slug in tags PUT/DELETE before mutating; the admin UI also hides its row actions. Don't remove the guard.

### Form Mutations (Full-page edit)

Pattern used by press article edit:

```
submit → call $fetch → on success: toast.add({ color: 'success' }) + router.push('/admin/...')
                      on 409: toast.add({ color: 'warning', specific conflict message })
                      on other error: toast.add({ title: getApiErrorMessage(e, fallback), color: 'error' })
```

### Passing `updatedAt` for Optimistic Locking

When a full-page edit page supports optimistic locking, always include `updatedAt` from the loaded record in the submit payload:

```typescript
await $fetch(`/api/admin/resource/${id}`, {
  method: 'PUT',
  body: { ...payload, updatedAt: record.value?.updatedAt },
})
```

### Never Use `alert()`

Use `toast.add(...)` from `useToast()` for all user feedback.

---

## Engineering Principles

### Do Not Repeat Logic

Before writing a new utility, check `server/utils/`, `shared/utils/`, and `app/composables/`. There are already helpers for locale resolution, file upload, rich text sanitization, rate limiting, validation, error messages, admin collection state, form validation, and more. For image/document-backed admin resources, use `defineAssetBackedTranslatableCrud` instead of re-implementing the finalize/transaction/cleanup choreography.

### Import Aliases

- Use `@/` for app-layer imports (`app/**` composables, components, types, pages).
- Use `~~/` for root/shared imports (`shared/**`, root-level paths, other cross-layer imports).
- Do not add new `~/` app-layer imports.

### Keep Related Files Updated

When you change code, review the related files that describe, constrain, or expose that behavior and update them in the same task when needed. This includes files such as `AGENTS.md`, `README.md`, i18n messages, migrations, schemas, config comments, and admin/public UI copy.

### Abstract When It Has Real Reuse

Extract to `server/utils/` when a handler exceeds ~50 lines of logic. Extract to a composable when the same stateful pattern appears in 2+ pages. Don't extract one-time code.

### Validation at Boundaries

Validate at the HTTP boundary (request body, query, params, multipart files). Trust internal service calls and DB results after Drizzle + schema constraints. Don't re-validate inside utilities that only receive already-validated data.

### Concurrency in Batches

For processing arrays of async tasks (email sends, file moves): use `Promise.allSettled` + `p-limit` to bound concurrency. Sequential `for...await` loops are acceptable only when each iteration depends on the previous result.

### Avoid Security Regressions

- All admin-authored HTML rendered publicly must go through `sanitizeRichTextHtml`.
- All uploaded SVGs must go through the SVG sanitizer in `saveAdminImage`.
- All public mutation endpoints need `enforceRateLimit`.
- Never expose raw stack traces or DB errors in public API responses.
- HTTP security headers (CSP with nonce, HSTS, XFO, referrer policy) are handled by `nuxt-security` in `nuxt.config.ts`. Do not add a separate CSP plugin or duplicate these headers in NGINX — the app already sends them.
- `/_ipx/**` has `security.rateLimiter: false` in routeRules — do not remove this or IPX image routes will hit the global rate limit under normal page load.

---

## Deployment

- The image build runs **locally or in CI**, never on the VPS. CI (`ci.yml`, job `image`) builds and pushes the image of the last commit of each push to main; `deploy.sh` by default waits for that image (`--build` builds and pushes it locally instead), then over SSH pulls + migrates + recreates only the app service. `rollback.sh` swaps the container image back (never DB migrations). `DEPLOYMENT.md` is the full guide.
- **Image variable: `WEB_IMAGE`, never a bare `IMAGE`.** Every compose file uses `${WEB_IMAGE:-ghcr.io/creup-dev/web:latest}` and the deploy scripts `export WEB_IMAGE`, so it can't collide with another project's image variable in a shared `.env`. Any new compose file or deploy entry point must use `${WEB_IMAGE:-…}`.
- When this repo's compose is `include:`d in a shared root compose, `deploy.sh` must scope every `docker compose` call to `COMPOSE_APP_SERVICE`; never a bare project-wide `docker compose up -d`.

---

## Commit Guidelines

Follow Conventional Commits:

```
feat: add scheduled publication for news
fix: correct timezone handling in calendar fetch
refactor: extract localized content helpers
perf: reduce admin dashboard SSR requests
```

---

## Pull Request Checklist

- Public UI text uses i18n or locale-aware fallback logic.
- Admin UI text is Spanish.
- Spanish remains default and fallback locale.
- Default-locale DB translations remain required.
- Rich text rendered publicly is sanitized.
- Admin auth still relies on global middleware path.
- No domain-based access checks introduced.
- Translations added/updated when public copy changed.
- Skeleton loaders and error states present for async sections.
- New dropdowns, modals or client-only content stay reachable in web archives (SSR link or `archived:` stand-in).
- Accessibility verified (semantic HTML, keyboard nav, `alt` text).
- Lint passes (`pnpm lint:fix`) and the code is formatted (`pnpm format`; oxfmt).
- i18n key parity verified (`pnpm i18n:check`).
- Tests pass (`pnpm test`; Vitest, no Nuxt runtime, type-checked with the server code). `tests/**/*.db.test.ts` run only with `TEST_DATABASE_URL` (an empty throwaway PostgreSQL database with "test" in its name) and `TEST_REDIS_URL` (a throwaway Redis, it gets flushed); run them when touching sign-in, sessions or admin access.
- If DB schema changed: migration generated and applied.
