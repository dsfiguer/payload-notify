'use client'
import { Link, useAuth, useConfig } from '@payloadcms/ui'
import type { ReactElement } from 'react'

import { pathUnderAdmin } from './adminPaths.js'

import styles from './NotificationsAction.module.css'

export type NotificationsActionProps = {
  /** Path of the preferences page under the admin route. */
  route: string
  userCollections: string[]
}

/** The header's bell, to the signed-in user's own notification preferences. */
export const NotificationsAction = ({
  route,
  userCollections,
}: NotificationsActionProps): null | ReactElement => {
  const { user } = useAuth()
  const { config } = useConfig()
  if (!user || !userCollections.includes(user.collection)) {
    return null
  }
  return (
    <Link
      aria-label="My notifications"
      className={styles.action}
      href={pathUnderAdmin(config.routes.admin, route)}
      prefetch={false}
      title="My notifications"
    >
      <svg
        aria-hidden="true"
        fill="none"
        height="20"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
        viewBox="0 0 24 24"
        width="20"
      >
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
    </Link>
  )
}
