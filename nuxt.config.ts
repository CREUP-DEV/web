import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { createResolver } from 'nuxt/kit'
import type { NitroRouteConfig } from 'nitropack/types'
import type { NuxtSecurityRouteRules } from 'nuxt-security'
import { getOptionalConfigUrl } from './shared/utils/config'
import {
  ADMIN_UPLOAD_PUBLIC_PATH_BASES,
  INTERNAL_IMAGE_PROXY_PATH_BASES,
} from './shared/constants/assetPaths'
import { NEWSLETTER_CLICK_BASE_PATH } from './shared/constants/newsletterCampaigns'
import { LEGACY_PRESS_DOSSIER_PDF_PATH } from './shared/constants/pressRoutes'
import {
  ELECTION_PROPOSALS_FORMER_PATH,
  ELECTION_PROPOSALS_FORMER_SHARE_IMAGE_PATH,
  ELECTION_PROPOSALS_PATH,
  ELECTION_PROPOSALS_SHARE_IMAGE_PATH,
} from './shared/constants/electionProposals'
import { POLICY_ARCHIVE_PATH } from './shared/constants/policyArchive'
import { STUDENT_RIGHTS_PATH } from './shared/constants/studentRightsGuide'
import {
  DEFAULT_LOCALE_CODE,
  LOCALE_DEFINITIONS,
  SUPPORTED_LOCALE_CODES,
} from './shared/constants/locales'

const isDev = process.env.NODE_ENV !== 'production'
/** Mixed into every chunk hash (see the `creup:per-build-chunk-names` Vite plugin). */
const buildSalt = Date.now().toString(36)

const siteUrl =
  getOptionalConfigUrl(process.env.NUXT_SITE_URL, 'NUXT_SITE_URL') || 'http://localhost:3000'
const siteHostname = new URL(siteUrl).hostname
const canonicalSiteUrl = siteUrl
const siteImageHostname = siteHostname
const umamiHost = getOptionalConfigUrl(process.env.NUXT_UMAMI_HOST, 'NUXT_UMAMI_HOST')
const umamiOrigin = umamiHost ? new URL(umamiHost).origin : null
const productionPublicSWRPagePaths = [
  '/transparencia/igualdad',
  '/transparencia/informes-economicos',
  '/transparencia/mic',
  '/legal',
  STUDENT_RIGHTS_PATH,
  POLICY_ARCHIVE_PATH,
  ELECTION_PROPOSALS_PATH,
] as const
const productionFastChangingPagePaths = [
  '/conocenos/comites',
  '/conocenos/equipo',
  '/conocenos/equipo/**',
  '/conocenos/eventos',
  '/conocenos/eventos/**',
  '/conocenos/miembros',
  '/conocenos/que-es',
  '/comision-de-asuntos-sectoriales',
  '/politica/informes-ejecutivos',
  '/politica/posicionamientos',
  '/politica/resoluciones',
  '/transparencia/normativa',
] as const

const buildSWRRouteRules = (paths: readonly string[], ttlSeconds: number) =>
  Object.fromEntries(paths.map((path) => [path, { swr: ttlSeconds }]))

const buildNoRateLimitRouteRules = (paths: readonly string[]) =>
  Object.fromEntries(paths.map((path) => [`${path}/**`, { security: { rateLimiter: false } }]))

const ADMIN_UPLOAD_SECURITY_MAX_REQUEST_BYTES = 24 * 1024 * 1024
const adminUploadRoutePaths = [
  '/api/admin/about/upload',
  '/api/admin/equality/upload',
  '/api/admin/financial-reports/upload',
  '/api/admin/home/upload',
  '/api/admin/media/upload',
  '/api/admin/press/upload',
  '/api/admin/activity/upload',
  '/api/admin/area-reports/upload',
] as const
const adminUploadRouteRules = Object.fromEntries(
  adminUploadRoutePaths.map((path) => [
    path,
    {
      security: {
        requestSizeLimiter: {
          maxUploadFileRequestInBytes: ADMIN_UPLOAD_SECURITY_MAX_REQUEST_BYTES,
        },
      },
    },
  ])
)

const productionPublicSWRRouteRules = isDev
  ? {}
  : buildSWRRouteRules(productionPublicSWRPagePaths, 3600)

const productionFastChangingPageRouteRules = isDev
  ? {}
  : buildSWRRouteRules(productionFastChangingPagePaths, 300)

// firu.es may embed only the CAS page and its localized variants; the global CSP
// blocks framing everywhere else (including /admin). nuxt-security merges per-route
// CSP substitutively, so listing only frame-ancestors replaces that single directive
// for these routes while preserving the rest of the global policy. The array is
// replaced (not appended), so 'self' must be repeated here. Spread any existing rule
// for the path first so the unprefixed CAS page keeps its SWR caching.
const CAS_FRAME_ANCESTORS = ["'self'", 'https://firu.es', 'https://www.firu.es']
const casFramePaths = [
  '/comision-de-asuntos-sectoriales',
  ...SUPPORTED_LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE_CODE).map(
    (code) => `/${code}/comision-de-asuntos-sectoriales`
  ),
]
const casFrameRouteRules = Object.fromEntries(
  casFramePaths.map((path) => [
    path,
    {
      ...(productionFastChangingPageRouteRules as Record<string, NitroRouteConfig>)[path],
      security: {
        headers: {
          contentSecurityPolicy: {
            'frame-ancestors': CAS_FRAME_ANCESTORS,
          },
        },
      },
    },
  ])
)

const adminNoIndexHeaders = {
  headers: {
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
  },
}
const localizedAdminRouteRules = Object.fromEntries(
  SUPPORTED_LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE_CODE).map((code) => [
    `/${code}/admin/**`,
    adminNoIndexHeaders,
  ])
)
const adminRobotsDisallow = [
  '/admin/',
  ...SUPPORTED_LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE_CODE).map(
    (code) => `/${code}/admin/`
  ),
]

const NEWSLETTER_CAMPAIGN_ADMIN_PATH = '/admin/newsletter/campanas'
const newsletterCampaignPreviewRouteRules = Object.fromEntries(
  [
    NEWSLETTER_CAMPAIGN_ADMIN_PATH,
    ...SUPPORTED_LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE_CODE).map(
      (code) => `/${code}${NEWSLETTER_CAMPAIGN_ADMIN_PATH}`
    ),
  ].map((path) => [
    `${path}/**`,
    {
      ...adminNoIndexHeaders,
      security: {
        headers: {
          contentSecurityPolicy: {
            'frame-src': ["'self'", 'https://challenges.cloudflare.com'],
          },
        },
      },
    },
  ])
)

// The activity section moved from Transparencia to Prensa. Nitro wildcard redirects preserve the
// tail (slug, monthKey, `#area-<id>` anchor), which the legacy-redirects middleware cannot express
// — its prefix entries collapse everything onto a fixed target. Generated per locale prefix because
// `prefix_except_default` means `/en/transparencia/actividad/...` is a distinct path.
const ACTIVITY_MOVED_PATHS = [
  // `isIndexRoute` marks a path Nuxt serves from an `index.vue`, which normalizes itself to a
  // trailing slash. Targeting that form directly spares crawlers a second 301. The asset base is
  // a directory with no page behind it, so it keeps the bare form.
  { from: '/transparencia/actividad', to: '/prensa/actividad', isIndexRoute: true },
  {
    from: '/transparencia/informes-areas/imagenes',
    to: '/prensa/informes-areas/imagenes',
    isIndexRoute: false,
  },
] as const
const activityMovedRouteRules = Object.fromEntries(
  ACTIVITY_MOVED_PATHS.flatMap(({ from, to, isIndexRoute }) =>
    [
      '',
      ...SUPPORTED_LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE_CODE).map(
        (code) => `/${code}`
      ),
    ].flatMap((prefix) => [
      [
        `${prefix}${from}`,
        { redirect: { to: `${prefix}${to}${isIndexRoute ? '/' : ''}`, statusCode: 301 } },
      ],
      [`${prefix}${from}/**`, { redirect: { to: `${prefix}${to}/**`, statusCode: 301 } }],
    ])
  )
)

// The 2026 general election proposals moved to the policy archive once the election was held. The
// old URL was shared during the campaign (and linked from a press article), so it answers with a
// 301 in every locale; the `#anchor` of a shared link survives, as browsers carry the fragment over.
// The share image is a static file with no locale prefix.
const electionProposalsMovedRouteRules = Object.fromEntries([
  ...[
    '',
    ...SUPPORTED_LOCALE_CODES.filter((code) => code !== DEFAULT_LOCALE_CODE).map(
      (code) => `/${code}`
    ),
  ].map((prefix) => [
    `${prefix}${ELECTION_PROPOSALS_FORMER_PATH}`,
    { redirect: { to: `${prefix}${ELECTION_PROPOSALS_PATH}`, statusCode: 301 } },
  ]),
  [
    ELECTION_PROPOSALS_FORMER_SHARE_IMAGE_PATH,
    { redirect: { to: ELECTION_PROPOSALS_SHARE_IMAGE_PATH, statusCode: 301 } },
  ],
])

const routeRules = {
  '/admin/**': adminNoIndexHeaders,
  // Localized admin routes (prefix_except_default) must be excluded from indexing too.
  ...localizedAdminRouteRules,
  '/api/**': {
    headers: {
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
  },
  '/_ipx/**': {
    security: {
      rateLimiter: false,
    },
  },
  // Newsletter click tracking. A send produces hundreds of legitimate clicks at once from
  // different addresses, so the global per-IP limiter would 429 exactly when it matters. The
  // handler applies its own limit keyed on IP *and* item instead.
  [`${NEWSLETTER_CLICK_BASE_PATH}/**`]: {
    security: {
      rateLimiter: false,
    },
    headers: {
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
  },
  // The campaign editor previews the email in an iframe. Production `frame-src` only allows
  // Turnstile, so 'self' is granted here rather than site-wide.
  ...newsletterCampaignPreviewRouteRules,
  // nuxt-security's XSS validator inspects GET and POST bodies but not PUT, and rejects anything
  // its filter would rewrite. The campaign intro is rich text, so posting it for a preview was
  // refused while saving the very same markup by PUT went through untouched — the check was
  // stopping a door that stands open beside it. These routes are admin-only and CSRF-gated, they
  // validate every body with zod, and the intro passes the project's own allowlist sanitizer
  // before it is rendered or stored.
  '/api/admin/newsletter/campaigns/**': {
    security: {
      xssValidator: false,
    },
  },
  ...activityMovedRouteRules,
  ...electionProposalsMovedRouteRules,
  ...adminUploadRouteRules,
  ...buildNoRateLimitRouteRules(INTERNAL_IMAGE_PROXY_PATH_BASES),
  ...productionPublicSWRRouteRules,
  ...productionFastChangingPageRouteRules,
  ...casFrameRouteRules,
  // No rule for `/_nuxt/**`: Nitro already serves it `public, max-age=31536000, immutable`, except
  // `/_nuxt/builds/**` (the app manifest the client polls for new deploys), which it gives one
  // second, and a missing file, which it sends without a cache header. A rule here spelled
  // `Cache-Control` was a second header beside Nitro's `cache-control`, and it gave the manifest a
  // year too.
} satisfies Record<string, NitroRouteConfig & { security?: NuxtSecurityRouteRules }>

// Always use the internal Nitro server address for IPX to fetch source images.
// Handles both static public-dir files and dynamic server routes (external API proxies)
// without depending on the external site URL, which is unreachable from within the container.
const ipxInternalOrigin = `http://localhost:${process.env.PORT || 3000}`
const internalImageAlias = Object.fromEntries(
  INTERNAL_IMAGE_PROXY_PATH_BASES.map((path) => [path, `${ipxInternalOrigin}${path}`])
)

const siteName = 'CREUP'
const siteDescription =
  'Coordinadora de Representantes de Estudiantes de Universidades Públicas - Representando a más de 1.000.000 de estudiantes en toda España.'

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-04-09',
  devtools: { enabled: isDev },
  // Server sourcemaps only in development, or when a build asks for them (deploy-local.sh, whose
  // stack runs Node with --enable-source-maps). Production never reads them, and writing them is
  // the costliest part of the server and Nitro bundles in both time and heap.
  sourcemap: { server: isDev || process.env.NUXT_SERVER_SOURCEMAPS === 'true', client: false },
  // Repeat `nuxt typecheck` runs only re-read the files that changed.
  typescript: {
    tsConfig: { compilerOptions: { incremental: true } },
    sharedTsConfig: { compilerOptions: { incremental: true } },
    nodeTsConfig: { compilerOptions: { incremental: true } },
  },
  vite: {
    plugins: [
      tailwindcss(),
      // A client chunk is named after the hash of its content, but Vite writes the chunk's list of
      // dependencies (`__vite__mapDeps`, which names the CSS files it preloads) after that hash is
      // taken. A deploy that only renamed a CSS file therefore shipped a chunk with the old name and
      // new bytes: Cloudflare and browsers kept the old copy (`/_nuxt/**` is immutable for a year),
      // its sha384 no longer matched the page's SRI, the browser refused it and the site's menus
      // stopped working (7 Dec 2026, @nuxt/icon's chunk). Salting every chunk hash per build gives
      // each deploy its own file names, so no name is ever reused with different bytes.
      { name: 'creup:per-build-chunk-names', augmentChunkHash: () => buildSalt },
    ],
    // nuxt-security's removeLoggers still sets `vite.esbuild.drop`, which Vite 8 ignores (its
    // minifier is Oxc). Ask Oxc for the same thing on the client bundles; the rest of `minify`
    // spells out what `true` means.
    $client: {
      build: {
        rolldownOptions: {
          output: {
            minify: {
              compress: { dropConsole: true, dropDebugger: true },
              mangle: true,
              codegen: true,
            },
          },
        },
      },
    },
    server: {
      allowedHosts: isDev ? ['localhost', '127.0.0.1', '.trycloudflare.com'] : undefined,
    },
    build: {
      // Framework vendor (Vue + reka-ui) and the already-lazy rich-text editor
      // chunk exceed Vite's default 500 kB raw-size warning; they are split and
      // cached/loaded on demand, so raise the threshold to silence the noise.
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) {
              return
            }

            if (
              id.includes('node_modules/.pnpm/reka-ui') ||
              id.includes('node_modules/reka-ui/') ||
              id.includes('node_modules/.pnpm/@floating-ui') ||
              id.includes('node_modules/@floating-ui/')
            ) {
              return 'vendor_reka'
            }

            if (
              id.includes('node_modules/.pnpm/tailwind-variants') ||
              id.includes('node_modules/tailwind-variants/') ||
              id.includes('node_modules/.pnpm/tailwind-merge') ||
              id.includes('node_modules/tailwind-merge/') ||
              id.includes('node_modules/.pnpm/class-variance-authority') ||
              id.includes('node_modules/class-variance-authority/')
            ) {
              return 'vendor_ui_styles'
            }
          },
        },
      },
    },
  },
  alias: {
    '@/composables': './app/composables',
  },
  imports: {
    dirs: ['composables/**'],
  },
  modules: [
    'nuxt-security',
    '@nuxt/ui',
    '@nuxt/fonts',
    '@nuxt/eslint',
    '@nuxtjs/i18n',
    '@nuxt/icon',
    '@nuxt/image',
    '@vueuse/nuxt',
    '@nuxtjs/seo',
    '@nuxt/a11y',
    'nuxt-umami',
  ],

  security: {
    nonce: true,
    rateLimiter: {
      tokensPerInterval: 500,
      interval: 300000,
    },
    headers: {
      contentSecurityPolicy: {
        'default-src': ["'self'"],
        'script-src': [
          "'self'",
          "'nonce-{{nonce}}'",
          "'strict-dynamic'",
          'https://challenges.cloudflare.com',
          "'sha256-wrGO/XlWuOftY7acUwy9OWAcCMeVCUtdtyCfbtKZTus='",
        ],
        // 'unsafe-inline' for styles is kept deliberately (nuxt-security's recommended
        // default for Nuxt apps). Nuxt SSR-inlines each Vue component's CSS as <style>
        // blocks (features.inlineStyles default) and Vue dynamically modifies styles
        // (transitions, v-show, :style → inline style="" attributes); 'strict-dynamic' does
        // not apply to style-src and adding a nonce would cancel 'unsafe-inline', so
        // dropping it would break styling. The XSS-relevant surface (script-src) is already
        // locked down with nonce + strict-dynamic; CSS injection here is defense-in-depth
        // only. To pursue it, disable features.inlineStyles (a perf trade) and switch
        // style-src to ['self'] while keeping style-src-attr 'unsafe-inline'.
        'style-src': ["'self'", "'unsafe-inline'"],
        'style-src-attr': ["'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:', 'https://lh3.googleusercontent.com'],
        'font-src': ["'self'", 'data:'],
        'connect-src': [
          "'self'",
          ...(umamiOrigin ? [umamiOrigin] : []),
          'https://challenges.cloudflare.com',
        ],
        'report-uri': ['/api/csp-report'],
        'frame-src': [
          ...(isDev ? ["'self'", 'http://localhost:*', 'http://127.0.0.1:*'] : []),
          'https://challenges.cloudflare.com',
        ],
        'frame-ancestors': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: 'cross-origin',
      strictTransportSecurity: {
        maxAge: 31536000,
        includeSubdomains: true,
      },
      xContentTypeOptions: 'nosniff',
      xFrameOptions: false,
      referrerPolicy: 'strict-origin-when-cross-origin',
      permissionsPolicy: {
        camera: [],
        microphone: [],
        geolocation: [],
      },
    },
  },

  icon: {
    provider: 'server',
    fallbackToApi: false,
    collections: ['tabler', 'circle-flags', 'lucide'],
    // Local SVG flags that Iconify's circle-flags lacks (e.g. the Valencian
    // Community has no `es-vc`). Served as `i-flags-<file>` like any collection.
    customCollections: [
      { prefix: 'flags', dir: createResolver(import.meta.url).resolve('./app/assets/flags') },
    ],
    serverBundle: {
      collections: ['tabler', 'circle-flags', 'lucide'],
    },
  },

  runtimeConfig: {
    externalApiBaseUrl: process.env.NUXT_EXTERNAL_API_BASE_URL,
    externalAssetBaseUrl:
      process.env.NUXT_EXTERNAL_ASSET_BASE_URL || process.env.NUXT_EXTERNAL_API_BASE_URL,
    externalAssetProxyAllowedOrigins:
      process.env.NUXT_EXTERNAL_ASSET_PROXY_ALLOWED_ORIGINS ||
      process.env.NUXT_EXTERNAL_ASSET_BASE_URL ||
      process.env.NUXT_EXTERNAL_API_BASE_URL,
    externalAssetProxyTimeoutMs: process.env.NUXT_EXTERNAL_ASSET_PROXY_TIMEOUT_MS,
    externalAssetProxyImageMaxBytes: process.env.NUXT_EXTERNAL_ASSET_PROXY_IMAGE_MAX_BYTES,
    externalAssetProxyPdfMaxBytes: process.env.NUXT_EXTERNAL_ASSET_PROXY_PDF_MAX_BYTES,
    externalApiCacheMaxAgeSeconds: process.env.NUXT_EXTERNAL_API_CACHE_MAX_AGE_SECONDS,
    externalApiCacheStaleSeconds: process.env.NUXT_EXTERNAL_API_CACHE_STALE_SECONDS,
    redisUrl: process.env.NUXT_REDIS_URL,
    siteUrl: siteUrl,
    umamiHost: umamiHost ?? undefined,
    smtpHost: process.env.NUXT_SMTP_HOST,
    smtpPort: process.env.NUXT_SMTP_PORT,
    smtpSecure: process.env.NUXT_SMTP_SECURE,
    smtpUser: process.env.NUXT_SMTP_USER,
    smtpPass: process.env.NUXT_SMTP_PASS,
    smtpFromEmail: process.env.NUXT_SMTP_FROM_EMAIL,
    smtpToEmail: process.env.NUXT_SMTP_TO_EMAIL,
    smtpPressEmail: process.env.NUXT_SMTP_PRESS_EMAIL,
    googleCalendarApiKey: process.env.NUXT_GOOGLE_CALENDAR_API_KEY,
    googleCalendarId: process.env.NUXT_GOOGLE_CALENDAR_ID,
    turnstileSecretKey: process.env.NUXT_TURNSTILE_SECRET_KEY,
    adminEmails: process.env.NUXT_ADMIN_EMAILS,
    public: {
      turnstileSiteKey: process.env.NUXT_PUBLIC_TURNSTILE_SITE_KEY,
      // Fixed at build time, and the canonicals use it: NUXT_SITE_URL at run time does not change it
      // (NUXT_PUBLIC_SITE_URL would).
      siteUrl: siteUrl,
    },
  },

  nitro: {
    // The tests exercise server code, so they are type-checked with it.
    typescript: { tsConfig: { include: ['../tests/**/*'] } },
    // Disabled: pre-compressing public assets broke PDF serving under public/.
    // gzip is handled at the edge by NGINX (gzip on + configured types).
    compressPublicAssets: false,
  },

  hooks: {
    // Admin uploads are served at runtime from their volumes (ADMIN_UPLOAD_PUBLIC_PATH_BASES).
    // The working tree keeps local copies of them, gitignored but still in the build context; left
    // in the output they would enter Nitro's static manifest and be answered with build-time sizes.
    // Runs after public/ is copied and before the manifest is generated.
    async 'nitro:build:public-assets'(nitro) {
      const publicDir = nitro.options.output.publicDir

      // Retries ride out Windows locks on just-copied files (sync clients, antivirus), which
      // otherwise fail the rmdir with EPERM/ENOTEMPTY.
      await Promise.all(
        ADMIN_UPLOAD_PUBLIC_PATH_BASES.map((base) =>
          rm(join(publicDir, base), { recursive: true, force: true, maxRetries: 10 })
        )
      )

      // The retired dossier's URL now redirects to the press kit; a local copy left at that path
      // would be served as a static file ahead of the redirect route.
      await rm(join(publicDir, LEGACY_PRESS_DOSSIER_PDF_PATH), { force: true, maxRetries: 10 })
    },
  },

  css: ['~/assets/css/main.css'],

  // Nuxt SEO Configuration
  site: {
    url: canonicalSiteUrl,
    name: siteName,
    description: siteDescription,
    defaultLocale: DEFAULT_LOCALE_CODE,
    trailingSlash: false,
    env: isDev ? 'development' : 'production',
    indexable: !isDev,
    twitter: '@CREUPCREUP',
  },

  ogImage: {
    enabled: false,
  },

  // Nuxt SEO v6 bundles and enables these two. Off until chosen on purpose: AI Ready would publish
  // llms.txt, a `.md` copy of every route and an MCP endpoint; Skew Protection would keep old build
  // assets and poll for new deployments.
  aiReady: false,
  skewProtection: false,

  // Sitemap configuration
  sitemap: {
    autoLastmod: false,
    sitemaps: {
      main: {
        includeAppSources: true,
        sources: ['/api/__sitemap__/urls'],
      },
      press: {
        sources: ['/api/__sitemap__/press-articles'],
        chunks: 1000,
      },
      activity: {
        sources: ['/api/__sitemap__/activity'],
        chunks: 1000,
      },
    },
    xsl: false,
  },

  // Robots configuration
  robots: {
    allow: ['/'],
    disallow: [...adminRobotsDisallow, '/api/', '/_ipx/'],
  },

  routeRules,

  i18n: {
    vueI18n: './i18n.config.ts',
    locales: [...LOCALE_DEFINITIONS],
    defaultLocale: DEFAULT_LOCALE_CODE,
    baseUrl: canonicalSiteUrl,
    strategy: 'prefix_except_default',
    detectBrowserLanguage: false,
  },

  // Performance optimizations
  experimental: {
    // Nothing is prerendered, so this only affected the `swr` route rules: the client fetched their
    // payload as `<page>/_payload.json` with `force-cache`, under a URL that only changes per deploy,
    // so SPA navigation could show content from any point since then. Off, the payload is inlined in
    // the (purgeable) page HTML instead. Nuxt still writes `nuxt:payload` for cached routes, which
    // admin invalidation purges along with the pages.
    payloadExtraction: false,
    renderJsonPayloads: true,
    componentIslands: true,
  },

  // Font optimization
  fonts: {
    defaults: {
      subsets: ['latin'],
    },
    families: [
      {
        name: 'Raleway',
        provider: 'google',
        global: true,
        weights: [400, 700],
        styles: ['normal', 'italic'],
        subsets: ['latin'],
      },
      {
        name: 'Red Rose',
        provider: 'none',
      },
      {
        name: 'Fira Code',
        provider: 'none',
      },
    ],
  },

  // Image optimization
  image: {
    quality: 80,
    format: ['webp', 'avif', 'png', 'jpg'],
    domains: Array.from(new Set([siteImageHostname, 'localhost', '127.0.0.1'])),
    alias: internalImageAlias,
    ipx: {
      maxAge: 60 * 60 * 24 * 30,
      http: {
        maxAge: 60 * 60 * 24 * 30,
        ignoreCacheControl: true,
      },
    },
    screens: {
      xs: 320,
      sm: 640,
      md: 768,
      lg: 1024,
      xl: 1280,
      '2xl': 1536,
    },
  },

  // Accessibility testing (dev only)
  a11y: {
    enabled: isDev,
    defaultHighlight: false,
    logIssues: true,
  },

  // Umami Analytics — self-hosted, cookie-free measurement
  umami: {
    autoTrack: true,
    host: umamiHost ?? undefined,
    ignoreLocalhost: true,
    proxy: 'cloak',
  },
})
