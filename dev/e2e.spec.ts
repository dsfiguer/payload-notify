import { expect, test } from '@playwright/test'

import { devUser } from './helpers/credentials.js'

test('dashboard shows the plugin components', async ({ page }) => {
  await page.goto('/admin')
  await page.fill('#field-email', devUser.email)
  await page.fill('#field-password', devUser.password)
  await page.click('.form-submit button')

  await expect(page).toHaveTitle(/Dashboard/)
  await expect(page.getByText('payload-notify server component')).toBeVisible()
  await expect(page.getByRole('button', { name: /payload-notify client component/ })).toBeVisible()
})
