'use client'
import { ReactSelect, useField, useTranslation } from '@payloadcms/ui'
import type { JSONFieldClientProps } from 'payload'
import type { ReactElement } from 'react'
import { useId } from 'react'

import type { Label, NotificationPolicy } from '../types.js'
import { effectivePolicyOf, isPolicy, policyAfterChoice, type PolicyRow } from './policyChange.js'
import { translateLabel } from './translateLabel.js'

import styles from './PolicyField.module.css'

export type PolicyFieldRow = PolicyRow & {
  /** Labels of the channels the notification offers. */
  channelLabels: string[]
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const joinNames = (names: string[]): string => names.join(', ')

export const PolicyField = ({
  notifications,
  path,
  readOnly,
}: JSONFieldClientProps & PolicyFieldProps): ReactElement => {
  const { errorMessage, setValue, showError, value } = useField<unknown>({ path })
  const { i18n } = useTranslation()
  const selectId = useId()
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

  return (
    <div className={`field-type ${styles.wrapper}`}>
      <p className={styles.intro}>
        Choose what people who are not admins receive. Admins choose for themselves.
      </p>
      <ul className={styles.list}>
        {notifications.map((row) => {
          const label = names.get(row.key) ?? row.key
          const current = effectivePolicyOf(row, stored)
          const inputId = `${selectId}-${row.key}`
          const available = options.filter(
            ({ value: policy }) => policy !== 'always' || row.alwaysAvailable,
          )
          return (
            <li className={styles.row} key={row.key}>
              <div className={styles.info}>
                <label className={styles.label} htmlFor={inputId}>
                  {label}
                </label>
                <div className={styles.channels}>{joinNames(row.channelLabels)}</div>
              </div>
              <ReactSelect
                className={styles.select}
                disabled={Boolean(readOnly)}
                inputId={inputId}
                isClearable={false}
                isSearchable={false}
                onChange={(selected) => {
                  if (!Array.isArray(selected) && isPolicy(selected?.value)) {
                    setValue(policyAfterChoice(notifications, stored, row.key, selected.value))
                  }
                }}
                options={available}
                value={available.find(({ value: policy }) => policy === current)}
              />
            </li>
          )
        })}
      </ul>
      {withoutAlways.length > 0 ? (
        <p className={styles.explanation}>
          Always on keeps a notification on for the channels that are on by default.{' '}
          {joinNames(withoutAlways)} {withoutAlways.length === 1 ? 'has' : 'have'} none, so{' '}
          {withoutAlways.length === 1 ? 'it' : 'they'} cannot be always on.
        </p>
      ) : null}
      {showError && errorMessage ? <p className={styles.error}>{errorMessage}</p> : null}
    </div>
  )
}
