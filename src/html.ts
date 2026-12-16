/** A string that `html` has already escaped. Inserting it into another `html` template keeps it as is. */
export class SafeHtml {
  readonly value: string

  constructor(value: string) {
    this.value = value
  }

  toJSON(): string {
    return this.value
  }

  toString(): string {
    return this.value
  }
}

const escapes: Record<string, string> = {
  '"': '&quot;',
  '&': '&amp;',
  "'": '&#39;',
  '<': '&lt;',
  '>': '&gt;',
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => escapes[char] ?? char)

const render = (value: unknown): string => {
  if (value === null || value === undefined) {
    return ''
  }
  if (value instanceof SafeHtml) {
    return value.value
  }
  if (Array.isArray(value)) {
    return value.map(render).join('')
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return escapeHtml(String(value))
  }
  return escapeHtml(JSON.stringify(value) ?? '')
}

/**
 * Template tag for email bodies. It escapes `& < > " '` in inserted values, joins arrays, renders
 * `null` and `undefined` as empty and leaves the result of another `html` tag as it is.
 */
export const html = (strings: TemplateStringsArray, ...values: unknown[]): SafeHtml =>
  new SafeHtml(
    strings.reduce(
      (output, literal, index) =>
        output + literal + (index < values.length ? render(values[index]) : ''),
      '',
    ),
  )
