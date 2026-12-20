import { expect, test } from '@playwright/test'

/** The Riff logo is what the browser, the board button and the library show. */

const BLUE = '#2F6BFF'

test('the browser tab, home screen and manifest use the Riff icon', async ({ page, request }) => {
  await page.goto('/')
  await page.waitForSelector('body[data-ready=true]')
  const icons = await page.locator('link[rel=icon], link[rel=apple-touch-icon], link[rel=manifest]').evaluateAll((ls) => ls.map((l) => (l as HTMLLinkElement).href))
  expect(icons).toHaveLength(4)
  for (const href of icons) {
    const res = await request.get(href)
    expect(res.status(), href).toBe(200)
  }
  const favicon = await (await request.get('/favicon.svg')).text()
  expect(favicon).toContain(BLUE)
  const manifest = await (await request.get('/site.webmanifest')).json()
  expect(manifest.name).toBe('Riff')
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status(), icon.src).toBe(200)
})

test('the board button and the library header show the Riff logo', async ({ page }) => {
  await page.goto('/')
  await page.waitForSelector('body[data-ready=true]')
  const chip = page.getByTestId('board-chip')
  await expect(chip.locator(`svg rect[fill="${BLUE}"]`)).toHaveCount(1)
  await page.getByTestId('board-library').click()
  const logo = page.locator('.riff-lib-logo')
  await expect(logo).toBeVisible()
  await expect(logo).toHaveAttribute('aria-label', 'Riff')
  await expect(logo.locator(`svg rect[fill="${BLUE}"]`)).toHaveCount(1)
  // Layout size, not the on-screen box, which is still scaling while the library opens.
  expect(await logo.evaluate((e) => (e as HTMLElement).offsetWidth)).toBe(34)
})
