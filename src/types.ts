import type {
  CollectionSlug,
  DataFromCollectionSlug,
  Payload,
  PayloadRequest,
  TypedUser,
  Where,
} from 'payload'

import type { SafeHtml } from './html.js'

/** Text, or one text per language code. */
export type Label = string | Record<string, string>

export type NotificationPolicy = 'always' | 'choice' | 'off'

export type DocumentEvent = 'created' | 'deleted' | 'published' | 'updated'

export type EmailMessage = {
  /** Sender. Defaults to the email adapter's default address. */
  from?: string
  replyTo?: string
  subject: string
} & ({ html: SafeHtml | string; text?: string } | { html?: SafeHtml | string; text: string })

export type WhatsappTemplateMessage = {
  /** Passed to Meta unchanged, for headers and buttons. */
  components?: readonly Record<string, unknown>[]
  /** Language code of the approved template, for example `en_US`. */
  language: string
  /** Name of the approved template. */
  template: string
  /** A list fills `{{1}}`, `{{2}}`. An object fills named variables. */
  variables?: Record<string, number | string> | readonly (number | string)[]
}

export type WhatsappTextMessage = {
  /** Free text. Meta delivers it only inside the 24-hour window after the user last wrote. */
  text: string
}

export type WhatsappMessage = WhatsappTemplateMessage | WhatsappTextMessage

/**
 * The message each channel takes. Add a key for your own channel to type `messages`:
 *
 * ```ts
 * declare module '@dsfiguer/payload-notify' {
 *   interface ChannelMessages {
 *     sms: { body: string }
 *   }
 * }
 * ```
 */
export interface ChannelMessages {
  email: EmailMessage
  whatsapp: WhatsappMessage
}

export type MessageOf<Key extends string> = Key extends keyof ChannelMessages
  ? ChannelMessages[Key]
  : unknown

/** What `Channel.address` may return. `null`, `undefined` and `''` mean the user has no address. */
export type ChannelAddress = null | string | undefined

export type ChannelSendArguments<Message = unknown> = {
  /** The value `address` returned for the recipient. */
  address: string
  message: Message
  payload: Payload
}

export type Channel<Key extends string = string, Message = unknown> = {
  /** Where this channel gets its address for a user. Keep it free of side effects. */
  readonly address: (user: TypedUser) => ChannelAddress | Promise<ChannelAddress>
  /** Whether a notification sends on this channel before the user chooses. */
  readonly defaultOn: boolean
  readonly key: Key
  /** Name shown to users. */
  readonly label: string
  /**
   * Delivers one message. Throw `PermanentDeliveryError` when trying again cannot help. Any other
   * error is retried.
   */
  send(delivery: ChannelSendArguments<Message>): Promise<void>
}

export type MessageContextForDocument<Slug extends CollectionSlug> = {
  doc: DataFromCollectionSlug<Slug>
  payload: Payload
  user: TypedUser
}

export type MessageContextForCall<Data> = {
  data: Data
  payload: Payload
  user: TypedUser
}

type MessageFunction<Context, Message> = (context: Context) => Message | Promise<Message>

export type MessageFunctions<Context> = {
  [Key in keyof ChannelMessages]?: MessageFunction<Context, ChannelMessages[Key]>
} & {
  [Key: string]: MessageFunction<Context, unknown> | undefined
}

/** A user as an id, a document, `{ relationTo, value }`, or a list of these. */
export type NotifyUser =
  | { relationTo: CollectionSlug; value: number | string | TypedUser }
  | number
  | string
  | TypedUser

export type NotifyRecipients = null | NotifyUser | readonly NotifyUser[] | undefined

export type RecipientQuery = {
  /** Auth collection to search. Required when there are several user collections. */
  collection?: CollectionSlug
  where: Where
}

type RecipientFunction<Context> = (
  context: Context & { payload: Payload },
) => NotifyRecipients | Promise<NotifyRecipients>

type NotificationFields<Context> = {
  /** Which channels are on before the user chooses. Default: email on, every other channel off. */
  defaults?: Partial<Record<string, boolean>>
  /** Shown under the label. */
  description?: Label
  /** Shown to users. */
  label: Label
  /** One function per channel. The channels listed here are the ones this notification offers. */
  messages: MessageFunctions<Context>
  /** What non-admins get until an admin changes it. Default: `'choice'`. */
  policy?: NotificationPolicy
}

export type DocumentNotificationInput<Slug extends CollectionSlug> = NotificationFields<
  MessageContextForDocument<Slug>
> & {
  /** The collection to watch. Types `doc`. */
  collection: Slug
  /** Also fire `created` and `updated` for draft saves. Default: `false`. */
  drafts?: boolean
  /** `published` needs drafts on the collection. */
  event: DocumentEvent | readonly DocumentEvent[]
  /** Do not notify the user who made the change. Default: `false`. */
  skipActor?: boolean
  /** Who gets it. */
  to: RecipientFunction<{ doc: DataFromCollectionSlug<Slug> }> | RecipientQuery
  /** Extra condition. Default: always. */
  when?: (context: {
    doc: DataFromCollectionSlug<Slug>
    event: DocumentEvent
    previousDoc: DataFromCollectionSlug<Slug> | undefined
    req: PayloadRequest
  }) => boolean | Promise<boolean>
}

/**
 * The collection slug is a plain string here so definitions for different collections share one
 * type. `Slug` only types the functions.
 */
export type DocumentNotification<Slug extends CollectionSlug = CollectionSlug> = Omit<
  DocumentNotificationInput<Slug>,
  'collection'
> & {
  collection: string
  kind: 'document'
}

export type CallNotificationInput<Data> = NotificationFields<MessageContextForCall<Data>> & {
  /** Who gets it, unless `notify()` passes `to`. */
  to?: RecipientFunction<{ data: Data }> | RecipientQuery
}

/** `HasTo` is `true` when the definition names the recipients itself. */
export type CallNotification<Data = undefined, HasTo extends boolean = boolean> = Omit<
  CallNotificationInput<Data>,
  'to'
> & {
  /** Type only: carries `Data` to `notify()`. */
  dataType?: (data: Data) => void
  kind: 'call'
} & (HasTo extends true
    ? { to: RecipientFunction<{ data: Data }> | RecipientQuery }
    : { to?: undefined })

/** What `defineNotifications` accepts for one notification. */
// oxlint-disable-next-line typescript/no-explicit-any
export type NotificationDefinition = CallNotification<never> | DocumentNotification<any>

export type NotificationDefinitions = Record<string, NotificationDefinition>

type CallKeys<Declaration extends NotificationDefinitions> = {
  [Key in keyof Declaration]: Declaration[Key] extends { kind: 'call' } ? Key : never
}[keyof Declaration] &
  string

type NotifyArguments<Definition> = Definition extends {
  dataType?: (data: infer Data) => void
}
  ? (Definition extends { to: unknown } ? { to?: NotifyRecipients } : { to: NotifyRecipients }) &
      (undefined extends Data ? { data?: Data } : { data: Data })
  : never

export type PreferenceChannel = {
  /** `false` when the user has no address for this channel, for example no phone number. */
  available: boolean
  key: string
  label: string
}

export type PreferenceNotification = {
  channels: Record<string, { enabled: boolean; locked: boolean }>
  description?: Label
  key: string
  label: Label
}

export type Preferences = {
  channels: PreferenceChannel[]
  /** Notifications that are off for the user are left out. */
  notifications: PreferenceNotification[]
}

/** `{ orderPaid: { whatsapp: true } }`. Only what is sent is saved. */
export type PreferenceChanges<
  Declaration extends NotificationDefinitions = NotificationDefinitions,
> = {
  [Key in keyof Declaration]?: Partial<Record<string, boolean>>
}

export const NOTIFICATIONS_BRAND = 'payload-notify:notifications'

/** What the plugin option accepts: the result of `defineNotifications`. */
export type NotificationsHandle = {
  readonly brand: typeof NOTIFICATIONS_BRAND
  readonly definitions: NotificationDefinitions
}

export type Notifications<Declaration extends NotificationDefinitions> = NotificationsHandle & {
  readonly definitions: Declaration
  /** Preferences of one user, as the preferences API returns them. */
  getPreferences: (payload: Payload, user: TypedUser) => Promise<Preferences>
  /**
   * Sends an `onCall` notification. With a `req` it joins that request's transaction. Throws when
   * the key is unknown or there are no recipients.
   */
  notify: <Key extends CallKeys<Declaration>>(
    reqOrPayload: Payload | PayloadRequest,
    key: Key,
    ...call: {} extends NotifyArguments<Declaration[Key]>
      ? [call?: NotifyArguments<Declaration[Key]>]
      : [call: NotifyArguments<Declaration[Key]>]
  ) => Promise<void>
  /** Saves choices for one user and returns the result of `getPreferences`. All or nothing. */
  updatePreferences: (
    payload: Payload,
    user: TypedUser,
    changes: PreferenceChanges<Declaration>,
  ) => Promise<Preferences>
}

/** Message builders with the context typed loosely, for the code that sends. */
export type DocumentMessageBuilder = (context: {
  doc: Record<string, unknown>
  payload: Payload
  user: TypedUser
}) => unknown

export type CallMessageBuilder = (context: {
  data: unknown
  payload: Payload
  user: TypedUser
}) => unknown
