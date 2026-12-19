import { expect, type Page } from '@playwright/test'
import { PNG } from 'pngjs'

export const freshBoard = async (page: Page, extra = '') => {
  const name = 'test-' + Math.random().toString(36).slice(2)
  await page.goto(`/?board=${name}${extra}`)
  await page.waitForSelector('body[data-ready=true]')
  return name
}

/** Empty the welcome board so a test starts from nothing. */
export const clearBoard = async (page: Page) => {
  await page.evaluate(() => {
    const app = (window as any).__riff.app
    app.board.delete(app.board.ids())
    app.board.undo.clear()
    app.camera.set({ x: 0, y: 0, z: 1 })
  })
  await nextFrames(page)
}

export const nextFrames = (page: Page, n = 2) =>
  page.evaluate((n) => new Promise<void>((r) => {
    let i = 0
    const f = () => (++i >= n ? r() : requestAnimationFrame(f))
    requestAnimationFrame(f)
  }), n)

export const items = (page: Page) => page.evaluate(() => (window as any).__riff.app.board.all())
export const camera = (page: Page) => page.evaluate(() => ({ ...(window as any).__riff.app.camera.state.peek() }))

export const addItem = (page: Page, item: Record<string, unknown>) =>
  page.evaluate((item) => (window as any).__riff.app.board.create(item), item)

/** Real mouse drag through a list of screen points. */
export const drag = async (page: Page, pts: { x: number; y: number }[], steps = 4) => {
  await page.mouse.move(pts[0].x, pts[0].y)
  await page.mouse.down()
  for (let i = 1; i < pts.length; i++) await page.mouse.move(pts[i].x, pts[i].y, { steps })
  await page.mouse.up()
}

export const pixel = async (page: Page, x: number, y: number) => {
  const buf = await page.screenshot({ clip: { x, y, width: 1, height: 1 } })
  const png = PNG.sync.read(buf)
  return [png.data[0], png.data[1], png.data[2]] as const
}

export const isColor = (px: readonly number[], hex: string, tol = 40) => {
  const n = parseInt(hex.slice(1), 16)
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  return c.every((v, i) => Math.abs(v - px[i]) <= tol)
}

export const embedUrl = (page: Page, file = 'bench-embed.html') => new URL(file, page.url()).href

export const expectFrameAdvancing = async (page: Page, urlPart: string) => {
  const frame = page.frames().find((f) => f.url().includes(urlPart))
  expect(frame, `iframe ${urlPart} should exist`).toBeTruthy()
  const a = await frame!.evaluate(() => (window as any).__frames ?? 0)
  await page.waitForTimeout(300)
  const b = await frame!.evaluate(() => (window as any).__frames ?? 0)
  expect(b).toBeGreaterThan(a)
}
