import type { Payload, PayloadRequest, TypedUser } from 'payload'

import type {
  NotificationDefinitions,
  NotifyRecipients,
  PreferenceChanges,
  Preferences,
} from './types.js'

const notImplemented = (name: string): Error => new Error(`${name}: not implemented`)

export const sendNotification = (
  _definitions: NotificationDefinitions,
  _reqOrPayload: Payload | PayloadRequest,
  _key: string,
  _call: { data?: unknown; to?: NotifyRecipients } | undefined,
): Promise<void> => Promise.reject(notImplemented('notify'))

export const readPreferences = (
  _definitions: NotificationDefinitions,
  _payload: Payload,
  _user: TypedUser,
): Promise<Preferences> => Promise.reject(notImplemented('getPreferences'))

export const writePreferences = (
  _definitions: NotificationDefinitions,
  _payload: Payload,
  _user: TypedUser,
  _changes: PreferenceChanges,
): Promise<Preferences> => Promise.reject(notImplemented('updatePreferences'))
