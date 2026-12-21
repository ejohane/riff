import * as Y from 'yjs'
import type { Board, Item } from './board'
import { sha256 } from './sha256'

/**
 * The bytes of pasted and dropped files. They live in the board's own Yjs
 * document, next to the items, so a .riff file carries its images and PDFs,
 * the live sync sends them to the server and to other tabs, and nothing
 * depends on a web address staying up.
 *
 * An asset is keyed by a hash of its bytes: pasting the same picture twice
 * stores it once. Assets are never deleted by an edit, so undoing the delete
 * of an image brings it back whole.
 */

/** The largest single file Riff takes onto a board. */
export const MAX_ASSET_BYTES = 50 * 1024 * 1024

export interface AssetInfo {
  mime: string
  name: string
  bytes: number
  /** Pixel size of images. */
  width?: number
  height?: number
}

export const assetMap = (board: Board) => board.doc.getMap<Y.Map<unknown>>('assets')

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')

export const assetId = async (data: Uint8Array) =>
  hex(globalThis.crypto?.subtle ? await crypto.subtle.digest('SHA-256', data as BufferSource) : (sha256(data).buffer as ArrayBuffer)).slice(0, 32)

/** Store bytes on the board, once. Returns the asset id. */
export const putAsset = async (board: Board, data: Uint8Array, info: Omit<AssetInfo, 'bytes'>): Promise<string> => {
  if (data.byteLength > MAX_ASSET_BYTES) throw new Error(`${info.name || 'That file'} is too big (${formatBytes(data.byteLength)}). The limit is ${formatBytes(MAX_ASSET_BYTES)}.`)
  const id = await assetId(data)
  const map = assetMap(board)
  if (map.has(id)) return id
  board.doc.transact(() => {
    const m = new Y.Map<unknown>()
    m.set('mime', info.mime)
    m.set('name', info.name)
    m.set('bytes', data.byteLength)
    if (info.width) m.set('width', info.width)
    if (info.height) m.set('height', info.height)
    m.set('data', data)
    map.set(id, m)
  }, 'asset')
  return id
}

export const hasAsset = (board: Board, id: string) => assetMap(board).has(id)

export const assetInfo = (board: Board, id: string): AssetInfo | undefined => {
  const m = assetMap(board).get(id)
  if (!m) return undefined
  return { mime: m.get('mime') as string, name: m.get('name') as string, bytes: m.get('bytes') as number, width: m.get('width') as number | undefined, height: m.get('height') as number | undefined }
}

export const assetData = (board: Board, id: string): Uint8Array | undefined => assetMap(board).get(id)?.get('data') as Uint8Array | undefined

/** Asset ids used by these items. */
export const assetsOf = (items: Iterable<Item>): Set<string> => {
  const out = new Set<string>()
  for (const it of items) if ('asset' in it && typeof it.asset === 'string') out.add(it.asset)
  return out
}

/** Assets that no item uses any more, e.g. left behind by deleted images. */
export const unusedAssets = (board: Board): string[] => {
  const used = assetsOf(board.all())
  return [...assetMap(board).keys()].filter((id) => !used.has(id))
}

export const formatBytes = (n: number) => {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

// Object URLs, made once per asset per page, for <img>, <video> and downloads.
const urls = new Map<string, string>()

/**
 * Pages that may not load blob: URLs (a board shown inside a chat app, whose
 * sandbox allows only data: pictures) use data: URLs instead.
 */
export const urlMode = { data: false }

/** A data: URL for bytes, for pages where blob: URLs are not allowed. */
export const dataUrl = (bytes: Uint8Array, mime: string) => `data:${mime};base64,${toBase64(bytes)}`

/** A URL the page can load the asset from, or undefined while its bytes haven't arrived yet. */
export const assetUrl = (board: Board, id: string): string | undefined => {
  const hit = urls.get(id)
  if (hit) return hit
  const data = assetData(board, id)
  if (!data) return undefined
  const mime = assetInfo(board, id)?.mime || 'application/octet-stream'
  const url = urlMode.data ? dataUrl(data, mime) : URL.createObjectURL(new Blob([data as BlobPart], { type: mime }))
  urls.set(id, url)
  return url
}

/** Call fn once the asset is on the board (it can arrive after the item, over sync). */
export const whenAsset = (board: Board, id: string, fn: () => void): (() => void) => {
  if (hasAsset(board, id)) {
    fn()
    return () => {}
  }
  const map = assetMap(board)
  const obs = (e: Y.YMapEvent<Y.Map<unknown>>) => {
    if (e.keysChanged.has(id) && map.has(id)) {
      map.unobserve(obs)
      fn()
    }
  }
  map.observe(obs)
  return () => map.unobserve(obs)
}

export const toBase64 = (data: Uint8Array) => {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}

export const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
