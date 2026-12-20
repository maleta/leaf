import { app, type Session, type WebContents } from 'electron'
import { fileURLToPath } from 'node:url'

/**
 * Set only by `electron-vite dev`, whose renderer is served over localhost. A packaged app ignores
 * the variable, so that nobody can point its window at an address.
 */
export const devServer = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const devHost = devServer ? new URL(devServer).host : null

const INLINE_PROTOCOLS = new Set(['data:', 'blob:', 'devtools:'])
const rendererDir = fileURLToPath(new URL('../renderer/', import.meta.url))

/**
 * Chromium resolves no host names or addresses, which also stops connections that request hooks
 * never see, such as preconnects. Must run before the app is ready.
 */
export function disableNameResolution(): void {
  const rules = devServer ? 'MAP * ~NOTFOUND, EXCLUDE localhost' : 'MAP * ~NOTFOUND'
  app.commandLine.appendSwitch('host-resolver-rules', rules)
  // Finding out about a proxy can take a request of its own.
  app.commandLine.appendSwitch('no-proxy-server')
}

/** A document must not be able to load a script or a page from the disk either. */
function isOwnFile(url: URL): boolean {
  try {
    return url.protocol === 'file:' && fileURLToPath(url).startsWith(rendererDir)
  } catch {
    return false
  }
}

/** Cancels every request except for the app's own files and data that is already in the page. */
export function blockNetwork(session: Session): void {
  session.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url)
    const allowed = INLINE_PROTOCOLS.has(url.protocol) || isOwnFile(url) || url.host === devHost
    callback({ cancel: !allowed })
  })
}

/** Keeps the window on the app's own page, and WebRTC, which no request hook covers, off the network. */
export function confine(contents: WebContents): void {
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  contents.on('will-frame-navigate', (event) => {
    if (event.url !== contents.getURL()) event.preventDefault()
  })
}
