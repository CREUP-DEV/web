import { prepareHealthResponse } from '../../utils/core/healthProbes'

/** Liveness: the process answers. It checks no dependency, so an outage never reads as a crash. */
export default defineEventHandler((event) => {
  prepareHealthResponse(event)
  return { status: 'ok' }
})
