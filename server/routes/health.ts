import { setResponseStatus } from 'h3'
import type { H3Event } from 'h3'
import {
  prepareHealthResponse,
  probeDatabase,
  probeRedis,
  runProbe,
  type ProbeStatus,
} from '../utils/core/healthProbes'
import { getOptionalRuntimeConfigString } from '../utils/core/runtimeConfig'
import { getSmtpTransporter } from '../utils/email/smtpTransporter'
import { getExternalAssetProxyAgentStats } from '../utils/external/externalAssetProxyConfig'

const EXTERNAL_API_PROBE_TIMEOUT_MS = 3000
const SMTP_PROBE_TIMEOUT_MS = 5000

function isSmtpConfigured(event: H3Event): boolean {
  const runtimeConfig = useRuntimeConfig(event)
  const requiredSmtpConfigValues = [
    runtimeConfig.smtpHost,
    runtimeConfig.smtpPort,
    runtimeConfig.smtpSecure,
    runtimeConfig.smtpUser,
    runtimeConfig.smtpPass,
  ]

  return requiredSmtpConfigValues.every((value) => Boolean(getOptionalRuntimeConfigString(value)))
}

async function probeSmtp(event: H3Event): Promise<ProbeStatus | 'unconfigured'> {
  if (!isSmtpConfigured(event)) {
    return 'unconfigured'
  }

  return runProbe(async () => getSmtpTransporter().verify(), SMTP_PROBE_TIMEOUT_MS)
}

async function probeExternalApi(baseUrl: string | null | undefined) {
  if (!baseUrl) {
    return 'unconfigured'
  }

  // Any HTTP response (including 4xx/5xx) means the server is reachable.
  // Only network errors or timeouts are treated as unavailable.
  return runProbe(() =>
    fetch(baseUrl, {
      method: 'HEAD',
      signal: AbortSignal.timeout(EXTERNAL_API_PROBE_TIMEOUT_MS),
    })
  )
}

/**
 * Full diagnosis, for people and monitoring. Deploys look at `/health/ready` instead: here Redis,
 * the external API or SMTP failing answers 200 with `degraded`, and only the database a 503.
 */
export default defineEventHandler(async (event) => {
  prepareHealthResponse(event)

  const runtimeConfig = useRuntimeConfig(event)
  const [database, redis, externalApi, smtp] = await Promise.all([
    probeDatabase(),
    getOptionalRuntimeConfigString(runtimeConfig.redisUrl) ? probeRedis(event) : 'unconfigured',
    probeExternalApi(getOptionalRuntimeConfigString(runtimeConfig.externalApiBaseUrl)),
    probeSmtp(event),
  ])

  let status: 'ok' | 'degraded' | 'error' = 'ok'

  if (database === 'error') {
    status = 'error'
    setResponseStatus(event, 503)
  } else if (redis !== 'ok' || externalApi === 'error' || smtp === 'error') {
    status = 'degraded'
  }

  return {
    status,
    timestamp: new Date().toISOString(),
    checks: { database, redis, externalApi, smtp },
    metrics: {
      externalAssetProxy: getExternalAssetProxyAgentStats(),
    },
  }
})
