import { parseItemLink } from '../agent/libraryTools'
import { viaParam } from '../sync/via'

/**
 * Agent replies as DOM: paragraphs, - and 1. lists, **bold**, _italic_ and
 * `code`. Built from text nodes only, so nothing an agent writes can become
 * markup on the page.
 */
/**
 * A link in an agent's answer. `riff://<board>/<item>` becomes a link to that
 * item: on this board it flies there, on another it opens that board at the
 * item (see App's click handler). Web links open in a new tab. Anything else
 * stays text.
 */
const link = (label: string, href: string): HTMLElement | Text => {
  const a = document.createElement('a')
  a.textContent = label
  const ref = parseItemLink(href)
  if (ref) {
    const via = viaParam()
    const live = new URLSearchParams(location.search).has('live') ? '&live=1' : ''
    a.href = `${location.pathname}?board=${encodeURIComponent(ref.board)}${live}${via}${ref.id ? `#item=${encodeURIComponent(ref.id)}` : ''}`
    a.className = 'riff-ref'
    a.dataset.board = ref.board
    if (ref.id) a.dataset.item = ref.id
    a.title = ref.id ? `Go to it on “${ref.board}”` : `Open “${ref.board}”`
    return a
  }
  if (/^https?:\/\//i.test(href)) {
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    return a
  }
  return document.createTextNode(label)
}

const inline = (text: string, into: HTMLElement) => {
  const re = /(\[[^\]\n]+\]\((?:riff:\/\/|https?:\/\/)[^)\n]+\)|\*\*[^*]+\*\*|`[^`]+`|(?<![\w*])[_*][^_*\n]+[_*](?![\w*]))/g
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > last) into.append(text.slice(last, m.index))
    const tok = m[0]
    if (tok.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\((.+)\)$/.exec(tok)!
      into.append(link(lm[1], lm[2].trim()))
      last = m.index! + tok.length
      continue
    }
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
