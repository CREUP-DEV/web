import type { MaybeRefOrGetter } from 'vue'
import { toAbsoluteUrl } from '~~/shared/utils/url'
import {
  createBreadcrumbStructuredData,
  createWebPageStructuredData,
  useStructuredData,
  type BreadcrumbStructuredDataItem,
  type StructuredDataNode,
  type WebPageSchemaType,
} from './useStructuredData'

type SeoOgType =
  | 'website'
  | 'article'
  | 'book'
  | 'profile'
  | 'music.song'
  | 'music.album'
  | 'music.playlist'
  | 'music.radio_station'
  | 'video.movie'
  | 'video.episode'
  | 'video.tv_show'
  | 'video.other'

type SeoValue<T extends string = string> = T | (() => T | null | undefined)

interface UsePageSeoOptions {
  canonicalPath?: SeoValue
  ogImage?: SeoValue
  ogType?: SeoValue<SeoOgType>
  webPageType?: WebPageSchemaType
  breadcrumbs?: MaybeRefOrGetter<BreadcrumbStructuredDataItem[] | null | undefined>
  /** ISO timestamps emitted as article:published_time / article:modified_time when ogType is 'article'. */
  articlePublishedTime?: SeoValue
  articleModifiedTime?: SeoValue
}

const resolveLiteralValue = <T extends string>(value: SeoValue<T> | undefined): T | undefined => {
  if (typeof value === 'function') {
    return value() ?? undefined
  }

  if (typeof value === 'string') {
    return value
  }

  return undefined
}

const resolveTranslatedValue = (value: SeoValue, t: ReturnType<typeof useI18n>['t']) =>
  typeof value === 'function' ? (value() ?? undefined) : t(value)

const DEFAULT_OG_IMAGE_PATH = '/og/default.jpg'
const DEFAULT_OG_IMAGE_WIDTH = '1200'
const DEFAULT_OG_IMAGE_HEIGHT = '630'
const DEFAULT_OG_IMAGE_TYPE = 'image/jpeg'

export function usePageSeo(
  titleValue: SeoValue,
  descriptionValue: SeoValue,
  options: UsePageSeoOptions = {}
) {
  const { t, locale } = useI18n()
  const { getLanguageTag } = useLocales()
  const route = useRoute()
  const siteUrl = useRuntimeSiteUrl()

  const title = () => resolveTranslatedValue(titleValue, t)
  const description = () => resolveTranslatedValue(descriptionValue, t)
  const explicitOgImage = computed(() => resolveLiteralValue(options.ogImage))
  const siteDefaultOgImage = useState<string | null>('site-default-og-image', () => null)
  const breadcrumbItems = computed(() => toValue(options.breadcrumbs) ?? null)

  const canonicalUrl = computed(() => {
    const canonicalPath = resolveLiteralValue(options.canonicalPath) ?? route.path
    // Strip the trailing slash (except root) so canonicals honour nuxt.config trailingSlash:false
    // and don't create duplicate-content URLs.
    const normalizedPath = canonicalPath !== '/' ? canonicalPath.replace(/\/+$/, '') : canonicalPath
    return toAbsoluteUrl(normalizedPath, siteUrl.value) ?? undefined
  })

  const ogImage = computed(() => {
    const imagePath = explicitOgImage.value ?? siteDefaultOgImage.value ?? DEFAULT_OG_IMAGE_PATH
    return toAbsoluteUrl(imagePath, siteUrl.value) ?? undefined
  })

  const ogType = () => resolveLiteralValue(options.ogType) ?? 'website'
  const languageTag = computed(() => getLanguageTag(locale.value))

  useSeoMeta({
    title,
    description,
    ogTitle: title,
    ogDescription: description,
    ogUrl: () => canonicalUrl.value,
    ogImage: () => ogImage.value,
    ogImageWidth: () => (explicitOgImage.value ? undefined : DEFAULT_OG_IMAGE_WIDTH),
    ogImageHeight: () => (explicitOgImage.value ? undefined : DEFAULT_OG_IMAGE_HEIGHT),
    ogImageType: () => (explicitOgImage.value ? undefined : DEFAULT_OG_IMAGE_TYPE),
    ogType,
    articlePublishedTime: () => resolveLiteralValue(options.articlePublishedTime),
    articleModifiedTime: () => resolveLiteralValue(options.articleModifiedTime),
    twitterCard: 'summary_large_image',
    twitterTitle: title,
    twitterDescription: description,
    twitterImage: () => ogImage.value,
  })

  useHead(() => ({
    link: canonicalUrl.value ? [{ rel: 'canonical', href: canonicalUrl.value }] : [],
  }))

  useStructuredData(
    computed(() => {
      const nodes: StructuredDataNode[] = [
        createWebPageStructuredData({
          type: options.webPageType ?? 'WebPage',
          name: title() ?? '',
          description: description(),
          url: canonicalUrl.value,
          inLanguage: languageTag.value,
        }),
      ]

      if (breadcrumbItems.value?.length) {
        nodes.push(createBreadcrumbStructuredData(breadcrumbItems.value, siteUrl.value || null))
      }

      return nodes
    })
  )
}
