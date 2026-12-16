import type { Payload } from 'payload'

import { devUser } from './helpers/credentials.js'

export const customerUser = {
  email: 'customer@payloadcms.com',
  password: 'test',
}

const seedUser = async (
  payload: Payload,
  credentials: { email: string; password: string },
  profile: { name: string; phone: string; role: 'admin' | 'customer' },
): Promise<void> => {
  const { totalDocs } = await payload.count({
    collection: 'users',
    where: { email: { equals: credentials.email } },
  })
  if (!totalDocs) {
    await payload.create({
      collection: 'users',
      context: { skipNotifications: true },
      data: { ...credentials, ...profile },
    })
  }
}

export const seed = async (payload: Payload): Promise<void> => {
  await seedUser(payload, devUser, { name: 'Dev Admin', phone: '+15555550100', role: 'admin' })
  await seedUser(payload, customerUser, {
    name: 'Casey Customer',
    phone: '+15555550101',
    role: 'customer',
  })
}
