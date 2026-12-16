import type { ServerProps } from 'payload'
import type { ReactElement } from 'react'

import { requireResolvedOptions } from '../state.js'
import { NavLink } from './NavLink.js'

/** The "Notifications" link at the end of the admin nav, for users who can have notifications. */
export const NavigationLink = ({ payload, user }: ServerProps): ReactElement | null => {
  const options = requireResolvedOptions(payload, 'NavigationLink')
  const collection: unknown = user?.collection
  if (typeof collection !== 'string' || !options.userCollections.includes(collection)) {
    return null
  }
  return <NavLink route={options.adminRoute} />
}
