#!/usr/bin/env tsx
/**
 * Checks which SMTP errors count as a dead mailbox: only those may lead to unsubscribing someone.
 *
 * Usage: tsx scripts/check-smtp-rejections.ts
 */
import assert from 'node:assert/strict'
import { isPermanentRecipientRejection } from '../server/utils/email/smtpRecipientRejection'

const cases: Array<[name: string, error: unknown, expected: boolean]> = [
  ['unknown user', { command: 'RCPT TO', response: '550 5.1.1 User unknown' }, true],
  ['multi-line reply', { command: 'RCPT TO', response: '550-5.1.1 No such\n550 5.1.1 user' }, true],
  ['null MX', { command: 'RCPT TO', response: '550 5.1.10 Recipient not found' }, true],
  ['temporary rejection', { command: 'RCPT TO', response: '450 4.2.1 Try later' }, false],
  ['mailbox full', { command: 'RCPT TO', response: '552 5.2.2 Mailbox full' }, false],
  ['blocked by policy', { command: 'RCPT TO', response: '550 5.7.1 Blocked' }, false],
  ['550 without detail', { command: 'RCPT TO', response: '550 Rejected' }, false],
  ['sender rejected', { command: 'MAIL FROM', response: '550 5.1.1 Bad sender' }, false],
  ['login failure', { command: 'AUTH PLAIN', response: '535 5.7.8 Bad credentials' }, false],
  ['connection failure', Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }), false],
]

for (const [name, error, expected] of cases) {
  assert.equal(isPermanentRecipientRejection(error), expected, name)
}

console.log(`SMTP rejections: ${cases.length} cases OK`)
