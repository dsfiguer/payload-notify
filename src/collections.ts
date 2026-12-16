import type { Access, CollectionConfig, GlobalConfig } from 'payload'

import type { ResolvedPayloadNotifyOptions } from './options.js'
import { validatePolicy } from './policy.js'
import { PREFERENCES_SLUG, SETTINGS_SLUG } from './state.js'
import { asCollectionSlugs } from './typing.js'

const closed: Access = () => false

/**
 * Payload 3.96 closes `payload-jobs` to the API itself. At 3.49 the collection has no access, so any
 * logged-in user could read queued messages and create jobs. Payload's runner and `jobs.queue` do
 * not use this access.
 */
export const closeJobsCollection = (collection: CollectionConfig): CollectionConfig => ({
  ...collection,
  access: {
    ...collection.access,
    create: closed,
    delete: closed,
    read: closed,
    update: closed,
  },
})

export const preferencesCollection = (options: ResolvedPayloadNotifyOptions): CollectionConfig => ({
  slug: PREFERENCES_SLUG,
  access: {
    create: closed,
    delete: closed,
    read: closed,
    readVersions: closed,
    update: closed,
  },
  admin: { hidden: true },
  fields: [
    { name: 'userKey', type: 'text', index: true, required: true, unique: true },
    {
      name: 'user',
      type: 'relationship',
      relationTo: asCollectionSlugs(options.userCollections),
      required: true,
    },
    { name: 'choices', type: 'json', defaultValue: {} },
  ],
  graphQL: false,
})

export const settingsGlobal = (options: ResolvedPayloadNotifyOptions): GlobalConfig => {
  const adminsOnly: Access = async ({ req: { user } }) =>
    user ? await options.isAdmin(user) : false
  return {
    slug: SETTINGS_SLUG,
    access: { read: adminsOnly, update: adminsOnly },
    admin: { group: options.adminGroup },
    fields: [
      {
        name: 'policy',
        type: 'json',
        defaultValue: {},
        validate: validatePolicy(options),
      },
    ],
    label: 'Notification settings',
  }
}
