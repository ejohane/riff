/**
 * A server that shares its boards adds this tag to the page, so the app knows
 * to sync with it. A plain static copy of the app has no tag and keeps boards
 * in the browser only.
 */
export const HOSTED_META = '<meta name="riff-host" content="1">'
export const isHosted = () => !!document.querySelector('meta[name="riff-host"]')
