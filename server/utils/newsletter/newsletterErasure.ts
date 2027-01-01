import { createHmac } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import type { db } from '../../db'
import {
  newsletterCampaignDeliveries,
  newsletterSubscribers,
  newsletterSubscriptionEvents,
} from '../../db/schema'
import {
  ERASED_NEWSLETTER_ADDRESS_PREFIX,
  isErasedNewsletterAddress,
} from '~~/shared/utils/newsletterValidation'
import { getNewsletterTokenSecret } from './newsletterSubscribers'

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0]

/**
 * What the subscription events keep instead of an erased address. Keyed, so the address cannot be
 * guessed from the database alone, and stable, so the events of someone who writes in with their
 * address can still be found while the secret is the same.
 */
export function hashNewsletterAddress(email: string) {
  const digest = createHmac('sha256', getNewsletterTokenSecret())
    .update(`erased-address:${email.trim().toLowerCase()}`)
    .digest('base64url')

  return `${ERASED_NEWSLETTER_ADDRESS_PREFIX}${digest}`
}

/**
 * Replaces the address of a subscriber with its hash in every subscription event. Run it in the
 * transaction that unsubscribes or deletes them, after recording that event and before deleting the
 * row: the events lose their `subscriberId` with it.
 */
async function eraseAddressFromEvents(tx: Transaction, subscriber: { id: string; email: string }) {
  const rows = await tx
    .selectDistinct({ email: newsletterSubscriptionEvents.email })
    .from(newsletterSubscriptionEvents)
    .where(eq(newsletterSubscriptionEvents.subscriberId, subscriber.id))

  // An administrator can change the address of a subscriber, so the events may hold older ones.
  const addresses = new Set([subscriber.email, ...rows.map((row) => row.email)])

  for (const address of addresses) {
    if (isErasedNewsletterAddress(address)) {
      continue
    }

    const sameAddress = eq(newsletterSubscriptionEvents.email, address)

    await tx
      .update(newsletterSubscriptionEvents)
      .set({ email: hashNewsletterAddress(address) })
      .where(
        // The current address is theirs alone (unique), also in events of an earlier row that was
        // deleted. An older one may belong to someone else by now: only their own events.
        address === subscriber.email
          ? sameAddress
          : and(sameAddress, eq(newsletterSubscriptionEvents.subscriberId, subscriber.id))
      )
  }
}

/** Deletes a subscriber; only the hashed events stay. */
export async function deleteNewsletterSubscriber(
  tx: Transaction,
  subscriber: { id: string; email: string }
) {
  await eraseAddressFromEvents(tx, subscriber)
  await tx.delete(newsletterSubscribers).where(eq(newsletterSubscribers.id, subscriber.id))
}

/**
 * Erases the address, IP and browser of someone who unsubscribed. The row stays without them: the
 * campaign totals count its deliveries, and a repeated one-click unsubscribe still finds it. If the
 * person subscribes again they get a new row.
 */
export async function eraseUnsubscribedAddress(
  tx: Transaction,
  subscriber: { id: string; email: string }
) {
  if (isErasedNewsletterAddress(subscriber.email)) {
    return
  }

  await eraseAddressFromEvents(tx, subscriber)

  // Mail servers often quote the address in the rejection they answer.
  await tx
    .update(newsletterCampaignDeliveries)
    .set({
      lastError: sql`replace(${newsletterCampaignDeliveries.lastError}, ${subscriber.email}, ${ERASED_NEWSLETTER_ADDRESS_PREFIX})`,
    })
    .where(
      and(
        eq(newsletterCampaignDeliveries.subscriberId, subscriber.id),
        sql`strpos(${newsletterCampaignDeliveries.lastError}, ${subscriber.email}) > 0`
      )
    )

  await tx
    .update(newsletterSubscribers)
    .set({
      consentIp: null,
      consentUserAgent: null,
      email: `${ERASED_NEWSLETTER_ADDRESS_PREFIX}${subscriber.id}`,
    })
    .where(eq(newsletterSubscribers.id, subscriber.id))
}
