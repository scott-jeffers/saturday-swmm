/**
 * Embedded view (Saturday-SWMM Online): a share link with `embed=1`, shown in an
 * iframe on someone else's page, opens without the app's bars: just the page,
 * with a link to open it in full. Kept for this tab only (the link's address is
 * replaced once the model opens).
 */
const KEY = 'ss-embed'

/** True when the address's hash route asks for the embedded view. */
export function embedParamOf(hash: string): boolean {
  const q = hash.indexOf('?')
  return q >= 0 && new URLSearchParams(hash.slice(q + 1)).get('embed') === '1'
}

function read(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (embedParamOf(window.location.hash)) {
      window.sessionStorage.setItem(KEY, '1')
      return true
    }
    return window.sessionStorage.getItem(KEY) === '1'
  } catch {
    return embedParamOf(window.location.hash)
  }
}

const embedded = read()
/** The address the page opened with, without the embed flag: "Open in Saturday-SWMM" goes there. */
const startHref = typeof window === 'undefined' ? '' : withEmbed(window.location.href, false)
export const fullAppLink = () => startHref

export const isEmbedded = () => embedded

/** The share link with the embedded view on or off. */
export function withEmbed(link: string, on: boolean): string {
  const u = link.replace(/&embed=1\b/, '')
  return on ? `${u}&embed=1` : u
}

/** An iframe snippet for a page. */
export function embedSnippet(link: string): string {
  return `<iframe src="${withEmbed(link, true).replace(/"/g, '&quot;')}" width="960" height="600" style="border:1px solid #ddd;border-radius:8px" allow="fullscreen" loading="lazy" title="Saturday-SWMM model"></iframe>`
}
