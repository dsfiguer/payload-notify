import type { Payload, PayloadRequest, TypedUser } from 'payload'

import { isNonEmptyString, isPlainObject } from './errors.js'
import type { ResolvedPayloadNotifyOptions } from './options.js'
import { decideChannel, effectivePolicy, readStoredPolicy, type StoredPolicy } from './policy.js'
import { refKey, refOfUser, type UserRef } from './refs.js'
import { PREFERENCES_SLUG, requireResolvedOptions } from './state.js'
import type { PreferenceNotification, Preferences } from './types.js'
import { loose } from './typing.js'

/** A change the user may not make. The preferences endpoint answers it with 400. */
export class PreferenceChangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PreferenceChangeError'
  }
}

export const readChoice = (
  stored: unknown,
  notificationKey: string,
  channelKey: string,
): boolean | undefined => {
  if (!isPlainObject(stored)) {
    return undefined
  }
  const forNotification = stored[notificationKey]
  if (!isPlainObject(forNotification)) {
    return undefined
  }
  const choice = forNotification[channelKey]
  return typeof choice === 'boolean' ? choice : undefined
}

/** One query for all users. Returns the stored choices by `<collection>:<id>`. */
export const loadStoredChoices = async (
  payload: Payload,
  refs: readonly UserRef[],
): Promise<Map<string, unknown>> => {
  const found = new Map<string, unknown>()
  if (refs.length === 0) {
    return found
  }
  const { docs } = await loose(payload).find({
    collection: PREFERENCES_SLUG,
    depth: 0,
    limit: refs.length,
    pagination: false,
    where: { userKey: { in: refs.map(refKey) } },
  })
  for (const doc of docs) {
    if (isNonEmptyString(doc.userKey)) {
      found.set(doc.userKey, doc.choices)
    }
  }
  return found
}

const findRow = async (
  payload: Payload,
  userKey: string,
): Promise<{ id: number | string; choices: unknown } | undefined> => {
  const { docs } = await loose(payload).find({
    collection: PREFERENCES_SLUG,
    depth: 0,
    limit: 1,
    pagination: false,
    where: { userKey: { equals: userKey } },
  })
  const [row] = docs
  return row ? { id: row.id, choices: row.choices } : undefined
}

/**
 * Two first saves by one user can race to create the row. The loser reads again and updates, so
 * neither fails.
 */
const saveChoices = async (
  payload: Payload,
  ref: UserRef,
  change: (existing: unknown) => Record<string, unknown>,
): Promise<void> => {
  const userKey = refKey(ref)
  const store = loose(payload)
  const existing = await findRow(payload, userKey)
  if (existing) {
    await store.update({
      id: existing.id,
      collection: PREFERENCES_SLUG,
      data: { choices: change(existing.choices) },
      depth: 0,
    })
    return
  }
  try {
    await store.create({
      collection: PREFERENCES_SLUG,
      data: {
        choices: change(undefined),
        user: { relationTo: ref.collection, value: ref.id },
        userKey,
      },
      depth: 0,
    })
  } catch (error) {
    const winner = await findRow(payload, userKey)
    if (!winner) {
      throw error
    }
    await store.update({
      id: winner.id,
      collection: PREFERENCES_SLUG,
      data: { choices: change(winner.choices) },
      depth: 0,
    })
  }
}

export const computePreferences = async (input: {
  isAdmin: boolean
  options: ResolvedPayloadNotifyOptions
  storedChoices: unknown
  storedPolicy: StoredPolicy
  user: TypedUser
}): Promise<Preferences> => {
  const { isAdmin, options, storedChoices, storedPolicy, user } = input
  const channels = await Promise.all(
    options.channels.map(async (channel) => ({
      available: isNonEmptyString(await channel.address(user)),
      key: channel.key,
      label: channel.label,
    })),
  )
  const notifications: PreferenceNotification[] = []
  for (const notification of options.notifications) {
    const policy = effectivePolicy(notification, storedPolicy)
    if (!isAdmin && policy === 'off') {
      continue
    }
    notifications.push({
      channels: Object.fromEntries(
        notification.channels.map((channel) => [
          channel,
          decideChannel({
            channel,
            choice: readChoice(storedChoices, notification.key, channel),
            isAdmin,
            notification,
            policy,
          }),
        ]),
      ),
      ...(notification.description === undefined ? {} : { description: notification.description }),
      key: notification.key,
      label: notification.label,
    })
  }
  return { channels, notifications }
}

export const readPreferences = async (payload: Payload, user: TypedUser): Promise<Preferences> => {
  const options = requireResolvedOptions(payload, 'getPreferences')
  const ref = refOfUser('getPreferences', user, options.userCollections)
  const [storedPolicy, storedChoices, isAdmin] = await Promise.all([
    readStoredPolicy(payload),
    loadStoredChoices(payload, [ref]),
    options.isAdmin(user),
  ])
  return computePreferences({
    isAdmin,
    options,
    storedChoices: storedChoices.get(refKey(ref)),
    storedPolicy,
    user,
  })
}

const validateChanges = (
  options: ResolvedPayloadNotifyOptions,
  changes: unknown,
  isAdmin: boolean,
  storedPolicy: StoredPolicy,
): Record<string, Record<string, boolean>> => {
  if (!isPlainObject(changes)) {
    throw new PreferenceChangeError('Send an object like { orderPaid: { whatsapp: true } }.')
  }
  const validated: Record<string, Record<string, boolean>> = {}
  for (const [key, forNotification] of Object.entries(changes)) {
    const notification = options.notifications.find((candidate) => candidate.key === key)
    const policy = notification ? effectivePolicy(notification, storedPolicy) : undefined
    if (!notification || (!isAdmin && policy === 'off')) {
      throw new PreferenceChangeError(`Unknown notification "${key}".`)
    }
    if (!isPlainObject(forNotification)) {
      throw new PreferenceChangeError(`"${key}" must be an object like { email: true }.`)
    }
    const accepted: Record<string, boolean> = {}
    for (const [channel, value] of Object.entries(forNotification)) {
      if (!notification.channels.includes(channel)) {
        throw new PreferenceChangeError(`"${key}" has no ${channel} option.`)
      }
      if (typeof value !== 'boolean') {
        throw new PreferenceChangeError(`"${key}.${channel}" must be true or false.`)
      }
      const decision = decideChannel({
        channel,
        choice: undefined,
        isAdmin,
        notification,
        policy: policy ?? notification.policy,
      })
      if (decision.locked && !value) {
        throw new PreferenceChangeError(`"${key}" by ${channel} is always on.`)
      }
      accepted[channel] = value
    }
    validated[key] = accepted
  }
  return validated
}

export const writePreferences = async (
  payload: Payload,
  user: TypedUser,
  changes: unknown,
): Promise<Preferences> => {
  const options = requireResolvedOptions(payload, 'updatePreferences')
  const ref = refOfUser('updatePreferences', user, options.userCollections)
  const [storedPolicy, isAdmin] = await Promise.all([
    readStoredPolicy(payload),
    options.isAdmin(user),
  ])
  const validated = validateChanges(options, changes, isAdmin, storedPolicy)
  if (Object.keys(validated).length > 0) {
    await saveChoices(payload, ref, (existing) => {
      const merged: Record<string, unknown> = isPlainObject(existing) ? { ...existing } : {}
      for (const [key, accepted] of Object.entries(validated)) {
        const before = merged[key]
        merged[key] = { ...(isPlainObject(before) ? before : {}), ...accepted }
      }
      return merged
    })
  }
  return readPreferences(payload, user)
}

export const deletePreferencesOf = async (
  payload: Payload,
  ref: UserRef,
  req: PayloadRequest,
): Promise<void> => {
  await loose(payload).delete({
    collection: PREFERENCES_SLUG,
    depth: 0,
    req,
    where: { userKey: { equals: refKey(ref) } },
  })
}
