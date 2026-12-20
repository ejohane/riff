/**
 * Put text on the clipboard. navigator.clipboard is missing on plain-http
 * pages (Riff opened from a phone at the computer's address), so fall back to
 * the old copy command, which works there as long as a tap started it.
 */
export const writeClipboardText = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the old way.
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;font-size:16px'
  const active = document.activeElement as HTMLElement | null
  document.body.append(ta)
  ta.select()
  ta.setSelectionRange(0, text.length)
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  ta.remove()
  active?.focus?.({ preventScroll: true })
  return ok
}
