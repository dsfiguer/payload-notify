import type { Label } from '../types.js'

/** Same choice as Payload's `getTranslation`: the admin language, then the fallback language. */
export const translateLabel = (
  label: Label,
  language: string,
  fallbackLanguage?: string,
): string => {
  if (typeof label === 'string') {
    return label
  }
  return (
    label[language] ??
    (fallbackLanguage === undefined ? undefined : label[fallbackLanguage]) ??
    Object.values(label)[0] ??
    ''
  )
}
