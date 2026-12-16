'use client'
import { Button, Gutter, toast, useConfig, useTranslation } from '@payloadcms/ui'
import type { CSSProperties, ReactElement } from 'react'
import { useState } from 'react'

import styles from './PreferencesForm.module.css'

export type PreferencesFormChannel = {
  /** `false` when the user has no address for this channel. */
  available: boolean
  key: string
  label: string
}

export type PreferencesFormNotification = {
  channels: Record<string, { enabled: boolean; locked: boolean }>
  description?: string
  key: string
  label: string
}

export type PreferencesFormProps = {
  channels: PreferencesFormChannel[]
  notifications: PreferencesFormNotification[]
}

type Choices = Record<string, Record<string, boolean>>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const choicesOf = (notifications: PreferencesFormNotification[]): Choices =>
  Object.fromEntries(
    notifications.map(({ channels, key }) => [
      key,
      Object.fromEntries(
        Object.entries(channels).map(([channel, { enabled }]) => [channel, enabled]),
      ),
    ]),
  )

/** Reads the `enabled` flags of a preferences response, keeping `fallback` for anything missing. */
const choicesFromResponse = (response: unknown, fallback: Choices): Choices => {
  if (!isRecord(response) || !Array.isArray(response.notifications)) {
    return fallback
  }
  const next: Choices = {}
  for (const [key, before] of Object.entries(fallback)) {
    next[key] = { ...before }
  }
  for (const notification of response.notifications) {
    if (!isRecord(notification) || typeof notification.key !== 'string') {
      continue
    }
    const { channels, key } = notification
    const row = next[key]
    if (!row || !isRecord(channels)) {
      continue
    }
    for (const [channel, state] of Object.entries(channels)) {
      if (isRecord(state) && typeof state.enabled === 'boolean') {
        row[channel] = state.enabled
      }
    }
  }
  return next
}

const changesBetween = (saved: Choices, draft: Choices): Choices => {
  const changes: Choices = {}
  for (const [key, row] of Object.entries(draft)) {
    for (const [channel, value] of Object.entries(row)) {
      if (saved[key]?.[channel] !== value) {
        changes[key] = { ...changes[key], [channel]: value }
      }
    }
  }
  return changes
}

const errorMessageOf = (body: unknown): string => {
  if (isRecord(body) && Array.isArray(body.errors)) {
    const [first] = body.errors
    if (isRecord(first) && typeof first.message === 'string' && first.message !== '') {
      return first.message
    }
  }
  return 'Your choices could not be saved. Try again.'
}

const unavailableNotice = (channel: PreferencesFormChannel): string =>
  channel.key === 'whatsapp'
    ? `${channel.label} is not available because your account has no phone number.`
    : `${channel.label} is not available because your account has no address for it.`

export const PreferencesForm = ({
  channels,
  notifications,
}: PreferencesFormProps): ReactElement => {
  const { config } = useConfig()
  const { i18n } = useTranslation()
  const [saved, setSaved] = useState<Choices>(() => choicesOf(notifications))
  const [draft, setDraft] = useState<Choices>(() => choicesOf(notifications))
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  const changes = changesBetween(saved, draft)
  const isChanged = Object.keys(changes).length > 0
  const unavailable = channels.filter(({ available }) => !available)
  const gridStyle: CSSProperties & Record<'--channel-count', number> = {
    '--channel-count': channels.length,
  }
  const statusText = isChanged ? 'Unsaved changes' : justSaved ? 'Saved' : 'No changes'

  const toggle = (notificationKey: string, channelKey: string): void => {
    setJustSaved(false)
    setDraft((current) => ({
      ...current,
      [notificationKey]: {
        ...current[notificationKey],
        [channelKey]: !current[notificationKey]?.[channelKey],
      },
    }))
  }

  const save = async (): Promise<void> => {
    setIsSaving(true)
    try {
      const response = await fetch(`${config.serverURL}${config.routes.api}/notify/preferences`, {
        body: JSON.stringify(changes),
        credentials: 'include',
        headers: { 'Accept-Language': i18n.language, 'Content-Type': 'application/json' },
        method: 'PATCH',
      })
      const body: unknown = await response.json().catch(() => undefined)
      if (!response.ok) {
        toast.error(errorMessageOf(body))
        return
      }
      const next = choicesFromResponse(body, draft)
      setSaved(next)
      setDraft(next)
      setJustSaved(true)
      toast.success('Your choices were saved.')
    } catch {
      toast.error('Your choices could not be saved. Check your connection and try again.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <>
      <div className={styles.bar}>
        <Gutter>
          <div className={styles.barContent}>
            <span aria-live="polite" className={styles.status}>
              {statusText}
            </span>
            <Button
              buttonStyle="primary"
              disabled={!isChanged || isSaving}
              onClick={() => void save()}
              size="medium"
              type="button"
            >
              Save
            </Button>
          </div>
        </Gutter>
      </div>
      <Gutter>
        <div className={styles.content}>
          <p className={styles.intro}>Choose what you receive and how.</p>
          {notifications.length === 0 ? (
            <p>There is nothing to choose from right now.</p>
          ) : (
            <div style={gridStyle}>
              <div aria-hidden="true" className={`${styles.row} ${styles.header}`}>
                <div>Notification</div>
                {channels.map((channel) => (
                  <div className={styles.channelName} key={channel.key}>
                    {channel.label}
                  </div>
                ))}
              </div>
              <ul className={styles.list}>
                {notifications.map((notification) => (
                  <li className={styles.row} key={notification.key}>
                    <div className={styles.info}>
                      <div className={styles.label}>{notification.label}</div>
                      {notification.description ? (
                        <div className={styles.description}>{notification.description}</div>
                      ) : null}
                    </div>
                    {channels.map((channel) => {
                      const state = notification.channels[channel.key]
                      return (
                        <div className={styles.cell} key={channel.key}>
                          <span className={styles.cellLabel}>{channel.label}</span>
                          <div className={styles.cellControl}>
                            {state ? (
                              <>
                                <button
                                  aria-checked={
                                    (draft[notification.key]?.[channel.key] ?? false) &&
                                    channel.available
                                  }
                                  aria-describedby={
                                    channel.available
                                      ? undefined
                                      : `notify-unavailable-${channel.key}`
                                  }
                                  aria-label={`${notification.label} by ${channel.label}`}
                                  className={styles.switch}
                                  disabled={state.locked || !channel.available || isSaving}
                                  onClick={() => toggle(notification.key, channel.key)}
                                  role="switch"
                                  type="button"
                                >
                                  <span className={styles.track}>
                                    <span className={styles.knob} />
                                  </span>
                                </button>
                                {state.locked ? (
                                  <span className={styles.note}>Always on</span>
                                ) : null}
                              </>
                            ) : (
                              <span className={styles.note}>Not offered</span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {unavailable.map((channel) => (
            <p className={styles.notice} id={`notify-unavailable-${channel.key}`} key={channel.key}>
              {unavailableNotice(channel)}
            </p>
          ))}
        </div>
      </Gutter>
    </>
  )
}
