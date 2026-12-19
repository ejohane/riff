/**
 * Agent replies as DOM: paragraphs, - and 1. lists, **bold**, _italic_ and
 * `code`. Built from text nodes only, so nothing an agent writes can become
 * markup on the page.
 */
const inline = (text: string, into: HTMLElement) => {
  const re = /(\*\*[^*]+\*\*|`[^`]+`|(?<![\w*])[_*][^_*\n]+[_*](?![\w*]))/g
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > last) into.append(text.slice(last, m.index))
    const tok = m[0]
    const el = document.createElement(tok.startsWith('**') ? 'strong' : tok.startsWith('`') ? 'code' : 'em')
    el.textContent = tok.startsWith('**') ? tok.slice(2, -2) : tok.slice(1, -1)
    into.append(el)
    last = m.index! + tok.length
  }
  if (last < text.length) into.append(text.slice(last))
}

export const formatReply = (text: string): DocumentFragment => {
  const out = document.createDocumentFragment()
  let list: HTMLElement | null = null
  let para: string[] = []
  const flush = () => {
    if (!para.length) return
    const p = document.createElement('p')
    inline(para.join(' '), p)
    out.append(p)
    para = []
  }
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim()
    const bullet = /^[-*•]\s+(.*)$/.exec(line)
    const num = /^\d+[.)]\s+(.*)$/.exec(line)
    if (bullet || num) {
      flush()
      const tag = bullet ? 'UL' : 'OL'
      if (!list || list.tagName !== tag) out.append((list = document.createElement(tag.toLowerCase())))
      const li = document.createElement('li')
      inline((bullet ?? num)![1], li)
      list.append(li)
      continue
    }
    list = null
    if (!line) flush()
    else para.push(line.replace(/^#+\s*/, ''))
  }
  flush()
  return out
}
