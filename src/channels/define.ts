import type { TypedUser } from 'payload'

import { kindOf, optionError, rejectUnknownKeys } from '../errors.js'
import type { Channel, ChannelAddress, ChannelSendArguments, MessageOf } from '../types.js'
export type ChannelDefinition<Key extends string> = {
  /** Where this channel gets its address for a user. Return `null` when there is none. */
  address: (user: TypedUser) => ChannelAddress | Promise<ChannelAddress>
  /** Whether a notification sends on this channel before the user chooses. Default: `false`. */
  defaultOn?: boolean
  /** Name of the channel in `messages`, `defaults` and the preferences. Letters and digits, starting with a letter. */
  key: Key
  /** Name shown to users. */
  label: string
  /**
   * Delivers one message. Throw `PermanentDeliveryError` when trying again cannot help. Any other
   * error is retried.
   */
  send: (delivery: ChannelSendArguments<MessageOf<Key>>) => Promise<void>
}

const channelKeyPattern = /^[a-z][a-zA-Z0-9]*$/

/**
 * Makes a channel. Add its message type to `ChannelMessages` to type `messages` in notifications.
 */
export const defineChannel = <const Key extends string>(
  definition: ChannelDefinition<Key>,
): Channel<Key, MessageOf<Key>> => {
  rejectUnknownKeys('defineChannel', definition, ['address', 'defaultOn', 'key', 'label', 'send'])
  if (typeof definition.key !== 'string' || !channelKeyPattern.test(definition.key)) {
    throw optionError(
      'defineChannel.key',
      `invalid key ${JSON.stringify(definition.key)}`,
      'Use camelCase letters and digits, starting with a letter.',
    )
  }
  const path = `channels.${definition.key}`
  if (typeof definition.label !== 'string' || definition.label.trim() === '') {
    throw optionError(`${path}.label`, 'is required', 'Pass the name users will see.')
  }
  if (definition.defaultOn !== undefined && typeof definition.defaultOn !== 'boolean') {
    throw optionError(
      `${path}.defaultOn`,
      `expected a boolean, received ${kindOf(definition.defaultOn)}`,
      'Pass true or false.',
    )
  }
  if (typeof definition.address !== 'function') {
    throw optionError(
      `${path}.address`,
      'is required',
      'Pass a function that returns the address of a user.',
    )
  }
  if (typeof definition.send !== 'function') {
    throw optionError(`${path}.send`, 'is required', 'Pass a function that delivers one message.')
  }
  return {
    address: definition.address,
    defaultOn: definition.defaultOn ?? false,
    key: definition.key,
    label: definition.label,
    send: definition.send,
  }
}
