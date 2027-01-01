import { eq } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client } from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { runHandler } from '../helpers/h3'

vi.mock('~~/server/utils/public/rateLimit', () => ({ enforceRateLimit: async () => {} }))
vi.mock('~~/server/utils/core/turnstile', () => ({
  hasMinimumPublicFormSubmitDelay: () => true,
  verifyTurnstileTokenOrThrow: async () => {},
}))
vi.mock('~~/server/utils/email/smtpTransporter', () => ({
  ensureSmtpTransporterVerified: async () => ({ sendMail: async () => {} }),
}))

// Subscribing, unsubscribing and deleting on a real PostgreSQL. Runs when TEST_DATABASE_URL names a
// throwaway database (its name must hold "test"); skipped otherwise. It works in a second database
// next to it, so it can run at the same time as the other database tests.
const url = process.env.TEST_DATABASE_URL ?? ''
const enabled = url !== '' && new URL(url).pathname.includes('test')

const ADDRESS = 'someone@example.org'
const OTHER = 'other@example.org'

describe.skipIf(!enabled)('newsletter privacy on PostgreSQL', () => {
  let db: (typeof import('~~/server/db'))['db']
  let schema: typeof import('~~/server/db/schema')
  let subscribers: typeof import('~~/server/utils/newsletter/newsletterSubscribers')
  let actions: typeof import('~~/server/utils/newsletter/newsletterSubscriptionActions')
  let erasure: typeof import('~~/server/utils/newsletter/newsletterErasure')
  let subscribe: (typeof import('~~/server/api/newsletter-subscribe.post'))['default']

  beforeAll(async () => {
    const own = new URL(url)
    const name = `${own.pathname.slice(1)}_newsletter`
    const client = new Client({ connectionString: url })
    await client.connect()
    await client.query(`DROP DATABASE IF EXISTS "${name}"`)
    await client.query(`CREATE DATABASE "${name}"`)
    await client.end()
    own.pathname = `/${name}`

    process.env.DATABASE_URL = own.href
    process.env.APP_SECRET = 'test-secret-test-secret-test-secret'
    process.env.NUXT_SITE_URL = 'http://localhost:3000'
    process.env.NUXT_SMTP_FROM_EMAIL = 'newsletter@example.org'
    Object.assign(globalThis, {
      useRuntimeConfig: () => ({
        siteUrl: 'http://localhost:3000',
        smtpFromEmail: 'newsletter@example.org',
        public: { i18n: {}, siteUrl: 'http://localhost:3000' },
      }),
    })
    ;({ db } = await import('~~/server/db'))
    schema = await import('~~/server/db/schema')
    subscribers = await import('~~/server/utils/newsletter/newsletterSubscribers')
    actions = await import('~~/server/utils/newsletter/newsletterSubscriptionActions')
    erasure = await import('~~/server/utils/newsletter/newsletterErasure')
    subscribe = (await import('~~/server/api/newsletter-subscribe.post')).default
    await db.execute('CREATE EXTENSION IF NOT EXISTS pg_trgm')
    await migrate(db as never, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    await db.$client.end()
  })

  beforeEach(async () => {
    await db.delete(schema.newsletterSubscriptionEvents)
    await db.delete(schema.newsletterSubscribers)
  })

  const addSubscriber = async (email: string, active = true) => {
    const [row] = await db
      .insert(schema.newsletterSubscribers)
      .values({
        active,
        consentIp: '192.0.2.1',
        consentTextVersion: 'test',
        consentUserAgent: 'test browser',
        email,
        subscribedAt: new Date('2026-12-01T10:00:00.000Z'),
      })
      .returning()
    await addEvent(email, row!.id, 'confirmed')
    return row!
  }

  const addEvent = (email: string, subscriberId: string | null, eventType: string) =>
    db
      .insert(schema.newsletterSubscriptionEvents)
      .values({ email, eventSource: 'web_form', eventType, subscriberId })

  const events = () => db.select().from(schema.newsletterSubscriptionEvents)
  const rows = () => db.select().from(schema.newsletterSubscribers)
  const tokenOf = (row: { id: string; subscribedAt: Date }) =>
    subscribers.createNewsletterUnsubscribeToken(row.id, row.subscribedAt)

  const submit = (email: string) =>
    runHandler(subscribe, {
      method: 'POST',
      body: { email, consent: true, startedAt: 1 },
    })

  it('erases the address, IP and browser of whoever unsubscribes', async () => {
    const row = await addSubscriber(ADDRESS)
    await addEvent(ADDRESS, null, 'admin_deleted') // An earlier row of the same person.
    await addSubscriber(OTHER)

    await expect(actions.performNewsletterUnsubscribeAction(tokenOf(row))).resolves.toEqual({
      status: 'unsubscribed',
      success: true,
    })

    const stored = JSON.stringify([await rows(), await events()])
    expect(stored).not.toContain(ADDRESS)
    expect(stored).toContain(OTHER)

    const [erased] = await db
      .select()
      .from(schema.newsletterSubscribers)
      .where(eq(schema.newsletterSubscribers.id, row.id))
    expect(erased).toMatchObject({
      active: false,
      consentIp: null,
      consentUserAgent: null,
      email: `erased:${row.id}`,
    })

    // The proof stays findable from the address itself.
    const hashed = (await events()).filter(
      (event) => event.email === erasure.hashNewsletterAddress(` ${ADDRESS.toUpperCase()} `)
    )
    expect(hashed.map((event) => event.eventType).sort()).toEqual([
      'admin_deleted',
      'confirmed',
      'unsubscribed',
    ])
  })

  it('answers a repeated unsubscribe the same way and records it once', async () => {
    const row = await addSubscriber(ADDRESS)
    const token = tokenOf(row)

    for (let i = 0; i < 2; i++) {
      await expect(actions.performNewsletterUnsubscribeAction(token)).resolves.toMatchObject({
        status: 'unsubscribed',
      })
    }

    const recorded = (await events()).filter((event) => event.eventType === 'unsubscribed')
    expect(recorded).toHaveLength(1)
  })

  it('also erases a row that was already inactive', async () => {
    const row = await addSubscriber(ADDRESS, false)
    await actions.performNewsletterUnsubscribeAction(tokenOf(row))
    expect(JSON.stringify([await rows(), await events()])).not.toContain(ADDRESS)
  })

  it('lets the person subscribe and unsubscribe again', async () => {
    const first = await addSubscriber(ADDRESS)
    await actions.performNewsletterUnsubscribeAction(tokenOf(first))
    expect((await submit(ADDRESS)).status).toBe(200)

    const second = (await rows()).find((row) => row.email === ADDRESS)
    expect(second?.id).not.toBe(first.id)
    await actions.performNewsletterUnsubscribeAction(tokenOf(second!))

    expect(await rows()).toHaveLength(2)
    expect(JSON.stringify([await rows(), await events()])).not.toContain(ADDRESS)
  })

  it('leaves only hashed events of a deleted subscriber, older addresses included', async () => {
    const row = await addSubscriber(ADDRESS)
    await addEvent('old@example.org', row.id, 'requested')
    await addSubscriber('old@example.org') // Now the address of someone else.

    await db.transaction((tx) => erasure.deleteNewsletterSubscriber(tx, row))

    expect((await rows()).map((item) => item.email)).toEqual(['old@example.org'])
    const kept = await events()
    expect(
      kept
        .filter((event) => event.subscriberId === null)
        .map((e) => e.email)
        .sort()
    ).toEqual([ADDRESS, 'old@example.org'].map(erasure.hashNewsletterAddress).sort())
    expect(kept.filter((event) => event.email === 'old@example.org')).toHaveLength(1)
  })

  it('never claims an age that nobody was asked', async () => {
    expect((await submit(ADDRESS)).status).toBe(200)
    expect((await rows())[0]).toMatchObject({ ageConfirmed: false, consentSource: 'web_form' })

    // An older row that claimed it, subscribing again.
    await db.update(schema.newsletterSubscribers).set({ ageConfirmed: true })
    expect((await submit(ADDRESS)).status).toBe(200)
    expect((await rows())[0]).toMatchObject({ ageConfirmed: false })
  })
})
