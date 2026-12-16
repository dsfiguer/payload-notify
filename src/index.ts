import type { Config } from 'payload'

import { resolveOptions, type PayloadNotifyOptions } from './options.js'

export { email, type EmailChannelOptions } from './channels/email.js'
export { defineChannel, type ChannelDefinition } from './channels/define.js'
export {
  whatsapp,
  type WhatsappChannelOptions,
  type WhatsappCredential,
} from './channels/whatsapp.js'
export { PermanentDeliveryError } from './errors.js'
export { html, SafeHtml } from './html.js'
export { defineNotifications, onCall, onDocument } from './notifications.js'
export type {
  ResolvedCallNotification,
  ResolvedChannel,
  ResolvedDocumentNotification,
  ResolvedNotification,
  ResolvedPayloadNotifyOptions,
} from './options.js'
export type {
  CallNotification,
  CallNotificationInput,
  Channel,
  ChannelAddress,
  ChannelMessages,
  ChannelSendArguments,
  DocumentEvent,
  DocumentNotification,
  DocumentNotificationInput,
  EmailMessage,
  Label,
  MessageContextForCall,
  MessageContextForDocument,
  NotificationDefinition,
  NotificationDefinitions,
  NotificationPolicy,
  Notifications,
  NotifyRecipients,
  NotifyUser,
  PreferenceChanges,
  PreferenceChannel,
  PreferenceNotification,
  Preferences,
  RecipientQuery,
  WhatsappMessage,
  WhatsappTemplateMessage,
  WhatsappTextMessage,
} from './types.js'
export type { PayloadNotifyOptions }

export const payloadNotify =
  (input: PayloadNotifyOptions) =>
  (config: Config): Config => {
    resolveOptions(input, config)
    return { ...config }
  }
