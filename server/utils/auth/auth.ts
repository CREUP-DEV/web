import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { requireConfigString, resolveAuthBaseUrl } from '~~/shared/utils/config'
import { db } from '../../db'
import { users, sessions, accounts, verifications } from '../../db/schema'
import { isAdminIdentityAuthorized, loadAdminIdentity } from '../admin/adminAccess'
import { buildRedisKey, getRedisClient } from '../cache/redis'
import { validateGoogleIdentity } from './googleIdentity'

function getAuthBaseUrl() {
  return resolveAuthBaseUrl() ?? undefined
}

function getTrustedOrigins(): string[] {
  const origin = getAuthBaseUrl()
  if (!origin) {
    throw new Error(
      'No base URL configured for better-auth trustedOrigins. Set BETTER_AUTH_URL, NUXT_SITE_URL, or SITE_URL.'
    )
  }
  return [origin]
}

// The TTL is set only when INCR creates the key, so the window runs from the first hit and later
// hits never extend it (what Better Auth's rate limiter expects from `increment`).
const AUTH_INCREMENT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return current
`

const authSecondaryStorage = {
  delete: async (key: string) => {
    await getRedisClient().del(buildRedisKey('better-auth', key))
  },
  get: async (key: string) => {
    return getRedisClient().get(buildRedisKey('better-auth', key))
  },
  getAndDelete: async (key: string) => {
    return getRedisClient().getdel(buildRedisKey('better-auth', key))
  },
  increment: async (key: string, ttl: number) => {
    const storageKey = buildRedisKey('better-auth', key)
    return Number(await getRedisClient().eval(AUTH_INCREMENT_SCRIPT, 1, storageKey, String(ttl)))
  },
  set: async (key: string, value: string, ttl?: number) => {
    const redis = getRedisClient()
    const storageKey = buildRedisKey('better-auth', key)

    if (ttl && ttl > 0) {
      await redis.set(storageKey, value, 'EX', ttl)
      return
    }

    await redis.set(storageKey, value)
  },
}

export const auth = betterAuth({
  baseURL: getAuthBaseUrl(),
  secret: requireConfigString(process.env.APP_SECRET, 'APP_SECRET'),
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
    },
  }),
  account: {
    // Better Auth native token protection (AES-256-GCM) for OAuth provider tokens.
    encryptOAuthTokens: true,
  },
  emailAndPassword: {
    enabled: false,
  },
  // The panel only signs in with Google, reads the session and signs out. Names and photos come
  // from Google, so the self-service account endpoints stay off: otherwise any signed-in admin
  // could rewrite the name and image the access list shows.
  disabledPaths: [
    '/update-user',
    '/change-email',
    '/change-password',
    '/delete-user',
    '/delete-user/callback',
    '/update-session',
  ],
  rateLimit: {
    enabled: true,
    storage: 'secondary-storage',
    window: 60,
    max: 100,
    customRules: {
      '/sign-in/social': {
        window: 60,
        max: 20,
      },
      '/callback/*': {
        window: 60,
        max: 20,
      },
    },
  },
  onAPIError: {
    errorURL: '/admin/login',
  },
  secondaryStorage: authSecondaryStorage,
  socialProviders: {
    google: {
      clientId: requireConfigString(process.env.GOOGLE_CLIENT_ID, 'GOOGLE_CLIENT_ID'),
      clientSecret: requireConfigString(process.env.GOOGLE_CLIENT_SECRET, 'GOOGLE_CLIENT_SECRET'),
      // Lets someone signed in to Google with an account the allowlist refuses pick the right one
      // instead of being sent back with the same account.
      prompt: 'select_account',
      // Each sign-in refreshes the name, the photo and the address, so an account renamed in
      // Google shows its new one. Safe only because access follows the `sub`
      // (validateGoogleIdentity).
      overrideUserInfoOnSignIn: true,
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // 1 day
  },
  advanced: {
    cookies: {
      session_token: {
        name: process.env.NODE_ENV === 'production' ? '__Host-admin-session' : 'admin-session',
        attributes: {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'strict' as const,
          path: '/',
        },
      },
    },
  },
  // Only admins may sign in at all, and an account is its Google `sub`.
  // - user.validateUserInfo runs before a user is created, joined or returned to: it refuses with
  //   `?error=identity_conflict` an address that belongs to another Google account, and with
  //   `?error=admin_access_required` an account without access, which so leaves no row behind.
  //   Google has already proven the caller owns the address, so nobody can probe others.
  // - session.create.before checks again what was stored; returning `false` aborts the session.
  // requireAuth still re-checks access on every admin request.
  user: {
    validateUserInfo: validateGoogleIdentity,
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const identity = await loadAdminIdentity(session.userId)
          if (!identity || !(await isAdminIdentityAuthorized(identity))) {
            return false
          }
        },
      },
    },
  },
  trustedOrigins: getTrustedOrigins(),
})

export type Session = typeof auth.$Infer.Session
