import type { H3Event } from 'h3'
import { createError, getHeader, setHeader } from 'h3'
import { sql } from 'drizzle-orm'
import { db } from '../../db'
import { getRedisClient } from '../cache/redis'

export type ProbeStatus = 'ok' | 'error'

// Below the 5 s Docker gives the image's HEALTHCHECK, so a hung dependency gets an answer.
const DEPENDENCY_PROBE_TIMEOUT_MS = 3000

/**
 * Health routes are for direct requests only (Docker, the VPS): proxied ones carry
 * `X-Forwarded-For` and get a 404.
 */
export function prepareHealthResponse(event: H3Event) {
  if (getHeader(event, 'x-forwarded-for')) {
    throw createError({ statusCode: 404 })
  }

  setHeader(event, 'Cache-Control', 'no-store')
}

export async function runProbe(
  probe: () => Promise<unknown>,
  timeoutMs = DEPENDENCY_PROBE_TIMEOUT_MS
): Promise<ProbeStatus> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  try {
    await Promise.race([
      probe(),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Health probe timeout')), timeoutMs)
      }),
    ])
    return 'ok'
  } catch {
    return 'error'
  } finally {
    clearTimeout(timeoutId)
  }
}

export const probeDatabase = () => runProbe(async () => db.execute(sql`SELECT 1`))

export const probeRedis = (event: H3Event) => runProbe(async () => getRedisClient(event).ping())
