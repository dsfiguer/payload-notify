import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  PayloadRequest,
  RequestContext,
} from 'payload'

import { describeFailure, logLine } from './log.js'
import type { ResolvedDocumentNotification, ResolvedPayloadNotifyOptions } from './options.js'
import { deletePreferencesOf } from './preferences.js'
import { queueTask } from './queue.js'
import { DISPATCH_TASK } from './state.js'
import type { DocumentEvent } from './types.js'
import { jsonCopy } from './typing.js'

type FiredEvent = { draft: boolean; event: DocumentEvent }

const skipsNotifications = (context: RequestContext): boolean => context.skipNotifications === true

const actorKey = (req: PayloadRequest): string | undefined => {
  const { user } = req
  const collection: unknown = user?.collection
  const id: unknown = user?.id
  return typeof collection === 'string' && (typeof id === 'string' || typeof id === 'number')
    ? `${collection}:${id}`
    : undefined
}

/** `previousDoc` is the latest version when drafts are on, so a publish after a draft edit shows as a change. */
const eventsOfSave = (
  operation: string,
  doc: Record<string, unknown>,
  previousDoc: Record<string, unknown> | undefined,
): FiredEvent[] => {
  if (doc.deletedAt) {
    return previousDoc?.deletedAt ? [] : [{ draft: false, event: 'deleted' }]
  }
  if (previousDoc?.deletedAt) {
    return []
  }
  const events: FiredEvent[] = [
    { draft: doc._status === 'draft', event: operation === 'create' ? 'created' : 'updated' },
  ]
  if (
    doc._status === 'published' &&
    (operation === 'create' || previousDoc?._status !== 'published')
  ) {
    events.push({ draft: false, event: 'published' })
  }
  return events
}

const matchingEvents = (
  notification: ResolvedDocumentNotification,
  fired: readonly FiredEvent[],
): DocumentEvent[] =>
  fired
    .filter(
      ({ draft, event }) => notification.events.includes(event) && (notification.drafts || !draft),
    )
    .map(({ event }) => event)

/** The first matching event for which `when` passes. A `when` that throws is logged, never raised. */
const firstEventThatPasses = async (
  notification: ResolvedDocumentNotification,
  events: readonly DocumentEvent[],
  context: {
    doc: Record<string, unknown>
    previousDoc: Record<string, unknown> | undefined
    req: PayloadRequest
  },
): Promise<DocumentEvent | undefined> => {
  const { when } = notification
  if (!when) {
    return events[0]
  }
  for (const event of events) {
    try {
      if (await when({ ...context, event })) {
        return event
      }
    } catch (error) {
      context.req.payload.logger.error(
        logLine(`${notification.key}: when failed: ${describeFailure(error, [])}. Not sent.`),
      )
    }
  }
  return undefined
}

const queueForEvents = async (
  options: ResolvedPayloadNotifyOptions,
  slug: string,
  fired: readonly FiredEvent[],
  context: {
    doc: Record<string, unknown>
    previousDoc: Record<string, unknown> | undefined
    req: PayloadRequest
  },
): Promise<void> => {
  const { req } = context
  for (const notification of options.notifications) {
    if (notification.kind !== 'document' || notification.collection !== slug) {
      continue
    }
    const events = matchingEvents(notification, fired)
    const event =
      events.length > 0 ? await firstEventThatPasses(notification, events, context) : undefined
    if (event === undefined) {
      continue
    }
    const actor = notification.skipActor ? actorKey(req) : undefined
    await queueTask(req.payload, req, options.queue, DISPATCH_TASK, {
      ...(actor === undefined ? {} : { actor }),
      doc: jsonCopy(context.doc),
      event,
      notification: notification.key,
    })
  }
}

export const afterChangeHook =
  (options: ResolvedPayloadNotifyOptions, slug: string): CollectionAfterChangeHook =>
  async ({ context, doc, operation, previousDoc, req }) => {
    if (options.disabled || skipsNotifications(context)) {
      return doc
    }
    const previous: Record<string, unknown> | undefined =
      operation === 'create' ? undefined : previousDoc
    await queueForEvents(options, slug, eventsOfSave(operation, doc, previous), {
      doc,
      previousDoc: previous,
      req,
    })
    return doc
  }

export const afterDeleteHook =
  (
    options: ResolvedPayloadNotifyOptions,
    slug: string,
    isUserCollection: boolean,
  ): CollectionAfterDeleteHook =>
  async ({ context, doc, id, req }) => {
    if (isUserCollection) {
      await deletePreferencesOf(req.payload, { collection: slug, id }, req)
    }
    if (options.disabled || skipsNotifications(context) || doc.deletedAt) {
      return doc
    }
    await queueForEvents(options, slug, [{ draft: false, event: 'deleted' }], {
      doc,
      previousDoc: undefined,
      req,
    })
    return doc
  }
