import path from 'node:path'

import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { sqliteAdapter } from '@payloadcms/db-sqlite'
import type { DatabaseAdapterObj } from 'payload'

import { temporaryDirectory } from './temporaryDirectory.js'

export type DatabaseAdapterOptions = {
  /**
   * SQLite runs without transactions unless asked, because parallel saves fail there with
   * "database is locked". MongoDB and PostgreSQL always have them.
   */
  transactions?: boolean
}

export const databaseAdapter = ({
  transactions = false,
}: DatabaseAdapterOptions = {}): DatabaseAdapterObj => {
  const uri = process.env.DATABASE_URI
  if (uri?.startsWith('mongodb')) {
    return mongooseAdapter({ ensureIndexes: true, url: uri })
  }
  if (uri?.startsWith('postgres')) {
    return postgresAdapter({ pool: { connectionString: uri } })
  }
  const temporaryFile = path.join(temporaryDirectory, 'payload.db')
  return sqliteAdapter({
    client: { url: uri || `file:${temporaryFile}` },
    ...(transactions ? { transactionOptions: {} } : {}),
  })
}
