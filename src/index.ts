import type { CollectionConfig, Config } from 'payload'

import { closeJobsCollection, preferencesCollection, settingsGlobal } from './collections.js'
import {
  NOTIFICATIONS_ACTION_PATH,
  POLICY_FIELD_PATH,
  PREFERENCES_VIEW_KEY,
  PREFERENCES_VIEW_PATH,
} from './components/paths.js'
import { preferencesEndpoints } from './endpoints.js'
import { optionError } from './errors.js'
import { rememberBeforeDelete } from './fullDocument.js'
import { afterChangeHook, afterDeleteHook } from './hooks.js'
import { logLine } from './log.js'
import {
  payloadDefaultUsers,
  resolveOptions,
  type PayloadNotifyOptions,
  type ResolvedPayloadNotifyOptions,
} from './options.js'
import { CUSTOM_KEY, DISPATCH_TASK, PREFERENCES_SLUG, SEND_TASK, SETTINGS_SLUG } from './state.js'
import { notificationTasks } from './tasks.js'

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

const withHooks = (
  options: ResolvedPayloadNotifyOptions,
  collection: CollectionConfig,
): CollectionConfig => {
  const { slug } = collection
  const watching = options.notifications.flatMap((notification) =>
    notification.kind === 'document' && notification.collection === slug ? [notification] : [],
  )
  const isWatched = watching.length > 0
  const watchesDeletes = watching.some(({ events }) => events.includes('deleted'))
  const isUserCollection = options.userCollections.includes(slug)
  if (!isWatched && !isUserCollection) {
    return collection
  }
  return {
    ...collection,
    hooks: {
      ...collection.hooks,
      ...(isWatched
        ? {
            afterChange: [...(collection.hooks?.afterChange ?? []), afterChangeHook(options, slug)],
          }
        : {}),
      ...(watchesDeletes
        ? {
            beforeDelete: [
              ...(collection.hooks?.beforeDelete ?? []),
              rememberBeforeDelete(options, slug),
            ],
          }
        : {}),
      afterDelete: [
        ...(collection.hooks?.afterDelete ?? []),
        afterDeleteHook(options, slug, isUserCollection),
      ],
    },
  }
}

const rejectSlugClashes = (config: Config): void => {
  const taken = [
    ...(config.collections ?? []).map(({ slug }) => slug),
    ...(config.globals ?? []).map(({ slug }) => slug),
  ]
  for (const slug of [PREFERENCES_SLUG, SETTINGS_SLUG]) {
    if (taken.includes(slug)) {
      throw optionError(
        slug,
        'a collection or global with this slug already exists',
        'Rename yours.',
      )
    }
  }
  const takenTasks = (config.jobs?.tasks ?? []).map(({ slug }) => slug)
  for (const slug of [DISPATCH_TASK, SEND_TASK]) {
    if (takenTasks.includes(slug)) {
      throw optionError(slug, 'a job task with this slug already exists', 'Rename yours.')
    }
  }
}

/** An `autoRun` entry without a queue runs `default`. */
const runsQueue =
  (queue: string) =>
  (entry: { allQueues?: boolean; queue?: string }): boolean =>
    entry.allQueues === true || (entry.queue ?? 'default') === queue

export const payloadNotify =
  (input: PayloadNotifyOptions) =>
  (config: Config): Config => {
    if (config.custom?.[CUSTOM_KEY] !== undefined) {
      throw optionError('payloadNotify', 'registered more than once', 'Add it to plugins once.')
    }
    const options = resolveOptions(input, config)
    rejectSlugClashes(config)

    // Payload adds "users" only after plugins run, so it is registered here to get its hooks.
    const defaultUsers = payloadDefaultUsers(config)
    const collections = [
      ...(config.collections ?? []),
      ...(defaultUsers ? [defaultUsers] : []),
    ].map((collection) => withHooks(options, collection))

    const admin: NonNullable<Config['admin']> = {
      ...config.admin,
      components: {
        ...config.admin?.components,
        actions: [
          ...(config.admin?.components?.actions ?? []),
          {
            clientProps: { route: options.adminRoute, userCollections: options.userCollections },
            path: NOTIFICATIONS_ACTION_PATH,
          },
        ],
        views: {
          ...config.admin?.components?.views,
          [PREFERENCES_VIEW_KEY]: {
            Component: PREFERENCES_VIEW_PATH,
            exact: true,
            meta: { title: 'My notifications' },
            path: `/${options.adminRoute.slice(1)}`,
          },
        },
      },
      dependencies: {
        ...config.admin?.dependencies,
        [NOTIFICATIONS_ACTION_PATH]: { path: NOTIFICATIONS_ACTION_PATH, type: 'component' },
        [POLICY_FIELD_PATH]: { path: POLICY_FIELD_PATH, type: 'component' },
        [PREFERENCES_VIEW_PATH]: { path: PREFERENCES_VIEW_PATH, type: 'component' },
      },
    }

    return {
      ...config,
      admin,
      collections: [...collections, preferencesCollection(options)],
      custom: { ...config.custom, [CUSTOM_KEY]: options },
      endpoints: [...(config.endpoints ?? []), ...preferencesEndpoints(options)],
      globals: [...(config.globals ?? []), settingsGlobal(options)],
      jobs: {
        ...config.jobs,
        jobsCollectionOverrides: ({ defaultJobsCollection }) => {
          const closedCollection = closeJobsCollection(defaultJobsCollection)
          return config.jobs?.jobsCollectionOverrides
            ? config.jobs.jobsCollectionOverrides({ defaultJobsCollection: closedCollection })
            : closedCollection
        },
        access: {
          ...config.jobs?.access,
          ...(config.jobs?.access?.run ? {} : { run: ({ req }) => Boolean(req.user) }),
        },
        tasks: [...(config.jobs?.tasks ?? []), ...notificationTasks()],
      },
      onInit: async (payload) => {
        await config.onInit?.(payload)
        if (options.disabled) {
          return
        }
        if (
          options.channels.some(({ key }) => key === 'email') &&
          payload.email.name === 'console'
        ) {
          payload.logger.warn(
            logLine(
              'channels.email: Payload has no email adapter, so emails are only logged. Set email in the Payload config.',
            ),
          )
        }
        const { autoRun } = payload.config.jobs
        if (!autoRun) {
          payload.logger.info(
            logLine(
              `jobs: autoRun is not set. Notifications wait until something runs the "${options.queue}" queue.`,
            ),
          )
        } else if (Array.isArray(autoRun) && !autoRun.some(runsQueue(options.queue))) {
          payload.logger.info(
            logLine(
              `jobs: autoRun does not run the "${options.queue}" queue. Notifications wait until something does.`,
            ),
          )
        }
      },
    }
  }
