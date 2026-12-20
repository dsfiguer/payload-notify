# `@dsfiguer/payload-notify`

Sends notifications from Payload CMS by email or WhatsApp. You declare them in code, users choose which ones they receive, and admins decide which ones other users can get.

![A user's notification choices in the admin](docs/screenshot.jpg)

## Install

```sh
pnpm add @dsfiguer/payload-notify
```

## Configuration

```ts
import { defineNotifications, onCall, payloadNotify } from '@dsfiguer/payload-notify'
import { sqliteAdapter } from '@payloadcms/db-sqlite'
import { buildConfig } from 'payload'

const notifications = defineNotifications({
  freshPing: onCall<{ note: string }>({
    label: 'Fresh ping',
    messages: {
      email: ({ data }) => ({ subject: 'Fresh ping', text: data.note }),
    },
  }),
})

export default buildConfig({
  db: sqliteAdapter({
    client: { url: process.env.DATABASE_URI || process.env.DATABASE_URL || 'file:./fresh.db' },
  }),
  plugins: [payloadNotify({ isAdmin: () => true, notifications })],
  secret: process.env.PAYLOAD_SECRET || 'fresh-install-secret',
})
```

Replace `isAdmin: () => true` with your own check, such as the one in the recipes below.

Run `payload generate:importmap` after adding the plugin. It adds the `notification-preferences` collection and the `notification-settings` global, so SQL databases need a migration.

Messages go out through Payload's jobs queue. Set `jobs.autoRun`, or call the jobs run endpoint on a schedule. Until something runs the queue, notifications wait.

## Options

| Option            | Type                                    | Default                      | Description                                                                                                                                          |
| ----------------- | --------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adminGroup`      | `string`                                | `'Notifications'`            | Label of the nav group that holds both notification pages.                                                                                           |
| `adminRoute`      | `string`                                | `'/notifications'`           | Admin path of the user's own preferences page. Starts with `/`.                                                                                      |
| `channels`        | `Channel[]`                             | `[email()]`                  | The ways to deliver. At least one, with unique keys.                                                                                                 |
| `disabled`        | `boolean`                               | `false`                      | Queues and sends nothing. The collection, global, job tasks and admin view stay registered, so the database schema and the import map do not change. |
| `isAdmin`         | `(user) => boolean \| Promise<boolean>` | required                     | Who may edit the notification settings and is exempt from them.                                                                                      |
| `notifications`   | result of `defineNotifications()`       | required                     | The notifications.                                                                                                                                   |
| `queue`           | `string`                                | `'default'`                  | Payload jobs queue that carries the sends.                                                                                                           |
| `retries`         | `number`                                | `3`                          | Extra attempts after a temporary failure. The delay starts at 30 seconds and doubles.                                                                |
| `userCollections` | `CollectionSlug[]`                      | every collection with `auth` | Collections whose users can receive notifications.                                                                                                   |

## Compatibility

Peer range: `payload >=3.49.0 <4`.

| Payload                        | Database                | Where                    |
| ------------------------------ | ----------------------- | ------------------------ |
| 3.49.0                         | SQLite                  | CI, with a fresh install |
| 3.65.0, 3.73.0, 3.83.0, 3.90.0 | SQLite                  | CI                       |
| 3.96.0                         | SQLite                  | CI, with a fresh install |
| 3.96.0                         | MongoDB 8 (replica set) | CI                       |
| 3.96.0                         | PostgreSQL 17           | CI                       |

Payload 4 is not supported.

## Recipes

### Notify when a document changes

`onDocument` watches a collection. `event` is `created`, `updated`, `published` or `deleted`, or a list of them.

```ts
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
```

`doc` is read with full access, so it holds fields the user who saved it cannot see. Put only what the recipient may know in a message. Relationships in `doc` are ids. Fields with `hidden: true`, and the sessions and API key of a user, are left out of `doc`, but `previousDoc` has them. The `html` tag escapes inserted values.

Draft saves do not count unless you set `drafts: true`. To save without notifying anyone, pass `context: { skipNotifications: true }` to the Local API call.

### Notify from your own code

Declare the notification with `onCall`, then call `notify`. With a `req` it joins that request's transaction.

```ts
  newLogin: onCall<{ device: string }>({
    description: 'When someone signs in to your account.',
    label: 'New login',
    messages: {
      email: ({ data }) => ({ subject: 'New login', text: `New login from ${data.device}.` }),
    },
    policy: 'always',
  }),
```

```ts
await notifications.notify(req, 'newLogin', { data: { device }, to: user })
```

`policy: 'always'` means users who are not admins cannot turn it off on the channels that are on by default.

### Send by WhatsApp

Create and approve the templates in Meta first. WhatsApp is off for a notification until the user turns it on.

```ts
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
```

The phone number needs its country code, starting with `+` or `00`.

## Troubleshooting

### `jobs: autoRun is not set. Notifications wait until something runs the "default" queue.`

Set `jobs.autoRun` in the Payload config, or call the jobs run endpoint on a schedule.

### `jobs: autoRun does not run the "default" queue. Notifications wait until something does.`

`jobs.autoRun` has entries, but none for the plugin's queue. Add an entry for that queue, set `allQueues: true` on one, or change the plugin's `queue` option. The check is skipped when `autoRun` is a function.

### `channels.email: Payload has no email adapter, so emails are only logged. Set email in the Payload config.`

Add an adapter such as `@payloadcms/email-nodemailer` to `email` in the Payload config.

### `channels.email: ignored cc in a message. Valid keys: from, html, replyTo, subject, text.`

The email was sent without that key. Remove it from the message.

### `the phone number has no country code or is not a valid number`

The WhatsApp message was not sent. Store the number with its country code, such as `+14155550123`.

### A save that was rolled back still sends a message on MongoDB

Payload runs without transactions when the MongoDB URL does not name the replica set. Add it: `mongodb://<host>/<database>?replicaSet=rs0`.

### `The following field is invalid: Status > Log` on every job

Payload 3.90.0 fails every job when `jobs.runHooks` is on. Turn it off, or update Payload. Tested and fixed at 3.96.0.
