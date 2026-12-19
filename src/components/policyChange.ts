import type { NotificationPolicy } from '../types.js'

export type PolicyRow = {
  /** `false` when no channel is on by default, so `always` is not offered. */
  alwaysAvailable: boolean
  /** The policy in code, used until an admin saves one. */
  defaultPolicy: NotificationPolicy
  key: string
}

const policies: readonly NotificationPolicy[] = ['off', 'choice', 'always']

export const isPolicy = (value: unknown): value is NotificationPolicy =>
  policies.some((policy) => policy === value)

export const effectivePolicyOf = (
  row: PolicyRow,
  stored: Record<string, unknown>,
): NotificationPolicy => {
  const saved = stored[row.key]
  if (!isPolicy(saved)) {
    return row.defaultPolicy
  }
  return saved === 'always' && !row.alwaysAvailable ? 'choice' : saved
}

/**
 * The value to save after one choice. Other saved rows are written as the page shows them, because
 * the code may have changed since: a notification can be gone, or no longer offer `always`.
 */
export const policyAfterChoice = (
  rows: readonly PolicyRow[],
  stored: Record<string, unknown>,
  chosenKey: string,
  policy: NotificationPolicy,
): Record<string, NotificationPolicy> => ({
  ...Object.fromEntries(
    rows
      .filter(({ key }) => isPolicy(stored[key]))
      .map((row) => [row.key, effectivePolicyOf(row, stored)]),
  ),
  [chosenKey]: policy,
})
