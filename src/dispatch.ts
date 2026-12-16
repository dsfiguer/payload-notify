import type { Payload, PayloadRequest } from 'payload'

import { isNonEmptyString, isPlainObject } from './errors.js'
import { describeFailure, logLine } from './log.js'
import type { ResolvedNotification, ResolvedPayloadNotifyOptions } from './options.js'
import { decideChannel, effectivePolicy, readStoredPolicy, type StoredPolicy } from './policy.js'
import { loadStoredChoices, readChoice } from './preferences.js'
import { queueTask } from './queue.js'
import { type LoadedUser, recipientBatches } from './recipients.js'
import { refKey, type LooseUserRef, toLooseRefs } from './refs.js'
import { attemptOf, queueRetry } from './retry.js'
import { DISPATCH_TASK, requireResolvedOptions, SEND_TASK } from './state.js'
import type { NotificationPolicy } from './types.js'
import { jsonCopy } from './typing.js'

/** Input of the `notifyDispatch` job. Everything in it is JSON. */
export type DispatchInput = {
  /** `<collection>:<id>` of the user who made the change. */
  actor?: string
  /** How many times this dispatch has already failed. */
  attempt?: number
  data?: unknown
  doc?: Record<string, unknown>
  event?: string
  notification: string
  /** `<collection>:<id>|<channel>` of the sends earlier attempts already queued. */
  queued?: string[]
  /** Set by `notify()` when the call names the recipients. */
  recipients?: LooseUserRef[]
}

export const parseDispatchInput = (raw: unknown): DispatchInput | undefined => {
  if (!isPlainObject(raw) || !isNonEmptyString(raw.notification)) {
    return undefined
  }
  return {
    ...(typeof raw.actor === 'string' ? { actor: raw.actor } : {}),
    ...(attemptOf(raw.attempt) > 0 ? { attempt: attemptOf(raw.attempt) } : {}),
    ...('data' in raw ? { data: raw.data } : {}),
    ...(isPlainObject(raw.doc) ? { doc: raw.doc } : {}),
    ...(typeof raw.event === 'string' ? { event: raw.event } : {}),
    notification: raw.notification,
    ...(Array.isArray(raw.queued)
      ? { queued: raw.queued.filter((entry): entry is string => typeof entry === 'string') }
      : {}),
    ...(raw.recipients === undefined ? {} : { recipients: toLooseRefs(raw.recipients) }),
  }
}

type PendingSend = { channel: string; message: unknown }

const sendKey = (loaded: LoadedUser, channel: string): string => `${refKey(loaded.ref)}|${channel}`

const buildMessage = async (
  notification: ResolvedNotification,
  channel: string,
  input: DispatchInput,
  loaded: LoadedUser,
  payload: Payload,
): Promise<unknown> => {
  if (notification.kind === 'document') {
    const build = notification.messages[channel]
    return build?.({ doc: input.doc ?? {}, payload, user: loaded.user })
  }
  const build = notification.messages[channel]
  return build?.({ data: input.data, payload, user: loaded.user })
}

const messagesForUser = async (args: {
  input: DispatchInput
  loaded: LoadedUser
  notification: ResolvedNotification
  options: ResolvedPayloadNotifyOptions
  payload: Payload
  policy: NotificationPolicy
  queued: ReadonlySet<string>
  storedChoices: unknown
}): Promise<PendingSend[]> => {
  const { input, loaded, notification, options, payload, policy, queued, storedChoices } = args
  let isAdmin: boolean
  try {
    isAdmin = await options.isAdmin(loaded.user)
  } catch (error) {
    payload.logger.error(
      logLine(
        `${notification.key}: isAdmin failed for user ${loaded.ref.id}: ${describeFailure(error, [])}. Skipping this user.`,
      ),
    )
    return []
  }
  const pending: PendingSend[] = []
  const addresses: string[] = []
  for (const channelKey of notification.channels) {
    const channel = options.channels.find(({ key }) => key === channelKey)
    if (!channel || queued.has(sendKey(loaded, channelKey))) {
      continue
    }
    const { enabled } = decideChannel({
      channel: channelKey,
      choice: readChoice(storedChoices, notification.key, channelKey),
      isAdmin,
      notification,
      policy,
    })
    if (!enabled) {
      continue
    }
    try {
      const address = await channel.address(loaded.user)
      if (!isNonEmptyString(address)) {
        continue
      }
      addresses.push(address)
      pending.push({
        channel: channelKey,
        message: jsonCopy(await buildMessage(notification, channelKey, input, loaded, payload)),
      })
    } catch (error) {
      payload.logger.error(
        logLine(
          `${notification.key}: ${channelKey} message for user ${loaded.ref.id} failed: ${describeFailure(error, addresses)}. Skipping this user.`,
        ),
      )
      return []
    }
  }
  return pending
}

const dispatchBatch = async (args: {
  batch: LoadedUser[]
  choices: Map<string, unknown>
  input: DispatchInput
  notification: ResolvedNotification
  options: ResolvedPayloadNotifyOptions
  policy: NotificationPolicy
  queued: Set<string>
  req: PayloadRequest
}): Promise<void> => {
  const { batch, choices, input, notification, options, policy, queued, req } = args
  for (const loaded of batch) {
    const pending = await messagesForUser({
      input,
      loaded,
      notification,
      options,
      payload: req.payload,
      policy,
      queued,
      storedChoices: choices.get(refKey(loaded.ref)),
    })
    for (const { channel, message } of pending) {
      await queueTask(req.payload, undefined, options.queue, SEND_TASK, {
        channel,
        message,
        notification: notification.key,
        user: loaded.ref,
      })
      queued.add(sendKey(loaded, channel))
    }
  }
}

/**
 * Resolves recipients and queues one `notifySend` per user and channel. `queued` holds the sends
 * already queued, and grows as more are.
 */
const runDispatch = async (
  req: PayloadRequest,
  options: ResolvedPayloadNotifyOptions,
  input: DispatchInput | undefined,
  queued: Set<string>,
): Promise<void> => {
  const { payload } = req
  const notification = options.notifications.find(({ key }) => key === input?.notification)
  if (!input || !notification) {
    payload.logger.error(
      logLine(`notifyDispatch: unknown notification ${JSON.stringify(input?.notification)}.`),
    )
    return
  }
  const storedPolicy: StoredPolicy = await readStoredPolicy(payload)
  const policy = effectivePolicy(notification, storedPolicy)
  const batches = recipientBatches({
    ...(input.data === undefined ? {} : { data: input.data }),
    ...(input.doc ? { doc: input.doc } : {}),
    ...(input.recipients ? { explicit: input.recipients } : {}),
    notification,
    options,
    payload,
  })
  for await (const batch of batches) {
    const recipients = batch.filter(({ ref }) => refKey(ref) !== input.actor)
    if (recipients.length === 0) {
      continue
    }
    await dispatchBatch({
      batch: recipients,
      choices: await loadStoredChoices(
        payload,
        recipients.map(({ ref }) => ref),
      ),
      input,
      notification,
      options,
      policy,
      queued,
      req,
    })
  }
}

/**
 * The `notifyDispatch` job. A failure queues a delayed copy of the job that carries the sends
 * already queued, so nobody is messaged twice. The sends are queued without the job's `req`, so
 * each is committed on its own and a failure later in the run cannot roll one back.
 */
export const runDispatchJob = async (req: PayloadRequest, rawInput: unknown): Promise<void> => {
  const { payload } = req
  const options = requireResolvedOptions(payload, 'notifyDispatch')
  if (options.disabled) {
    return
  }
  const input = parseDispatchInput(rawInput)
  const queued = new Set(input?.queued)
  try {
    await runDispatch(req, options, input, queued)
  } catch (error) {
    const previousAttempts = input?.attempt ?? 0
    const retrying = previousAttempts < options.retries
    const label = input?.notification ?? 'notifyDispatch'
    payload.logger.error(
      logLine(
        `${label}: dispatch failed: ${describeFailure(error, [])}. ${retrying ? 'Trying again.' : 'Not trying again.'}`,
      ),
    )
    if (retrying && input) {
      await queueRetry(
        payload,
        {
          input: { ...input, queued: [...queued] },
          label,
          queue: options.queue,
          task: DISPATCH_TASK,
        },
        previousAttempts,
      )
    }
  }
}
