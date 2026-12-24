import type { H3Event } from 'h3'
import { createError } from 'h3'
import { getPublicApiErrorMessage } from '../locale/apiErrorMessages'
import { getExternalApiCacheOptions, withExternalApiSWRCache } from '../cache/externalApiCache'
import { logError } from '../core/logger'
import { getRequiredExternalApiBaseUrl } from '../core/runtimeConfig'
import { fetchIntranetJson } from './intranetFetch'
import { externalOrganigramaResponseSchema } from '../validation'

const normalizeCalendarId = (value: string) => value.trim().toLowerCase()

export function normalizeMemberCalendarId(value: string) {
  return normalizeCalendarId(value)
}

export async function assertMemberCalendarIsPublic(event: H3Event, calendarId: string) {
  const normalizedCalendarId = normalizeCalendarId(calendarId)
  const configuredBaseUrl = getRequiredExternalApiBaseUrl(event)
  const unavailableMessage = getPublicApiErrorMessage(event, 'publicAgendaUnavailable')
  const unavailableForMemberMessage = getPublicApiErrorMessage(event, 'publicAgendaNotAvailable')

  const allowedCalendars = await withExternalApiSWRCache(
    `external-api:organigrama:public-calendar-ids:v2:${configuredBaseUrl}`,
    async () => {
      const endpoint = new URL('/api/organigrama', configuredBaseUrl).toString()

      let payload: unknown
      try {
        payload = await fetchIntranetJson(endpoint)
      } catch (error) {
        logError('member-calendar.organigrama.fetch', error, { endpoint }, event)
        throw createError({ statusCode: 502, message: unavailableMessage })
      }

      const parsedPayload = externalOrganigramaResponseSchema.safeParse(payload)
      if (!parsedPayload.success) {
        logError(
          'member-calendar.organigrama.invalid-payload',
          parsedPayload.error,
          {
            endpoint,
          },
          event
        )
        throw createError({ statusCode: 502, message: unavailableMessage })
      }

      return parsedPayload.data.data.flatMap((area) =>
        area.members.flatMap((member) => {
          if (member.public_agenda !== true || typeof member.email !== 'string') {
            return []
          }

          return [normalizeCalendarId(member.email)]
        })
      )
    },
    getExternalApiCacheOptions(event)
  ).catch((error) => {
    // The fetcher throws instead of returning null, which would replace the last valid list.
    if (error?.statusCode === 502) {
      return null
    }

    throw error
  })

  if (allowedCalendars === null) {
    logError(
      'member-calendar.organigrama.unavailable',
      new Error(unavailableMessage),
      { calendarId: normalizedCalendarId },
      event
    )
    return
  }

  const allowedCalendarsSet = new Set(allowedCalendars)
  if (!allowedCalendarsSet.has(normalizedCalendarId)) {
    throw createError({
      statusCode: 404,
      message: unavailableForMemberMessage,
    })
  }
}
