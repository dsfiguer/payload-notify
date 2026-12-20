import {
  commitTransaction,
  createLocalReq,
  handleEndpoints,
  initTransaction,
  killTransaction,
} from 'payload'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, test, vi } from 'vitest'

import {
  createTestApp,
  fieldOf,
  payloadIsOlderThan,
  slotName,
  type TestApp,
  type TestUser,
  WHATSAPP_ACCESS_TOKEN,
} from './helpers/testApp.js'

const skipNotifications = { skipNotifications: true }

let app: TestApp
let transactionalApp: TestApp
let disabledApp: TestApp
let admin: TestUser

beforeAll(async () => {
  app = await createTestApp({ main: true })
  admin = await app.createUser('admin', { phone: '+14155550100', role: 'admin' })
  transactionalApp = await createTestApp({ transactions: true })
  disabledApp = await createTestApp({ disabled: true })
}, 120_000)

afterAll(async () => {
  await Promise.all([app, transactionalApp, disabledApp].map(({ payload }) => payload.destroy()))
})

beforeEach(async () => {
  for (const each of [app, transactionalApp, disabledApp]) {
    await each.reset()
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const actingAs = (user: TestUser) => ({ overrideAccess: false, user })

const createOrder = (number = '1') =>
  app.local.create({
    collection: 'orders',
    context: skipNotifications,
    data: { internal: 'SECRET', number },
  })

// The tsconfig library is ES2022, which has no toSorted().
// oxlint-disable-next-line unicorn/no-array-sort
const sortedCopy = <Item extends string>(items: readonly Item[]): Item[] => [...items].sort()

const deliveredSorted = async (): Promise<string[]> => sortedCopy(await app.deliveredTexts())

const channelsDelivered = async (): Promise<string[]> =>
  sortedCopy((await app.deliver()).map(({ channel }) => channel))

const preferencesRequest = async (
  method: 'GET' | 'PATCH',
  options: { body?: string; token?: string } = {},
): Promise<{ body: object; status: number }> => {
  const response = await handleEndpoints({
    config: app.payload.config,
    request: new Request('http://localhost/api/notify/preferences', {
      method,
      ...(options.body === undefined ? {} : { body: options.body }),
      headers: {
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `JWT ${options.token}` } : {}),
      },
    }),
  })
  return { body: await response.json(), status: response.status }
}

const errorMessage = (body: unknown): unknown => {
  const errors: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'errors') : []
  return Array.isArray(errors) ? fieldOf(errors[0] ?? {}, 'message') : undefined
}

const sendWithMetaAnswer = async (
  status: number,
  code: number | undefined,
): Promise<{ fetchCalls: number; retryAttempts: unknown[] }> => {
  const fetchMock = vi.fn<typeof fetch>(async () =>
    Response.json(
      status === 200
        ? { messages: [{ id: 'wamid.test' }] }
        : { error: { code, message: 'Meta says no' } },
      { status },
    ),
  )
  vi.stubGlobal('fetch', fetchMock)
  const member = await app.createUser('meta-member', { phone: '+14155550142' })
  await app.notifications.notify(app.payload, 'whatsappNote', {
    data: { text: 'hello' },
    to: member,
  })
  await app.deliver()
  const retries = await app.findJobs('notifySend')
  return {
    fetchCalls: fetchMock.mock.calls.filter(
      ([url]) => typeof url === 'string' && url.startsWith('https://graph.facebook.com/'),
    ).length,
    retryAttempts: retries.map((job) => inputOf(job).attempt),
  }
}

const loggedText = (): string => app.logLines.join('\n')

const inputOf = (job: object): Record<string, unknown> => {
  const input: unknown = fieldOf(job, 'input')
  if (typeof input !== 'object' || input === null) {
    throw new Error('A queued job has no input.')
  }
  return Object.fromEntries(Object.entries(input))
}

test('sends fields the saving user cannot read', async () => {
  const customer = await app.createUser('customer-reader')
  const order = await createOrder()

  const returned = await app.local.update({
    collection: 'orders',
    data: { number: '2' },
    id: order.id,
    ...actingAs(customer),
  })
  expect(returned.internal).toBeUndefined()
  expect(await app.deliveredTexts()).toEqual(['updated:SECRET'])
  expect(app.whenCalls).toEqual([{ doc: 'SECRET', previousDoc: 'SECRET' }])

  await app.local.update({
    collection: 'orders',
    data: { number: '3' },
    id: order.id,
    select: { number: true },
    ...actingAs(customer),
  })
  expect(await app.deliveredTexts()).toEqual(['updated:SECRET'])

  await app.local.delete({ collection: 'orders', id: order.id, ...actingAs(customer) })
  expect(await app.deliveredTexts()).toEqual(['deleted:SECRET:3'])

  await app.local.create({
    collection: 'things',
    data: { id: 'thing-1', name: 'one' },
    ...actingAs(customer),
  })
  expect(await app.deliveredTexts()).toEqual(['thing:one'])
  await app.local.update({
    collection: 'things',
    data: { name: 'two' },
    id: 'thing-1',
    ...actingAs(customer),
  })
  expect(await app.deliveredTexts()).toEqual(['thing:two'])
})

test('keeps credentials, sessions and hidden fields out of jobs', async () => {
  const user = await app.createUser('credentials-holder', { role: 'holder' })
  await app.payload.login({
    collection: 'users',
    data: { email: user.email, password: 'test-password' },
  })
  await app.local.update({
    collection: 'users',
    context: skipNotifications,
    data: { apiKey: 'plain-key-123', enableAPIKey: true, internalNote: 'HIDDEN-NOTE' },
    id: user.id,
  })
  const stored = await app.local.findByID({ collection: 'users', id: user.id })
  expect(stored.sessions).toHaveLength(1)

  await app.local.update({ collection: 'users', data: { role: 'holder' }, id: user.id })

  const jobs = await app.findJobs('notifyDispatch')
  const documents = jobs.map((job) => inputOf(job).doc).filter((doc) => doc !== undefined)
  const [document] = documents
  expect(documents).toHaveLength(1)
  expect(document).toMatchObject({ email: user.email, role: 'holder' })
  for (const secret of ['sessions', 'apiKey', 'apiKeyIndex', 'hash', 'salt', 'internalNote']) {
    expect(document).not.toHaveProperty(secret)
  }
  expect(JSON.stringify(jobs.map(inputOf))).not.toContain('HIDDEN-NOTE')
  expect(await app.deliveredTexts()).toEqual(['account:holder'])
})

describe('fires the right events for drafts, publishing, trash, restore and bulk deletes', () => {
  it('ignores draft saves, then fires updated and published when the post is published', async () => {
    const post = await app.local.create({
      collection: 'posts',
      data: { title: 'one' },
      draft: true,
    })
    expect(await deliveredSorted()).toEqual([])

    await app.local.update({
      collection: 'posts',
      data: { _status: 'published', title: 'two' },
      id: post.id,
    })
    expect(await deliveredSorted()).toEqual([
      'any:two',
      'postUpdated:two',
      'published:two:published',
    ])
  })

  it('counts publishing again after a draft edit, and stays silent for the draft edit', async () => {
    const post = await app.local.create({
      collection: 'posts',
      context: skipNotifications,
      data: { _status: 'published', title: 'live' },
    })
    await app.local.update({
      collection: 'posts',
      data: { title: 'edited' },
      draft: true,
      id: post.id,
    })
    expect(await deliveredSorted()).toEqual([])

    await app.local.update({
      collection: 'posts',
      data: { _status: 'published' },
      id: post.id,
    })
    expect(await deliveredSorted()).toEqual([
      'any:edited',
      'postUpdated:edited',
      'published:edited:published',
    ])
  })

  // Payload 3.49 throws inside its own update when a draft save selects fields.
  it.skipIf(payloadIsOlderThan('3.65.0'))(
    'stays silent for a draft save that selects some fields',
    async () => {
      const post = await app.local.create({
        collection: 'posts',
        context: skipNotifications,
        data: { _status: 'published', title: 'live' },
      })
      await app.local.update({
        collection: 'posts',
        data: { title: 'wip' },
        draft: true,
        id: post.id,
        select: { title: true },
      })
      expect(await deliveredSorted()).toEqual([])
    },
  )

  it('fires created and updated for draft saves when the notification asks for drafts', async () => {
    const note = await app.local.create({
      collection: 'notes',
      data: { title: 'first' },
      draft: true,
    })
    expect(await deliveredSorted()).toEqual(['note:first'])
    await app.local.update({
      collection: 'notes',
      data: { title: 'second' },
      draft: true,
      id: note.id,
    })
    expect(await deliveredSorted()).toEqual(['note:second'])
  })

  it('fires published when one locale is published', async () => {
    const page = await app.local.create({
      collection: 'pages',
      data: { title: 'english' },
      draft: true,
    })
    await app.local.update({
      collection: 'pages',
      data: { title: 'deutsch' },
      draft: true,
      id: page.id,
      locale: 'de',
    })
    expect(await deliveredSorted()).toEqual([])

    await app.local.update({
      collection: 'pages',
      data: { _status: 'published', title: 'english, published' },
      id: page.id,
      locale: 'en',
      publishSpecificLocale: 'en',
    })
    expect(await deliveredSorted()).toEqual(['page:english, published:published'])
  })

  it('fires deleted, not updated, when a document moves to the trash', async () => {
    const order = await createOrder('trashed')
    await app.local.update({
      collection: 'orders',
      data: { deletedAt: new Date().toISOString() },
      id: order.id,
    })
    expect(await deliveredSorted()).toEqual(['deleted:SECRET:trashed'])
  })

  it('fires nothing when a trashed document is deleted for good', async () => {
    const order = await createOrder()
    await app.local.update({
      collection: 'orders',
      data: { deletedAt: new Date().toISOString() },
      id: order.id,
    })
    expect(await deliveredSorted()).toEqual(['deleted:SECRET:1'])

    await app.local.delete({ collection: 'orders', id: order.id, trash: true })
    expect(await deliveredSorted()).toEqual([])
  })

  it('fires nothing when a document is restored from the trash', async () => {
    const order = await createOrder()
    await app.local.update({
      collection: 'orders',
      data: { deletedAt: new Date().toISOString() },
      id: order.id,
    })
    expect(await deliveredSorted()).toEqual(['deleted:SECRET:1'])

    await app.local.update({
      collection: 'orders',
      data: { deletedAt: null },
      id: order.id,
      trash: true,
    })
    expect(await deliveredSorted()).toEqual([])
  })

  it('fires deleted once for each document of a bulk delete', async () => {
    await createOrder('bulk')
    await createOrder('bulk')
    await app.local.delete({
      collection: 'orders',
      where: { number: { equals: 'bulk' } },
    })
    expect(await deliveredSorted()).toEqual(['deleted:SECRET:bulk', 'deleted:SECRET:bulk'])
  })
})

describe('queues nothing for skipNotifications, a rolled-back save or a disabled plugin', () => {
  it('queues nothing when the call sets skipNotifications, and queues when it does not', async () => {
    const order = await createOrder()
    await app.local.update({
      collection: 'orders',
      context: skipNotifications,
      data: { number: '2' },
      id: order.id,
    })
    await app.local.delete({ collection: 'orders', context: skipNotifications, id: order.id })
    expect(await app.deliveredTexts()).toEqual([])

    const other = await createOrder()
    await app.local.update({ collection: 'orders', data: { number: '2' }, id: other.id })
    expect(await app.deliveredTexts()).toEqual(['updated:SECRET'])
  })

  it('queues nothing for a save that rolls back, and queues for one that commits', async () => {
    const order = await transactionalApp.local.create({
      collection: 'orders',
      context: skipNotifications,
      data: { internal: 'SECRET', number: 'before' },
    })
    const member = await app.createUser('rollback-member')

    const rolledBack = await createLocalReq({}, transactionalApp.payload)
    await initTransaction(rolledBack)
    await transactionalApp.local.update({
      collection: 'orders',
      data: { number: 'rolled back' },
      id: order.id,
      req: rolledBack,
    })
    await transactionalApp.notifications.notify(rolledBack, 'choiceNote', {
      data: { text: 'rolled back note' },
      to: member,
    })
    await killTransaction(rolledBack)

    expect(await transactionalApp.deliveredTexts()).toEqual([])
    const unchanged = await transactionalApp.local.findByID({ collection: 'orders', id: order.id })
    expect(unchanged.number).toBe('before')

    const committed = await createLocalReq({}, transactionalApp.payload)
    await initTransaction(committed)
    await transactionalApp.local.update({
      collection: 'orders',
      data: { number: 'committed' },
      id: order.id,
      req: committed,
    })
    await commitTransaction(committed)
    expect(await transactionalApp.deliveredTexts()).toEqual(['updated:SECRET'])
  })

  it('queues nothing when the plugin is disabled, and does not count calls to notify()', async () => {
    const order = await disabledApp.local.create({
      collection: 'orders',
      data: { internal: 'SECRET', number: '1' },
    })
    await disabledApp.local.update({ collection: 'orders', data: { number: '2' }, id: order.id })
    await disabledApp.local.delete({ collection: 'orders', id: order.id })
    const member = await app.createUser('disabled-member')
    await disabledApp.notifications.notify(disabledApp.payload, 'choiceNote', {
      data: { text: 'ignored' },
      to: member,
    })
    expect(await disabledApp.findJobs('notifyDispatch')).toEqual([])

    await app.notifications.notify(app.payload, 'choiceNote', {
      data: { text: 'queued' },
      to: member,
    })
    expect(await app.findJobs('notifyDispatch')).toHaveLength(1)
  })
})

describe('sends by policy, admin status, saved choice and default', () => {
  const hello = { text: 'hello' }
  let member: TestUser
  beforeEach(async () => {
    member = await app.createUser(`policy-member-${Math.random().toString(36).slice(2, 8)}`, {
      phone: '+14155550123',
    })
  })

  afterEach(async () => {
    await app.local.updateGlobal({ data: { policy: {} }, slug: 'notification-settings' })
  })

  it('uses the default when the user has not chosen', async () => {
    await app.notifications.notify(app.payload, 'choiceNote', { data: hello, to: member })
    expect(await channelsDelivered()).toEqual(['email'])

    await app.notifications.notify(app.payload, 'chatDefaultNote', { data: hello, to: member })
    expect(await channelsDelivered()).toEqual(['chat'])
  })

  it('uses what the user saved over the default', async () => {
    await app.notifications.updatePreferences(app.payload, member, {
      choiceNote: { chat: true, email: false },
    })
    await app.notifications.notify(app.payload, 'choiceNote', { data: hello, to: member })
    expect(await channelsDelivered()).toEqual(['chat'])
  })

  it('sends always-on channels even after the user turned them off, and leaves the rest to the user', async () => {
    await app.local.updateGlobal({
      data: { policy: { alwaysNote: 'choice' } },
      slug: 'notification-settings',
    })
    await app.notifications.updatePreferences(app.payload, member, {
      alwaysNote: { chat: false, email: false },
    })
    await app.local.updateGlobal({
      data: { policy: { alwaysNote: 'always' } },
      slug: 'notification-settings',
    })
    await app.notifications.notify(app.payload, 'alwaysNote', { data: hello, to: member })
    expect(await channelsDelivered()).toEqual(['email'])

    await app.notifications.updatePreferences(app.payload, member, { alwaysNote: { chat: true } })
    await app.notifications.notify(app.payload, 'alwaysNote', { data: hello, to: member })
    expect(await channelsDelivered()).toEqual(['chat', 'email'])
  })

  it('sends nothing to a user when the policy is off, but admins keep their own choice', async () => {
    await app.notifications.notify(app.payload, 'offNote', { data: hello, to: member })
    expect(await channelsDelivered()).toEqual([])

    await app.notifications.notify(app.payload, 'offNote', { data: hello, to: admin })
    expect(await channelsDelivered()).toEqual(['email'])

    await app.notifications.updatePreferences(app.payload, admin, {
      offNote: { chat: true, email: false },
    })
    await app.notifications.notify(app.payload, 'offNote', { data: hello, to: admin })
    expect(await channelsDelivered()).toEqual(['chat'])
    await app.notifications.updatePreferences(app.payload, admin, {
      offNote: { chat: false, email: true },
    })
  })

  it('follows the policy an admin saved over the one in code', async () => {
    await app.local.updateGlobal({
      data: { policy: { choiceNote: 'off', offNote: 'choice' } },
      slug: 'notification-settings',
    })
    await app.notifications.notify(app.payload, 'choiceNote', { data: hello, to: member })
    await app.notifications.notify(app.payload, 'offNote', { data: hello, to: member })
    expect(await channelsDelivered()).toEqual(['email'])
  })

  it('skips a channel the user has no address for', async () => {
    const withoutPhone = await app.createUser(
      `policy-no-phone-${Math.random().toString(36).slice(2, 8)}`,
    )
    await app.notifications.notify(app.payload, 'chatDefaultNote', {
      data: hello,
      to: withoutPhone,
    })
    await app.notifications.notify(app.payload, 'chatDefaultNote', { data: hello, to: member })
    const delivered = await app.deliver()
    expect(delivered.map(({ channel, to }) => `${channel}:${to}`)).toEqual(['chat:+14155550123'])
  })
})

test('keeps every choice when one user saves several at once', async () => {
  const member = await app.createUser('parallel-saver')
  const keys = ['a', 'b', 'c', 'd', 'e'] as const
  const enabledByKey = async (): Promise<Record<string, boolean | undefined>> => {
    const { notifications } = await app.notifications.getPreferences(app.payload, member)
    return Object.fromEntries(
      notifications.map(({ channels, key }) => [key, channels.email?.enabled]),
    )
  }

  for (const value of [false, true, false]) {
    await Promise.all(
      keys.map((key) =>
        app.notifications.updatePreferences(app.payload, member, { [key]: { email: value } }),
      ),
    )
    expect(await enabledByKey()).toEqual(
      expect.objectContaining(Object.fromEntries(keys.map((key) => [key, value]))),
    )
  }
})

describe('refuses preference changes a user may not make, and answers 401 without a user', () => {
  let member: TestUser
  let token: string
  let staffToken: string

  const patch = (changes: unknown) =>
    preferencesRequest('PATCH', { body: JSON.stringify(changes), token })

  beforeAll(async () => {
    member = await app.createUser('api-member')
    const login = await app.local.login({
      collection: 'users',
      data: { email: member.email, password: 'test-password' },
    })
    token = login.token ?? ''
    await app.local.create({
      collection: 'staff',
      data: { email: `${slotName('api-staff')}@example.test`, password: 'test-password' },
    })
    const staffLogin = await app.local.login({
      collection: 'staff',
      data: { email: `${slotName('api-staff')}@example.test`, password: 'test-password' },
    })
    staffToken = staffLogin.token ?? ''
  })

  it('answers 401 without a user', async () => {
    expect(await preferencesRequest('GET')).toMatchObject({ status: 401 })
    expect(await preferencesRequest('PATCH', { body: '{}' })).toMatchObject({ status: 401 })
  })

  it('answers 401 for a user of a collection that is not in userCollections', async () => {
    expect(await preferencesRequest('GET', { token: staffToken })).toMatchObject({ status: 401 })
    expect(await preferencesRequest('PATCH', { body: '{}', token: staffToken })).toMatchObject({
      status: 401,
    })
  })

  it.each([
    [
      'a notification that does not exist',
      { nothing: { email: true } },
      'Unknown notification "nothing".',
    ],
    [
      'a notification that is off for the user',
      { offNote: { email: true } },
      'Unknown notification "offNote".',
    ],
    [
      'a channel the notification does not offer',
      { choiceNote: { whatsapp: true } },
      '"choiceNote" has no whatsapp option.',
    ],
    [
      'turning off an always-on channel',
      { alwaysNote: { email: false } },
      '"alwaysNote" by email is always on.',
    ],
    [
      'a choice that is not true or false',
      { choiceNote: { email: 'yes' } },
      '"choiceNote.email" must be true or false.',
    ],
    [
      'a notification given as something other than an object',
      { choiceNote: true },
      '"choiceNote" must be an object like { email: true }.',
    ],
  ])('answers 400 for %s', async (_case, changes, message) => {
    const response = await patch(changes)
    expect(response.status).toBe(400)
    expect(errorMessage(response.body)).toBe(message)
  })

  it('answers 400 when the body is not a JSON object', async () => {
    const response = await preferencesRequest('PATCH', { body: '[1]', token })
    expect(response.status).toBe(400)
    expect(errorMessage(response.body)).toBe(
      'Send a JSON object like { "orderPaid": { "whatsapp": true } }.',
    )
  })

  it('saves nothing when one change in the request is refused', async () => {
    const response = await patch({ choiceNote: { chat: true }, alwaysNote: { email: false } })
    expect(response.status).toBe(400)
    const { notifications } = await app.notifications.getPreferences(app.payload, member)
    expect(notifications.find(({ key }) => key === 'choiceNote')?.channels.chat?.enabled).toBe(
      false,
    )
  })

  it('accepts true for an always-on channel', async () => {
    const response = await patch({ alwaysNote: { email: true } })
    expect(response.status).toBe(200)
    expect(fieldOf(response.body, 'notifications')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channels: expect.objectContaining({ email: { enabled: true, locked: true } }),
          key: 'alwaysNote',
        }),
      ]),
    )
  })
})

describe('retries temporary failures without messaging anyone twice', () => {
  const note = { text: 'retry me' }

  it('retries a failed send later and delivers it once', async () => {
    const member = await app.createUser('retry-send')
    app.failEmails('connection refused', 1)
    await app.notifications.notify(app.payload, 'choiceNote', { data: note, to: member })

    expect(await app.deliver()).toEqual([])
    const [retry] = await app.findJobs('notifySend')
    expect(inputOf(retry ?? {}).attempt).toBe(1)
    const waitsFor = new Date(String(fieldOf(retry ?? {}, 'waitUntil'))).getTime() - Date.now()
    expect(waitsFor).toBeGreaterThan(20_000)

    expect(await app.deliver()).toEqual([])
    await app.makeRetriesDue()
    expect((await app.deliver()).map(({ text }) => text)).toEqual(['retry me'])
    expect(await app.deliver()).toEqual([])
    expect(await app.findJobs('notifySend')).toEqual([])
  })

  it('stops after the configured number of retries', async () => {
    const member = await app.createUser('retry-limit')
    app.failEmails('connection refused')
    await app.notifications.notify(app.payload, 'choiceNote', { data: note, to: member })

    for (let round = 0; round < 6; round++) {
      await app.deliver()
      await app.makeRetriesDue()
    }
    expect(app.emailAttempts.count).toBe(4)
    expect(await app.findJobs('notifySend')).toEqual([])
    expect(app.logLines.join('')).toContain('Not trying again.')
  })

  it('resumes a dispatch that failed halfway without sending to earlier recipients again', async () => {
    const recipients = [
      await app.createUser('resume-first'),
      await app.createUser('resume-second'),
      await app.createUser('resume-third'),
    ]
    app.failQueueingSend(2)
    await app.notifications.notify(app.payload, 'choiceNote', { data: note, to: recipients })

    const beforeFailure = await app.deliver()
    expect(beforeFailure).toHaveLength(1)

    await app.makeRetriesDue()
    const afterRetry = await app.deliver()
    expect(afterRetry).toHaveLength(2)

    const everyone = sortedCopy(recipients.map(({ email }) => email))
    expect(sortedCopy([...beforeFailure, ...afterRetry].map(({ to }) => to))).toEqual(everyone)
  })
})

describe('retries Meta rate limits sent as HTTP 400, but not other rejections', () => {
  it.each([
    [400, 130429, 'rate limit'],
    [400, 131056, 'pair rate limit'],
    [400, 4, 'app rate limit'],
    [500, undefined, 'server error without a Meta code'],
  ])('retries HTTP %i with code %s (%s)', async (status, code, _reason) => {
    expect(await sendWithMetaAnswer(status, code)).toEqual({ fetchCalls: 1, retryAttempts: [1] })
  })

  it.each([
    [400, 131026, 'message undeliverable'],
    [400, 131049, 'Meta limits marketing messages'],
    [400, 100, 'invalid parameter'],
  ])('does not retry HTTP %i with code %s (%s)', async (status, code, _reason) => {
    expect(await sendWithMetaAnswer(status, code)).toEqual({ fetchCalls: 1, retryAttempts: [] })
  })

  it('sends once and queues no retry when Meta accepts the message', async () => {
    expect(await sendWithMetaAnswer(200, undefined)).toEqual({ fetchCalls: 1, retryAttempts: [] })
  })
})

describe('never logs an address or a message', () => {
  const phone = '+14155550177'
  const body = 'CONFIDENTIAL-BODY-7731'
  let member: TestUser
  let address: string

  beforeAll(async () => {
    member = await app.createUser('logged-member', { phone })
    address = member.email
  })

  const expectNothingPrivateLogged = (): void => {
    for (const private_ of [address, phone, phone.slice(1), body, WHATSAPP_ACCESS_TOKEN]) {
      expect(loggedText()).not.toContain(private_)
    }
  }

  it('logs nothing private when email and WhatsApp messages are sent', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ messages: [{ id: 'wamid.test' }] }))
    await app.notifications.notify(app.payload, 'withEveryChannel', {
      data: { text: body },
      to: member,
    })
    const delivered = await app.deliver()
    expect(delivered.map(({ text }) => text)).toEqual([body])
    expectNothingPrivateLogged()
  })

  it('logs nothing private when email and WhatsApp sends fail', async () => {
    app.failEmails(`550 Mailbox ${address} rejected the message`)
    vi.stubGlobal('fetch', async () =>
      Response.json(
        {
          error: {
            code: 131026,
            message: `${phone} is not on WhatsApp. Token ${WHATSAPP_ACCESS_TOKEN}`,
          },
        },
        { status: 400 },
      ),
    )
    await app.notifications.notify(app.payload, 'withEveryChannel', {
      data: { text: body },
      to: member,
    })
    await app.deliver()
    expect(loggedText()).toContain('email to user')
    expect(loggedText()).toContain('whatsapp to user')
    expectNothingPrivateLogged()
  })
})
