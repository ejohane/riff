import type { ChainedCommands, Editor, Range } from '@tiptap/core'

const svg = (d: string) =>
  `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`

export const DOC_ICONS = {
  text: svg('<path d="M3 3.5h10M8 3.5v9.5"/>'),
  h1: `<b class="riff-h">H1</b>`,
  h2: `<b class="riff-h">H2</b>`,
  h3: `<b class="riff-h">H3</b>`,
  bullet: svg('<circle cx="3" cy="4" r=".9" fill="currentColor"/><circle cx="3" cy="8" r=".9" fill="currentColor"/><circle cx="3" cy="12" r=".9" fill="currentColor"/><path d="M6.5 4H14M6.5 8H14M6.5 12H14"/>'),
  numbered: svg('<path d="M2.5 2.8 3.6 2.2v3.6M2.3 9.2c.3-.6 1.9-.8 1.9.3 0 .8-1.9 1.6-1.9 2.4h2M6.5 4H14M6.5 8H14M6.5 12H14"/>'),
  checklist: svg('<rect x="2" y="2.5" width="4" height="4" rx="1"/><path d="m2.8 11 1 1 1.6-2"/><rect x="2" y="9.5" width="4" height="4" rx="1"/><path d="M8.5 4.5H14M8.5 11.5H14"/>'),
  quote: svg('<path d="M3 3v10M6.5 5H13M6.5 8H13M6.5 11H11"/>'),
  code: svg('<path d="m5.5 4.5-3 3.5 3 3.5M10.5 4.5l3 3.5-3 3.5"/>'),
  table: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M2 10h12M6.5 6.5v7"/>'),
  divider: svg('<path d="M2 8h12"/><path d="M4 4.5h8M4 11.5h8" opacity=".35"/>'),
  bold: `<b class="riff-h">B</b>`,
  italic: `<i class="riff-h" style="font-family:Georgia,serif">I</i>`,
  strike: `<s class="riff-h">S</s>`,
  inlineCode: svg('<path d="m6 5-3 3 3 3M10 5l3 3-3 3"/>'),
  link: svg('<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.7.7M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.7-.7"/>'),
  open: svg('<path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>'),
  unlink: svg('<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7M2 2l12 12"/>'),
  rowAdd: svg('<rect x="2" y="2.5" width="12" height="6" rx="1.2"/><path d="M8 10.5v4M6 12.5h4"/>'),
  colAdd: svg('<rect x="2" y="2" width="6" height="12" rx="1.2"/><path d="M10.5 8h4M12.5 6v4"/>'),
  rowDel: svg('<rect x="2" y="2.5" width="12" height="6" rx="1.2"/><path d="M6 12.5h4"/>'),
  colDel: svg('<rect x="2" y="2" width="6" height="12" rx="1.2"/><path d="M10.5 8h4"/>'),
  headerRow: svg('<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6.5h12" /><path d="M2.5 3h11v3.5h-11z" fill="currentColor" opacity=".35" stroke="none"/>'),
  trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9"/>'),
}

export interface DocBlock {
  id: string
  label: string
  /** The markdown you could type instead, shown on the right of the menu. */
  hint: string
  icon: string
  keywords: string
  run: (c: ChainedCommands) => ChainedCommands
  active?: (e: Editor) => boolean
}

/** Every kind of block a document can hold, for the / menu and the format bar. */
export const DOC_BLOCKS: DocBlock[] = [
  { id: 'text', label: 'Text', hint: '', icon: DOC_ICONS.text, keywords: 'paragraph plain body', run: (c) => c.setParagraph(), active: (e) => e.isActive('paragraph') && !e.isActive('listItem') && !e.isActive('taskItem') && !e.isActive('blockquote') && !e.isActive('table') },
  { id: 'h1', label: 'Heading 1', hint: '#', icon: DOC_ICONS.h1, keywords: 'title big h1', run: (c) => c.setHeading({ level: 1 }), active: (e) => e.isActive('heading', { level: 1 }) },
  { id: 'h2', label: 'Heading 2', hint: '##', icon: DOC_ICONS.h2, keywords: 'subtitle section h2', run: (c) => c.setHeading({ level: 2 }), active: (e) => e.isActive('heading', { level: 2 }) },
  { id: 'h3', label: 'Heading 3', hint: '###', icon: DOC_ICONS.h3, keywords: 'subheading small h3', run: (c) => c.setHeading({ level: 3 }), active: (e) => e.isActive('heading', { level: 3 }) },
  { id: 'bullet', label: 'Bulleted list', hint: '-', icon: DOC_ICONS.bullet, keywords: 'unordered list bullets ul', run: (c) => c.toggleBulletList(), active: (e) => e.isActive('bulletList') },
  { id: 'numbered', label: 'Numbered list', hint: '1.', icon: DOC_ICONS.numbered, keywords: 'ordered list numbers ol', run: (c) => c.toggleOrderedList(), active: (e) => e.isActive('orderedList') },
  { id: 'checklist', label: 'Checklist', hint: '[ ]', icon: DOC_ICONS.checklist, keywords: 'todo task checkbox check list', run: (c) => c.toggleTaskList(), active: (e) => e.isActive('taskList') },
  { id: 'quote', label: 'Quote', hint: '>', icon: DOC_ICONS.quote, keywords: 'blockquote callout', run: (c) => c.toggleBlockquote(), active: (e) => e.isActive('blockquote') },
  { id: 'code', label: 'Code block', hint: '```', icon: DOC_ICONS.code, keywords: 'code snippet pre fence', run: (c) => c.toggleCodeBlock(), active: (e) => e.isActive('codeBlock') },
  { id: 'table', label: 'Table', hint: '', icon: DOC_ICONS.table, keywords: 'grid rows columns spreadsheet', run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }), active: (e) => e.isActive('table') },
  { id: 'thing', label: 'Link to a note', hint: '[[', icon: DOC_ICONS.link, keywords: 'link reference mention page document board', run: (c) => c.insertContent('[[') },
  { id: 'divider', label: 'Divider', hint: '---', icon: DOC_ICONS.divider, keywords: 'horizontal rule line separator hr', run: (c) => c.setHorizontalRule() },
]

/** Blocks matching what was typed after the slash: label first, then keywords. */
export const filterBlocks = (query: string) => {
  const q = query.trim().toLowerCase()
  if (!q) return DOC_BLOCKS
  const starts = DOC_BLOCKS.filter((b) => b.label.toLowerCase().startsWith(q) || b.id.startsWith(q))
  const rest = DOC_BLOCKS.filter((b) => !starts.includes(b) && (b.label.toLowerCase().includes(q) || b.keywords.includes(q)))
  return [...starts, ...rest]
}

export const runBlock = (editor: Editor, range: Range | null, b: DocBlock) => {
  let c = editor.chain().focus()
  if (range) c = c.deleteRange(range)
  b.run(c).run()
}
