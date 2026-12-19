import type { Payload, TypedUser } from 'payload'

import {
  isNonEmptyString,
  isPlainObject,
  optionError,
  PermanentDeliveryError,
  rejectUnknownKeys,
} from '../errors.js'
import { SafeHtml } from '../html.js'
import { logLine } from '../log.js'
import type { Channel, ChannelAddress, EmailMessage } from '../types.js'
import { defineChannel } from './define.js'

export type EmailChannelOptions = {
  /** The recipient's email address. Default: `user.email`. */
  address?: (user: TypedUser) => ChannelAddress | Promise<ChannelAddress>
}

const defaultAddress = (user: TypedUser): ChannelAddress => {
  const { email } = user
  return typeof email === 'string' ? email : undefined
}

const messageKeys = ['from', 'html', 'replyTo', 'subject', 'text']

const warnAboutIgnoredKeys = (payload: Payload, message: unknown): void => {
  const ignored = isPlainObject(message)
    ? Object.keys(message).filter((key) => !messageKeys.includes(key))
    : []
  if (ignored.length > 0) {
    payload.logger.warn(
      logLine(
        `channels.email: ignored ${ignored.join(', ')} in a message. Valid keys: ${messageKeys.join(', ')}.`,
      ),
    )
  }
}

const bodyText = (name: 'html' | 'text', value: unknown): string | undefined => {
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value === 'string') {
    return value
  }
  if (value instanceof SafeHtml) {
    return value.value
  }
  throw new PermanentDeliveryError(`the email ${name} is not text`)
}

const readMessage = (
  message: unknown,
): { html?: string; text?: string; subject: string } & Pick<EmailMessage, 'from' | 'replyTo'> => {
  if (!isPlainObject(message)) {
    throw new PermanentDeliveryError('the email message is not an object')
  }
  const { from, html, replyTo, subject, text } = message
  if (!isNonEmptyString(subject)) {
    throw new PermanentDeliveryError('the email message has no subject')
  }
  const htmlBody = bodyText('html', html)
  const textBody = bodyText('text', text)
  if (!htmlBody?.trim() && !textBody?.trim()) {
    throw new PermanentDeliveryError('the email message has neither html nor text')
  }
  return {
    ...(typeof from === 'string' ? { from } : {}),
    ...(htmlBody ? { html: htmlBody } : {}),
    ...(typeof replyTo === 'string' ? { replyTo } : {}),
    subject,
    ...(textBody ? { text: textBody } : {}),
  }
}

/**
 * Sends with `payload.sendEmail`, so the host's email adapter is used. On by default.
 */
export const email = (options: EmailChannelOptions = {}): Channel<'email', EmailMessage> => {
  if (!isPlainObject(options)) {
    throw optionError('channels.email', 'expected an object', 'Pass { address } or leave it out.')
  }
  rejectUnknownKeys('channels.email', options, ['address'])
  if (options.address !== undefined && typeof options.address !== 'function') {
    throw optionError(
      'channels.email.address',
      'expected a function',
      'Pass (user) => the email address, or leave it out to use user.email.',
    )
  }
  return defineChannel({
    address: options.address ?? defaultAddress,
    defaultOn: true,
    key: 'email',
    label: 'Email',
    send: async ({
      address,
      message,
      payload,
    }: {
      address: string
      message: EmailMessage
      payload: Payload
    }) => {
      const content = readMessage(message)
      warnAboutIgnoredKeys(payload, message)
      await payload.sendEmail({ ...content, to: address })
    },
  })
}
