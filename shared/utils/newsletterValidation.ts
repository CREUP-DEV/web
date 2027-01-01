import { z } from 'zod'

import { EMAIL_MAX_LENGTH } from './emailValidation'

export const NEWSLETTER_FIELD_LIMITS = {
  emailMax: EMAIL_MAX_LENGTH,
  honeypotMax: 256,
  turnstileTokenMax: 2048,
} as const

/**
 * Marks what replaces the address of someone who unsubscribed or was deleted. No valid address
 * holds a colon there, so it never matches one nor passes the forms' validation.
 */
export const ERASED_NEWSLETTER_ADDRESS_PREFIX = 'erased:'

export const isErasedNewsletterAddress = (email: string) =>
  email.startsWith(ERASED_NEWSLETTER_ADDRESS_PREFIX)

export function isValidNewsletterEmail(value?: string | null) {
  return z.string().trim().email().max(NEWSLETTER_FIELD_LIMITS.emailMax).safeParse(value).success
}

export const newsletterSubscribeSchema = z
  .object({
    email: z.string().trim().email().max(NEWSLETTER_FIELD_LIMITS.emailMax),
    consent: z.boolean(),
    middleName: z.string().trim().max(NEWSLETTER_FIELD_LIMITS.honeypotMax).optional(),
    startedAt: z.coerce.number().int().positive(),
    turnstileToken: z.string().trim().max(NEWSLETTER_FIELD_LIMITS.turnstileTokenMax).optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.consent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debes aceptar la política de privacidad',
        path: ['consent'],
      })
    }
  })
