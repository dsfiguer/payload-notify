import type { CollectionSlug, Config } from 'payload'
import { describe, expect, it, test } from 'vitest'

import { policyAfterChoice } from '../src/components/policyChange.js'
import {
  defineChannel,
  defineNotifications,
  type DocumentNotificationInput,
  email,
  onCall,
  onDocument,
  type PayloadNotifyOptions,
  payloadNotify,
  whatsapp,
} from '../src/index.js'
import { resolveOptions } from '../src/options.js'
import { canBeAlways, validatePolicy } from '../src/policy.js'
import { databaseAdapter } from './helpers/databaseAdapter.js'
import { slugOf } from './helpers/testApp.js'

const prefix = '[@dsfiguer/payload-notify] '

const baseConfig = (overrides: Partial<Config> = {}): Config => ({
  collections: [
    { slug: 'users', auth: true, fields: [] },
    { slug: 'posts', fields: [] },
    { slug: 'articles', fields: [], versions: { drafts: true } },
  ],
  db: databaseAdapter(),
  secret: 'test-secret',
  ...overrides,
})

const sendMail = () => ({ subject: 'Subject', text: 'Text' })

const ping = () =>
  onCall({
    label: 'Ping',
    messages: { email: sendMail },
    to: { where: { id: { exists: true } } },
  })

const documentNotification = (overrides: Record<string, unknown> = {}) =>
  onDocument({
    collection: slugOf('articles'),
    event: 'updated',
    label: 'Article',
    messages: { email: sendMail },
    to: { where: { id: { exists: true } } },
    // Options of the wrong type are the point of these tests.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    ...(overrides as Partial<DocumentNotificationInput<CollectionSlug>>),
  })

const validOptions = (): Record<string, unknown> => ({
  isAdmin: () => true,
  notifications: defineNotifications({ ping: ping() }),
})

const register = (options: Record<string, unknown>, config: Config = baseConfig()): Config => {
  // The point of these tests is options of the wrong type, which the plugin's types refuse.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return payloadNotify({ ...validOptions(), ...options } as unknown as PayloadNotifyOptions)(config)
}

const notificationsOf = (definitions: Record<string, unknown>): Record<string, unknown> => ({
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  notifications: defineNotifications(definitions as never),
})

describe('reports invalid options with the full error text', () => {
  const cases: [string, () => unknown, string][] = [
    [
      'notifications left out',
      () => register({ notifications: undefined }),
      'notifications: is required. Pass the result of defineNotifications().',
    ],
    [
      'no notifications',
      () => register(notificationsOf({})),
      'notifications: has no notifications. Declare at least one.',
    ],
    [
      'a key that is not camelCase',
      () => register(notificationsOf({ Bad_key: ping() })),
      'notifications.Bad_key: invalid key. Use camelCase letters and digits, starting with a letter, at most 64 characters.',
    ],
    [
      'a notification without a label',
      () => register(notificationsOf({ ping: { ...ping(), label: undefined } })),
      'notifications.ping.label: is required. Pass the name users will see.',
    ],
    [
      'a notification without messages',
      () => register(notificationsOf({ ping: { ...ping(), messages: {} } })),
      'notifications.ping.messages: has no messages. Add one for at least one channel.',
    ],
    [
      'a message for a channel that is not configured',
      () => register(notificationsOf({ ping: { ...ping(), messages: { sms: sendMail } } })),
      'notifications.ping.messages.sms: no channel named "sms". Add it to channels. Configured: email.',
    ],
    [
      'a default for a channel without a message',
      () =>
        register({
          ...notificationsOf({ ping: { ...ping(), defaults: { chat: true } } }),
          channels: [
            email(),
            defineChannel({
              address: () => null,
              key: 'chat',
              label: 'Chat',
              send: async () => {},
            }),
          ],
        }),
      'notifications.ping.defaults.chat: this notification has no "chat" message. Add one or remove the default.',
    ],
    [
      'a policy that does not exist',
      () => register(notificationsOf({ ping: { ...ping(), policy: 'sometimes' } })),
      'notifications.ping.policy: received "sometimes". Use "off", "choice" or "always".',
    ],
    [
      'always without a channel that is on by default',
      () =>
        register(
          notificationsOf({ ping: { ...ping(), defaults: { email: false }, policy: 'always' } }),
        ),
      'notifications.ping.policy: "always" needs a channel that is on by default. Set one in defaults.',
    ],
    [
      'a collection that does not exist',
      () =>
        register(
          notificationsOf({
            paid: documentNotification({ collection: 'ghost' }),
          }),
        ),
      'notifications.paid.collection: no collection named "ghost". Check the slug. Collections: users, posts, articles.',
    ],
    [
      'an event that does not exist',
      () => register(notificationsOf({ paid: documentNotification({ event: 'sent' }) })),
      'notifications.paid.event: received "sent". Use "created", "updated", "published" or "deleted".',
    ],
    [
      'published on a collection without drafts',
      () =>
        register(
          notificationsOf({
            paid: documentNotification({ collection: slugOf('posts'), event: 'published' }),
          }),
        ),
      'notifications.paid.event: "published" needs drafts. Turn on versions.drafts in "posts" or use another event.',
    ],
    [
      'a document notification without recipients',
      () => register(notificationsOf({ paid: documentNotification({ to: undefined }) })),
      'notifications.paid.to: is required. Pass a function that returns users, or { where }.',
    ],
    [
      'a recipient query without a collection when there are several user collections',
      () =>
        register(
          {},
          baseConfig({
            collections: [
              { slug: 'users', auth: true, fields: [] },
              { slug: 'staff', auth: true, fields: [] },
            ],
          }),
        ),
      'notifications.ping.to.collection: is required because there are several user collections. Use one of: users, staff.',
    ],
    [
      'isAdmin left out',
      () => register({ isAdmin: undefined }),
      'isAdmin: is required. Pass a function that returns true for admins.',
    ],
    [
      'an empty channel list',
      () => register({ channels: [] }),
      'channels: has no channels. Add email() or another channel.',
    ],
    [
      'two channels with one key',
      () => register({ channels: [email(), email()] }),
      'channels: two channels are named "email". Keep one.',
    ],
    [
      'WhatsApp without a phone',
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      () => whatsapp({ accessToken: 'token', phoneNumberId: '1' } as never),
      "channels.whatsapp.phone: is required. Pass a function that returns the user's phone number.",
    ],
    [
      'a channel whose defaultOn is not a boolean',
      () =>
        defineChannel({
          address: () => null,
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          defaultOn: 'yes' as never,
          key: 'sms',
          label: 'SMS',
          send: async () => {},
        }),
      'channels.sms.defaultOn: expected a boolean, received string. Pass true or false.',
    ],
    [
      'a user collection that is not an auth collection',
      () => register({ userCollections: ['posts'] }),
      'userCollections: no auth collection named "posts". Auth collections: users.',
    ],
    [
      'an admin route without a leading slash',
      () => register({ adminRoute: 'notifications' }),
      'adminRoute: received "notifications". Pass a path that starts with "/".',
    ],
    [
      'an admin route the admin already uses',
      () => register({ adminRoute: '/account' }),
      'adminRoute: "/account" is already used by the admin. Choose another path.',
    ],
    [
      'an empty admin group',
      () => register({ adminGroup: '' }),
      'adminGroup: received "". Pass a non-empty string.',
    ],
    [
      'an empty queue name',
      () => register({ queue: '' }),
      'queue: received "". Pass a non-empty string.',
    ],
    [
      'a negative number of retries',
      () => register({ retries: -1 }),
      'retries: received -1. Pass a whole number, 0 or more.',
    ],
    [
      'a misspelled option',
      () => register({ retires: 2 }),
      'retires: unknown option. Did you mean "retries"? Valid options: adminGroup, adminRoute, channels, disabled, isAdmin, notifications, queue, retries, userCollections.',
    ],
    [
      'a misspelled key in a notification',
      () => register(notificationsOf({ ping: { ...ping(), lable: 'Ping' } })),
      'notifications.ping.lable: unknown key. Did you mean "label"? Valid keys: defaults, description, label, messages, policy, to.',
    ],
    [
      'the plugin registered twice',
      () => {
        const once = register({})
        return register({}, once)
      },
      'payloadNotify: registered more than once. Add it to plugins once.',
    ],
    [
      'a collection that already uses a slug of the plugin',
      () =>
        register(
          {},
          baseConfig({
            collections: [
              { slug: 'users', auth: true, fields: [] },
              { slug: 'notification-preferences', fields: [] },
            ],
          }),
        ),
      'notification-preferences: a collection or global with this slug already exists. Rename yours.',
    ],
  ]

  it.each(cases)('%s', (_name, configure, message) => {
    expect(configure).toThrow(new Error(`${prefix}${message}`))
  })
})

test('saves the settings when a stored "Always on" is no longer allowed', () => {
  const noChannelOnByDefault = onCall({
    defaults: { email: false },
    label: 'Digest',
    messages: { email: sendMail },
  })
  const options = resolveOptions(
    {
      isAdmin: () => true,
      notifications: defineNotifications({ digest: noChannelOnByDefault, alerts: ping() }),
    },
    baseConfig(),
  )
  const rows = options.notifications.map((notification) => ({
    alwaysAvailable: canBeAlways(notification),
    defaultPolicy: notification.policy,
    key: notification.key,
  }))
  const stored = { digest: 'always', removedLongAgo: 'off' }
  const validate = validatePolicy(options)

  expect(validate(stored)).toBe('"digest": "always" needs a channel that is on by default.')

  const afterChoice = policyAfterChoice(rows, stored, 'alerts', 'off')
  expect(afterChoice).toEqual({ alerts: 'off', digest: 'choice' })
  expect(validate(afterChoice)).toBe(true)
})

test('puts the settings in the Settings nav group and the preferences in the header', () => {
  const config = register({})

  expect(config.globals?.find(({ slug }) => slug === 'notification-settings')?.admin?.group).toBe(
    'Settings',
  )
  expect(config.admin?.components?.afterNavLinks ?? []).toEqual([])
  expect(config.admin?.components?.actions).toEqual([
    {
      clientProps: { route: '/notifications', userCollections: ['users'] },
      path: '@dsfiguer/payload-notify/client#NotificationsAction',
    },
  ])
})

test('names the settings page Notifications, since its nav group already says Settings', () => {
  const settings = register({}).globals?.find(({ slug }) => slug === 'notification-settings')

  expect(settings?.label).toBe('Notifications')
})
