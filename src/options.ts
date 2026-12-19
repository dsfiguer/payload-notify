import type {
  CollectionConfig,
  CollectionSlug,
  Config,
  Payload,
  PayloadRequest,
  TypedUser,
} from 'payload'

import { email } from './channels/email.js'
import {
  describeReceived,
  isNonEmptyString,
  isPlainObject,
  kindOf,
  optionError,
  rejectUnknownKeys,
} from './errors.js'
import {
  type CallMessageBuilder,
  type Channel,
  type DocumentEvent,
  type DocumentMessageBuilder,
  type Label,
  NOTIFICATIONS_BRAND,
  type NotificationPolicy,
  type NotificationsHandle,
  type NotifyRecipients,
  type RecipientQuery,
} from './types.js'

export { optionError } from './errors.js'

export type PayloadNotifyOptions = {
  /**
   * Label of the nav group that holds both notification pages. Default: `'Notifications'`.
   */
  adminGroup?: string
  /**
   * Admin path of the user's own preferences page. Starts with `/`. Default: `'/notifications'`.
   */
  adminRoute?: string
  /**
   * The ways to deliver. At least one, with unique keys. Default: `[email()]`.
   */
  channels?: readonly Channel<string, never>[]
  /**
   * Turns the plugin's behaviour off: hooks queue nothing and `notify()` returns without queuing.
   * The collection, global, job tasks, admin view and import-map entries stay registered, so the
   * database schema and the import map do not change. Default: `false`.
   */
  disabled?: boolean
  /**
   * Who may edit the notification settings and is exempt from them. Required.
   */
  isAdmin: (user: TypedUser) => boolean | Promise<boolean>
  /**
   * The notifications: the result of `defineNotifications()`. Required.
   */
  notifications: NotificationsHandle
  /**
   * Payload jobs queue that carries the sends. Default: `'default'`.
   */
  queue?: string
  /**
   * Extra attempts after a temporary failure, with exponential delay from 30 seconds. Default: `3`.
   */
  retries?: number
  /**
   * Collections whose users can receive notifications. Each needs `auth`. Default: every
   * collection with `auth`.
   */
  userCollections?: CollectionSlug[]
}

export type ResolvedChannel = Channel

export type ResolvedRecipientFunction<Context> = (
  context: Context & { payload: Payload },
) => NotifyRecipients | Promise<NotifyRecipients>

type ResolvedNotificationBase = {
  /** Keys of the channels this notification offers, in the order of its `messages`. */
  channels: string[]
  /** Whether each offered channel is on before the user chooses. */
  defaults: Record<string, boolean>
  description?: Label
  key: string
  label: Label
  policy: NotificationPolicy
}

export type ResolvedDocumentNotification = {
  collection: string
  drafts: boolean
  events: DocumentEvent[]
  kind: 'document'
  messages: Record<string, DocumentMessageBuilder>
  skipActor: boolean
  to: RecipientQuery | ResolvedRecipientFunction<{ doc: Record<string, unknown> }>
  when?: (context: {
    doc: Record<string, unknown>
    event: DocumentEvent
    previousDoc: Record<string, unknown> | undefined
    req: PayloadRequest
  }) => boolean | Promise<boolean>
} & ResolvedNotificationBase

export type ResolvedCallNotification = {
  kind: 'call'
  messages: Record<string, CallMessageBuilder>
  to?: RecipientQuery | ResolvedRecipientFunction<{ data: unknown }>
} & ResolvedNotificationBase

export type ResolvedNotification = ResolvedCallNotification | ResolvedDocumentNotification

export type ResolvedPayloadNotifyOptions = {
  adminGroup: string
  adminRoute: string
  channels: ResolvedChannel[]
  disabled: boolean
  isAdmin: (user: TypedUser) => boolean | Promise<boolean>
  /** In declaration order. */
  notifications: ResolvedNotification[]
  queue: string
  retries: number
  /** Slugs of auth collections that can receive notifications. */
  userCollections: string[]
}

const defaults = {
  adminGroup: 'Notifications',
  adminRoute: '/notifications',
  disabled: false,
  queue: 'default',
  retries: 3,
}

const optionNames = [
  'adminGroup',
  'adminRoute',
  'channels',
  'disabled',
  'isAdmin',
  'notifications',
  'queue',
  'retries',
  'userCollections',
]

const MAX_KEY_LENGTH = 64
const camelCaseKey = /^[a-z][a-zA-Z0-9]*$/
const documentEvents: readonly DocumentEvent[] = ['created', 'updated', 'published', 'deleted']
const policies: readonly NotificationPolicy[] = ['off', 'choice', 'always']
const sharedKeys = ['defaults', 'description', 'label', 'messages', 'policy', 'to']
const documentKeys = [...sharedKeys, 'collection', 'drafts', 'event', 'skipActor', 'when']
const recipientQueryKeys = ['collection', 'where']

/** The collection Payload adds when the config has no auth collection and no `admin.user`. */
export const payloadDefaultUsers = (config: Config): CollectionConfig | undefined =>
  config.admin?.user || config.collections?.some(({ auth }) => auth)
    ? undefined
    : { slug: 'users', admin: { useAsTitle: 'email' }, auth: true, fields: [] }

const quotedOr = (names: readonly string[]): string =>
  `${names
    .slice(0, -1)
    .map((name) => `"${name}"`)
    .join(', ')} or "${names.at(-1)}"`

// oxlint-disable-next-line typescript/no-unnecessary-type-parameters
const looselyTyped = <Loose>(value: unknown): Loose =>
  // The definition types functions per collection or data type; the plugin calls them with the
  // values it builds from that same declaration.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  value as Loose

const validateLabel = (path: string, value: unknown, required: boolean): Label | undefined => {
  if (value === undefined && !required) {
    return undefined
  }
  if (value === undefined || value === '') {
    throw optionError(path, 'is required', 'Pass the name users will see.')
  }
  if (typeof value === 'string') {
    return value
  }
  if (
    isPlainObject(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every(isNonEmptyString)
  ) {
    return looselyTyped<Record<string, string>>(value)
  }
  throw optionError(
    path,
    `received ${describeReceived(value)}`,
    'Pass a string, or { [language]: string } with a text for each language.',
  )
}

const validateRecipients = (
  path: string,
  value: unknown,
  userCollections: readonly string[],
): RecipientQuery | ResolvedRecipientFunction<never> => {
  if (typeof value === 'function') {
    return looselyTyped<ResolvedRecipientFunction<never>>(value)
  }
  if (!isPlainObject(value)) {
    throw optionError(
      path,
      `received ${describeReceived(value)}`,
      'Pass a function that returns users, or { where }.',
    )
  }
  rejectUnknownKeys(path, value, recipientQueryKeys)
  if (!isPlainObject(value.where)) {
    throw optionError(`${path}.where`, 'is required', 'Pass a Payload where query.')
  }
  const { collection, where } = value
  if (collection === undefined && userCollections.length > 1) {
    throw optionError(
      `${path}.collection`,
      'is required because there are several user collections',
      `Use one of: ${userCollections.join(', ')}.`,
    )
  }
  if (collection !== undefined) {
    if (typeof collection !== 'string' || !userCollections.includes(collection)) {
      throw optionError(
        `${path}.collection`,
        `received ${describeReceived(collection)}`,
        `Use one of the user collections: ${userCollections.join(', ')}.`,
      )
    }
  }
  return looselyTyped<RecipientQuery>({
    ...(collection === undefined ? {} : { collection }),
    where,
  })
}

type ValidationContext = {
  channels: readonly ResolvedChannel[]
  collections: readonly CollectionConfig[]
  userCollections: readonly string[]
}

const validateMessages = (
  path: string,
  messages: unknown,
  context: ValidationContext,
): { channelKeys: string[]; functions: Record<string, unknown> } => {
  if (!isPlainObject(messages) || Object.keys(messages).length === 0) {
    throw optionError(`${path}.messages`, 'has no messages', 'Add one for at least one channel.')
  }
  const configured = context.channels.map(({ key }) => key)
  const functions: Record<string, unknown> = {}
  for (const [channelKey, message] of Object.entries(messages)) {
    if (!configured.includes(channelKey)) {
      throw optionError(
        `${path}.messages.${channelKey}`,
        `no channel named "${channelKey}"`,
        `Add it to channels. Configured: ${configured.join(', ')}.`,
      )
    }
    if (typeof message !== 'function') {
      throw optionError(
        `${path}.messages.${channelKey}`,
        `expected a function, received ${kindOf(message)}`,
        'Pass a function that returns the message.',
      )
    }
    functions[channelKey] = message
  }
  return { channelKeys: Object.keys(functions), functions }
}

const validateDefaults = (
  path: string,
  input: unknown,
  channelKeys: readonly string[],
  channels: readonly ResolvedChannel[],
): Record<string, boolean> => {
  if (input !== undefined && !isPlainObject(input)) {
    throw optionError(
      `${path}.defaults`,
      `expected an object, received ${kindOf(input)}`,
      'Pass { [channel]: boolean }.',
    )
  }
  for (const [channelKey, value] of Object.entries(input ?? {})) {
    if (!channelKeys.includes(channelKey)) {
      throw optionError(
        `${path}.defaults.${channelKey}`,
        `this notification has no "${channelKey}" message`,
        'Add one or remove the default.',
      )
    }
    if (typeof value !== 'boolean') {
      throw optionError(
        `${path}.defaults.${channelKey}`,
        `received ${describeReceived(value)}`,
        'Pass true or false.',
      )
    }
  }
  return Object.fromEntries(
    channelKeys.map((channelKey) => {
      const chosen = input?.[channelKey]
      const channel = channels.find(({ key }) => key === channelKey)
      return [channelKey, typeof chosen === 'boolean' ? chosen : (channel?.defaultOn ?? false)]
    }),
  )
}

const validateBoolean = (path: string, value: unknown): boolean => {
  if (value !== undefined && typeof value !== 'boolean') {
    throw optionError(path, `expected a boolean, received ${kindOf(value)}`, 'Pass true or false.')
  }
  return value ?? false
}

const validateEvents = (
  path: string,
  value: unknown,
  collection: CollectionConfig,
): DocumentEvent[] => {
  const requested: unknown[] = Array.isArray(value) ? value : [value]
  const events: DocumentEvent[] = []
  for (const event of requested) {
    const known = documentEvents.find((name) => name === event)
    if (!known) {
      throw optionError(
        path,
        `received ${describeReceived(event)}`,
        `Use ${quotedOr(documentEvents)}.`,
      )
    }
    if (!events.includes(known)) {
      events.push(known)
    }
  }
  if (events.length === 0) {
    throw optionError(path, 'received an empty list', `Use ${quotedOr(documentEvents)}.`)
  }
  const { versions } = collection
  const hasDrafts = typeof versions === 'object' && Boolean(versions.drafts)
  if (events.includes('published') && !hasDrafts) {
    throw optionError(
      path,
      '"published" needs drafts',
      `Turn on versions.drafts in "${collection.slug}" or use another event.`,
    )
  }
  return events
}

const validateNotification = (
  key: string,
  definition: unknown,
  context: ValidationContext,
): ResolvedNotification => {
  const path = `notifications.${key}`
  if (key.length > MAX_KEY_LENGTH || !camelCaseKey.test(key)) {
    throw optionError(
      path,
      'invalid key',
      `Use camelCase letters and digits, starting with a letter, at most ${MAX_KEY_LENGTH} characters.`,
    )
  }
  if (
    !isPlainObject(definition) ||
    (definition.kind !== 'document' && definition.kind !== 'call')
  ) {
    throw optionError(
      path,
      `expected onDocument() or onCall(), received ${describeReceived(definition)}`,
      'Declare it with onDocument() or onCall().',
    )
  }
  const { kind, ...fields } = definition
  rejectUnknownKeys(path, fields, kind === 'document' ? documentKeys : sharedKeys)

  const label = validateLabel(`${path}.label`, fields.label, true) ?? ''
  const description = validateLabel(`${path}.description`, fields.description, false)
  const { channelKeys, functions } = validateMessages(path, fields.messages, context)
  const resolvedDefaults = validateDefaults(path, fields.defaults, channelKeys, context.channels)

  const policy = fields.policy ?? 'choice'
  const knownPolicy = policies.find((name) => name === policy)
  if (!knownPolicy) {
    throw optionError(
      `${path}.policy`,
      `received ${describeReceived(policy)}`,
      `Use ${quotedOr(policies)}.`,
    )
  }
  if (knownPolicy === 'always' && !Object.values(resolvedDefaults).some(Boolean)) {
    throw optionError(
      `${path}.policy`,
      '"always" needs a channel that is on by default',
      'Set one in defaults.',
    )
  }

  const base = {
    channels: channelKeys,
    defaults: resolvedDefaults,
    ...(description === undefined ? {} : { description }),
    key,
    label,
    policy: knownPolicy,
  }

  if (kind === 'call') {
    return {
      ...base,
      kind,
      messages: looselyTyped<Record<string, CallMessageBuilder>>(functions),
      ...(fields.to === undefined
        ? {}
        : {
            to: looselyTyped<NonNullable<ResolvedCallNotification['to']>>(
              validateRecipients(`${path}.to`, fields.to, context.userCollections),
            ),
          }),
    }
  }

  const { collection: collectionSlug } = fields
  const collection = context.collections.find(({ slug }) => slug === collectionSlug)
  if (typeof collectionSlug !== 'string' || !collection) {
    throw optionError(
      `${path}.collection`,
      `no collection named ${describeReceived(collectionSlug)}`,
      `Check the slug. Collections: ${context.collections.map(({ slug }) => slug).join(', ')}.`,
    )
  }
  if (fields.event === undefined) {
    throw optionError(
      `${path}.event`,
      'is required',
      `Use ${quotedOr(documentEvents)}, or a list of them.`,
    )
  }
  const drafts = validateBoolean(`${path}.drafts`, fields.drafts)
  const events = validateEvents(`${path}.event`, fields.event, collection)
  if (fields.to === undefined) {
    throw optionError(
      `${path}.to`,
      'is required',
      'Pass a function that returns users, or { where }.',
    )
  }
  if (fields.when !== undefined && typeof fields.when !== 'function') {
    throw optionError(
      `${path}.when`,
      `expected a function, received ${kindOf(fields.when)}`,
      'Pass a function that returns true or false, or leave it out.',
    )
  }
  return {
    ...base,
    collection: collectionSlug,
    drafts,
    events,
    kind,
    messages: looselyTyped<Record<string, DocumentMessageBuilder>>(functions),
    skipActor: validateBoolean(`${path}.skipActor`, fields.skipActor),
    to: looselyTyped<ResolvedDocumentNotification['to']>(
      validateRecipients(`${path}.to`, fields.to, context.userCollections),
    ),
    ...(fields.when === undefined
      ? {}
      : { when: looselyTyped<NonNullable<ResolvedDocumentNotification['when']>>(fields.when) }),
  }
}

const isChannel = (value: unknown): value is ResolvedChannel =>
  isPlainObject(value) &&
  typeof value.key === 'string' &&
  typeof value.label === 'string' &&
  typeof value.defaultOn === 'boolean' &&
  typeof value.address === 'function' &&
  typeof value.send === 'function'

const validateChannels = (input: unknown): ResolvedChannel[] => {
  if (input === undefined) {
    return [email()]
  }
  if (!Array.isArray(input)) {
    throw optionError(
      'channels',
      `expected a list, received ${kindOf(input)}`,
      'Pass [email(), whatsapp({ ... })] or leave it out.',
    )
  }
  if (input.length === 0) {
    throw optionError('channels', 'has no channels', 'Add email() or another channel.')
  }
  const channels: ResolvedChannel[] = []
  for (const [index, channel] of input.entries()) {
    if (!isChannel(channel)) {
      throw optionError(
        `channels[${index}]`,
        `expected a channel, received ${describeReceived(channel)}`,
        'Use email(), whatsapp() or defineChannel().',
      )
    }
    if (channels.some(({ key }) => key === channel.key)) {
      throw optionError('channels', `two channels are named "${channel.key}"`, 'Keep one.')
    }
    channels.push(channel)
  }
  return channels
}

const validateUserCollections = (
  input: unknown,
  config: Config,
  authSlugs: readonly string[],
): string[] => {
  if (authSlugs.length === 0) {
    const named = config.admin?.user ? ` ("${config.admin.user}" has no auth)` : ''
    throw optionError(
      'userCollections',
      `the config has no auth collection${named}`,
      'Add one with auth: true.',
    )
  }
  if (input === undefined) {
    return [...authSlugs]
  }
  if (!Array.isArray(input) || input.length === 0) {
    throw optionError(
      'userCollections',
      `expected a list of collection slugs, received ${describeReceived(input)}`,
      `Pass some of: ${authSlugs.join(', ')}.`,
    )
  }
  for (const slug of input) {
    if (typeof slug !== 'string' || !authSlugs.includes(slug)) {
      throw optionError(
        'userCollections',
        `no auth collection named ${describeReceived(slug)}`,
        `Auth collections: ${authSlugs.join(', ')}.`,
      )
    }
  }
  return [...new Set(input.filter((slug): slug is string => typeof slug === 'string'))]
}

const reservedAdminPaths = [
  '/account',
  '/collections',
  '/create-first-user',
  '/forgot',
  '/globals',
  '/inactivity',
  '/login',
  '/logout',
  '/reset',
  '/unauthorized',
  '/verify',
]

const trimTrailingSlashes = (route: string): string => route.replace(/\/+$/, '')

/** The paths Payload's admin already serves: its own, the customised ones and custom views. */
const takenAdminPaths = (config: Config): string[] => {
  const customised: string[] = Object.values(config.admin?.routes ?? {})
  const views = Object.values(config.admin?.components?.views ?? {}).flatMap((view) =>
    isPlainObject(view) && typeof view.path === 'string' ? [view.path] : [],
  )
  return [...reservedAdminPaths, ...customised, ...views].map(trimTrailingSlashes)
}

const validateAdminRoute = (adminRoute: unknown, config: Config): string => {
  if (typeof adminRoute !== 'string' || !adminRoute.startsWith('/')) {
    throw optionError(
      'adminRoute',
      `received ${describeReceived(adminRoute)}`,
      'Pass a path that starts with "/".',
    )
  }
  const route = trimTrailingSlashes(adminRoute)
  const isTaken =
    route === '' ||
    takenAdminPaths(config).some(
      (taken) => taken !== '' && (route === taken || route.startsWith(`${taken}/`)),
    )
  if (isTaken) {
    throw optionError(
      'adminRoute',
      `"${adminRoute}" is already used by the admin`,
      'Choose another path.',
    )
  }
  return route
}

const validateNonEmptyString = (name: string, value: unknown, fallback: string): string => {
  if (value === undefined) {
    return fallback
  }
  if (!isNonEmptyString(value)) {
    throw optionError(name, `received ${describeReceived(value)}`, 'Pass a non-empty string.')
  }
  return value
}

export const resolveOptions = (
  input: PayloadNotifyOptions,
  config: Config,
): ResolvedPayloadNotifyOptions => {
  if (!isPlainObject(input)) {
    throw optionError(
      'options',
      `expected an object, received ${kindOf(input)}`,
      `Pass { ${optionNames.join(', ')} }.`,
    )
  }
  rejectUnknownKeys('', input, optionNames)

  const { notifications } = input
  if (notifications === undefined) {
    throw optionError('notifications', 'is required', 'Pass the result of defineNotifications().')
  }
  if (!isPlainObject(notifications) || notifications.brand !== NOTIFICATIONS_BRAND) {
    throw optionError(
      'notifications',
      `expected the result of defineNotifications(), received ${describeReceived(notifications)}`,
      'Pass the result of defineNotifications().',
    )
  }
  const definitions = notifications.definitions
  if (!isPlainObject(definitions) || Object.keys(definitions).length === 0) {
    throw optionError('notifications', 'has no notifications', 'Declare at least one.')
  }

  if (input.isAdmin === undefined) {
    throw optionError('isAdmin', 'is required', 'Pass a function that returns true for admins.')
  }
  if (typeof input.isAdmin !== 'function') {
    throw optionError(
      'isAdmin',
      `expected a function, received ${kindOf(input.isAdmin)}`,
      'Pass a function that returns true for admins.',
    )
  }

  const channels = validateChannels(input.channels)

  const defaultUsers = payloadDefaultUsers(config)
  const collections = [...(config.collections ?? []), ...(defaultUsers ? [defaultUsers] : [])]
  const authSlugs = collections.filter(({ auth }) => auth).map(({ slug }) => slug)
  const userCollections = validateUserCollections(input.userCollections, config, authSlugs)

  const adminRoute = validateAdminRoute(
    input.adminRoute === undefined ? defaults.adminRoute : input.adminRoute,
    config,
  )
  const adminGroup = validateNonEmptyString('adminGroup', input.adminGroup, defaults.adminGroup)
  const queue = validateNonEmptyString('queue', input.queue, defaults.queue)
  const { retries = defaults.retries } = input
  if (typeof retries !== 'number' || !Number.isInteger(retries) || retries < 0) {
    throw optionError(
      'retries',
      `received ${describeReceived(retries)}`,
      'Pass a whole number, 0 or more.',
    )
  }
  const { disabled = defaults.disabled } = input
  if (typeof disabled !== 'boolean') {
    throw optionError(
      'disabled',
      `expected a boolean, received ${kindOf(disabled)}`,
      'Pass true or false.',
    )
  }

  const context: ValidationContext = { channels, collections, userCollections }
  return {
    adminGroup,
    adminRoute,
    channels,
    disabled,
    isAdmin: input.isAdmin,
    notifications: Object.entries(definitions).map(([key, definition]) =>
      validateNotification(key, definition, context),
    ),
    queue,
    retries,
    userCollections,
  }
}
