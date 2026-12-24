/** One deadline for the whole call: retry and body included. */
const INTRANET_FETCH_TIMEOUT_MS = 10_000

/** GETs a JSON endpoint of the Intranet. The payload is untrusted: validate it with Zod. */
export function fetchIntranetJson(endpoint: string): Promise<unknown> {
  return $fetch<unknown>(endpoint, { signal: AbortSignal.timeout(INTRANET_FETCH_TIMEOUT_MS) })
}
