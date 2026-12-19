import type { Payload, PayloadRequest, TypedUser } from 'payload'

import { isNonEmptyString, isPlainObject } from './errors.js'
import { describeFailure, logLine } from './log.js'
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

type ChoicesRow = { choices: unknown; revision: number; userKey: string }

/** The newest row of each user. Usually the only one: a save deletes the rows it replaces. */
const findNewestRows = async (
  payload: Payload,
  userKeys: readonly string[],
): Promise<Map<string, ChoicesRow>> => {
  const newest = new Map<string, ChoicesRow>()
  const { docs } = await loose(payload).find({
    collection: PREFERENCES_SLUG,
    depth: 0,
    limit: 0,
    pagination: false,
    where: { userKey: { in: [...userKeys] } },
  })
  for (const { choices, revision, userKey } of docs) {
    if (
      isNonEmptyString(userKey) &&
      typeof revision === 'number' &&
      revision > (newest.get(userKey)?.revision ?? 0)
    ) {
      newest.set(userKey, { choices, revision, userKey })
    }
  }
  return newest
}

/** One query for all users. Returns the stored choices by `<collection>:<id>`. */
export const loadStoredChoices = async (
  payload: Payload,
  refs: readonly UserRef[],
): Promise<Map<string, unknown>> => {
  if (refs.length === 0) {
    return new Map()
  }
  const rows = await findNewestRows(payload, refs.map(refKey))
  return new Map([...rows].map(([userKey, { choices }]) => [userKey, choices]))
}

const MAX_SAVE_ATTEMPTS = 10
const SAVE_RETRY_DELAY_MILLISECONDS = 20

/** Grows with each attempt and is partly random, so saves that collided do not collide again. */
const waitBeforeRetry = async (attempt: number): Promise<void> => {
  const delay = SAVE_RETRY_DELAY_MILLISECONDS * attempt * (1 + Math.random())
  await new Promise((resolve) => setTimeout(resolve, delay))
}

/** The save is already done. Rows left behind are ignored, and the next save deletes them. */
const deleteReplacedRows = async (
  payload: Payload,
  userKey: string,
  revision: number,
): Promise<void> => {
  try {
    await loose(payload).delete({
      collection: PREFERENCES_SLUG,
      depth: 0,
      where: { and: [{ userKey: { equals: userKey } }, { revision: { less_than: revision } }] },
    })
  } catch (error) {
    payload.logger.warn(
      logLine(
        `preferences: could not delete replaced rows: ${describeFailure(error, [])}. The next save tries again.`,
      ),
    )
  }
}

/**
 * Payload has no conditional update, so a save adds a row with the next revision instead of changing
 * the current one. `revisionKey` is unique: of two saves that started from the same revision one
 * fails, reads again and merges into the other's choices. MongoDB fails it before the other save is
 * committed, so every failure waits before reading again. A slow save can also reuse a revision that
 * was already replaced and deleted, so a save counts only when its row is the newest.
 */
const saveChoices = async (
  payload: Payload,
  ref: UserRef,
  change: (existing: unknown) => Record<string, unknown>,
): Promise<void> => {
  const userKey = refKey(ref)
  const readNewest = async (): Promise<ChoicesRow | undefined> =>
    (await findNewestRows(payload, [userKey])).get(userKey)

  let lastFailure: unknown
  let current = await readNewest()
  for (let attempt = 1; attempt <= MAX_SAVE_ATTEMPTS; attempt++) {
    const revision = (current?.revision ?? 0) + 1
    let failure: unknown
    try {
      await loose(payload).create({
        collection: PREFERENCES_SLUG,
        data: {
          choices: change(current?.choices),
          revision,
          revisionKey: `${userKey}#${revision}`,
          user: { relationTo: ref.collection, value: ref.id },
          userKey,
        },
        depth: 0,
      })
    } catch (error) {
      failure = error
    }
    if (failure === undefined && (await readNewest())?.revision === revision) {
      await deleteReplacedRows(payload, userKey, revision)
      return
    }
    lastFailure = failure
    if (attempt < MAX_SAVE_ATTEMPTS) {
      await waitBeforeRetry(attempt)
      current = await readNewest()
    }
  }
  throw lastFailure ?? new Error(`The preferences of ${userKey} changed during every attempt.`)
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
