/** Turn a pasted link into something that can live in an iframe. */
export interface EmbedInfo {
  src: string
  title: string
  thumbnail?: string
  kind: 'youtube' | 'figma' | 'vimeo' | 'loom' | 'google' | 'codepen' | 'spotify' | 'local' | 'web'
  w: number
  h: number
}

const youtubeId = (u: URL): string | null => {
  if (u.hostname === 'youtu.be') return u.pathname.slice(1) || null
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname)) {
    if (u.pathname === '/watch') return u.searchParams.get('v')
    const m = u.pathname.match(/^\/(embed|shorts|live)\/([^/?#]+)/)
    if (m) return m[2]
  }
  return null
}

export const resolveEmbed = (raw: string): EmbedInfo | null => {
  let u: URL
  try {
    u = new URL(raw.trim(), typeof location === 'undefined' ? undefined : location.href)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const yt = youtubeId(u)
  if (yt) {
    return {
      kind: 'youtube',
      src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(yt)}?rel=0`,
      title: 'YouTube',
      thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(yt)}/hqdefault.jpg`,
      w: 640,
      h: 360,
    }
  }
  if (/(^|\.)figma\.com$/.test(u.hostname) && /^\/(file|design|proto|board)\//.test(u.pathname)) {
    return {
      kind: 'figma',
      src: `https://www.figma.com/embed?embed_host=riff&url=${encodeURIComponent(u.href)}`,
      title: 'Figma',
      w: 800,
      h: 600,
    }
  }
  const vimeo = u.hostname.replace(/^www\./, '') === 'vimeo.com' && u.pathname.match(/^\/(\d+)/)
  if (vimeo) return { kind: 'vimeo', src: `https://player.vimeo.com/video/${vimeo[1]}`, title: 'Vimeo', w: 640, h: 360 }
  const loom = /(^|\.)loom\.com$/.test(u.hostname) && u.pathname.match(/^\/(share|embed)\/([\w-]+)/)
  if (loom) return { kind: 'loom', src: `https://www.loom.com/embed/${loom[2]}`, title: 'Loom', w: 640, h: 400 }
  const gdoc = u.hostname === 'docs.google.com' && u.pathname.match(/^\/(document|spreadsheets|presentation)\/d\/([\w-]+)/)
  if (gdoc) {
    const what = { document: 'Google Doc', spreadsheets: 'Google Sheet', presentation: 'Google Slides' }[gdoc[1]]!
    return { kind: 'google', src: `https://docs.google.com/${gdoc[1]}/d/${gdoc[2]}/preview`, title: what, w: 800, h: gdoc[1] === 'presentation' ? 480 : 900 }
  }
  const pen = u.hostname === 'codepen.io' && u.pathname.match(/^\/([\w-]+)\/(pen|full)\/([\w-]+)/)
  if (pen) return { kind: 'codepen', src: `https://codepen.io/${pen[1]}/embed/${pen[3]}?default-tab=result`, title: 'CodePen', w: 800, h: 500 }
  const spot = u.hostname === 'open.spotify.com' && u.pathname.match(/^\/(track|album|playlist|episode|show)\/(\w+)/)
  if (spot) return { kind: 'spotify', src: `https://open.spotify.com/embed/${spot[1]}/${spot[2]}`, title: 'Spotify', w: 480, h: spot[1] === 'track' ? 152 : 380 }
  if (isLocalHost(u.hostname)) return { kind: 'local', src: u.href, title: u.host, w: 960, h: 640 }
  return { kind: 'web', src: u.href, title: u.hostname || u.href, w: 800, h: 600 }
}

const isLocalHost = (h: string) => h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || h === '127.0.0.1' || h.endsWith('.local')

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i

/**
 * What a pasted or dropped link becomes:
 * - `embed`: a site known to work inside a board (YouTube, Figma, Google Docs,
 *   Loom, Vimeo, CodePen, Spotify) or an app running on this computer.
 * - `image`: a link straight to a picture.
 * - `card`: any other page, as a link card. Most sites refuse to be shown
 *   inside another page, so a live page is something you ask for.
 */
export const linkKind = (raw: string): 'embed' | 'image' | 'card' | null => {
  const info = resolveEmbed(raw)
  if (!info) return null
  if (info.kind !== 'web') return 'embed'
  try {
    if (IMAGE_EXT.test(new URL(raw.trim()).pathname)) return 'image'
  } catch {
    return null
  }
  return 'card'
}

/** Every web address in a piece of text, one per line or separated by spaces. Null if there's anything else in it. */
export const onlyUrls = (text: string): string[] | null => {
  const parts = text.trim().split(/\s+/).filter(Boolean)
  if (!parts.length || parts.length > 50 || !parts.every(looksLikeUrl)) return null
  return parts
}

export const looksLikeUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim())
