import type { CollectionSlug, Payload, PayloadRequest, TypedUser, Where } from 'payload'

export type StoredDocument = { id: number | string } & Record<string, unknown>

export type FoundDocuments = { docs: StoredDocument[] }

/**
 * The Local API calls the plugin makes, typed for any slug. Payload types collection slugs and data
 * from the host's generated types, which the plugin cannot know.
 */
export type LoosePayload = {
  collections: Record<string, { config: { auth?: unknown } } | undefined>
  create: (args: {
    collection: string
    data: Record<string, unknown>
    depth: number
  }) => Promise<StoredDocument>
  delete: (args: {
    collection: string
    depth: number
    req?: PayloadRequest
    where: Where
  }) => Promise<unknown>
  find: (args: {
    collection: string
    depth: number
    limit: number
    pagination?: boolean
    sort?: string
    where: Where
  }) => Promise<FoundDocuments>
  findByID: (args: {
    collection: string
    depth: number
    disableErrors: true
    draft: boolean
    id: number | string
    joins: false
    req: PayloadRequest
    trash: true
  }) => Promise<StoredDocument | null>
  findVersions: (args: {
    collection: string
    depth: number
    limit: number
    pagination: false
    req: PayloadRequest
    sort: string
    where: Where
  }) => Promise<{ docs: { snapshot?: unknown; version: Record<string, unknown> }[] }>
  findGlobal: (args: { depth: number; slug: string }) => Promise<Record<string, unknown>>
  jobs: {
    queue: (args: {
      input: Record<string, unknown>
      queue: string
      req?: PayloadRequest
      task: string
      waitUntil?: Date
    }) => Promise<unknown>
  }
}

export const loose = (payload: Payload): LoosePayload => {
  const untyped: unknown = payload
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return untyped as LoosePayload
}

export const asCollectionSlugs = (slugs: readonly string[]): CollectionSlug[] => {
  const untyped: unknown = [...slugs]
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return untyped as CollectionSlug[]
}

export const asTypedUser = (document: Record<string, unknown>): TypedUser => {
  const untyped: unknown = document
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return untyped as TypedUser
}

/** What a stored job input will look like after the database round trip. */
export const jsonCopy = (value: unknown): unknown => {
  const text = JSON.stringify(value)
  return text === undefined ? undefined : JSON.parse(text)
}
