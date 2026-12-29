import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  defineNotifications,
  email,
  html,
  onCall,
  onDocument,
  payloadNotify,
  whatsapp,
} from '@dsfiguer/payload-notify'
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import type { FieldAccess } from 'payload'
import { buildConfig } from 'payload'
import sharp from 'sharp'

import { databaseAdapter } from './helpers/databaseAdapter.js'
import { temporaryDirectory } from './helpers/temporaryDirectory.js'
import { testEmailAdapter } from './helpers/testEmailAdapter.js'
import { seed } from './seed.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

process.env.ROOT_DIR ??= dirname

const notifications = defineNotifications({
  orderPaid: onDocument({
    collection: 'orders',
    description: 'When the payment for one of your orders arrives.',
    event: 'updated',
    label: 'Order paid',
    messages: {
      email: ({ doc }) => ({
        html: html`<p>We received your payment for order ${doc.number}.</p>`,
        subject: `Order ${doc.number} is paid`,
      }),
      whatsapp: ({ doc }) => ({
        language: 'en_US',
        template: 'order_paid',
        variables: [doc.number],
      }),
    },
    to: ({ doc }) => doc.customer,
    when: ({ doc, previousDoc }) => doc.status === 'paid' && previousDoc?.status !== 'paid',
  }),
  newLogin: onCall<{ device: string }>({
    description: 'When someone signs in to your account.',
    label: 'New login',
    messages: {
      email: ({ data }) => ({ subject: 'New login', text: `New login from ${data.device}.` }),
    },
    policy: 'always',
  }),
  postPublished: onDocument({
    collection: 'posts',
    event: 'published',
    label: 'New post',
    messages: {
      email: ({ doc }) => ({
        html: html`<p>A new post is out: ${doc.title}.</p>`,
        subject: `New post: ${doc.title}`,
      }),
      whatsapp: ({ doc }) => ({
        language: 'en_US',
        template: 'post_published',
        variables: [doc.title ?? ''],
      }),
    },
    to: { collection: 'users', where: { role: { equals: 'customer' } } },
  }),
  lowStock: onCall<{ product: string }>({
    defaults: { email: false, whatsapp: false },
    description: 'When a product is almost out of stock.',
    label: 'Low stock',
    messages: {
      email: ({ data }) => ({
        subject: 'Low stock',
        text: `${data.product} is almost out of stock.`,
      }),
      whatsapp: ({ data }) => ({
        language: 'en_US',
        template: 'low_stock',
        variables: [data.product],
      }),
    },
    to: { collection: 'users', where: { role: { equals: 'admin' } } },
  }),
})

const adminsOnly: FieldAccess = ({ req: { user } }) => user?.role === 'admin'

const mailpitAdapter = () =>
  nodemailerAdapter({
    defaultFromAddress: 'dev@payloadcms.com',
    defaultFromName: 'Payload Dev',
    transportOptions: { host: 'localhost', port: 1125, secure: false },
  })

export default buildConfig({
  admin: {
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  collections: [
    {
      slug: 'orders',
      admin: { useAsTitle: 'number' },
      fields: [
        { name: 'number', type: 'text', required: true },
        {
          name: 'status',
          type: 'select',
          defaultValue: 'pending',
          options: ['pending', 'paid', 'shipped'],
        },
        { name: 'customer', type: 'relationship', relationTo: 'users' },
      ],
    },
    {
      slug: 'posts',
      admin: { useAsTitle: 'title' },
      fields: [{ name: 'title', type: 'text' }],
      versions: { drafts: { autosave: true } },
    },
    {
      slug: 'users',
      admin: { useAsTitle: 'email' },
      auth: true,
      hooks: {
        afterLogin: [
          async ({ req, user }) => {
            const device = req.headers.get('user-agent') ?? 'an unknown device'
            await notifications.notify(req, 'newLogin', { data: { device }, to: user })
          },
        ],
      },
      fields: [
        {
          name: 'role',
          type: 'select',
          access: { create: adminsOnly, update: adminsOnly },
          defaultValue: 'customer',
          options: ['admin', 'customer'],
          required: true,
        },
        { name: 'name', type: 'text' },
        { name: 'phone', type: 'text' },
      ],
    },
    {
      slug: 'media',
      fields: [],
      upload: {
        staticDir: path.join(temporaryDirectory, 'media'),
      },
    },
  ],
  db: databaseAdapter(),
  editor: lexicalEditor(),
  email: process.env.PPW_MAILPIT === '1' ? mailpitAdapter() : testEmailAdapter,
  jobs: process.env.NODE_ENV === 'test' ? {} : { autoRun: [{ cron: '*/5 * * * * *', limit: 20 }] },
  localization: { defaultLocale: 'en', locales: ['en', 'es'] },
  onInit: async (payload) => {
    await seed(payload)
  },
  plugins: [
    payloadNotify({
      channels: [
        email(),
        whatsapp({
          accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
          phone: (user) => user.phone,
          phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
        }),
      ],
      isAdmin: (user) => user.role === 'admin',
      notifications,
    }),
  ],
  secret: process.env.PAYLOAD_SECRET || 'test-secret_key',
  sharp,
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
})
