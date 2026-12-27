import type { H3Event } from 'h3'
import { createError } from 'h3'
import { auth } from './auth'
import { isAdminIdentityAuthorized, isEnvAdminEmail, loadAdminIdentity } from '../admin/adminAccess'

export type AdminSession = Awaited<ReturnType<typeof auth.api.getSession>>

export interface AdminAuthEventContext {
  adminSession?: AdminSession
  /** The caller's address now: the one in the session may predate a rename. */
  adminEmail?: string
}

export async function requireAuth(event: H3Event) {
  const context = event.context as AdminAuthEventContext

  if (context.adminSession) {
    return context.adminSession
  }

  const session = await auth.api.getSession({
    headers: event.headers,
    query: {
      disableCookieCache: true,
    },
  })

  if (!session) {
    throw createError({
      statusCode: 401,
      message: 'No autorizado',
    })
  }

  const identity = await loadAdminIdentity(session.user.id)
  if (!identity || !(await isAdminIdentityAuthorized(identity))) {
    throw createError({
      statusCode: 403,
      message: 'Acceso no autorizado',
    })
  }

  context.adminSession = session
  context.adminEmail = identity.email

  return session
}

/** Whether the caller, already let in by `requireAuth`, is in NUXT_ADMIN_EMAILS. */
export function isEnvAdminCaller(event: H3Event) {
  const { adminEmail } = event.context as AdminAuthEventContext
  return Boolean(adminEmail && isEnvAdminEmail(adminEmail))
}

export async function requireEnvAdmin(event: H3Event) {
  const session = await requireAuth(event)

  if (!isEnvAdminCaller(event)) {
    throw createError({
      statusCode: 403,
      message: 'Acceso reservado a administradores definidos en el entorno',
    })
  }

  return session
}
