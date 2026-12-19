import type { TypedUser } from 'payload'

import { isPlainObject, optionError } from './errors.js'

/** A user as the plugin stores it: the collection may be unknown until the plugin resolves it. */
export type LooseUserRef = { collection?: string; id: number | string }

export type UserRef = { collection: string; id: number | string }

export const isId = (value: unknown): value is number | string =>
  typeof value === 'number' || (typeof value === 'string' && value !== '')

const refFrom = (value: unknown): LooseUserRef | undefined => {
  if (isId(value)) {
    return { id: value }
  }
  if (!isPlainObject(value)) {
    return undefined
  }
  if (typeof value.relationTo === 'string') {
    const { value: inner } = value
    const id = isPlainObject(inner) ? inner.id : inner
    return isId(id) ? { collection: value.relationTo, id } : undefined
  }
  if (!isId(value.id)) {
    return undefined
  }
  return {
    ...(typeof value.collection === 'string' ? { collection: value.collection } : {}),
    id: value.id,
  }
}

/** Turns what `to` returned, or `notify()` received, into a flat list of user references. */
export const toLooseRefs = (recipients: unknown): LooseUserRef[] =>
  (Array.isArray(recipients) ? recipients : [recipients]).flatMap((recipient: unknown) => {
    const ref = refFrom(recipient)
    return ref ? [ref] : []
  })

export const refKey = ({ collection, id }: UserRef): string => `${collection}:${id}`

export const resolveCollection = (
  ref: LooseUserRef,
  userCollections: readonly string[],
): string | undefined => {
  if (ref.collection !== undefined) {
    return userCollections.includes(ref.collection) ? ref.collection : undefined
  }
  return userCollections.length === 1 ? userCollections[0] : undefined
}

/** The collection of a user Payload loaded, or the only user collection. */
export const refOfUser = (
  caller: string,
  user: TypedUser,
  userCollections: readonly string[],
): UserRef => {
  const collection: unknown = user.collection
  const id: unknown = user.id
  const resolved = resolveCollection(
    { collection: typeof collection === 'string' ? collection : undefined, id: 0 },
    userCollections,
  )
  if (resolved === undefined || !isId(id)) {
    throw optionError(
      caller,
      'the user is not from a user collection',
      `Pass a user loaded by Payload, from one of: ${userCollections.join(', ')}.`,
    )
  }
  return { collection: resolved, id }
}
