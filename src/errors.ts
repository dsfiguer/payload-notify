export const PACKAGE_NAME = '@dsfiguer/payload-notify'

export const optionError = (option: string, problem: string, fix: string): Error =>
  new Error(`[${PACKAGE_NAME}] ${option}: ${problem}.${fix === '' ? '' : ` ${fix}`}`)

/**
 * Throw this from `Channel.send` when trying again cannot help, for example a malformed message
 * or an address the service rejects. Any other error is treated as temporary and retried.
 */
export class PermanentDeliveryError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'PermanentDeliveryError'
  }
}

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

/** Throws for the first key in `input` that is not in `validNames`, with a hint when one is close. */
export const rejectUnknownKeys = (
  path: string,
  input: object,
  validNames: readonly string[],
): void => {
  for (const name of Object.keys(input)) {
    if (!validNames.includes(name)) {
      const closest = validNames.find((validName) => editDistance(name, validName) <= 2)
      const valid = `Valid ${path === '' ? 'options' : 'keys'}: ${validNames.join(', ')}.`
      throw optionError(
        path === '' ? name : `${path}.${name}`,
        path === '' ? 'unknown option' : 'unknown key',
        closest ? `Did you mean "${closest}"? ${valid}` : valid,
      )
    }
  }
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const kindOf = (value: unknown): string => {
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  return typeof value
}

/** Describes a received value without printing objects or secrets. */
export const describeReceived = (value: unknown): string => {
  if (typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return kindOf(value)
}

export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''
