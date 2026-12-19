/**
 * Rich text copied from a web page, an email or a word processor arrives as
 * HTML. Documents speak a small markdown (see agent/docText.ts), so keep the
 * structure that survives the trip (headings, lists, paragraphs, line
 * breaks) and drop the styling.
 */

const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'BLOCKQUOTE', 'PRE', 'TABLE', 'TR', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'ADDRESS', 'NAV'])
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE', 'SVG', 'BUTTON', 'IFRAME', 'OBJECT'])

const squash = (s: string) => s.replace(/[ \t\r\n\u00a0]+/g, ' ')

export const htmlToMarkdown = (html: string): string => {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out: string[] = []
  let line = ''
  const flush = () => {
    const t = line.trim()
    if (t) out.push(t)
    line = ''
  }
  const gap = () => {
    flush()
    if (out.length && out[out.length - 1] !== '') out.push('')
  }

  const walk = (node: Node, list: { ordered: boolean; n: number } | null, pre: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      line += pre ? node.textContent ?? '' : squash(node.textContent ?? '')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    const tag = el.tagName
    if (SKIP.has(tag)) return
    const h = /^H([1-6])$/.exec(tag)
    if (h) {
      gap()
      line = '#'.repeat(Math.min(3, Number(h[1]))) + ' '
      for (const c of el.childNodes) walk(c, null, false)
      gap()
      return
    }
    if (tag === 'UL' || tag === 'OL') {
      gap()
      const l = { ordered: tag === 'OL', n: 0 }
      for (const c of el.children) walk(c, l, false)
      gap()
      return
    }
    if (tag === 'LI') {
      flush()
      const l = list ?? { ordered: false, n: 0 }
      l.n++
      line = l.ordered ? `${l.n}. ` : '- '
      for (const c of el.childNodes) {
        // Nested lists flatten into the same list.
        if (c.nodeType === Node.ELEMENT_NODE && ((c as Element).tagName === 'UL' || (c as Element).tagName === 'OL')) {
          flush()
          const inner = { ordered: (c as Element).tagName === 'OL', n: 0 }
          for (const cc of (c as Element).children) walk(cc, inner, false)
        } else walk(c, l, false)
      }
      flush()
      return
    }
    if (tag === 'BR') {
      flush()
      return
    }
    if (tag === 'IMG') return
    if (tag === 'TD' || tag === 'TH') {
      for (const c of el.childNodes) walk(c, list, pre)
      line += '  '
      return
    }
    if (BLOCK.has(tag)) {
      gap()
      if (tag === 'PRE') {
        for (const l of (el.textContent ?? '').replace(/\n$/, '').split('\n')) {
          line = l
          flush()
        }
      } else for (const c of el.childNodes) walk(c, list, pre)
      gap()
      return
    }
    for (const c of el.childNodes) walk(c, list, pre)
  }

  walk(doc.body, null, false)
  flush()
  while (out.length && out[out.length - 1] === '') out.pop()
  return out.join('\n')
}

/** The address of the one picture in this HTML, when a picture is all it holds. */
export const imageOnlyHtml = (html: string): string | null => {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const imgs = doc.body.querySelectorAll('img')
  if (imgs.length !== 1 || (doc.body.textContent ?? '').trim()) return null
  const src = imgs[0].getAttribute('src') ?? ''
  return /^https?:\/\//i.test(src) ? src : null
}
