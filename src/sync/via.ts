/**
 * Riff inside another app's chat, such as the canvas panel of the GitHub
 * Copilot app. The panel's address carries `via`, the panel's id: it stays in
 * the address from board to board, and tells Riff's server which chat this
 * panel belongs to (server/sessions.ts).
 */
export const panelId = (): string | null => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('via'))

/** Added to the address of another board or the library, so the panel stays the same panel. */
export const viaParam = () => {
  const v = panelId()
  return v ? `&via=${encodeURIComponent(v)}` : ''
}
