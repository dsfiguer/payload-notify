import { NavGroup } from '@payloadcms/ui'
import type { NavPreferences, Payload, ServerProps } from 'payload'
import type { ReactElement } from 'react'

import { requireResolvedOptions, SETTINGS_SLUG } from '../state.js'
import { NavLink } from './NavLink.js'

const isNavPreferences = (value: unknown): value is Partial<NavPreferences> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isGroupOpen = async (
  payload: Payload,
  user: NonNullable<ServerProps['user']>,
  label: string,
): Promise<boolean | undefined> => {
  const { docs } = await payload.find({
    collection: 'payload-preferences',
    depth: 0,
    limit: 1,
    pagination: false,
    where: {
      and: [
        { key: { equals: 'nav' } },
        { 'user.relationTo': { equals: user.collection } },
        { 'user.value': { equals: user.id } },
      ],
    },
  })
  const preferences: unknown = docs[0]?.value
  return isNavPreferences(preferences) ? preferences.groups?.[label]?.open : undefined
}

/**
 * The nav group with the user's own preferences and the settings. Payload's own groups cannot hold
 * a link to a custom view, so the settings global leaves the nav and is linked here instead.
 */
export const NavigationGroup = async ({
  payload,
  permissions,
  user,
}: ServerProps): Promise<ReactElement | null> => {
  const options = requireResolvedOptions(payload, 'NavigationGroup')
  if (!user) {
    return null
  }
  const hasPreferences = options.userCollections.includes(user.collection)
  const canReadSettings = Boolean(permissions?.globals?.[SETTINGS_SLUG]?.read)
  if (!hasPreferences && !canReadSettings) {
    return null
  }
  return (
    <NavGroup
      isOpen={await isGroupOpen(payload, user, options.adminGroup)}
      label={options.adminGroup}
    >
      {hasPreferences ? (
        <NavLink id="nav-notifications" label="Notifications" route={options.adminRoute} />
      ) : null}
      {canReadSettings ? (
        <NavLink
          id={`nav-global-${SETTINGS_SLUG}`}
          label="Notification settings"
          route={`/globals/${SETTINGS_SLUG}`}
        />
      ) : null}
    </NavGroup>
  )
}
