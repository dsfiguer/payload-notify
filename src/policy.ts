import type { Payload } from 'payload'

import { isPlainObject } from './errors.js'
import type { ResolvedNotification, ResolvedPayloadNotifyOptions } from './options.js'
import { SETTINGS_SLUG } from './state.js'
import type { NotificationPolicy } from './types.js'
import { loose } from './typing.js'

export const policyValues: readonly NotificationPolicy[] = ['off', 'choice', 'always']

const isPolicy = (value: unknown): value is NotificationPolicy =>
  policyValues.some((policy) => policy === value)

/** `always` locks only the channels that are on by default, so it needs at least one. */
export const canBeAlways = (notification: ResolvedNotification): boolean =>
  Object.values(notification.defaults).some(Boolean)

/** What the admin saved, keyed by notification. May name notifications that no longer exist. */
export type StoredPolicy = Record<string, unknown>

export const readStoredPolicy = async (payload: Payload): Promise<StoredPolicy> => {
  const settings = await loose(payload).findGlobal({ depth: 0, slug: SETTINGS_SLUG })
  return isPlainObject(settings.policy) ? settings.policy : {}
}

/** The saved policy, or the one in code. A saved `always` falls back to `choice` when defaults changed to all off. */
export const effectivePolicy = (
  notification: ResolvedNotification,
  stored: StoredPolicy,
): NotificationPolicy => {
  const saved = stored[notification.key]
  if (!isPolicy(saved)) {
    return notification.policy
  }
  return saved === 'always' && !canBeAlways(notification) ? 'choice' : saved
}

export type ChannelDecision = {
  /** Whether the channel sends, or shows as on. */
  enabled: boolean
  /** Whether the user cannot turn it off. */
  locked: boolean
}

export const decideChannel = (input: {
  channel: string
  choice: boolean | undefined
  isAdmin: boolean
  notification: ResolvedNotification
  policy: NotificationPolicy
}): ChannelDecision => {
  const { channel, choice, isAdmin, notification, policy } = input
  const byDefault = notification.defaults[channel] ?? false
  const chosen = choice ?? byDefault
  if (isAdmin) {
    return { enabled: chosen, locked: false }
  }
  if (policy === 'off') {
    return { enabled: false, locked: false }
  }
  if (policy === 'always' && byDefault) {
    return { enabled: true, locked: true }
  }
  return { enabled: chosen, locked: false }
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ')

export const validatePolicy =
  (options: Pick<ResolvedPayloadNotifyOptions, 'notifications'>) =>
  (value: unknown): string | true => {
    if (value === undefined || value === null) {
      return true
    }
    if (!isPlainObject(value)) {
      return 'Pass an object like { orderPaid: "choice" }.'
    }
    for (const [key, policy] of Object.entries(value)) {
      const notification = options.notifications.find((candidate) => candidate.key === key)
      if (!notification) {
        return `Unknown notification "${key}". Known: ${quoted(options.notifications.map(({ key: known }) => known))}.`
      }
      if (!isPolicy(policy)) {
        return `"${key}": received ${JSON.stringify(policy) ?? typeof policy}. Use ${quoted(policyValues)}.`
      }
      if (policy === 'always' && !canBeAlways(notification)) {
        return `"${key}": "always" needs a channel that is on by default.`
      }
    }
    return true
  }
