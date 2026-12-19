import { expect, test, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addItem, clearBoard, freshBoard, nextFrames } from './helpers'

/**
 * Documents worth writing in: headings, lists, checklists, quotes, code,
 * tables and links, by typing markdown, the / menu, the format bar, pasting,
 * or an agent writing markdown.
 */

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

/** A fresh, empty board with one document, being edited. */
const editDoc = async (page: Page) => {
  await freshBoard(page)
  await clearBoard(page)
  const id = await addItem(page, { type: 'doc', x: 200, y: 60, w: 640, h: 680 })
  await nextFrames(page)
  await page.evaluate((id) => {
    const s = (window as any).__riff.app.state
    s.select([id])
    s.editing.value = id
  }, id)
  await expect(page.locator('.riff-doc .ProseMirror')).toBeFocused()
  return id
}

/** What's stored in the board, as markdown: the same text an agent reads. */
const stored = (page: Page, id: string) =>
  page.evaluate((id) => {
    const app = (window as any).__riff.app
    return app.readDocMarkdown(id) as string
  }, id)


test.describe('documents worth writing in', () => {
  test('typing markdown makes headings, lists, checklists, quotes, code and dividers', async ({ page }) => {
    const id = await editDoc(page)
    const k = page.keyboard
    await k.type('# Launch plan')
    await k.press('Enter')
    await k.type('Ship the **beta** to `ten` teams.')
    await k.press('Enter')
    await k.type('## Checklist')
    await k.press('Enter')
    await k.type('[ ] Write the spec')
    await k.press('Enter')
    await k.type('Book the room')
    await k.press('Enter')
    await k.press('Enter')
    await k.type('1. Draft')
    await k.press('Enter')
    await k.type('Review')
    await k.press('Enter')
    await k.press('Tab') // nests under Review
    await k.type('with design')
    await k.press('Enter')
    await k.press('Enter')
    await k.press('Enter')
    await k.type('- Bullet')
    await k.press('Enter')
    await k.press('Enter')
    await k.type('> Keep it small.')
    await k.press('Enter')
    await k.press('Enter')
    await k.type('---')
    await k.type('```ts ')
    await k.type('const x = 1')

    const doc = page.locator('.riff-doc .ProseMirror')
    await expect(doc.locator('h1')).toHaveText('Launch plan')
    await expect(doc.locator('h2')).toHaveText('Checklist')
    await expect(doc.locator('strong')).toHaveText('beta')
    await expect(doc.locator('p code')).toHaveText('ten')
    await expect(doc.locator('ul[data-type="taskList"] > li')).toHaveCount(2)
    await expect(doc.locator('ul[data-type="taskList"] input[type="checkbox"]')).toHaveCount(2)
    await expect(doc.locator(':scope > ol > li')).toHaveCount(2)
    await expect(doc.locator(':scope > ol > li ol > li')).toHaveText('with design')
    await expect(doc.locator('blockquote')).toHaveText('Keep it small.')
    await expect(doc.locator('hr')).toHaveCount(1)
    await expect(doc.locator('pre code')).toHaveText('const x = 1')
    // Syntax colours: "const" is a keyword.
    await expect(doc.locator('pre .hljs-keyword')).toHaveText('const')
    // The format bar shows the code language.
    await expect(page.getByTestId('doc-code-lang')).toHaveValue('typescript')

    expect(await stored(page, id)).toBe(
      [
        '# Launch plan',
        '',
        'Ship the **beta** to `ten` teams.',
        '',
        '## Checklist',
        '',
        '- [ ] Write the spec',
        '- [ ] Book the room',
        '',
        '1. Draft',
        '2. Review',
        '   1. with design',
        '',
        '- Bullet',
        '',
        '> Keep it small.',
        '',
        '---',
        '',
        '```ts',
        'const x = 1',
        '```',
      ].join('\n'),
    )
  })

  test('the / menu inserts any block, filters as you type, and Escape only closes the menu', async ({ page }) => {
    const id = await editDoc(page)
    const k = page.keyboard
    const menu = page.getByTestId('doc-menu')
    await k.type('/')
    await expect(menu).toBeVisible()
    await expect(menu.locator('.riff-docmenu-item')).toHaveCount(11)
    await k.type('chec')
    await expect(menu.locator('.riff-docmenu-item')).toHaveCount(1)
    await expect(menu.locator('.riff-docmenu-item')).toHaveText(/Checklist/)
    // Escape closes the menu and keeps you writing in the document.
    await k.press('Escape')
    await expect(menu).toBeHidden()
    await expect(page.locator('.riff-doc.editing')).toHaveCount(1)
    for (let i = 0; i < 5; i++) await k.press('Backspace')

    await k.type('/tab')
    await expect(menu.locator('.riff-docmenu-item.active')).toHaveText(/Table/)
    await k.press('Enter')
    const table = page.locator('.riff-doc table')
    await expect(table).toHaveCount(1)
    await expect(table.locator('tr')).toHaveCount(3)
    await expect(table.locator('th')).toHaveCount(3)
    // Tab walks the cells.
    await k.type('Owner')
    await k.press('Tab')
    await k.type('Task')
    await k.press('Tab')
    await k.type('Done')
    await k.press('Tab')
    await k.type('Erik')
    await k.press('Tab')
    await k.type('Spec')
    await k.press('Tab')
    await k.type('yes')
    // The table tools appear in the format bar while the caret is in a table.
    await expect(page.getByTestId('doc-row-add')).toBeVisible()
    await page.getByTestId('doc-row-add').click()
    await expect(table.locator('tr')).toHaveCount(4)
    await page.getByTestId('doc-col-add').click()
    await expect(table.locator('tr').first().locator('th')).toHaveCount(4)
    await k.press('Tab') // into the new column, then remove it
    await page.getByTestId('doc-col-del').click()
    await expect(table.locator('tr').first().locator('th')).toHaveCount(3)
    // Still editing: the bar's buttons don't steal focus.
    await expect(page.locator('.riff-doc .ProseMirror')).toBeFocused()

    const md = await stored(page, id)
    expect(md).toContain('| Owner | Task | Done |')
    expect(md).toContain('| Erik | Spec | yes |')
  })

  test('the format bar shows the block you are in and changes it', async ({ page }) => {
    const id = await editDoc(page)
    await page.keyboard.type('Make me a heading')
    const picker = page.getByTestId('doc-block-picker')
    await expect(picker).toHaveText('Text')
    await picker.click()
    await page.getByTestId('doc-menu').locator('[data-block="h2"]').click()
    await expect(page.locator('.riff-doc h2')).toHaveText('Make me a heading')
    await expect(picker).toHaveText('Heading 2')
    // Bold from the bar, on a selection.
    await page.keyboard.press('Enter')
    await page.keyboard.type('loud words')
    await page.keyboard.press('Shift+Home')
    await page.getByTestId('doc-bold').click()
    await expect(page.getByTestId('doc-bold')).toHaveClass(/active/)
    await page.getByTestId('doc-checklist').click()
    await expect(page.locator('.riff-doc ul[data-type="taskList"] strong')).toHaveText('loud words')
    expect(await stored(page, id)).toBe('## Make me a heading\n\n- [ ] **loud words**')
  })

  test('links: Cmd+K on a word, a card to open or remove it, and Cmd-click opens it', async ({ page, context }) => {
    const id = await editDoc(page)
    const k = page.keyboard
    await k.type('Read the brief first.')
    // Caret inside "brief", no selection: Cmd+K takes the whole word.
    for (let i = 0; i < 9; i++) await k.press('ArrowLeft')
    await k.press(`${mod}+k`)
    const editor = page.getByTestId('link-editor')
    await expect(editor).toBeVisible()
    await expect(editor.locator('input')).toBeFocused()
    await k.type('example.com/brief')
    await k.press('Enter')
    await expect(editor).toBeHidden()
    const a = page.locator('.riff-doc .ProseMirror a')
    await expect(a).toHaveText('brief')
    await expect(a).toHaveAttribute('href', 'https://example.com/brief')
    expect(await stored(page, id)).toBe('Read the [brief](https://example.com/brief) first.')

    // With the caret in the link, a card shows where it goes.
    await k.press('ArrowLeft')
    const card = page.getByTestId('link-card')
    await expect(card).toBeVisible()
    await expect(card.locator('a')).toHaveText('example.com/brief')

    // Cmd-click opens it in a new tab.
    await context.route('https://example.com/**', (r) => r.fulfill({ body: '<title>brief</title>ok' }))
    const popup = context.waitForEvent('page')
    await a.click({ modifiers: [mod === 'Meta' ? 'Meta' : 'Control'] })
    expect((await popup).url()).toBe('https://example.com/brief')

    // Remove it from the card.
    await page.bringToFront()
    await a.click()
    await card.locator('[data-act="unlink"]').click()
    await expect(page.locator('.riff-doc .ProseMirror a')).toHaveCount(0)
    expect(await stored(page, id)).toBe('Read the brief first.')
  })

  test('pasting markdown turns it into formatted blocks', async ({ page }) => {
    const id = await editDoc(page)
    const md = '## Pasted spec\n\n- [x] Parse it\n- [ ] Render it\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```py\nprint("hi")\n```\n\nSee [docs](https://example.com).'
    await page.locator('.riff-doc .ProseMirror').evaluate((el, md) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', md)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, md)
    const doc = page.locator('.riff-doc .ProseMirror')
    await expect(doc.locator('h2')).toHaveText('Pasted spec')
    await expect(doc.locator('ul[data-type="taskList"] > li')).toHaveCount(2)
    await expect(doc.locator('ul[data-type="taskList"] > li[data-checked="true"]')).toHaveCount(1)
    await expect(doc.locator('table td')).toHaveCount(2)
    await expect(doc.locator('pre code')).toHaveText('print("hi")')
    await expect(doc.locator('a')).toHaveAttribute('href', 'https://example.com')
    expect(await stored(page, id)).toBe(md)
    // The paste didn't also land on the board as a note.
    expect(await page.evaluate(() => (window as any).__riff.app.board.size)).toBe(1)
  })

  test('tick a checkbox on the board without diving in or editing', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'doc', x: 200, y: 100, w: 440, h: 300 })
    await page.evaluate((id) => (window as any).__riff.app.setDocMarkdown(id, '## Today\n\n- [ ] Water plants\n- [ ] Call Ana'), id)
    await nextFrames(page, 3)
    const box = page.locator('.riff-doc ul[data-type="taskList"] > li').nth(1).locator('input')
    await expect(box).toBeVisible()
    const before = await page.evaluate((id) => (window as any).__riff.app.board.get(id), id)
    await box.click()
    await expect(box).toBeChecked()
    expect(await stored(page, id)).toBe('## Today\n\n- [ ] Water plants\n- [x] Call Ana')
    // Not edited, not moved, not dived into.
    await expect(page.locator('.riff-doc.editing')).toHaveCount(0)
    const after = await page.evaluate((id) => (window as any).__riff.app.board.get(id), id)
    expect({ x: after.x, y: after.y }).toEqual({ x: before.x, y: before.y })
    expect(await page.evaluate(() => (window as any).__riff.app.state.focus.peek())).toBeNull()
    // And unticks.
    await box.click()
    await expect(box).not.toBeChecked()
  })

  test('rich documents survive a reload', async ({ page }) => {
    const name = await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'doc', x: 200, y: 60, w: 600, h: 600 })
    const md = '# Saved\n\n- [x] done\n- [ ] todo\n\n| k | v |\n| --- | --- |\n| a | 1 |\n\n```js\nlet a = 1\n```\n\nA [link](https://example.com).'
    await page.evaluate(([id, md]) => (window as any).__riff.app.setDocMarkdown(id, md), [id, md])
    await nextFrames(page, 3)
    await page.waitForTimeout(400) // IndexedDB write
    await page.goto(`/?board=${name}`)
    await page.waitForSelector('body[data-ready=true]')
    const doc = page.locator(`[data-id="${id}"] .ProseMirror`)
    await expect(doc.locator('h1')).toHaveText('Saved')
    await expect(doc.locator('input[type="checkbox"]').first()).toBeChecked()
    await expect(doc.locator('table td')).toHaveCount(2)
    await expect(doc.locator('pre .hljs-keyword')).toHaveText('let')
    expect(await stored(page, id)).toBe(md)
  })
})

test('an agent writes a rich document, the person ticks a box, the agent reads it back', async ({ page }) => {
  const port = 7900 + Math.floor(Math.random() * 90)
  const dir = mkdtempSync(join(tmpdir(), 'riff-docs-'))
  const transport = new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs', join(dir, 'spec.riff'), '--port', String(port)], env: { ...(process.env as Record<string, string>), RIFF_HOME: dir }, stderr: 'pipe' })
  const client = new Client({ name: 'riff-test', version: '1.0.0' })
  await client.connect(transport)
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args })
    if (r.isError) throw new Error(r.content[0].text)
    return JSON.parse(r.content.find((c: any) => c.type === 'text').text)
  }
  try {
    const { url } = await call('open_board')
    await page.goto(url)
    await page.waitForSelector('body[data-ready=true]')
    const md = '# Spec from the agent\n\nWhat we **ship** and _when_.\n\n- [ ] Review the plan\n- [ ] Book a demo\n\n| Step | Owner |\n| --- | --- |\n| Build | Riff |\n| Test | Erik |\n\n```ts\nexport const ready = true\n```\n\nMore in [the brief](https://example.com/brief).'
    const r = await call('apply_ops', { ops: [{ op: 'create', ref: 'd', type: 'doc', x: 0, y: 0, w: 620, h: 640, markdown: md }] })
    const id = r.created.d
    const doc = page.locator(`[data-id="${id}"] .ProseMirror`)
    await expect(doc.locator('h1')).toHaveText('Spec from the agent')
    await expect(doc.locator('strong')).toHaveText('ship')
    await expect(doc.locator('em')).toHaveText('when')
    await expect(doc.locator('ul[data-type="taskList"] input')).toHaveCount(2)
    await expect(doc.locator('table tr')).toHaveCount(3)
    await expect(doc.locator('pre .hljs-keyword').first()).toHaveText('export')
    await expect(doc.locator('a')).toHaveAttribute('href', 'https://example.com/brief')

    // The person ticks the first box, right on the board.
    await doc.locator('ul[data-type="taskList"] input').first().click()
    await expect.poll(async () => (await call('read_board')).items.find((i: any) => i.id === id)?.markdown).toContain('- [x] Review the plan')
    const back = (await call('read_board')).items.find((i: any) => i.id === id).markdown
    expect(back).toBe(md.replace('- [ ] Review', '- [x] Review'))
  } finally {
    await client.close()
  }
})
