import type { EmailAdapter } from 'payload'

export const testEmailAdapter: EmailAdapter<void> = ({ payload }) => ({
  name: 'test-email-adapter',
  defaultFromAddress: 'dev@payloadcms.com',
  defaultFromName: 'Payload Test',
  sendEmail: async (message) => {
    payload.logger.info({
      content: message,
      msg: `Test email to: ${JSON.stringify(message.to)}, Subject: '${message.subject}'`,
    })
    return Promise.resolve()
  },
})
