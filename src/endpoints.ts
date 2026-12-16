import type { Endpoint, PayloadRequest } from 'payload'

import { isPlainObject } from './errors.js'
import type { ResolvedPayloadNotifyOptions } from './options.js'
import { PreferenceChangeError, readPreferences, writePreferences } from './preferences.js'

const errorResponse = (status: number, message: string): Response =>
  Response.json({ errors: [{ message }] }, { status })

const isUserOfPlugin = (req: PayloadRequest, options: ResolvedPayloadNotifyOptions): boolean => {
  const collection: unknown = req.user?.collection
  return typeof collection === 'string' && options.userCollections.includes(collection)
}

const readBody = async (req: PayloadRequest): Promise<unknown> => {
  try {
    return await req.json?.()
  } catch {
    return undefined
  }
}

export const preferencesEndpoints = (options: ResolvedPayloadNotifyOptions): Endpoint[] => [
  {
    handler: async (req) => {
      if (!req.user || !isUserOfPlugin(req, options)) {
        return errorResponse(401, 'Unauthorized')
      }
      return Response.json(await readPreferences(req.payload, req.user))
    },
    method: 'get',
    path: '/notify/preferences',
  },
  {
    handler: async (req) => {
      if (!req.user || !isUserOfPlugin(req, options)) {
        return errorResponse(401, 'Unauthorized')
      }
      const body = await readBody(req)
      if (!isPlainObject(body)) {
        return errorResponse(400, 'Send a JSON object like { "orderPaid": { "whatsapp": true } }.')
      }
      try {
        return Response.json(await writePreferences(req.payload, req.user, body))
      } catch (error) {
        if (error instanceof PreferenceChangeError) {
          return errorResponse(400, error.message)
        }
        throw error
      }
    },
    method: 'patch',
    path: '/notify/preferences',
  },
]
