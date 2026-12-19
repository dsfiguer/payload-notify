import type { Payload, TypedUser } from 'payload'

import {
  isNonEmptyString,
  isPlainObject,
  optionError,
  PermanentDeliveryError,
  rejectUnknownKeys,
} from '../errors.js'
import type { Channel, ChannelAddress, WhatsappMessage } from '../types.js'
import { defineChannel } from './define.js'

type CredentialValue = string | undefined

/** A value, or a function that returns it. The function receives Payload and may be async. */
export type WhatsappCredential =
  | ((payload: Payload) => CredentialValue | Promise<CredentialValue>)
  | CredentialValue

export type WhatsappChannelOptions = {
  /** Access token of the WhatsApp Business app. An `undefined` value is reported when sending. */
  accessToken: WhatsappCredential
  /** Version of the Meta Graph API. Default: `'v25.0'`. */
  apiVersion?: string
  /** Id of the phone number that sends. An `undefined` value is reported when sending. */
  phoneNumberId: WhatsappCredential
  /**
   * The recipient's phone number. Spaces, dashes, dots and parentheses are removed. It must then
   * start with `+` or `00` and the country code, such as `+14155550123`. Other numbers are not sent.
   */
  phone: (user: TypedUser) => ChannelAddress | Promise<ChannelAddress>
}

const DEFAULT_API_VERSION = 'v25.0'
const REQUEST_TIMEOUT_MILLISECONDS = 15_000
const optionNames = ['accessToken', 'apiVersion', 'phone', 'phoneNumberId']
const apiVersionPattern = /^v\d+\.\d+$/
const internationalPhonePattern = /^(?:\+|00)([1-9]\d{7,14})$/

/**
 * Codes Meta documents as a rate limit, an outage or "try again". Meta says to rely on the code, not
 * the HTTP status.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes/
 */
const temporaryMetaCodes: ReadonlySet<number> = new Set([
  2, 4, 80007, 130429, 131000, 131016, 131056, 133004,
])

const isTemporaryFailure = (status: number, code: number | undefined): boolean =>
  status === 401 ||
  status === 408 ||
  status === 429 ||
  status >= 500 ||
  (code !== undefined && temporaryMetaCodes.has(code))

const normalizePhone = (phone: string): string => {
  const stripped = phone.replace(/[\s\-.()]/g, '')
  const digits = internationalPhonePattern.exec(stripped)?.[1]
  if (digits === undefined) {
    throw new PermanentDeliveryError(
      'the phone number has no country code or is not a valid number: include the country code, starting with + or 00',
    )
  }
  return digits
}

const resolveCredential = async (
  option: 'accessToken' | 'phoneNumberId',
  credential: WhatsappCredential,
  payload: Payload,
): Promise<string> => {
  const value = typeof credential === 'function' ? await credential(payload) : credential
  if (!isNonEmptyString(value)) {
    throw new PermanentDeliveryError(
      `channels.whatsapp.${option}: is empty. Set it to send WhatsApp messages.`,
    )
  }
  return value.trim()
}

const variableText = (name: number | string, value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value)
  }
  throw new PermanentDeliveryError(`the template variable ${name} is not a string or a number`)
}

const buildVariableParameters = (variables: unknown): Record<string, unknown>[] => {
  if (Array.isArray(variables)) {
    return variables.map((value: unknown, index) => ({
      text: variableText(index + 1, value),
      type: 'text',
    }))
  }
  if (isPlainObject(variables)) {
    return Object.entries(variables).map(([name, value]) => ({
      parameter_name: name,
      text: variableText(name, value),
      type: 'text',
    }))
  }
  throw new PermanentDeliveryError('the template variables are not a list or an object')
}

const buildBody = (message: unknown, to: string): Record<string, unknown> => {
  if (!isPlainObject(message)) {
    throw new PermanentDeliveryError('the WhatsApp message is not an object')
  }
  if ('template' in message) {
    const { components, language, template, variables } = message
    if (!isNonEmptyString(template) || !isNonEmptyString(language)) {
      throw new PermanentDeliveryError(
        'the WhatsApp template message needs a template and a language',
      )
    }
    if (components !== undefined && !Array.isArray(components)) {
      throw new PermanentDeliveryError('the template components are not a list')
    }
    const parameters = variables === undefined ? [] : buildVariableParameters(variables)
    const allComponents = [
      ...(parameters.length > 0 ? [{ parameters, type: 'body' }] : []),
      ...(components ?? []),
    ]
    return {
      messaging_product: 'whatsapp',
      template: {
        ...(allComponents.length > 0 ? { components: allComponents } : {}),
        language: { code: language },
        name: template,
      },
      to,
      type: 'template',
    }
  }
  const { text } = message
  if (!isNonEmptyString(text)) {
    throw new PermanentDeliveryError('the WhatsApp message has neither a template nor a text')
  }
  return { messaging_product: 'whatsapp', text: { body: text }, to, type: 'text' }
}

const removeSecrets = (text: string, secrets: readonly string[]): string =>
  secrets
    .filter((secret) => secret !== '')
    .reduce((cleaned, secret) => cleaned.split(secret).join('[removed]'), text)

type MetaError = { code?: number; reason: string }

const readMetaError = async (
  response: Response,
  secrets: readonly string[],
): Promise<MetaError> => {
  const fallback: MetaError = { reason: `HTTP ${response.status}` }
  try {
    const body: unknown = await response.json()
    const error = isPlainObject(body) ? body.error : undefined
    if (!isPlainObject(error)) {
      return fallback
    }
    const { code, message } = error
    const text = typeof message === 'string' ? removeSecrets(message, secrets) : undefined
    const codeText = typeof code === 'number' || typeof code === 'string' ? `, code ${code}` : ''
    const numericCode = Number(code)
    return {
      ...(codeText !== '' && Number.isInteger(numericCode) ? { code: numericCode } : {}),
      reason: `${fallback.reason}${codeText}${text ? `: ${text}` : ''}`,
    }
  } catch {
    return fallback
  }
}

const postToMeta = async (
  url: string,
  accessToken: string,
  body: Record<string, unknown>,
  secrets: readonly string[],
): Promise<void> => {
  let response: Response
  try {
    response = await fetch(url, {
      body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    throw new Error(
      timedOut
        ? `WhatsApp request timed out after ${REQUEST_TIMEOUT_MILLISECONDS / 1000} seconds`
        : 'WhatsApp request failed: network error',
      { cause: error },
    )
  }
  if (response.ok) {
    return
  }
  const error = await readMetaError(response, secrets)
  const reason = `WhatsApp ${error.reason}`
  throw isTemporaryFailure(response.status, error.code)
    ? new Error(reason)
    : new PermanentDeliveryError(reason)
}

/**
 * Sends through the Meta WhatsApp Cloud API with `fetch`. Off by default. Templates are created
 * and approved in Meta, not here.
 */
export const whatsapp = (options: WhatsappChannelOptions): Channel<'whatsapp', WhatsappMessage> => {
  if (!isPlainObject(options)) {
    throw optionError(
      'channels.whatsapp',
      'expected an object',
      `Pass { ${optionNames.join(', ')} }.`,
    )
  }
  rejectUnknownKeys('channels.whatsapp', options, optionNames)
  const requirements = {
    accessToken: 'Pass the access token, or a function that returns it',
    phone: "Pass a function that returns the user's phone number",
    phoneNumberId: 'Pass the phone number id, or a function that returns it',
  }
  for (const [name, fix] of Object.entries(requirements)) {
    if (!(name in options)) {
      throw optionError(`channels.whatsapp.${name}`, 'is required', `${fix}.`)
    }
  }
  for (const name of ['accessToken', 'phoneNumberId'] as const) {
    const value = options[name]
    if (value !== undefined && typeof value !== 'string' && typeof value !== 'function') {
      throw optionError(
        `channels.whatsapp.${name}`,
        'expected a string or a function',
        `${requirements[name]}.`,
      )
    }
  }
  if (typeof options.phone !== 'function') {
    throw optionError('channels.whatsapp.phone', 'expected a function', `${requirements.phone}.`)
  }
  const { apiVersion = DEFAULT_API_VERSION, phone } = options
  if (typeof apiVersion !== 'string' || !apiVersionPattern.test(apiVersion)) {
    throw optionError(
      'channels.whatsapp.apiVersion',
      `received ${typeof apiVersion === 'string' ? JSON.stringify(apiVersion) : typeof apiVersion}`,
      `Pass a version such as "${DEFAULT_API_VERSION}".`,
    )
  }

  return defineChannel({
    address: async (user) => {
      const value = await phone(user)
      return isNonEmptyString(value) ? value : null
    },
    key: 'whatsapp',
    label: 'WhatsApp',
    send: async ({ address, message, payload }) => {
      const to = normalizePhone(address)
      const accessToken = await resolveCredential('accessToken', options.accessToken, payload)
      const phoneNumberId = await resolveCredential('phoneNumberId', options.phoneNumberId, payload)
      const body = buildBody(message, to)
      await postToMeta(
        `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
        accessToken,
        body,
        [accessToken, address, to, phoneNumberId],
      )
    },
  })
}
