import type { Payload, TypedUser } from 'payload'

import { isPlainObject } from './errors.js'
import { logLine } from './log.js'
import type { ResolvedNotification, ResolvedPayloadNotifyOptions } from './options.js'
import { type LooseUserRef, refKey, resolveCollection, toLooseRefs, type UserRef } from './refs.js'
import type { RecipientQuery } from './types.js'
import { asTypedUser, loose, type StoredDocument } from './typing.js'

export const RECIPIENT_PAGE_SIZE = 100

export type LoadedUser = { ref: UserRef; user: TypedUser }

export const asUser = (document: StoredDocument, collection: string): LoadedUser => ({
  ref: { collection, id: document.id },
  user: asTypedUser({ ...document, collection }),
})

const chunk = <Item>(items: readonly Item[], size: number): Item[][] => {
  const chunks: Item[][] = []
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size))
  }
  return chunks
}

/** Trashed users are not found, so they are skipped. */
const loadUsersById = async (
  payload: Payload,
  collection: string,
  ids: readonly (number | string)[],
): Promise<LoadedUser[]> => {
  const { docs } = await loose(payload).find({
    collection,
    depth: 0,
    limit: ids.length,
    pagination: false,
    where: { id: { in: [...ids] } },
  })
  return docs.map((document) => asUser(document, collection))
}

const logUnresolved = (payload: Payload, key: string, ref: LooseUserRef): void => {
  payload.logger.error(
    logLine(
      ref.collection === undefined
        ? `${key}: recipient ${ref.id} has no collection. Return { relationTo, value } because there are several user collections.`
        : `${key}: recipient ${ref.id} is not in a user collection ("${ref.collection}").`,
    ),
  )
}

async function* batchesOfRefs(
  payload: Payload,
  options: ResolvedPayloadNotifyOptions,
  key: string,
  refs: readonly LooseUserRef[],
): AsyncGenerator<LoadedUser[]> {
  const idsByCollection = new Map<string, (number | string)[]>()
  const seen = new Set<string>()
  for (const ref of refs) {
    const collection = resolveCollection(ref, options.userCollections)
    if (collection === undefined) {
      logUnresolved(payload, key, ref)
      continue
    }
    if (!seen.has(refKey({ collection, id: ref.id }))) {
      seen.add(refKey({ collection, id: ref.id }))
      idsByCollection.set(collection, [...(idsByCollection.get(collection) ?? []), ref.id])
    }
  }
  for (const [collection, ids] of idsByCollection) {
    for (const page of chunk(ids, RECIPIENT_PAGE_SIZE)) {
      yield await loadUsersById(payload, collection, page)
    }
  }
}

async function* batchesOfQuery(
  payload: Payload,
  options: ResolvedPayloadNotifyOptions,
  query: RecipientQuery,
): AsyncGenerator<LoadedUser[]> {
  // resolveOptions requires `collection` when there are several user collections.
  const collection = query.collection ?? options.userCollections[0]
  if (collection === undefined) {
    return
  }
  // Continues after the last id, not by page number: a user who stops matching during the run would
  // shift the pages, and someone else would be skipped.
  let lastId: number | string | undefined
  for (;;) {
    const { docs } = await loose(payload).find({
      collection,
      depth: 0,
      limit: RECIPIENT_PAGE_SIZE,
      pagination: false,
      sort: 'id',
      where:
        lastId === undefined
          ? query.where
          : { and: [query.where, { id: { greater_than: lastId } }] },
    })
    yield docs.map((document) => asUser(document, collection))
    lastId = docs.at(-1)?.id
    if (lastId === undefined || docs.length < RECIPIENT_PAGE_SIZE) {
      return
    }
  }
}

/** Recipients in batches of at most 100, loaded from the database, without duplicates. */
export async function* recipientBatches(args: {
  data?: unknown
  doc?: Record<string, unknown>
  explicit?: readonly LooseUserRef[]
  notification: ResolvedNotification
  options: ResolvedPayloadNotifyOptions
  payload: Payload
}): AsyncGenerator<LoadedUser[]> {
  const { data, doc, explicit, notification, options, payload } = args
  const seen = new Set<string>()
  const unseen = (batch: LoadedUser[]): LoadedUser[] =>
    batch.filter(({ ref }) => {
      const key = refKey(ref)
      if (seen.has(key)) {
        return false
      }
      seen.add(key)
      return true
    })

  let source: AsyncGenerator<LoadedUser[]>
  if (explicit) {
    source = batchesOfRefs(payload, options, notification.key, explicit)
  } else if (notification.to === undefined) {
    return
  } else if (typeof notification.to === 'function') {
    const returned =
      notification.kind === 'document'
        ? await notification.to({ doc: doc ?? {}, payload })
        : await notification.to({ data, payload })
    source = batchesOfRefs(payload, options, notification.key, toLooseRefs(returned))
  } else if (isPlainObject(notification.to)) {
    source = batchesOfQuery(payload, options, notification.to)
  } else {
    return
  }
  for await (const batch of source) {
    const fresh = unseen(batch)
    if (fresh.length > 0) {
      yield fresh
    }
  }
}
