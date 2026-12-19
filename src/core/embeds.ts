/** Turn a pasted link into something that can live in an iframe. */
export interface EmbedInfo {
  src: string
  title: string
  thumbnail?: string
  kind: 'youtube' | 'figma' | 'web'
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
  return { kind: 'web', src: u.href, title: u.hostname || u.href, w: 800, h: 600 }
}

export const looksLikeUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim())
