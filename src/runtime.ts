import type { Payload, PayloadRequest } from 'payload'

import { optionError, rejectUnknownKeys } from './errors.js'
import { queueTask } from './queue.js'
import { toLooseRefs } from './refs.js'
import { DISPATCH_TASK, requireResolvedOptions } from './state.js'
import type { NotifyRecipients } from './types.js'
import { jsonCopy } from './typing.js'

const callKeys = ['data', 'to']

export { readPreferences, writePreferences } from './preferences.js'

export const sendNotification = async (
  reqOrPayload: Payload | PayloadRequest,
  key: string,
  call: { data?: unknown; to?: NotifyRecipients } | undefined,
): Promise<void> => {
  const req = 'payload' in reqOrPayload ? reqOrPayload : undefined
  const payload = 'payload' in reqOrPayload ? reqOrPayload.payload : reqOrPayload
  const options = requireResolvedOptions(payload, 'notify')
  if (options.disabled) {
    return
  }
  if (call) {
    rejectUnknownKeys('notify', call, callKeys)
  }
  const notification = options.notifications.find((candidate) => candidate.key === key)
  if (notification?.kind !== 'call') {
    const declared = options.notifications
      .filter(({ kind }) => kind === 'call')
      .map((candidate) => candidate.key)
    throw optionError(
      'notify',
      `unknown notification "${key}"`,
      `Declared with onCall: ${declared.join(', ')}.`,
    )
  }
  if (call?.to === undefined && notification.to === undefined) {
    throw optionError(
      'notify',
      `"${key}" has no recipients`,
      'Pass to, or set it in the definition.',
    )
  }
  const data = jsonCopy(call?.data)
  await queueTask(payload, req, options.queue, DISPATCH_TASK, {
    ...(data === undefined ? {} : { data }),
    notification: key,
    ...(call?.to === undefined ? {} : { recipients: toLooseRefs(call.to) }),
  })
}
