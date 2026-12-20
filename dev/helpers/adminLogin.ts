import type { Page } from '@playwright/test'

export const logInToAdmin = async (
  page: Page,
  credentials: { email: string; password: string },
): Promise<void> => {
  await page.goto('/admin/login')
  await page.locator('#field-email').fill(credentials.email)
  await page.locator('#field-password').fill(credentials.password)
  await page.getByRole('button', { name: 'Login' }).click()
  await page.waitForURL((url) => !url.pathname.endsWith('/login'))
}
