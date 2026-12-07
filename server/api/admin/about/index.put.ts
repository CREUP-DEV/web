import { createError, defineEventHandler, readBody } from 'h3'
import { and, eq } from 'drizzle-orm'
import { throwAdminMutationError } from '../../../utils/admin/adminErrors'
import {
  assertOptimisticLock,
  buildExpectedVersionCondition,
} from '../../../utils/admin/optimisticLock'
import { db } from '../../../db'
import { aboutPageContent } from '../../../db/schema'
import { finalizeAdminImage } from '../../../utils/admin/adminImageUpload'
import {
  type CleanupUnusedAdminAssetOptions,
  cleanupAdminAssetFinalizationsSafely,
  cleanupUnusedAdminAssetSafely,
  trackAdminAssetFinalization,
} from '../../../utils/admin/adminAssetPublication'
import { invalidateAboutPageCache } from '../../../utils/admin/adminCacheInvalidation'
import { validateBody } from '../../../utils/validation'
import { updateAboutPageContentSchema } from '~~/shared/utils/adminSchemas'
import { getAdminApiErrorMessage } from '../../../utils/locale/adminApiErrorMessages'
import { ABOUT_HERO_DEFAULT_IMAGE, ABOUT_IMAGE_PUBLIC_PATH } from '~~/shared/constants/assetPaths'

const ABOUT_IMAGE_UPLOAD_DIR = 'public/conocenos/imagenes'
const ABOUT_HERO_SLUG = 'banner-que-es-creup'

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const cleanupTargets: CleanupUnusedAdminAssetOptions[] = []

  try {
    const validated = validateBody(event, updateAboutPageContentSchema, body)
    let previousHeroImage: string | null = null

    const optimisticLockMessage = getAdminApiErrorMessage(event, 'aboutOptimisticLock')

    const item = await db.transaction(async (tx) => {
      const existing = await tx.query.aboutPageContent.findFirst()

      if (existing) {
        assertOptimisticLock(validated.updatedAt, existing.updatedAt, optimisticLockMessage)
      }

      previousHeroImage = existing?.heroImage ?? null
      const heroImage = !validated.heroImage
        ? null
        : validated.heroImage === ABOUT_HERO_DEFAULT_IMAGE
          ? ABOUT_HERO_DEFAULT_IMAGE
          : await finalizeAdminImage({
              storagePath: validated.heroImage,
              uploadDir: ABOUT_IMAGE_UPLOAD_DIR,
              publicPath: ABOUT_IMAGE_PUBLIC_PATH,
              slug: ABOUT_HERO_SLUG,
              publish: validated.heroVisible,
              fallbackBaseName: 'banner-que-es-creup',
              replaceStoragePath: previousHeroImage,
              protectedPublicPaths: [ABOUT_HERO_DEFAULT_IMAGE],
            })
      trackAdminAssetFinalization(cleanupTargets, {
        sourceStoragePath: validated.heroImage,
        storagePath: heroImage,
        allowedPublicPathPrefixes: [ABOUT_IMAGE_PUBLIC_PATH],
        protectedPublicPaths: [ABOUT_HERO_DEFAULT_IMAGE],
      })

      let upserted: typeof aboutPageContent.$inferSelect | undefined

      // The check above ran on a plain read, so two saves can both pass it; the write itself only
      // matches the version that was read (and the first save creates the row exactly once), so the
      // second one gets a 409 instead of silently overwriting the first.
      if (existing) {
        ;[upserted] = await tx
          .update(aboutPageContent)
          .set({
            heroImage,
            heroVisible: validated.heroVisible && Boolean(heroImage),
          })
          .where(
            and(
              eq(aboutPageContent.id, existing.id),
              buildExpectedVersionCondition(
                aboutPageContent.updatedAt,
                validated.updatedAt,
                existing.updatedAt
              )
            )
          )
          .returning()
      } else {
        ;[upserted] = await tx
          .insert(aboutPageContent)
          .values({
            id: 'singleton',
            heroImage,
            heroVisible: validated.heroVisible && Boolean(heroImage),
          })
          .onConflictDoNothing()
          .returning()
      }

      if (!upserted) {
        throw createError({ statusCode: 409, message: optimisticLockMessage })
      }

      return upserted
    })

    if (
      previousHeroImage &&
      previousHeroImage !== ABOUT_HERO_DEFAULT_IMAGE &&
      item?.heroImage !== previousHeroImage
    ) {
      await cleanupUnusedAdminAssetSafely(
        {
          storagePath: previousHeroImage,
          allowedPublicPathPrefixes: [ABOUT_IMAGE_PUBLIC_PATH],
          protectedPublicPaths: [ABOUT_HERO_DEFAULT_IMAGE],
        },
        'admin.about.update.cleanup',
        event
      )
    }

    await invalidateAboutPageCache()

    return { data: item }
  } catch (error) {
    await cleanupAdminAssetFinalizationsSafely(cleanupTargets, 'admin.about.update.rollback', event)
    throwAdminMutationError('admin.about.update', error, event)
  }
})
