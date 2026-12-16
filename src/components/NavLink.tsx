'use client'
import { Link, useConfig } from '@payloadcms/ui'
import { usePathname } from 'next/navigation.js'
import type { ReactElement } from 'react'

import { pathUnderAdmin } from './adminPaths.js'

export type NavLinkProps = {
  id: string
  label: string
  /** Path under Payload's admin route. */
  route: string
}

const baseClass = 'nav'

export const NavLink = ({ id, label, route }: NavLinkProps): ReactElement => {
  const pathname = usePathname()
  const { config } = useConfig()
  const href = pathUnderAdmin(config.routes.admin, route)
  const isActive = pathname.startsWith(href) && ['/', undefined].includes(pathname[href.length])
  const content = (
    <>
      {isActive ? <div className={`${baseClass}__link-indicator`} /> : null}
      <span className={`${baseClass}__link-label`}>{label}</span>
    </>
  )
  if (pathname === href) {
    return (
      <div aria-current="page" className={`${baseClass}__link`} id={id}>
        {content}
      </div>
    )
  }
  return (
    <Link className={`${baseClass}__link`} href={href} id={id} prefetch={false}>
      {content}
    </Link>
  )
}
