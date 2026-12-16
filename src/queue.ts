import type { Payload, PayloadRequest } from 'payload'

import { loose } from './typing.js'

/**
 * With a `req` the job joins that request's transaction, so a rolled-back save leaves no job. Do not
 * run the job from here: it is not visible to other connections until the transaction commits.
 */
export const queueTask = async (
  payload: Payload,
  req: PayloadRequest | undefined,
  queue: string,
  task: string,
  input: Record<string, unknown>,
  waitUntil?: Date,
): Promise<void> => {
  await loose(payload).jobs.queue({
    input,
    queue,
    ...(req ? { req } : {}),
    task,
    ...(waitUntil ? { waitUntil } : {}),
  })
}
