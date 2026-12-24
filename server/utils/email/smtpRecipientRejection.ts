/**
 * Enhanced status codes (RFC 3463) that say the mailbox itself is gone or invalid. Anything else is
 * left out on purpose, bare `550` included: servers also use it for blocked senders, denied relays
 * and full mailboxes, none of which say the address is dead.
 */
const DEAD_MAILBOX_STATUS_CODES = new Set(['5.1.1', '5.1.2', '5.1.3', '5.1.6', '5.1.10', '5.2.1'])

/**
 * True only when the server permanently refused this recipient (`RCPT TO`). Connection, login,
 * sender, content and temporary failures are problems of the send, not of the address.
 */
export function isPermanentRecipientRejection(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  const { command, response } = error as { command?: unknown; response?: unknown }
  if (command !== 'RCPT TO' || typeof response !== 'string') {
    return false
  }

  const status = response.match(/^5\d\d[ -](5\.\d{1,3}\.\d{1,3})(?!\d)/)?.[1]
  return status !== undefined && DEAD_MAILBOX_STATUS_CODES.has(status)
}
