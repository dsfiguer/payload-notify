import type { CollectionBeforeDeleteHook, PayloadRequest } from 'payload'

import type { ResolvedPayloadNotifyOptions } from './options.js'
import { loose, type StoredDocument } from './typing.js'

/** Payload guards these on auth collections with field access, which a full-access read skips. */
const credentialFields = ['apiKey', 'apiKeyIndex', 'sessions']

/**
 * Payload removes the fields the saving user cannot read before it runs `afterChange` and
 * `afterDelete`. The recipients are other people, so the document is read again with full access.
 * The result is stored in a job: relationships are ids, and hidden fields and credentials stay out.
 */
export const readFullDocument = async (
  req: PayloadRequest,
  collection: string,
  id: number | string,
  draft: boolean,
): Promise<Record<string, unknown> | undefined> => {
  const document = await loose(req.payload).findByID({
    id,
    collection,
    depth: 0,
    disableErrors: true,
    draft,
    joins: false,
    req,
    trash: true,
  })
  if (!document) {
    return undefined
  }
  const isAuthCollection = Boolean(loose(req.payload).collections[collection]?.config.auth)
  return isAuthCollection ? withoutCredentials(document) : document
}

const withoutCredentials = (document: StoredDocument): Record<string, unknown> =>
  Object.fromEntries(Object.entries(document).filter(([name]) => !credentialFields.includes(name)))

/**
 * The status the last save left, for a save whose `select` left `_status` out of the hook's `doc`.
 * The hook's `data` cannot tell: at Payload 3.65 a draft save over a published document has
 * `published` there. Publishing one locale also stores a draft snapshot, so a snapshot means published.
 */
export const statusOfLastSave = async (
  req: PayloadRequest,
  collection: string,
  id: number | string,
): Promise<unknown> => {
  const { docs } = await loose(req.payload).findVersions({
    collection,
    depth: 0,
    limit: 1,
    pagination: false,
    req,
    sort: '-updatedAt',
    where: { parent: { equals: id } },
  })
  const [latest] = docs
  return latest?.snapshot === true ? 'published' : latest?.version._status
}

const beforeDeletion = new WeakMap<PayloadRequest, Map<string, Record<string, unknown>>>()

const documentKey = (collection: string, id: number | string): string => `${collection}:${id}`

/** Keeps the full document for `afterDelete`, when it can no longer be read. */
export const rememberBeforeDelete =
  (options: ResolvedPayloadNotifyOptions, slug: string): CollectionBeforeDeleteHook =>
  async ({ context, id, req }) => {
    if (options.disabled || context.skipNotifications === true) {
      return
    }
    const document = await readFullDocument(req, slug, id, false)
    if (document) {
      const remembered = beforeDeletion.get(req) ?? new Map<string, Record<string, unknown>>()
      remembered.set(documentKey(slug, id), document)
      beforeDeletion.set(req, remembered)
    }
  }

export const takeDeletedDocument = (
  req: PayloadRequest,
  collection: string,
  id: number | string,
): Record<string, unknown> | undefined => {
  const remembered = beforeDeletion.get(req)
  const document = remembered?.get(documentKey(collection, id))
  remembered?.delete(documentKey(collection, id))
  return document
}
