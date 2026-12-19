/**
 * Link previews. The Riff server fetches a page for the browser (pages can't
 * read other sites themselves) and this turns its HTML and headers into what
 * a link card shows. Pure functions: no DOM, so it runs in Node and in tests.
 */

export interface Unfurl {
  url: string
  title: string
  description?: string
  site?: string
  image?: string
  icon?: string
  /** False when the site's headers forbid showing it inside another page. */
  embeddable: boolean
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#x2F': '/', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }

export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m
  })

const attrs = (tag: string): Record<string, string> => {
  const out: Record<string, string> = {}
  const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g
  let m: RegExpExecArray | null
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '')
  return out
}

const clean = (s: string | undefined, max: number) => {
  if (!s) return undefined
  const t = s.replace(/\s+/g, ' ').trim()
  if (!t) return undefined
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

const absolute = (href: string | undefined, base: string) => {
  if (!href) return undefined
  try {
    const u = new URL(href, base)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined
  } catch {
    return undefined
  }
}

/** Can this response be shown in an iframe on another site? */
export const allowsFraming = (headers: { get(name: string): string | null }) => {
  const xfo = headers.get('x-frame-options')?.toLowerCase()
  if (xfo && (xfo.includes('deny') || xfo.includes('sameorigin'))) return false
  const csp = headers.get('content-security-policy')?.toLowerCase() ?? ''
  const fa = /frame-ancestors\s+([^;]*)/.exec(csp)
  if (fa) {
    const sources = fa[1].trim().split(/\s+/)
    if (!sources.includes('*') && !sources.some((s) => s === 'https:' || s === 'http:')) return false
  }
  return true
}

/** Read a page's title, summary, picture and icon from its <head>. */
export const parseUnfurl = (html: string, url: string, embeddable = true): Unfurl => {
  const head = html.slice(0, 300_000)
  const meta: Record<string, string> = {}
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0])
    const key = (a.property || a.name || a.itemprop || '').toLowerCase()
    if (key && a.content !== undefined && !(key in meta)) meta[key] = a.content
  }
  let icon: string | undefined
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0])
    const rel = (a.rel || '').toLowerCase().split(/\s+/)
    if (rel.includes('icon') || rel.includes('apple-touch-icon')) {
      icon = absolute(a.href, url)
      if (rel.includes('icon')) break
    }
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1]
  let host = url
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  } catch {
    /* keep the raw string */
  }
  return {
    url,
    title: clean(meta['og:title'] || meta['twitter:title'] || (titleTag && decodeEntities(titleTag)), 200) || host,
    description: clean(meta['og:description'] || meta['twitter:description'] || meta['description'], 300),
    site: clean(meta['og:site_name'], 80) || host,
    image: absolute(meta['og:image:secure_url'] || meta['og:image'] || meta['twitter:image'] || meta['twitter:image:src'], url),
    icon: icon ?? absolute('/favicon.ico', url),
    embeddable,
  }
}

/** A card for a page we couldn't read: its address is all we know. */
export const bareUnfurl = (url: string): Unfurl => {
  let host = url
  try {
    host = new URL(url).hostname.replace(/^www\./, '')
  } catch {
    /* keep the raw string */
  }
  return { url, title: host, site: host, embeddable: true }
}
