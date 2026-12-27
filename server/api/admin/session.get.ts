import { defineEventHandler, setHeader } from 'h3'
import { isEnvAdminCaller, requireAuth } from '../../utils/auth/requireAuth'

export default defineEventHandler(async (event) => {
  await requireAuth(event)
  setHeader(event, 'cache-control', 'no-store')

  return {
    authenticated: true,
    envAdmin: isEnvAdminCaller(event),
  }
})
