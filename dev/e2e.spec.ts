import { expect, type Page, test } from '@playwright/test'

import { logInToAdmin } from './helpers/adminLogin.js'
import { devUser } from './helpers/credentials.js'
import { customerUser } from './seed.js'

const preferencesPath = '/admin/notifications'
const settingsPath = '/admin/globals/notification-settings'

const orderPaidByWhatsapp = (page: Page) =>
  page.getByRole('switch', { name: 'Order paid by WhatsApp' })

const policyRow = (page: Page, label: string) => page.locator('li', { hasText: label })

const choosePolicy = async (page: Page, label: string, policy: string): Promise<void> => {
  await policyRow(page, label).locator('.rs__control').click()
  await page.getByRole('option', { name: policy, exact: true }).click()
}

test('saves from both admin pages', async ({ page }) => {
  await logInToAdmin(page, customerUser)
  await page.goto(preferencesPath)
  await expect(orderPaidByWhatsapp(page)).toHaveAttribute('aria-checked', 'false')

  await orderPaidByWhatsapp(page).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Your choices were saved.')).toBeVisible()

  await page.reload()
  await expect(orderPaidByWhatsapp(page)).toHaveAttribute('aria-checked', 'true')

  await orderPaidByWhatsapp(page).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Your choices were saved.')).toBeVisible()
  await page.reload()
  await expect(orderPaidByWhatsapp(page)).toHaveAttribute('aria-checked', 'false')

  await page.context().clearCookies()
  await logInToAdmin(page, devUser)
  await page.goto(settingsPath)
  await choosePolicy(page, 'New post', 'Off')
  await page.getByRole('button', { name: 'Save' }).first().click()
  await expect(page.getByText('Updated successfully')).toBeVisible()

  await page.reload()
  await expect(policyRow(page, 'New post')).toContainText('Off')

  await choosePolicy(page, 'New post', 'User’s choice')
  await page.getByRole('button', { name: 'Save' }).first().click()
  await expect(page.getByText('Updated successfully')).toBeVisible()
  await page.reload()
  await expect(policyRow(page, 'New post')).toContainText('User’s choice')
})

test('hides the settings from users who are not admins', async ({ page }) => {
  await logInToAdmin(page, customerUser)
  await page.goto('/admin')
  await expect(page.getByRole('link', { name: 'My notifications' })).toBeVisible()
  await expect(page.locator('#nav-global-notification-settings')).toHaveCount(0)

  await page.goto(settingsPath)
  await expect(page.getByRole('heading', { name: 'Nothing found' })).toBeVisible()
  await expect(policyRow(page, 'New post')).toHaveCount(0)

  const settingsResponse = await page.request.get('/api/globals/notification-settings')
  expect(settingsResponse.status()).toBe(403)

  await page.context().clearCookies()
  await logInToAdmin(page, devUser)
  await page.goto('/admin')
  await expect(page.locator('#nav-group-Settings #nav-global-notification-settings')).toBeVisible()
  await page.getByRole('link', { name: 'My notifications' }).click()
  await expect(page.getByRole('heading', { name: 'My notifications' })).toBeVisible()
})

test('hides the content language menu on its own pages, where nothing is translated', async ({
  page,
}) => {
  const languageMenu = page.locator('.app-header__localizer')
  await logInToAdmin(page, devUser)
  await page.goto('/admin/collections/posts')
  await expect(languageMenu).toBeVisible()

  await page.goto(settingsPath)
  await expect(policyRow(page, 'New post')).toBeVisible()
  await expect(languageMenu).toBeHidden()

  await page.goto(preferencesPath)
  await expect(page.getByRole('heading', { name: 'My notifications' })).toBeVisible()
  await expect(languageMenu).toBeHidden()
})
