import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import {
  BasePayload,
  buildConfig,
  type CollectionConfig,
  type CollectionSlug,
  getPayload,
  type Payload,
  type TypedUser,
} from 'payload'

import {
  defineChannel,
  defineNotifications,
  email,
  onCall,
  onDocument,
  payloadNotify,
  whatsapp,
} from '../../src/index.js'
import { databaseAdapter } from './databaseAdapter.js'

const payloadDirectory = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve('payload')),
  '..',
)

const installedPayloadVersion: string = JSON.parse(
  fs.readFileSync(path.join(payloadDirectory, 'package.json'), 'utf8'),
).version

/** Whether the installed Payload is older than `version`, both as `major.minor.patch`. */
export const payloadIsOlderThan = (version: string): boolean => {
  const installed = installedPayloadVersion.split('.').map(Number)
  const wanted = version.split('.').map(Number)
  const index = wanted.findIndex((part, position) => part !== installed[position])
  return index !== -1 && (installed[index] ?? 0) < (wanted[index] ?? 0)
}

let createdUsers = 0

export const slotName = (name: string): string => `${name}-s${process.env.PPW_SLOT ?? '0'}`

export const WHATSAPP_PHONE_NUMBER_ID = '1000000001'
export const WHATSAPP_ACCESS_TOKEN = 'test-access-token-aaa'

export type Delivery = {
  channel: 'chat' | 'email'
  text: string
  to: string
}

export type TestUser = TypedUser & { email: string; phone?: string }

export type TestAppOptions = {
  disabled?: boolean
  /**
   * The main instance is the one `getPayload` returns, so Payload's REST handler finds it. Others
   * are separate instances: older Payload versions cache one `getPayload` instance per process.
   */
  main?: boolean
  /** SQLite has no transactions unless asked, and parallel saves fail with them. */
  transactions?: boolean
}

/** Collection slugs of the test config are plain strings; the dev config's generated types do not know all of them. */
export const slugOf = (name: string): CollectionSlug => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return name as CollectionSlug
}

/** Reads a field of a document whose type is a union over every collection. */
export const fieldOf = (document: object, field: string): unknown => Reflect.get(document, field)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const admins = { collection: slugOf('users'), where: { role: { equals: 'admin' } } }

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

const emailMessage = (text: string) => ({ subject: 'Subject', text })

const callNotification = (settings: {
  channels: readonly ('chat' | 'email' | 'whatsapp')[]
  defaults?: Partial<Record<string, boolean>>
  policy?: 'always' | 'choice' | 'off'
}) =>
  onCall<{ text: string }>({
    label: 'A notification',
    messages: Object.fromEntries(
      settings.channels.map((channel) => [
        channel,
        ({ data }: { data: { text: string } }) =>
          channel === 'email' ? emailMessage(data.text) : { text: data.text },
      ]),
    ),
    ...(settings.defaults ? { defaults: settings.defaults } : {}),
    ...(settings.policy ? { policy: settings.policy } : {}),
  })

const documentMessages = (describe: (doc: object) => string) => ({
  email: ({ doc }: { doc: object }) => emailMessage(describe(doc)),
})

const createNotifications = (recordWhen: (doc: unknown, previousDoc: unknown) => void) => {
  return defineNotifications({
    accountChanged: onDocument({
      collection: slugOf('users'),
      event: 'updated',
      label: 'Account changed',
      messages: documentMessages((doc) => `account:${textOf(fieldOf(doc, 'role'))}`),
      to: admins,
    }),
    alwaysNote: callNotification({ channels: ['email', 'chat'], policy: 'always' }),
    anyPostChange: onDocument({
      collection: slugOf('posts'),
      event: ['updated', 'published'],
      label: 'Any post change',
      messages: documentMessages((doc) => `any:${textOf(fieldOf(doc, 'title'))}`),
      to: admins,
    }),
    chatDefaultNote: callNotification({
      channels: ['email', 'chat'],
      defaults: { chat: true, email: false },
    }),
    choiceNote: callNotification({ channels: ['email', 'chat'] }),
    noteDrafted: onDocument({
      collection: slugOf('notes'),
      drafts: true,
      event: ['created', 'updated'],
      label: 'Note drafted',
      messages: documentMessages((doc) => `note:${textOf(fieldOf(doc, 'title'))}`),
      to: admins,
    }),
    offNote: callNotification({ channels: ['email', 'chat'], policy: 'off' }),
    orderDeleted: onDocument({
      collection: slugOf('orders'),
      event: 'deleted',
      label: 'Order deleted',
      messages: documentMessages(
        (doc) => `deleted:${textOf(fieldOf(doc, 'internal'))}:${textOf(fieldOf(doc, 'number'))}`,
      ),
      to: admins,
    }),
    orderUpdated: onDocument({
      collection: slugOf('orders'),
      event: 'updated',
      label: 'Order updated',
      messages: documentMessages((doc) => `updated:${textOf(fieldOf(doc, 'internal'))}`),
      to: admins,
      when: ({ doc, previousDoc }) => {
        recordWhen(
          fieldOf(doc, 'internal'),
          previousDoc ? fieldOf(previousDoc, 'internal') : undefined,
        )
        return true
      },
    }),
    pagePublished: onDocument({
      collection: slugOf('pages'),
      event: 'published',
      label: 'Page published',
      messages: documentMessages(
        (doc) => `page:${textOf(fieldOf(doc, 'title'))}:${textOf(fieldOf(doc, '_status'))}`,
      ),
      to: admins,
    }),
    postPublished: onDocument({
      collection: slugOf('posts'),
      event: 'published',
      label: 'Post published',
      messages: documentMessages(
        (doc) => `published:${textOf(fieldOf(doc, 'title'))}:${textOf(fieldOf(doc, '_status'))}`,
      ),
      to: admins,
    }),
    postUpdated: onDocument({
      collection: slugOf('posts'),
      event: 'updated',
      label: 'Post updated',
      messages: documentMessages((doc) => `postUpdated:${textOf(fieldOf(doc, 'title'))}`),
      to: admins,
    }),
    thingSaved: onDocument({
      collection: slugOf('things'),
      event: ['created', 'updated'],
      label: 'Thing saved',
      messages: documentMessages((doc) => `thing:${textOf(fieldOf(doc, 'name'))}`),
      to: admins,
    }),
    whatsappNote: callNotification({ channels: ['whatsapp'], defaults: { whatsapp: true } }),
    withEveryChannel: callNotification({
      channels: ['email', 'whatsapp'],
      defaults: { email: true, whatsapp: true },
    }),
    ...Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e'].map((key) => [key, callNotification({ channels: ['email'] })]),
    ),
  })
}

export type TestNotifications = ReturnType<typeof createNotifications>

const isAdminUser = ({ req }: { req: { user?: unknown } }): boolean =>
  isRecord(req.user) && req.user.role === 'admin'

const collections = (): CollectionConfig[] => {
  return [
    {
      slug: 'users',
      access: { read: () => true, update: () => true },
      auth: { useAPIKey: true },
      fields: [
        { name: 'role', type: 'text' },
        { name: 'phone', type: 'text' },
        { name: 'internalNote', type: 'text', hidden: true },
      ],
    },
    { slug: 'staff', auth: true, fields: [] },
    {
      slug: 'orders',
      access: { delete: () => true, read: () => true, update: () => true },
      fields: [
        { name: 'number', type: 'text' },
        { name: 'internal', type: 'text', access: { read: isAdminUser } },
      ],
      trash: true,
    },
    {
      slug: 'things',
      access: { create: () => true, read: () => true, update: () => true },
      fields: [
        { name: 'id', type: 'text', access: { read: () => false }, required: true },
        { name: 'name', type: 'text' },
      ],
    },
    { slug: 'posts', fields: [{ name: 'title', type: 'text' }], versions: { drafts: true } },
    { slug: 'notes', fields: [{ name: 'title', type: 'text' }], versions: { drafts: true } },
    {
      slug: 'pages',
      fields: [{ name: 'title', type: 'text', localized: true }],
      versions: { drafts: true },
    },
  ]
}

export type StoredDocument = { id: number | string } & Record<string, unknown>

/**
 * The Local API with untyped collections and data. The dev config's generated types know only
 * some of the test collections, and none of their extra fields.
 */
export type LocalApi = {
  count: (args: LocalArgs) => Promise<{ totalDocs: number }>
  create: (args: LocalArgs) => Promise<StoredDocument>
  delete: (args: LocalArgs) => Promise<unknown>
  findByID: (args: LocalArgs) => Promise<StoredDocument>
  login: (args: LocalArgs) => Promise<{ token?: string }>
  update: (args: LocalArgs) => Promise<StoredDocument>
  updateGlobal: (args: { data: Record<string, unknown>; slug: string }) => Promise<unknown>
}

export type LocalArgs = { collection: string } & Record<string, unknown>

export type TestApp = ReturnType<typeof wrapApp>

const wrapApp = (
  payload: Payload,
  notifications: TestNotifications,
  capture: {
    deliveries: Delivery[]
    emailAttempts: { count: number }
    emailFailure: { message: string; remaining: number }
    logLines: string[]
    queueFailure: { failSendNumber?: number; sendsQueued: number }
    whenCalls: { doc: unknown; previousDoc: unknown }[]
  },
) => {
  const runJobs = async (): Promise<void> => {
    for (let round = 0; round < 5; round++) {
      await payload.jobs.run({ limit: 200 })
    }
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const local = payload as unknown as LocalApi

  return {
    ...capture,
    local,
    notifications,
    payload,

    createUser: async (
      name: string,
      profile: { phone?: string; role?: string } = {},
    ): Promise<TestUser> => {
      createdUsers += 1
      const created = await local.create({
        collection: 'users',
        context: { skipNotifications: true },
        data: {
          email: `${slotName(`${name}-${createdUsers}`)}@example.test`,
          password: 'test-password',
          role: profile.role ?? 'member',
          ...(profile.phone ? { phone: profile.phone } : {}),
        },
      })
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      return { ...created, collection: 'users' } as unknown as TestUser
    },

    /** Failed emails are retried later: a retry job waits 30 seconds, and this makes it due. */
    makeRetriesDue: async (): Promise<void> => {
      await payload.update({
        collection: 'payload-jobs',
        data: { waitUntil: new Date(Date.now() - 1000).toISOString() },
        where: { waitUntil: { greater_than: new Date().toISOString() } },
      })
    },

    /** Runs every due job, then returns what was delivered since the last call. */
    deliver: async (): Promise<Delivery[]> => {
      await runJobs()
      return capture.deliveries.splice(0)
    },

    deliveredTexts: async (): Promise<string[]> => {
      await runJobs()
      return capture.deliveries.splice(0).map(({ text }) => text)
    },

    failEmails: (message: string, times = Number.POSITIVE_INFINITY): void => {
      capture.emailFailure.message = message
      capture.emailFailure.remaining = times
    },

    /** The dispatch job fails once, when it tries to queue the send with this number (1 is the first). */
    failQueueingSend: (sendNumber: number): void => {
      capture.queueFailure.failSendNumber = sendNumber
      capture.queueFailure.sendsQueued = 0
    },

    findJobs: async (taskSlug: string) => {
      const { docs } = await payload.find({
        collection: 'payload-jobs',
        limit: 0,
        pagination: false,
        where: { taskSlug: { equals: taskSlug } },
      })
      return docs
    },

    /** Starts a clean test: queued jobs are run and thrown away, captured output is cleared. */
    reset: async (): Promise<void> => {
      await payload.delete({ collection: 'payload-jobs', where: { id: { exists: true } } })
      capture.deliveries.length = 0
      capture.logLines.length = 0
      capture.whenCalls.length = 0
      capture.emailAttempts.count = 0
      capture.emailFailure.remaining = 0
      delete capture.queueFailure.failSendNumber
      capture.queueFailure.sendsQueued = 0
    },

    runJobs,
  }
}

export const createTestApp = async (options: TestAppOptions) => {
  const capture = {
    deliveries: [] as Delivery[],
    emailAttempts: { count: 0 },
    emailFailure: { message: '', remaining: 0 },
    logLines: [] as string[],
    queueFailure: { sendsQueued: 0 } as { failSendNumber?: number; sendsQueued: number },
    whenCalls: [] as { doc: unknown; previousDoc: unknown }[],
  }
  const notifications = createNotifications((doc, previousDoc) => {
    capture.whenCalls.push({ doc, previousDoc })
  })

  const config = await buildConfig({
    collections: collections(),
    db: databaseAdapter({ transactions: options.transactions === true }),
    email: () => ({
      name: 'recording-email-adapter',
      defaultFromAddress: 'sender@example.test',
      defaultFromName: 'Sender',
      sendEmail: async (message) => {
        capture.emailAttempts.count += 1
        if (capture.emailFailure.remaining > 0) {
          capture.emailFailure.remaining -= 1
          throw new Error(capture.emailFailure.message)
        }
        capture.deliveries.push({
          channel: 'email',
          text: textOf(message.text),
          to: typeof message.to === 'string' ? message.to : JSON.stringify(message.to),
        })
      },
    }),
    jobs: {
      runHooks: true,
      jobsCollectionOverrides: ({ defaultJobsCollection }) => ({
        ...defaultJobsCollection,
        hooks: {
          ...defaultJobsCollection.hooks,
          beforeChange: [
            ...(defaultJobsCollection.hooks?.beforeChange ?? []),
            ({ data }) => {
              if (
                data.taskSlug === 'notifySend' &&
                capture.queueFailure.failSendNumber !== undefined
              ) {
                capture.queueFailure.sendsQueued += 1
                if (capture.queueFailure.sendsQueued === capture.queueFailure.failSendNumber) {
                  delete capture.queueFailure.failSendNumber
                  throw new Error('the database is unavailable')
                }
              }
              return data
            },
          ],
        },
      }),
    },
    localization: { defaultLocale: 'en', locales: ['en', 'de'] },
    logger: {
      destination: {
        write: (line: string) => {
          capture.logLines.push(line)
        },
      },
      options: { level: 'info' },
    },
    plugins: [
      payloadNotify({
        channels: [
          email(),
          whatsapp({
            accessToken: WHATSAPP_ACCESS_TOKEN,
            phone: (user) => textOf(fieldOf(user, 'phone')) || undefined,
            phoneNumberId: WHATSAPP_PHONE_NUMBER_ID,
          }),
          defineChannel({
            address: (user) => textOf(fieldOf(user, 'phone')) || undefined,
            key: 'chat',
            label: 'Chat',
            send: async ({ address, message }) => {
              capture.deliveries.push({
                channel: 'chat',
                text: isRecord(message) ? textOf(message.text) : '',
                to: address,
              })
            },
          }),
        ],
        disabled: options.disabled === true,
        isAdmin: (user) => fieldOf(user, 'role') === 'admin',
        notifications,
        userCollections: ['users'],
      }),
    ],
    secret: 'test-secret',
    telemetry: false,
  })

  const payload =
    options.main === true ? await getPayload({ config }) : await new BasePayload().init({ config })
  return wrapApp(payload, notifications, capture)
}
