import { payloadNotify, type PayloadNotifyOptions } from '@dsfiguer/payload-notify'
import type { Config } from 'payload'
import { buildConfig, getPayload } from 'payload'
import { expect, test, vi } from 'vitest'

import { databaseAdapter } from './helpers/databaseAdapter.js'

const buildWithPlugin = (options: PayloadNotifyOptions, overrides: Partial<Config> = {}) =>
  buildConfig({
    collections: [{ slug: 'posts', fields: [] }],
    db: databaseAdapter(),
    plugins: [payloadNotify(options)],
    secret: 'test-secret',
    ...overrides,
  })

const buildWithInvalidOptions = (input: unknown) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- these tests pass invalid input on purpose
  buildWithPlugin(input as PayloadNotifyOptions)

test('disabled plugin still registers its collection', async () => {
  const config = await buildWithPlugin({ disabled: true })

  expect(config.collections.map(({ slug }) => slug)).toContain('example-items')
})

test('rejects an unknown collection slug', async () => {
  const collections: Record<string, true> = { nope: true }

  await expect(buildWithPlugin({ collections })).rejects.toThrow(
    /^\[@dsfiguer\/payload-notify\] collections: .*nope/,
  )
})

test('seeds an example item and still runs the existing onInit', async () => {
  const onInit = vi.fn<() => void>()
  const payload = await getPayload({ config: buildWithPlugin({}, { onInit }) })

  try {
    expect(onInit).toHaveBeenCalledTimes(1)
    expect((await payload.count({ collection: 'example-items' })).totalDocs).toBe(1)
  } finally {
    await payload.destroy()
  }
})

test('accepts the users collection Payload adds by default', async () => {
  const config = await buildWithPlugin({ collections: { users: true } })
  const users = config.collections.find(({ slug }) => slug === 'users')

  expect(users?.fields.map((field) => ('name' in field ? field.name : undefined))).toContain(
    'addedByPlugin',
  )
})

test('does not mutate the collections it is given', async () => {
  const posts = { slug: 'posts', fields: [] }
  const options = { collections: { posts: true } } as const

  await buildWithPlugin(options, { collections: [posts] })
  const config = await buildWithPlugin(options, { collections: [posts] })
  const built = config.collections.find(({ slug }) => slug === 'posts')

  expect(built?.fields.map((field) => ('name' in field ? field.name : undefined))).toContain(
    'addedByPlugin',
  )
  expect(posts).toEqual({ slug: 'posts', fields: [] })
})

test('rejects an unknown option and suggests the close one', async () => {
  const misspelled: Record<string, unknown> = { colections: { posts: true } }

  await expect(buildWithPlugin(misspelled as PayloadNotifyOptions)).rejects.toThrow(
    /^\[@dsfiguer\/payload-notify\] colections: unknown option\. Did you mean "collections"\?/,
  )
})

test.each([
  ['a string', 'string'],
  [['posts'], 'array'],
  [null, 'null'],
])('rejects %j as options', async (input, received) => {
  await expect(buildWithInvalidOptions(input)).rejects.toMatchObject({
    message: `[@dsfiguer/payload-notify] options: expected an object, received ${received}. Pass { collections, disabled } or leave it out.`,
  })
})

test.each([
  [
    { disabled: 'yes' },
    '[@dsfiguer/payload-notify] disabled: expected a boolean, received string. Pass true or false.',
  ],
  [
    { collections: ['posts'] },
    '[@dsfiguer/payload-notify] collections: expected an object, received array. Pass { [collectionSlug]: true }.',
  ],
  [
    { collections: { posts: false } },
    '[@dsfiguer/payload-notify] collections: "posts" expected true, received false. Set it to true or remove it.',
  ],
])('rejects the invalid option %j', async (input, message) => {
  await expect(buildWithInvalidOptions(input)).rejects.toMatchObject({
    message,
  })
})
