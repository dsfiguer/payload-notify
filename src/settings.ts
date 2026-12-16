import type { Payload, TypedUser } from 'payload'

import { canBeAlways, effectivePolicy, readStoredPolicy } from './policy.js'
import { readPreferences } from './preferences.js'
import { requireResolvedOptions } from './state.js'
import type { NotificationPolicy, Label, Preferences } from './types.js'

export type SettingsRow = {
  /** `false` when no channel of the notification is on by default, so `always` is not offered. */
  alwaysAvailable: boolean
  /** Keys of the channels the notification offers. */
  channels: string[]
  description?: Label
  key: string
  label: Label
  /** The saved policy, or the one in code. */
  policy: NotificationPolicy
}

export type SettingsPageData = {
  adminRoute: string
  channels: { key: string; label: string }[]
  notifications: SettingsRow[]
}

export type PreferencesViewData = {
  adminRoute: string
  isAdmin: boolean
  preferences: Preferences
}

/** What the notification settings page shows. Needs no user: the global's access guards who may open it. */
export const getSettingsPageData = async (payload: Payload): Promise<SettingsPageData> => {
  const options = requireResolvedOptions(payload, 'getSettingsPageData')
  const stored = await readStoredPolicy(payload)
  return {
    adminRoute: options.adminRoute,
    channels: options.channels.map(({ key, label }) => ({ key, label })),
    notifications: options.notifications.map((notification) => ({
      alwaysAvailable: canBeAlways(notification),
      channels: notification.channels,
      ...(notification.description === undefined ? {} : { description: notification.description }),
      key: notification.key,
      label: notification.label,
      policy: effectivePolicy(notification, stored),
    })),
  }
}

/** What the user's own preferences page shows. The caller still checks that `user` is logged in. */
export const getPreferencesViewData = async (
  payload: Payload,
  user: TypedUser,
): Promise<PreferencesViewData> => {
  const options = requireResolvedOptions(payload, 'getPreferencesViewData')
  const [preferences, isAdmin] = await Promise.all([
    readPreferences(payload, user),
    options.isAdmin(user),
  ])
  return { adminRoute: options.adminRoute, isAdmin, preferences }
}

/** Whether the user may edit the notification settings. */
export const canEditSettings = async (payload: Payload, user: TypedUser): Promise<boolean> =>
  await requireResolvedOptions(payload, 'canEditSettings').isAdmin(user)
