import { DefaultTemplate } from '@payloadcms/next/templates'
import { Gutter, SetStepNav } from '@payloadcms/ui'
import { redirect } from 'next/navigation.js'
import type { AdminViewServerProps } from 'payload'
import type { ReactElement } from 'react'

import { getPreferencesViewData } from '../settings.js'
import { requireResolvedOptions } from '../state.js'
import { pathUnderAdmin } from './adminPaths.js'
import { PreferencesForm } from './PreferencesForm.js'
import { translateLabel } from './translateLabel.js'

import styles from './PreferencesView.module.css'

/**
 * Payload skips its own access check for custom views, so this checks for itself and redirects
 * the way Payload does from its own pages.
 */
export const PreferencesView = async ({
  initPageResult,
  params,
  searchParams,
}: AdminViewServerProps): Promise<ReactElement> => {
  const { locale, permissions, req, visibleEntities } = initPageResult
  const { i18n, payload, user } = req
  const options = requireResolvedOptions(payload, 'PreferencesView')
  const { admin, routes } = payload.config
  const viewRoute = pathUnderAdmin(routes.admin, options.adminRoute)

  if (!user || !permissions.canAccessAdmin) {
    const target = user ? admin.routes.unauthorized : admin.routes.login
    redirect(`${pathUnderAdmin(routes.admin, target)}?redirect=${encodeURIComponent(viewRoute)}`)
  }

  const isUserOfPlugin = options.userCollections.includes(user.collection)
  const { preferences } = isUserOfPlugin
    ? await getPreferencesViewData(payload, user)
    : { preferences: undefined }

  return (
    <DefaultTemplate
      i18n={i18n}
      locale={locale}
      params={params}
      payload={payload}
      permissions={permissions}
      req={req}
      searchParams={searchParams}
      user={user}
      visibleEntities={visibleEntities}
    >
      <SetStepNav nav={[{ label: 'Notifications' }]} />
      <Gutter>
        <h1 className={styles.title}>Notifications</h1>
        {preferences ? null : (
          <p>
            Notifications are not available for this type of account, so there is nothing to set.
          </p>
        )}
      </Gutter>
      {preferences ? (
        <PreferencesForm
          channels={preferences.channels}
          notifications={preferences.notifications.map(({ channels, description, key, label }) => ({
            channels,
            ...(description === undefined
              ? {}
              : { description: translateLabel(description, i18n.language, i18n.fallbackLanguage) }),
            key,
            label: translateLabel(label, i18n.language, i18n.fallbackLanguage),
          }))}
        />
      ) : null}
    </DefaultTemplate>
  )
}
