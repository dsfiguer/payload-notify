import type { Access, CollectionConfig, GlobalConfig } from 'payload'

import { POLICY_FIELD_PATH } from './components/paths.js'
import type { PolicyFieldProps } from './components/PolicyField.js'
import type { ResolvedPayloadNotifyOptions } from './options.js'
import { canBeAlways, validatePolicy } from './policy.js'
import { DISPATCH_TASK, PREFERENCES_SLUG, SEND_TASK, SETTINGS_SLUG } from './state.js'
import { asCollectionSlugs } from './typing.js'

const closed: Access = () => false

const ownTaskSlugs = [DISPATCH_TASK, SEND_TASK]

/**
 * Without its own read access (Payload 3.49), the collection is readable by any logged-in user,
 * and the schedule-publish drawer lists jobs over REST. So reading stays open for jobs that are
 * not this plugin's. A workflow job has no `taskSlug`, and `not_in` drops null in SQL, so those
 * are matched with `exists: false`.
 */
const readOtherJobs: Access = ({ req: { user } }) =>
  user ? { or: [{ taskSlug: { exists: false } }, { taskSlug: { not_in: ownTaskSlugs } }] } : false

/**
 * Payload 3.96 closes `payload-jobs` to the API itself. At 3.49 the collection has no access, so any
 * logged-in user could create jobs and read queued messages. Payload's runner and `jobs.queue` do
 * not use this access.
 */
export const closeJobsCollection = (collection: CollectionConfig): CollectionConfig => ({
  ...collection,
  access: {
    ...collection.access,
    create: closed,
    delete: closed,
    read: collection.access?.read ?? readOtherJobs,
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
    { name: 'userKey', type: 'text', index: true, required: true },
    { name: 'revision', type: 'number', required: true },
    { name: 'revisionKey', type: 'text', index: true, required: true, unique: true },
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
  const channelLabels = new Map(options.channels.map(({ key, label }) => [key, label]))
  const policyFieldProps: PolicyFieldProps = {
    notifications: options.notifications.map((notification) => ({
      alwaysAvailable: canBeAlways(notification),
      channelLabels: notification.channels.map((channel) => channelLabels.get(channel) ?? channel),
      defaultPolicy: notification.policy,
      key: notification.key,
      label: notification.label,
    })),
  }
  return {
    slug: SETTINGS_SLUG,
    access: { read: adminsOnly, update: adminsOnly },
    admin: { group: options.adminGroup },
    fields: [
      {
        name: 'policy',
        type: 'json',
        admin: {
          components: {
            Field: { clientProps: policyFieldProps, path: POLICY_FIELD_PATH },
          },
        },
        defaultValue: {},
        validate: validatePolicy(options),
      },
    ],
    label: 'Notification settings',
  }
}
