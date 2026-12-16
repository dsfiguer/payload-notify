import type { Payload } from 'payload'

import { describeFailure, logLine } from './log.js'
import { queueTask } from './queue.js'

const FIRST_RETRY_DELAY_MILLISECONDS = 30_000

/** How many times the job has already failed. Counted in the job input, not by Payload. */
export const attemptOf = (raw: unknown): number =>
  typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : 0

/**
 * Retries are new delayed jobs, not thrown errors: when a task throws, Payload logs the whole job,
 * message included. The job is queued without the job's `req`, so it is committed on its own.
 * Only a failure to queue the retry throws, with no cause, because causes carry addresses.
 */
export const queueRetry = async (
  payload: Payload,
  details: { input: Record<string, unknown>; label: string; queue: string; task: string },
  previousAttempts: number,
): Promise<void> => {
  const { input, label, queue, task } = details
  const waitUntil = new Date(Date.now() + FIRST_RETRY_DELAY_MILLISECONDS * 2 ** previousAttempts)
  try {
    await queueTask(
      payload,
      undefined,
      queue,
      task,
      { ...input, attempt: previousAttempts + 1 },
      waitUntil,
    )
  } catch (error) {
    const reason = describeFailure(error, [])
    payload.logger.error(logLine(`${label}: could not queue the retry: ${reason}.`))
    // oxlint-disable-next-line eslint/preserve-caught-error
    throw new Error(`${label}: could not queue the retry: ${reason}`)
  }
}
