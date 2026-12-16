import type { Payload } from 'payload'

import { optionError } from './errors.js'
import type { ResolvedPayloadNotifyOptions } from './options.js'

/** Where the plugin keeps its resolved options in `config.custom`. */
export const CUSTOM_KEY = 'payloadNotify'

export const findResolvedOptions = (payload: Payload): ResolvedPayloadNotifyOptions | undefined => {
  const stored: unknown = payload.config.custom?.[CUSTOM_KEY]
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return stored === undefined ? undefined : (stored as ResolvedPayloadNotifyOptions)
}

export const requireResolvedOptions = (
  payload: Payload,
  caller: string,
): ResolvedPayloadNotifyOptions => {
  const options = findResolvedOptions(payload)
  if (!options) {
    throw optionError(
      caller,
      'the plugin is not in this Payload config',
      'Add payloadNotify() to plugins.',
    )
  }
  return options
}

export const PREFERENCES_SLUG = 'notification-preferences'
export const SETTINGS_SLUG = 'notification-settings'
export const DISPATCH_TASK = 'notifyDispatch'
export const SEND_TASK = 'notifySend'
