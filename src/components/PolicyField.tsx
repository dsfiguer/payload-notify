'use client'
import { useField, useTranslation } from '@payloadcms/ui'
import type { JSONFieldClientProps } from 'payload'
import type { ReactElement } from 'react'
import { useId } from 'react'

import type { Label, NotificationPolicy } from '../types.js'
import { translateLabel } from './translateLabel.js'

import styles from './PolicyField.module.css'

export type PolicyFieldRow = {
  /** `false` when no channel is on by default, so `always` is not offered. */
  alwaysAvailable: boolean
  /** Labels of the channels the notification offers. */
  channelLabels: string[]
  /** The policy in code, used until an admin saves one. */
  defaultPolicy: NotificationPolicy
  key: string
  label: Label
}

export type PolicyFieldProps = {
  notifications: PolicyFieldRow[]
}

const options: { label: string; value: NotificationPolicy }[] = [
  { label: 'Off', value: 'off' },
  { label: 'User’s choice', value: 'choice' },
  { label: 'Always on', value: 'always' },
]

const isPolicy = (value: unknown): value is NotificationPolicy =>
  options.some((option) => option.value === value)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const effectivePolicyOf = (
  row: PolicyFieldRow,
  stored: Record<string, unknown>,
): NotificationPolicy => {
  const saved = stored[row.key]
  if (!isPolicy(saved)) {
    return row.defaultPolicy
  }
  return saved === 'always' && !row.alwaysAvailable ? 'choice' : saved
}

const joinNames = (names: string[]): string => names.join(', ')

export const PolicyField = ({
  notifications,
  path,
  readOnly,
}: JSONFieldClientProps & PolicyFieldProps): ReactElement => {
  const { errorMessage, setValue, showError, value } = useField<unknown>({ path })
  const { i18n } = useTranslation()
  const explanationId = useId()
  const groupName = useId()
  const stored = isRecord(value) ? value : {}
  const names = new Map(
    notifications.map((row) => [
      row.key,
      translateLabel(row.label, i18n.language, i18n.fallbackLanguage),
    ]),
  )
  const withoutAlways = notifications
    .filter(({ alwaysAvailable }) => !alwaysAvailable)
    .map(({ key }) => names.get(key) ?? key)

  const choose = (row: PolicyFieldRow, policy: NotificationPolicy): void => {
    const known = new Set(notifications.map(({ key }) => key))
    const next: Record<string, unknown> = {}
    for (const [key, saved] of Object.entries(stored)) {
      if (known.has(key)) {
        next[key] = saved
      }
    }
    next[row.key] = policy
    setValue(next)
  }

  return (
    <div className={`field-type ${styles.wrapper}`}>
      <p className={styles.intro}>
        Choose what people who are not admins receive. Admins choose for themselves.
      </p>
      <ul className={styles.list}>
        {notifications.map((row) => {
          const label = names.get(row.key) ?? row.key
          const current = effectivePolicyOf(row, stored)
          return (
            <li className={styles.row} key={row.key}>
              <div className={styles.info}>
                <div className={styles.label}>{label}</div>
                <div className={styles.channels}>{joinNames(row.channelLabels)}</div>
              </div>
              <fieldset className={styles.group}>
                <legend className={styles.legend}>{label}</legend>
                <div className={styles.options}>
                  {options.map((option) => {
                    const isActive = current === option.value
                    const isUnavailable = option.value === 'always' && !row.alwaysAvailable
                    return (
                      <label
                        className={`${styles.option} ${isActive ? styles.active : ''} ${isUnavailable ? styles.unavailable : ''}`}
                        key={option.value}
                      >
                        <input
                          aria-describedby={isUnavailable ? explanationId : undefined}
                          checked={isActive}
                          className={styles.input}
                          disabled={Boolean(readOnly) || isUnavailable}
                          name={`${groupName}-${row.key}`}
                          onChange={() => choose(row, option.value)}
                          type="radio"
                          value={option.value}
                        />
                        {option.label}
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            </li>
          )
        })}
      </ul>
      {withoutAlways.length > 0 ? (
        <p className={styles.explanation} id={explanationId}>
          Always on keeps a notification on for the channels that are on by default.{' '}
          {joinNames(withoutAlways)} {withoutAlways.length === 1 ? 'has' : 'have'} none, so{' '}
          {withoutAlways.length === 1 ? 'it' : 'they'} cannot be always on.
        </p>
      ) : null}
      {showError && errorMessage ? <p className={styles.error}>{errorMessage}</p> : null}
    </div>
  )
}
