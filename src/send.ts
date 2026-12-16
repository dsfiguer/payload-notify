import type { PayloadRequest, TypedUser } from 'payload'

import { isNonEmptyString, isPlainObject } from './errors.js'
import { describeFailure, isPermanentFailure, logLine } from './log.js'
import type { ResolvedPayloadNotifyOptions } from './options.js'
import { asUser } from './recipients.js'
import { attemptOf, queueRetry } from './retry.js'
import { requireResolvedOptions, SEND_TASK } from './state.js'
import { loose } from './typing.js'

export type SendOutput = { retrying?: boolean; sent: boolean; skipped?: string }

type SendInput = {
  attempt: number
  channel: string
  message: unknown
  notification: string
  user: { collection: string; id: number | string }
}

const parseSendInput = (raw: unknown): SendInput | undefined => {
  if (
    !isPlainObject(raw) ||
    !isNonEmptyString(raw.notification) ||
    !isNonEmptyString(raw.channel) ||
    !isPlainObject(raw.user) ||
    !isNonEmptyString(raw.user.collection) ||
    (typeof raw.user.id !== 'string' && typeof raw.user.id !== 'number')
  ) {
    return undefined
  }
  return {
    attempt: attemptOf(raw.attempt),
    channel: raw.channel,
    message: raw.message,
    notification: raw.notification,
    user: { collection: raw.user.collection, id: raw.user.id },
  }
}

const skipped = (req: PayloadRequest, reason: string): SendOutput => {
  req.payload.logger.error(logLine(`notifySend: ${reason}. Skipped.`))
  return { sent: false, skipped: reason }
}

const loadUser = async (req: PayloadRequest, input: SendInput): Promise<TypedUser | undefined> => {
  const { docs } = await loose(req.payload).find({
    collection: input.user.collection,
    depth: 0,
    limit: 1,
    pagination: false,
    where: { id: { equals: input.user.id } },
  })
  const [document] = docs
  return document ? asUser(document, input.user.collection).user : undefined
}

/**
 * The `notifySend` job. A temporary failure queues a delayed copy of the job with the attempt
 * number instead of throwing: when a task throws, Payload logs the whole job, message included.
 * The log line carries no address and no message.
 */
export const runSend = async (req: PayloadRequest, rawInput: unknown): Promise<SendOutput> => {
  const { payload } = req
  const options: ResolvedPayloadNotifyOptions = requireResolvedOptions(payload, 'notifySend')
  if (options.disabled) {
    return { sent: false, skipped: 'disabled' }
  }
  const input = parseSendInput(rawInput)
  const notification = options.notifications.find(({ key }) => key === input?.notification)
  const channel = options.channels.find(({ key }) => key === input?.channel)
  if (!input || !notification || !channel) {
    return skipped(req, 'the job names a notification or channel that is not configured')
  }
  const hidden: string[] = []
  try {
    const user = await loadUser(req, input)
    if (!user) {
      return skipped(req, `${notification.key}: user ${input.user.id} is missing or in the trash`)
    }
    const address = await channel.address(user)
    if (!isNonEmptyString(address)) {
      return skipped(
        req,
        `${notification.key}: user ${input.user.id} has no ${channel.key} address`,
      )
    }
    hidden.push(address)
    await channel.send({ address, message: input.message, payload })
    return { sent: true }
  } catch (error) {
    const reason = describeFailure(error, hidden)
    const previousAttempts = input.attempt
    const retrying = !isPermanentFailure(error) && previousAttempts < options.retries
    payload.logger.error(
      logLine(
        `${notification.key}: ${channel.key} to user ${input.user.id} failed: ${reason}. ${retrying ? 'Trying again.' : 'Not trying again.'}`,
      ),
    )
    if (!retrying) {
      return { sent: false, skipped: reason }
    }
    await queueRetry(
      payload,
      {
        input: { ...input },
        label: `${notification.key}: ${channel.key} to user ${input.user.id}`,
        queue: options.queue,
        task: SEND_TASK,
      },
      previousAttempts,
    )
    return { retrying: true, sent: false }
  }
}
