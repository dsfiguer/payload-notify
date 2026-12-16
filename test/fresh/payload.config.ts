import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineNotifications, onCall, payloadNotify } from '@dsfiguer/payload-notify'
import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { buildConfig } from 'payload'

const dirname = path.dirname(fileURLToPath(import.meta.url))

const notifications = defineNotifications({
  freshPing: onCall<{ note: string }>({
    label: 'Fresh ping',
    messages: {
      email: ({ data }) => ({ subject: 'Fresh ping', text: data.note }),
    },
  }),
})

export default buildConfig({
  admin: {
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  collections: [{ slug: 'posts', access: { read: () => true }, fields: [] }],
  db: sqliteAdapter({
    client: { url: process.env.DATABASE_URI || process.env.DATABASE_URL || 'file:./fresh.db' },
  }),
  plugins: [payloadNotify({ isAdmin: () => true, notifications })],
  secret: process.env.PAYLOAD_SECRET || 'fresh-install-secret',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
})
