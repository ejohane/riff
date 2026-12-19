import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { docMarkdown, docPlainText, looksLikeMarkdown, markdownToJSON, setDocMarkdown, appendDocMarkdown } from '../src/agent/docText'

const frag = () => new Y.Doc().getXmlFragment('d')

const SPEC = `# Launch plan

Ship the **beta** to _ten_ teams, see [the brief](https://example.com/brief) and \`riff.json\`.

## Checklist

- [x] Write the spec
- [ ] Book the room
  - [ ] Ask facilities

## Steps

1. Draft
2. Review
   - with design
   - with eng

> Keep it small.

\`\`\`ts
const x = 1
if (x) console.log('hi')
\`\`\`

| Owner | Task | Done |
| --- | --- | --- |
| Erik | Spec | yes |
| Ana | ~~Logo~~ | no |

---

The end.`

describe('document markdown', () => {
  it('parses every block kind into the editor schema', () => {
    const doc = markdownToJSON(SPEC)
    const types = doc.content!.map((n) => n.type)
    expect(types).toEqual([
      'heading', 'paragraph', 'heading', 'taskList', 'heading', 'orderedList', 'blockquote', 'codeBlock', 'table', 'horizontalRule', 'paragraph',
    ])
    const tasks = doc.content![3]
    expect(tasks.content!.map((t) => t.attrs!.checked)).toEqual([true, false])
    // Nested task list inside the second task.
    expect(tasks.content![1].content![1].type).toBe('taskList')
    expect(doc.content![7].attrs!.language).toBe('ts')
    const table = doc.content![8]
    expect(table.content!.length).toBe(3)
    expect(table.content![0].content![0].type).toBe('tableHeader')
    expect(table.content![1].content![0].type).toBe('tableCell')
    const p = doc.content![1].content!
    expect(p.find((n) => n.text === 'beta')!.marks).toEqual([{ type: 'bold' }])
    expect(p.find((n) => n.text === 'ten')!.marks).toEqual([{ type: 'italic' }])
    expect(p.find((n) => n.text === 'the brief')!.marks).toEqual([{ type: 'link', attrs: { href: 'https://example.com/brief' } }])
    expect(p.find((n) => n.text === 'riff.json')!.marks).toEqual([{ type: 'code' }])
  })

  it('round-trips markdown through the shared document unchanged', () => {
    const f = frag()
    setDocMarkdown(f, SPEC)
    expect(docMarkdown(f)).toBe(SPEC)
    // And again: stable.
    const g = frag()
    setDocMarkdown(g, docMarkdown(f))
    expect(docMarkdown(g)).toBe(SPEC)
  })

  it('stores marks and attributes the way the editor binding does', () => {
    const f = frag()
    setDocMarkdown(f, '- [x] done **now**\n\n```py\nprint(1)\n```')
    const task = (f.get(0) as Y.XmlElement).get(0) as Y.XmlElement
    expect(task.nodeName).toBe('taskItem')
    expect(task.getAttribute('checked')).toBe(true)
    const text = (task.get(0) as Y.XmlElement).get(0) as Y.XmlText
    expect(text.toDelta()).toEqual([{ insert: 'done ' }, { insert: 'now', attributes: { bold: {} } }])
    expect((f.get(1) as Y.XmlElement).getAttribute('language')).toBe('py')
  })

  it('appends over an empty first paragraph', () => {
    const f = frag()
    f.insert(0, [new Y.XmlElement('paragraph')])
    appendDocMarkdown(f, '## Notes')
    expect(docMarkdown(f)).toBe('## Notes')
  })

  it('gives plain text for image export', () => {
    const f = frag()
    setDocMarkdown(f, '# T\n\n- [x] a\n- [ ] b\n\n| x | y |\n| --- | --- |\n| 1 | 2 |')
    expect(docPlainText(f)).toBe('T\n☑ a\n☐ b\nx    y\n1    2')
  })

  it('only treats block markdown as markdown when pasting', () => {
    expect(looksLikeMarkdown('# Title\nbody')).toBe(true)
    expect(looksLikeMarkdown('- [ ] one\n- [ ] two')).toBe(true)
    expect(looksLikeMarkdown('| a | b |\n| - | - |')).toBe(true)
    expect(looksLikeMarkdown('just a sentence with * star')).toBe(false)
    expect(looksLikeMarkdown('# one line only')).toBe(false)
  })
})
