import { setResponseStatus } from 'h3'
import { prepareHealthResponse, probeDatabase, probeRedis } from '../../utils/core/healthProbes'

/**
 * Readiness, the image's HEALTHCHECK: only what the app cannot work without. The Intranet and SMTP
 * are left to `/health`, so an outage of theirs never fails a deploy.
 */
export default defineEventHandler(async (event) => {
  prepareHealthResponse(event)

  const [database, redis] = await Promise.all([probeDatabase(), probeRedis(event)])
  const ready = database === 'ok' && redis === 'ok'

  if (!ready) {
    setResponseStatus(event, 503)
  }

  return { status: ready ? 'ok' : 'error', checks: { database, redis } }
})
