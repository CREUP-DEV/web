import { createError, defineEventHandler } from 'h3'
import { relinkAdminAccess } from '../../../../utils/auth/accountSessions'
import { requireEnvAdmin } from '../../../../utils/auth/requireAuth'
import { throwAdminMutationError } from '../../../../utils/admin/adminErrors'
import { logInfo } from '../../../../utils/core/logger'
import { getAdminApiErrorMessage } from '../../../../utils/locale/adminApiErrorMessages'
import { idRouteParamSchema, validateRouteParams } from '../../../../utils/validation'

export default defineEventHandler(async (event) => {
  const session = await requireEnvAdmin(event)

  const { id } = validateRouteParams(event, idRouteParamSchema)

  try {
    const item = await relinkAdminAccess(id)

    if (!item) {
      throw createError({
        statusCode: 404,
        message: getAdminApiErrorMessage(event, 'accessNotFound'),
      })
    }

    logInfo('admin.access.relink', { accessId: id, byUserId: session.user.id })
    return { data: item }
  } catch (error) {
    throwAdminMutationError('admin.access.relink', error, event)
  }
})
