import type { CollectionSlug } from 'payload'

import { readPreferences, sendNotification, writePreferences } from './runtime.js'
import {
  type CallNotification,
  type CallNotificationInput,
  type DocumentNotification,
  type DocumentNotificationInput,
  NOTIFICATIONS_BRAND,
  type Notifications,
  type NotificationDefinitions,
} from './types.js'

/**
 * A notification fired by a document event. `collection` types `doc` in every function. Without
 * generated Payload types, `doc` is a plain document.
 */
export const onDocument = <Slug extends CollectionSlug>(
  notification: DocumentNotificationInput<Slug>,
): DocumentNotification<Slug> => ({ ...notification, kind: 'document' })

/**
 * A notification sent by `notifications.notify()`. `Data` types the `data` argument of `notify`
 * and of every function. `to` here is optional. Without it, `notify` must pass `to`.
 */
export function onCall<Data = undefined>(
  notification: CallNotificationInput<Data> & {
    to: NonNullable<CallNotificationInput<Data>['to']>
  },
): CallNotification<NoInfer<Data>, true>
export function onCall<Data = undefined>(
  notification: CallNotificationInput<Data> & { to?: undefined },
): CallNotification<NoInfer<Data>, false>
export function onCall<Data>(notification: CallNotificationInput<Data>): CallNotification<Data> {
  return { ...notification, kind: 'call' }
}

/**
 * Declares the notifications. Pass the result to `payloadNotify` and call `.notify()`,
 * `.getPreferences()` or `.updatePreferences()` on it from server code.
 */
export const defineNotifications = <const Declaration extends NotificationDefinitions>(
  declaration: Declaration,
): Notifications<Declaration> => ({
  brand: NOTIFICATIONS_BRAND,
  definitions: declaration,
  getPreferences: (payload, user) => readPreferences(declaration, payload, user),
  notify: (reqOrPayload, key, ...call) => sendNotification(declaration, reqOrPayload, key, call[0]),
  updatePreferences: (payload, user, changes) =>
    writePreferences(declaration, payload, user, changes),
})
