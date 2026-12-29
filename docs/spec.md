# payload-notify spec

## 1. Name and purpose
Package `@dsfiguer/payload-notify`. Public repo.
Developers declare notifications in code: what triggers them, who gets them, and the message for each channel. Users receive them by email or WhatsApp and choose which ones they want. Admins decide which ones non-admins can get.

## 2. Config

```ts
// src/notifications.ts
export const notifications = defineNotifications({
  orderPaid: onDocument({
    label: 'Order paid',
    collection: 'orders',
    event: 'updated',
    when: ({ doc, previousDoc }) => doc.status === 'paid' && previousDoc?.status !== 'paid',
    to: ({ doc }) => doc.customer,
    messages: {
      email: ({ doc }) => ({
        subject: `Order ${doc.number} is paid`,
        html: html`<p>We received your payment for order ${doc.number}.</p>`,
      }),
      whatsapp: ({ doc }) => ({ template: 'order_paid', language: 'en_US', variables: [doc.number] }),
    },
  }),
  newLogin: onCall<{ device: string }>({
    label: 'New login',
    policy: 'always',
    messages: {
      email: ({ data }) => ({ subject: 'New login', text: `New login from ${data.device}.` }),
    },
  }),
})

// payload.config.ts
plugins: [
  payloadNotify({
    notifications,
    isAdmin: (user) => user.role === 'admin',
    channels: [
      email(),
      whatsapp({
        phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
        accessToken: process.env.WHATSAPP_ACCESS_TOKEN,
        phone: (user) => user.phone,
      }),
    ],
  }),
]

// any server code
await notifications.notify(req, 'newLogin', { to: user, data: { device: 'Firefox on Linux' } })
```

Plugin options:

| Option | Type | Default | What it does | Validation |
|---|---|---|---|---|
| `notifications` | return of `defineNotifications` | required | The notifications | Must come from `defineNotifications`, at least one |
| `isAdmin` | `(user) => boolean \| Promise<boolean>` | required | Who may edit the settings page and is exempt from it | Function |
| `channels` | `Channel[]` | `[email()]` | The ways to deliver | At least one, unique keys |
| `userCollections` | `string[]` | every collection with `auth` | Whose users can receive notifications | Existing auth collections |
| `adminRoute` | `string` | `'/notifications'` | Admin path of the user's own preferences page | Starts with `/` |
| `adminGroup` | `string` | `'Settings'` | Nav group of the admins’ Notifications page | Non-empty |
| `queue` | `string` | `'default'` | Payload jobs queue that carries the sends | Non-empty |
| `retries` | `number` | `3` | Extra attempts after a temporary failure, exponential, from 30 seconds | Integer >= 0 |
| `disabled` | `boolean` | `false` | See behaviour | Boolean |

Notification, both kinds:

| Key | Type | Default | Notes |
|---|---|---|---|
| key | `string` | required | `^[a-z][a-zA-Z0-9]*$`, at most 64 chars. Renaming it loses saved choices and policy |
| `label` | `string` or label per language | required | Shown to users |
| `description` | same | none | Shown under the label |
| `messages` | one function per channel, `({ doc or data, user, payload })`, may be async | required | The channels listed here are the ones this notification offers |
| `defaults` | `{ [channel]: boolean }` | email on, every other channel off | What is on before a user chooses |
| `policy` | `'off' \| 'choice' \| 'always'` | `'choice'` | Policy for non-admins until an admin changes it |

`onDocument` only:

| Key | Type | Default | Notes |
|---|---|---|---|
| `collection` | collection slug | required | Types `doc`, on TypeScript 5.7 and later. `pnpm typecheck` checks `dev/` with 5.7.3 too, the version of Payload's templates |
| `event` | `'created' \| 'updated' \| 'published' \| 'deleted'`, or a list | required | `published` needs drafts on the collection |
| `when` | `({ doc, previousDoc, event, req }) => boolean`, may be async | always | Extra condition |
| `drafts` | `boolean` | `false` | Also fire `created` and `updated` for draft saves |
| `skipActor` | `boolean` | `false` | Do not notify the user who made the change |
| `to` | function `({ doc, payload })` returning users, or `{ collection?, where }` | required | Who gets it |

`onCall<Data>`: `to` is optional in the definition (`({ data, payload })` or `{ collection?, where }`) and can be passed to `notify()`.

A user is given as an id, a user document, `{ relationTo, value }`, or a list of these. A bare id works only with one user collection.

Built-in channels:
- `email({ address? })`. `address` defaults to `user.email`. Message: `{ subject, html?, text?, from?, replyTo? }`, at least one of `html` and `text`. Sent with `payload.sendEmail`.
- `whatsapp({ phoneNumberId, accessToken, phone, apiVersion? })`. `phoneNumberId` and `accessToken` take a value or `(payload) => value`, sync or async. Message: `{ template, language, variables?, components? }` or `{ text }`. `variables` is a list, or an object for named variables. `components` is passed to Meta unchanged, for headers and buttons. The phone number must include the country code, starting with `+` or `00`; anything else is not sent, because Meta would read the first digits as a country code and message a stranger.
- `defineChannel({ key, label, address, send })` makes a new channel. Adding its message type to the exported `ChannelMessages` interface types it in `messages`.

`html` is an exported template tag that escapes inserted values.

Unknown keys are rejected at every level, with a "Did you mean" hint when one is close.

## 3. Behaviour

### What it adds
- Global `notification-settings` ("Notifications"): one JSON field with the policy per notification. Read and update: `isAdmin` only.
- Collection `notification-preferences`: the newest row of a user holds their choices. Each row has a user key, a polymorphic `user` relationship, one JSON field of choices, a `revision` number and a unique `revisionKey`. Hidden, and closed to REST and GraphQL. A save adds the next revision and deletes the older rows. Payload has no conditional update, so this is what keeps two saves at once from losing one.
- Both use JSON, so adding a notification or channel never needs a migration. Installing the plugin does.
- `afterChange` and `afterDelete` hooks on each collection a notification names. `afterDelete` on user collections removes the user's preferences rows. Where a notification uses `deleted`, a `beforeDelete` hook keeps the document for `afterDelete`.
- Two job tasks, `notifyDispatch` and `notifySend`.
- An admin view at `adminRoute`, for users who can open the admin.
- "Notifications" (the settings) is a global in the `adminGroup` nav group, merged with other entries of that group, with a dashboard card.
- A bell in the admin header (`admin.components.actions`) opens "My notifications", for users in `userCollections`. It is not in the sidebar: Payload's nav groups cannot hold a link to a custom view.
- Endpoints `GET` and `PATCH /api/notify/preferences`.
- `jobs.access.run` set to "any logged-in user", only when the host has not set it. Payload 3.49 leaves that endpoint open to anyone.
- API access to the `payload-jobs` collection closed, as Payload 3.96 does itself. At 3.49 any logged-in user could read queued messages and create jobs. Where Payload leaves reading open, it stays open for jobs that are not this plugin's, because the schedule-publish drawer needs it. The host's `jobs.jobsCollectionOverrides` runs after this and can change it.

### Events
- `created`, `updated`: a create or update. Draft saves do not count unless `drafts: true`; otherwise autosave would send one per keystroke pause.
- `published`: the status becomes published, on create or update. Publishing again after a draft edit counts.
- `deleted`: a permanent delete, or a move to the trash. Permanently deleting something already in the trash does not fire again, and a move to the trash is not `updated`. Restoring from the trash fires nothing.
- One save queues a notification at most once, even when several of its events match.
- `context: { skipNotifications: true }` on a Local API call fires nothing. For seeds and imports.

### Delivery
1. The hook reads the document again with full access, because Payload removes the fields the saving user cannot read. It checks event and `when`, then queues `notifyDispatch` with a JSON copy of the document, in the same transaction. A save that rolls back sends nothing. The message describes the document as it was saved.
2. `notifyDispatch` resolves `to`, removes duplicates, reads policy and preferences, builds the messages, and queues one `notifySend` per user and channel. If one user's message function throws, that user is logged and skipped; the rest go out.
3. `notifySend` sends. Network errors, timeouts (15 seconds), 401, 408, 429 and 5xx are retried. So are Meta's error codes for rate limits, outages and "try again" (2, 4, 80007, 130429, 131000, 131016, 131056, 133004), whatever the HTTP status. Other failures are logged with the reason and not retried.
- A retry is a new delayed job with the attempt number, not a thrown error: Payload logs the whole job, message included, when a task throws. A retried `notifyDispatch` carries the users already queued, so they are not messaged twice.
- `to` and the message functions get the JSON copy of the document, so dates are strings. `when` gets the live document.
- `notify(reqOrPayload, key, { to?, data })` starts at step 1. With `req` it joins that request's transaction.
- A `when` that throws is logged and the notification is not sent. It never fails the save.
- Delivery is at least once: a crash between a send and its record can repeat a message.
- The host must run the jobs queue (`jobs.autoRun`, or a scheduled call to the run endpoint on serverless). Without it, notifications wait unsent. The plugin logs this at startup when `autoRun` is not set, or is a list that does not cover the queue.
- Relationships in `doc` are ids, as in `previousDoc`. Fields with `hidden: true` are not in `doc`, so no password hash reaches a job; `previousDoc` has them. For auth collections `sessions`, `apiKey` and `apiKeyIndex` are left out too.
- A `{ where }` query for recipients loads users in batches of 100, each starting after the last id.
- Keys an email message does not support are ignored, with a warning in the log.

### Who gets what
For each user and channel, in order:
1. The channel has no address for the user (for example, no phone number): not sent.
2. The user is an admin: their choice, or else the default.
3. Policy `off`: not sent.
4. Policy `always`: channels that are on by default are sent and cannot be turned off. The other channels stay the user's choice, so nobody is opted in to WhatsApp without asking.
5. Policy `choice`: the user's choice, or else the default.

`always` is not offered for a notification with no default-on channel.

### Preferences API
- `GET` returns the logged-in user's channels (with `available`) and notifications (with `enabled` and `locked` per channel). Notifications that are off for the user are left out.
- `PATCH` takes `{ orderPaid: { whatsapp: true } }`, saves only what is sent, and returns the same shape as `GET`. All or nothing. `true` for a locked channel is accepted.
- Only the logged-in user's own preferences. 401 without a user, or with a user from a collection not in `userCollections`.
- `notifications.getPreferences(payload, user)` and `notifications.updatePreferences(payload, user, changes)` do the same from server code.

### Disabled
Collection, global, tasks, view and import-map entries stay registered. Hooks queue nothing, `notify()` returns without queuing, and jobs already queued finish without sending.

## 4. Errors
All start with `[@dsfiguer/payload-notify] `.

Config, thrown at startup:
- `notifications: is required. Pass the result of defineNotifications().`
- `notifications: has no notifications. Declare at least one.`
- `notifications.<key>: invalid key. Use camelCase letters and digits, starting with a letter, at most 64 characters.`
- `notifications.<key>.label: is required. Pass the name users will see.`
- `notifications.<key>.messages: has no messages. Add one for at least one channel.`
- `notifications.<key>.messages.<channel>: no channel named "<channel>". Add it to channels. Configured: <list>.`
- `notifications.<key>.defaults.<channel>: this notification has no "<channel>" message. Add one or remove the default.`
- `notifications.<key>.policy: received <value>. Use "off", "choice" or "always".`
- `notifications.<key>.policy: "always" needs a channel that is on by default. Set one in defaults.`
- `notifications.<key>.collection: no collection named "<slug>". Check the slug. Collections: <list>.`
- `notifications.<key>.event: received <value>. Use "created", "updated", "published" or "deleted".`
- `notifications.<key>.event: "published" needs drafts. Turn on versions.drafts in "<slug>" or use another event.`
- `notifications.<key>.to: is required. Pass a function that returns users, or { where }.`
- `notifications.<key>.to.collection: is required because there are several user collections. Use one of: <list>.`
- `isAdmin: is required. Pass a function that returns true for admins.`
- `channels: has no channels. Add email() or another channel.`
- `channels: two channels are named "<key>". Keep one.`
- `channels.whatsapp.<option>: is required. <what to pass>.` A credential that is `undefined` is reported when sending, not at startup, so builds work without secrets.
- `channels.<key>.defaultOn: expected a boolean, received <type>. Pass true or false.`
- `userCollections: no auth collection named "<slug>". Auth collections: <list>.`
- `userCollections: the config has no auth collection. Add one with auth: true.`
- `adminRoute: received <value>. Pass a path that starts with "/".`
- `adminRoute: "<route>" is already used by the admin. Choose another path.`
- `adminGroup: received <value>. Pass a non-empty string.`
- `queue: received <value>. Pass a non-empty string.`
- `retries: received <value>. Pass a whole number, 0 or more.`
- `<path>.<key>: unknown key. Did you mean "<key>"? Valid keys: <list>.`
- `payloadNotify: registered more than once. Add it to plugins once.`
- `<slug>: a collection or global with this slug already exists. Rename yours.`
- `<slug>: a job task with this slug already exists. Rename yours.`

Runtime:
- `notify.<key>: unknown key. Did you mean "<key>"? Valid keys: data, to.` (thrown)
- `notify: unknown notification "<key>". Declared with onCall: <list>.` (thrown)
- `notify: "<key>" has no recipients. Pass to, or set it in the definition.` (thrown)
- `notify: the plugin is not in this Payload config. Add payloadNotify() to plugins.` (thrown)
- `<key>: recipient <id> has no collection. Return { relationTo, value } because there are several user collections.` (logged)
- `<key>: <channel> to user <id> failed: <reason>.` plus `Trying again.` or `Not trying again.` (logged; never the address or the message)
- `channels.whatsapp.<option>: is empty. Set it to send WhatsApp messages.` (logged)
- `channels.email: Payload has no email adapter, so emails are only logged. Set email in the Payload config.` (warning at startup)
- `jobs: autoRun is not set. Notifications wait until something runs the "<queue>" queue.` (info at startup)
- `jobs: autoRun does not run the "<queue>" queue. Notifications wait until something does.` (info at startup)
- `channels.email: ignored <keys> in a message. Valid keys: from, html, replyTo, subject, text.` (warning)
- `preferences: could not delete replaced rows: <reason>. The next save tries again.` (warning)

Preferences API, 400 with `{ errors: [{ message }] }`:
- `Unknown notification "<key>".` (also for one that is off for this user)
- `"<key>" has no <channel> option.`
- `"<key>" by <channel> is always on.`
- `"<key>.<channel>" must be true or false.`
- `"<key>" must be an object like { email: true }.`
- `Send a JSON object like { "orderPaid": { "whatsapp": true } }.`

Notifications settings page, on save:
- `Unknown notification "<key>". Known: <list>.`
- `"<key>": received <value>. Use "off", "choice", "always".`
- `"<key>": "always" needs a channel that is on by default.`

## 5. Payload floor
`>=3.49.0 <4`. Job tasks, `payload.jobs.queue` with `req`, custom views and header `actions` all exist at 3.49.0 (payload-researcher, 2026-12-15).

## 6. Schema
One collection, one global, and the `payload-jobs` collection if the host has no jobs yet. `HAS_DATABASE` on.

## 7. Admin UI
- **Notifications** (`adminRoute`): the user's own choices. One row per notification, one switch per channel, one Save button. Locked switches say "Always on". A channel without an address is disabled and says why.
- **Notifications** (global): for admins. One row per notification with Off, User's choice, Always on. Saving one row also saves the others as shown, so a stored "Always on" that the code no longer allows does not block the save.

Both pages hide Payload's content language menu, because nothing on them is translated.

`HAS_ADMIN_UI` on.

## 8. Outside services
Meta WhatsApp Cloud API, `https://graph.facebook.com/<apiVersion>/<phoneNumberId>/messages`. Templates are created and approved in Meta, not by the plugin.

## 9. Out of scope
- In-app inbox, SMS, push, Slack. `defineChannel` covers them.
- Twilio.
- Schedules, digests and quiet hours. A scheduled job can call `notify()`.
- Triggers on globals. Call `notify()` from a global hook.
- Policy per role.
- Editing message wording in the admin.
- A delivery log or read receipts.
- Unsubscribe links in emails.
- Collecting or verifying phone numbers.
