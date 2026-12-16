import { PACKAGE_NAME } from './errors.js'

const MAX_REASON_LENGTH = 200
const emailPattern = /[^\s<>"',;()]+@[^\s<>"',;()]+/g

export const logLine = (text: string): string => `[${PACKAGE_NAME}] ${text}`

/**
 * The reason of a failure, safe to log and to store on a job. Email adapters put the recipient
 * address in their error texts, so every known address and anything shaped like one is removed.
 */
export const describeFailure = (error: unknown, hidden: readonly string[]): string => {
  const raw = error instanceof Error ? error.message || error.name : String(error)
  let reason = raw
  for (const secret of hidden) {
    if (secret.length >= 3) {
      reason = reason.split(secret).join('[hidden]')
    }
  }
  reason = reason.replace(emailPattern, '[hidden]').replace(/\s+/g, ' ').trim().replace(/\.+$/, '')
  return reason.length > MAX_REASON_LENGTH ? `${reason.slice(0, MAX_REASON_LENGTH)}...` : reason
}

export const isPermanentFailure = (error: unknown): boolean =>
  error instanceof Error && error.name === 'PermanentDeliveryError'
