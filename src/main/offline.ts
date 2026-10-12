import { app, type Session } from 'electron'

/** Set only by `electron-vite dev`, whose renderer is served over localhost. */
const devServer = process.env['ELECTRON_RENDERER_URL']
const devHost = devServer ? new URL(devServer).host : null

const LOCAL_PROTOCOLS = new Set(['file:', 'data:', 'blob:', 'devtools:'])

/**
 * Chromium resolves no host names, which also stops DNS prefetches that request hooks never see.
 * Must run before the app is ready.
 */
export function disableNameResolution(): void {
  const rules = devServer ? 'MAP * ~NOTFOUND, EXCLUDE localhost' : 'MAP * ~NOTFOUND'
  app.commandLine.appendSwitch('host-resolver-rules', rules)
}

/** Cancels every request that would leave the machine, including ones to bare IP addresses. */
export function blockNetwork(session: Session): void {
  session.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url)
    const allowed = LOCAL_PROTOCOLS.has(url.protocol) || url.host === devHost
    callback({ cancel: !allowed })
  })
}
