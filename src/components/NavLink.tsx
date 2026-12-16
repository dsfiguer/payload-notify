'use client'
import { Link, useConfig } from '@payloadcms/ui'
import { usePathname } from 'next/navigation.js'
import type { ReactElement } from 'react'

import { pathUnderAdmin } from './adminPaths.js'

export type NavLinkProps = {
  /** The plugin's `adminRoute`. */
  route: string
}

const baseClass = 'nav'

export const NavLink = ({ route }: NavLinkProps): ReactElement => {
  const pathname = usePathname()
  const { config } = useConfig()
  const href = pathUnderAdmin(config.routes.admin, route)
  const isActive = pathname.startsWith(href) && ['/', undefined].includes(pathname[href.length])
  const content = (
    <>
      {isActive ? <div className={`${baseClass}__link-indicator`} /> : null}
      <span className={`${baseClass}__link-label`}>Notifications</span>
    </>
  )
  if (pathname === href) {
    return (
      <div aria-current="page" className={`${baseClass}__link`} id="nav-notifications">
        {content}
      </div>
    )
  }
  return (
    <Link className={`${baseClass}__link`} href={href} id="nav-notifications" prefetch={false}>
      {content}
    </Link>
  )
}
