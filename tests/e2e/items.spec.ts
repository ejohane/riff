/**
 * Item types from extensions (~/.riff/extensions, riff.addItemType): Riff's
 * own sticky note is built on the same interface. Each test runs its own dev
 * server with its own ~/.riff.
 */
import { expect, test, type Page } from '@playwright/test'
import { renameSync } from 'node:fs'
import { join } from 'node:path'
import { notReloaded, open, startDev, status, type Dev } from './riffHome'

const COUNTER = (opts: { color?: string; label?: string; throwOnMount?: boolean } = {}) => `export default function (riff) {
  riff.addItemType({
    type: 'counter',
    label: '${opts.label ?? 'Counter'}',
    size: { w: 200, h: 140 },
    data: { n: 0 },
    editable: true,
    title: (item) => 'Count: ' + item.data.n,
    color: () => '${opts.color ?? '#cfe4ff'}',
    mount(el, item, ctx) {
      ${opts.throwOnMount ? "throw new Error('cannot draw a counter')" : ''}
      el.style.cssText = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;border-radius:12px;font:600 30px system-ui;background:${opts.color ?? '#cfe4ff'}'
      el.innerHTML = '<b class="n"></b><button class="plus" style="font:inherit;font-size:15px">+1</button>'
      const b = el.querySelector('b')
      el.querySelector('button').onclick = () => ctx.setData({ n: ctx.get().data.n + 1 })
      const draw = (it) => (b.textContent = String(it.data.n))
      draw(item)
      return { update: draw }
    },
  })
}
`

let dev: Dev
test.beforeEach(async () => {
  dev = await startDev()
})
test.afterEach(async () => {
  await dev.stop()
})

const items = (page: Page) => page.evaluate(() => (window as any).__riff.app.board.all().filter((i: any) => i.type === 'custom'))
const viewClass = (page: Page, id: string) => page.locator(`[data-id="${id}"]`).getAttribute('class')

test('an extension adds an item type: add one, use it, undo, find it, and an agent can make one', async ({ page }) => {
  await open(page, dev)
  await page.evaluate(() => (window as any).__riff.app.board.delete((window as any).__riff.app.board.ids()))
  dev.write('extensions/counter.js', COUNTER())
  await expect.poll(() => status(page)).toEqual({ 'counter.js': 'on' })

  // "Add counter" is a command: in search.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('finder-input').fill('add counter')
  await page.getByTestId('finder-command').filter({ hasText: 'Add counter' }).click()
  await expect.poll(async () => (await items(page)).length).toBe(1)
  const [c] = await items(page)
  expect(c).toMatchObject({ type: 'custom', custom: 'counter', data: { n: 0 } })
  const el = page.locator(`[data-id="${c.id}"]`)
  await expect(el.locator('.n')).toHaveText('0')

  // Double-click to use it, like a note or a document.
  await el.dblclick({ force: true })
  await expect(el).toHaveClass(/editing/)
  await el.locator('.plus').click()
  await el.locator('.plus').click()
  await el.locator('.plus').click()
  await expect(el.locator('.n')).toHaveText('3')
  expect((await items(page))[0].data).toEqual({ n: 3 })

  // Saving the extension while you're using one of its items keeps you in it.
  dev.write('extensions/counter.js', COUNTER({ color: '#ffe0b2' }))
  await expect.poll(() => el.evaluate((e) => (e.firstElementChild as HTMLElement | null)?.style.background ?? e.getAttribute('style'))).toContain('255, 224, 178')
  await expect(el).toHaveClass(/editing/)
  await el.locator('.plus').click()
  await expect(el.locator('.n')).toHaveText('4')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(el.locator('.n')).toHaveText('3')

  // Undo goes back a click at a time, like any change.
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(el.locator('.n')).toHaveText('2')

  // Search finds it by its title.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('finder-input').fill('Count: 2')
  await expect(page.getByTestId('finder-row').filter({ hasText: 'Count: 2' })).toBeVisible()
  await page.keyboard.press('Escape')

  // An agent makes one with apply_ops, and reads it back.
  const r = await dev.tool('apply_ops', { board: 'mold', ops: [{ op: 'create', ref: 'k', type: 'custom', custom: 'counter', x: 400, y: 0, data: { n: 41 } }] })
  await expect(page.locator(`[data-id="${r.created.k}"] .n`)).toHaveText('41')
  await dev.tool('apply_ops', { board: 'mold', ops: [{ op: 'update', id: r.created.k, data: { n: 42 } }] })
  await expect(page.locator(`[data-id="${r.created.k}"] .n`)).toHaveText('42')
  const read = await dev.tool('read_board', { board: 'mold' })
  expect(read.items.find((i: any) => i.id === r.created.k)).toMatchObject({ type: 'custom', custom: 'counter', data: { n: 42 } })
  // A type agents don't know is refused with a hint.
  await expect(dev.tool('apply_ops', { board: 'mold', ops: [{ op: 'create', type: 'counter', x: 0, y: 0 }] })).rejects.toThrow(/use type "custom" with custom/)

  // The export draws it (as a placeholder box with its title: it gave no svg).
  const svg = await page.evaluate(async (m) => (await import(m)).exportSvg((window as any).__riff.app.board).svg, '/src/export/svg.ts')
  expect(svg).toContain('Count: 2')
  expect(await notReloaded(page)).toBe(true)
})

test('without its extension an item keeps its data, and comes back when the extension does', async ({ page }) => {
  await open(page, dev)
  dev.write('extensions/counter.js', COUNTER())
  await expect.poll(() => status(page)).toEqual({ 'counter.js': 'on' })
  const id = await page.evaluate(() => (window as any).__riff.app.addCustom('counter', { n: 7 }))
  await expect(page.locator(`[data-id="${id}"] .n`)).toHaveText('7')

  renameSync(join(dev.home, 'extensions/counter.js'), join(dev.home, 'counter.js.off'))
  await expect.poll(() => viewClass(page, id)).toMatch(/riff-placeholder/)
  await expect(page.locator(`[data-id="${id}"]`)).toContainText('Needs the extension that adds “counter” items')
  expect((await items(page)).find((i: any) => i.id === id).data).toEqual({ n: 7 })

  // It opens fine like that, too.
  await page.reload()
  await page.waitForFunction(() => document.body.dataset.ready === 'true')
  await expect(page.locator(`[data-id="${id}"]`)).toHaveClass(/riff-placeholder/)

  // A different look, same data.
  renameSync(join(dev.home, 'counter.js.off'), join(dev.home, 'extensions/counter.js'))
  dev.write('extensions/counter.js', COUNTER({ color: '#ffd6e0' }))
  await expect(page.locator(`[data-id="${id}"] .n`)).toHaveText('7')
  await expect(page.locator(`[data-id="${id}"] .riff-ext-body`)).toHaveCSS('background-color', 'rgb(255, 214, 224)')
})

test('an item type that fails to draw switches its extension off; its items stay as placeholders', async ({ page }) => {
  await open(page, dev)
  dev.write('extensions/counter.js', COUNTER())
  await expect.poll(() => status(page)).toEqual({ 'counter.js': 'on' })
  const id = await page.evaluate(() => (window as any).__riff.app.addCustom('counter', { n: 3 }))
  await expect(page.locator(`[data-id="${id}"] .n`)).toHaveText('3')

  dev.write('extensions/counter.js', COUNTER({ throwOnMount: true }))
  await expect(page.getByTestId('notice-error')).toContainText('counter.js failed and is switched off: an item failed to draw: cannot draw a counter')
  await expect.poll(() => status(page)).toEqual({ 'counter.js': 'failed' })
  await expect.poll(() => viewClass(page, id)).toMatch(/riff-placeholder/)
  expect((await items(page)).find((i: any) => i.id === id).data).toEqual({ n: 3 })
})

test('the sticky note is built on the item-type interface', async ({ page }) => {
  await open(page, dev)
  const note = await page.evaluate(async ([a, b]) => {
    const types = await import(a)
    const views = await import(b)
    const spec = types.itemTypeNamed('note')
    return { label: spec.label, editable: spec.editable, diveable: spec.diveable, hasView: !!views.viewFactory('note') }
  }, ['/src/core/itemTypes.ts', '/src/render/itemViews.ts'])
  expect(note).toEqual({ label: 'Sticky note', editable: true, diveable: true, hasView: true })
  // And it still behaves like a note: N, click, type.
  await page.keyboard.press('n')
  await page.locator('.riff-viewport').click({ position: { x: 700, y: 420 } })
  await page.keyboard.type('Built like any extension')
  await page.keyboard.press('Escape')
  const text = await page.evaluate(() => (window as any).__riff.app.board.all().filter((i: any) => i.type === 'note').map((n: any) => n.text))
  expect(text).toContain('Built like any extension')
  // An extension can't take its name.
  dev.write('extensions/fake-note.js', `export default (riff) => riff.addItemType({ type: 'note', label: 'Mine', mount() {} })`)
  await expect(page.getByTestId('notice-error')).toContainText(`"note" is one of Riff's own item types`)
})
