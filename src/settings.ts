import type { Payload, TypedUser } from 'payload'

import { readPreferences } from './preferences.js'
import { requireResolvedOptions } from './state.js'
import type { Preferences } from './types.js'

export type PreferencesViewData = {
  adminRoute: string
  isAdmin: boolean
  preferences: Preferences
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
