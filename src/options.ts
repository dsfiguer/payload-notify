import type { CollectionSlug } from 'payload'

export type PayloadNotifyOptions = {
  /**
   * Collections that get the example `addedByPlugin` field, as `{ [slug]: true }`.
   */
  collections?: Partial<Record<CollectionSlug, true>>
  /**
   * Turns the plugin's behaviour off. Its collections, fields and admin components stay
   * registered, so the database schema and the import map do not change.
   */
  disabled?: boolean
}

export type ResolvedPayloadNotifyOptions = {
  collections: string[]
  disabled: boolean
}

export const optionError = (option: string, problem: string, fix: string): Error =>
  new Error(`[@dsfiguer/payload-notify] ${option}: ${problem}. ${fix}`)

const defaults: Required<PayloadNotifyOptions> = { collections: {}, disabled: false }

const optionNames = Object.keys(defaults)

const editDistance = (from: string, to: string): number => {
  let previous = Array.from({ length: to.length + 1 }, (_, index) => index)
  for (let row = 1; row <= from.length; row++) {
    const current = [row]
    for (let column = 1; column <= to.length; column++) {
      const substitution = (previous[column - 1] ?? 0) + (from[row - 1] === to[column - 1] ? 0 : 1)
      current.push(
        Math.min((previous[column] ?? 0) + 1, (current[column - 1] ?? 0) + 1, substitution),
      )
    }
    previous = current
  }
  return previous[to.length] ?? 0
}

const rejectUnknownOptions = (input: object): void => {
  for (const name of Object.keys(input)) {
    if (!optionNames.includes(name)) {
      const closest = optionNames.find((optionName) => editDistance(name, optionName) <= 2)
      const valid = `Valid options: ${optionNames.join(', ')}.`
      throw optionError(
        name,
        'unknown option',
        closest ? `Did you mean "${closest}"? ${valid}` : valid,
      )
    }
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const kindOf = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  return typeof value
}

export const resolveOptions = (
  input: PayloadNotifyOptions | undefined,
): ResolvedPayloadNotifyOptions => {
  if (input !== undefined && !isPlainObject(input)) {
    throw optionError(
      'options',
      `expected an object, received ${kindOf(input)}`,
      `Pass { ${optionNames.join(', ')} } or leave it out.`,
    )
  }
  rejectUnknownOptions(input ?? {})
  const { collections = defaults.collections, disabled = defaults.disabled } = input ?? {}

  if (typeof disabled !== 'boolean') {
    throw optionError(
      'disabled',
      `expected a boolean, received ${kindOf(disabled)}`,
      'Pass true or false.',
    )
  }
  if (!isPlainObject(collections)) {
    throw optionError(
      'collections',
      `expected an object, received ${kindOf(collections)}`,
      'Pass { [collectionSlug]: true }.',
    )
  }
  for (const [slug, enabled] of Object.entries(collections)) {
    if (enabled !== true) {
      throw optionError(
        'collections',
        `"${slug}" expected true, received ${String(enabled)}`,
        'Set it to true or remove it.',
      )
    }
  }

  return { collections: Object.keys(collections), disabled }
}
