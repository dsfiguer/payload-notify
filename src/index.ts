import type { CollectionConfig, Config, Field } from 'payload'

import { optionError, resolveOptions, type PayloadNotifyOptions } from './options.js'

export type { PayloadNotifyOptions }

const itemsSlug = 'example-items'
const clientComponentPath = '@dsfiguer/payload-notify/client#BeforeDashboardClient'
const serverComponentPath = '@dsfiguer/payload-notify/rsc#BeforeDashboardServer'

const addedField = (): Field => ({
  name: 'addedByPlugin',
  type: 'text',
  admin: { position: 'sidebar' },
})

const itemsCollection = (): CollectionConfig => ({
  slug: itemsSlug,
  fields: [{ name: 'title', type: 'text' }],
})

const payloadDefaultUsers = (config: Config): CollectionConfig | undefined =>
  config.admin?.user || config.collections?.some(({ auth }) => auth)
    ? undefined
    : { slug: 'users', admin: { useAsTitle: 'email' }, auth: true, fields: [] }

export const payloadNotify =
  (input?: PayloadNotifyOptions) =>
  (config: Config): Config => {
    const options = resolveOptions(input)
    const defaultUsers = payloadDefaultUsers(config)
    const ownCollections = [...(config.collections ?? []), itemsCollection()]
    const known = [...ownCollections, ...(defaultUsers ? [defaultUsers] : [])].map(
      ({ slug }) => slug,
    )

    for (const slug of options.collections) {
      if (!known.includes(slug)) {
        throw optionError(
          'collections',
          `no collection with slug "${slug}"`,
          `Use one of: ${known.join(', ')}.`,
        )
      }
    }

    const withAddedField = (collection: CollectionConfig): CollectionConfig =>
      options.collections.includes(collection.slug)
        ? { ...collection, fields: [...collection.fields, addedField()] }
        : collection
    const collections = ownCollections.map(withAddedField)
    if (defaultUsers && options.collections.includes(defaultUsers.slug)) {
      collections.push(withAddedField(defaultUsers))
    }

    const admin: NonNullable<Config['admin']> = {
      ...config.admin,
      dependencies: {
        ...config.admin?.dependencies,
        [clientComponentPath]: { path: clientComponentPath, type: 'component' },
        [serverComponentPath]: { path: serverComponentPath, type: 'component' },
      },
    }

    if (options.disabled) {
      return { ...config, admin, collections }
    }

    return {
      ...config,
      admin: {
        ...admin,
        components: {
          ...admin.components,
          beforeDashboard: [
            ...(admin.components?.beforeDashboard ?? []),
            clientComponentPath,
            serverComponentPath,
          ],
        },
      },
      collections,
      onInit: async (payload) => {
        await config.onInit?.(payload)
        const { totalDocs } = await payload.count({ collection: itemsSlug })
        if (totalDocs === 0) {
          await payload.create({
            collection: itemsSlug,
            data: { title: 'Created by payload-notify' },
          })
        }
      },
    }
  }
