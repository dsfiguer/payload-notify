import type { Field, TaskConfig } from 'payload'

import { runDispatchJob } from './dispatch.js'
import { runSend } from './send.js'
import { DISPATCH_TASK, SEND_TASK } from './state.js'

const dispatchInput: Field[] = [
  { name: 'notification', type: 'text', required: true },
  { name: 'event', type: 'text' },
  { name: 'actor', type: 'text' },
  { name: 'attempt', type: 'number' },
  { name: 'queued', type: 'json' },
  { name: 'doc', type: 'json' },
  { name: 'data', type: 'json' },
  { name: 'recipients', type: 'json' },
]

const sendInput: Field[] = [
  { name: 'notification', type: 'text', required: true },
  { name: 'channel', type: 'text', required: true },
  { name: 'attempt', type: 'number' },
  { name: 'user', type: 'json', required: true },
  { name: 'message', type: 'json' },
]

type NotificationTask = TaskConfig<{ input: object; output: object }>

/** Retries are delayed copies of the job, queued by the handlers, so Payload's own retries stay off. */
export const notificationTasks = (): NotificationTask[] => {
  const retries = 0
  return [
    {
      slug: DISPATCH_TASK,
      handler: async ({ input, req }) => {
        await runDispatchJob(req, input)
        return { output: {} }
      },
      inputSchema: dispatchInput,
      retries,
    },
    {
      slug: SEND_TASK,
      handler: async ({ input, req }) => ({ output: await runSend(req, input) }),
      inputSchema: sendInput,
      outputSchema: [
        { name: 'sent', type: 'checkbox' },
        { name: 'retrying', type: 'checkbox' },
        { name: 'skipped', type: 'text' },
      ],
      retries,
    },
  ]
}
