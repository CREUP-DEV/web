import { createError, defineEventHandler, readBody, setHeader } from 'h3'
import { closeSessionsByGoogleSub } from '../../../utils/auth/accountSessions'
import { assertServiceToken } from '../../../utils/auth/serviceToken'
import { logInfo } from '../../../utils/core/logger'
import { revokeSessionsSchema } from '../../../utils/validation/internal'

// Called by the Intranet, server to server, to sign an account out of every CREUP app at once. The
// same contract in asambleas, web and recuento, hence the bare body: `{ matched }` says whether the
// account has a user here.
export default defineEventHandler(async (event) => {
  assertServiceToken(event)
  setHeader(event, 'cache-control', 'no-store')

  const body = revokeSessionsSchema.safeParse(await readBody(event).catch(() => null))
  if (!body.success) {
    throw createError({ statusCode: 400, message: 'Invalid body' })
  }

  const userIds = await closeSessionsByGoogleSub(body.data.google_sub)
  if (userIds.length > 0) logInfo('auth.sessions.revoked', { userIds, source: 'service' })

  return { matched: userIds.length > 0 }
})
