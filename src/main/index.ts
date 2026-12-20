import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  session as chromiumSession,
  shell
} from 'electron'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join, basename, dirname } from 'node:path'
import {
  readDocument,
  writeDocument,
  watchDocument,
  listDirectory,
  type Document
} from './file-service.js'
import { buildMenu } from './menu.js'
import { blockNetwork, confine, devServer, disableNameResolution } from './offline.js'
import { loadSession, saveSession } from './session.js'
import {
  isOpenable,
  isUntitled,
  OPENABLE_EXTENSIONS,
  type RestoredWindow,
  type SaveResult,
  type SessionTab,
  type WindowSession
} from '../shared/types.js'

const bundleDir = fileURLToPath(new URL('.', import.meta.url))

/** Mirrors the renderer's tabs, which own the documents themselves. */
interface WindowState {
  tabs: string[]
  active?: string
  watchers: Map<string, () => void>
  /** Some tab holds unsaved edits. */
  edited: boolean
  /** The renderer has asked for its saved tabs; files opened before that wait in `queued`. */
  restored: boolean
  queued: string[]
  /** The same for a new file. */
  newFile: boolean
  /** Set once the window may close, with what becomes of its saved tabs. */
  leaving?: 'kept' | 'discarded'
}

const windows = new Map<number, WindowState>()
/** Every window's tabs and unsaved text as its renderer last reported them, written to disk. */
const sessions = new Map<number, WindowSession>()
/**
 * Native macOS window tabs Leaf put together itself, by window id. Windows the user
 * drags between tab bars by hand are not seen, since macOS does not report it.
 */
const groups = new Map<number, number>()
let nextGroup = 1
let quitting = false
let persistTimer: NodeJS.Timeout | undefined
let lastFocusedId: number | undefined
/** Files requested by Finder before the app finished starting. */
const pendingFiles: string[] = []
let ready = false

function stateFor(event: { sender: Electron.WebContents }): {
  window: BrowserWindow | null
  state: WindowState | undefined
} {
  const window = BrowserWindow.fromWebContents(event.sender)
  return { window, state: window ? windows.get(window.id) : undefined }
}

/** By window id, so that windows come back in the order they were opened. */
function savedWindows(): WindowSession[] {
  return [...sessions]
    .sort(([a], [b]) => a - b)
    .map(([id, session]) => ({ ...session, group: groups.get(id) }))
}

function flushSession(): void {
  clearTimeout(persistTimer)
  try {
    saveSession(savedWindows())
  } catch (error) {
    console.error('Could not save the session', error)
  }
}

function persistSession(): void {
  clearTimeout(persistTimer)
  persistTimer = setTimeout(flushSession, 300)
}

/** Brings back the given windows, or one empty window when there are none. */
function reopen(saved: WindowSession[]): void {
  sessions.clear()
  groups.clear()
  if (!saved.length) createWindow()
  // A native tab lands right after the one it is added to, so each joins the last of its group.
  const lastOfGroup = new Map<number, BrowserWindow>()
  for (const session of saved) {
    const group = session.group
    const window = createWindow(session, group === undefined ? undefined : lastOfGroup.get(group))
    if (group !== undefined) lastOfGroup.set(group, window)
  }
}

function groupOf(window: BrowserWindow): number {
  const group = groups.get(window.id) ?? nextGroup++
  groups.set(window.id, group)
  return group
}

/** A new window as a tab beside the focused one. */
function newWindowTab(): void {
  const focused = BrowserWindow.getFocusedWindow()
  if (focused) createWindow(undefined, focused)
  else newWindow()
}

function mergeAllWindows(): void {
  const focused = BrowserWindow.getFocusedWindow()
  if (!focused) return
  // mergeAllWindows() leaves the windows apart until the next launch; adding each tab works at once.
  const group = groupOf(focused)
  let last = focused
  for (const window of BrowserWindow.getAllWindows()) {
    if (window === focused) continue
    last.addTabbedWindow(window)
    groups.set(window.id, group)
    last = window
  }
  focused.focus()
  persistSession()
}

/**
 * The windows sharing the focused window's native tab bar, in the order Leaf opened them;
 * tabs the user reordered by hand keep their original position here.
 */
function showWindowTab(position: number): void {
  const focused = BrowserWindow.getFocusedWindow()
  if (!focused) return
  const group = groups.get(focused.id)
  const members = BrowserWindow.getAllWindows()
    .filter((window) => group === undefined || groups.get(window.id) === group)
    .sort((a, b) => a.id - b.id)
  members[position - 1]?.focus()
}

function moveTabToNewWindow(): void {
  const focused = BrowserWindow.getFocusedWindow()
  if (!focused) return
  focused.moveTabToNewWindow()
  groups.delete(focused.id)
  persistSession()
}

/** A new window, unless every window was closed, in which case the last ones come back. */
function newWindow(): void {
  if (windows.size) createWindow()
  else reopen(savedWindows())
}

/** Hands a clicked link to the browser or mail app. Other schemes could mount a share or start a program. */
function openOutside(url: string): void {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url)
}

/** Focusing alone leaves a minimised window in the Dock. */
function bringForward(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore()
  window.focus()
}

/** Windows told to close a moment ago, to be looked at together. */
const closing = new Set<BrowserWindow>()
let closingTimer: NodeJS.Timeout | undefined
/** Long enough for all native tabs of a window to be told, too short to notice, in milliseconds. */
const CLOSING_MS = 50

/**
 * The red button closes every native tab, and each of them is a window of its own here. Only
 * together do they show whether the last window is going, whose text is kept, or one of several.
 */
function closeTogether(window: BrowserWindow): void {
  closing.add(window)
  clearTimeout(closingTimer)
  closingTimer = setTimeout(settleClosing, CLOSING_MS)
}

function settleClosing(): void {
  const leaving = [...closing].filter((window) => windows.has(window.id))
  closing.clear()
  const kept = leaving.length === windows.size
  const edited = leaving.filter((window) => windows.get(window.id)?.edited)
  if (!kept && edited.length && !confirmClosing(leaving, edited.length)) return
  for (const window of leaving) {
    const state = windows.get(window.id)
    if (state) state.leaving = kept ? 'kept' : 'discarded'
    window.close()
  }
}

function confirmClosing(leaving: BrowserWindow[], edited: number): boolean {
  const inFront = leaving.find((window) => window.isFocused()) ?? leaving[0]
  const response = dialog.showMessageBoxSync(inFront, {
    type: 'warning',
    buttons: ['Discard Changes', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: 'Close this window and discard unsaved changes?',
    detail: edited > 1 ? `${edited} of its window tabs have unsaved changes.` : undefined
  })
  return response === 0
}

/** A new file in the window in use; with none open, the last ones come back first. */
function newFile(): void {
  if (!windows.size) newWindow()
  const window = BrowserWindow.getFocusedWindow() ?? targetWindow()
  const state = window && windows.get(window.id)
  if (!state) return
  if (!state.restored) {
    state.newFile = true
    return
  }
  bringForward(window)
  window.webContents.send('menu:command', 'new-file')
}

/** `tabOf` puts the window in that window's native tab bar instead of on its own. */
function createWindow(session?: WindowSession, tabOf?: BrowserWindow): BrowserWindow {
  const window = new BrowserWindow({
    tabbingIdentifier: 'leaf',
    width: 1180,
    height: 820,
    minWidth: 520,
    minHeight: 400,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16181d' : '#ffffff',
    webPreferences: {
      preload: join(bundleDir, '../preload/index.mjs'),
      sandbox: false,
      // Chromium stalls requestAnimationFrame in occluded windows, which would
      // freeze the typewriter mid-document.
      backgroundThrottling: false
    }
  })

  windows.set(window.id, {
    tabs: [],
    watchers: new Map(),
    edited: false,
    restored: false,
    queued: [],
    newFile: false
  })
  if (session) sessions.set(window.id, session)
  if (tabOf && !tabOf.isDestroyed()) {
    tabOf.addTabbedWindow(window)
    groups.set(window.id, groupOf(tabOf))
  }

  window.on('ready-to-show', () => window.show())
  window.on('focus', () => (lastFocusedId = window.id))
  window.on('close', (event) => {
    if (quitting || windows.get(window.id)?.leaving) return
    event.preventDefault()
    closeTogether(window)
  })
  window.on('closed', () => {
    const state = windows.get(window.id)
    state?.watchers.forEach((unwatch) => unwatch())
    windows.delete(window.id)
    if (quitting || !windows.size || state?.leaving === 'kept') return
    sessions.delete(window.id)
    groups.delete(window.id)
    persistSession()
  })

  // Also what puts a + on the native tab bar.
  window.on('new-window-for-tab', () => createWindow(undefined, window))

  confine(window.webContents)
  window.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })

  if (devServer) {
    window.loadURL(devServer)
  } else {
    window.loadFile(join(bundleDir, '../renderer/index.html'))
  }

  return window
}

function showFileError(
  window: BrowserWindow | null,
  action: 'open' | 'save',
  filePath: string,
  error: unknown
): void {
  const options: Electron.MessageBoxOptions = {
    type: 'error',
    message: `Could not ${action} ${basename(filePath)}`,
    detail: error instanceof Error ? error.message : String(error)
  }
  if (window) void dialog.showMessageBox(window, options)
  else void dialog.showMessageBox(options)
}

/**
 * Hands a file to the window's renderer, which shows it in a new tab or focuses the tab holding it.
 * `preview` switches the window to the rendered view.
 */
async function openInWindow(window: BrowserWindow, filePath: string, preview: boolean): Promise<void> {
  const state = windows.get(window.id)
  // Sent now, it would land before the saved tabs and lose the active tab to them.
  if (state && !state.restored) {
    state.queued.push(filePath)
    return
  }
  try {
    const document = await readDocument(filePath)
    const send = (): void => window.webContents.send('doc:opened', { document, preview })
    // Anything sent before the renderer has loaded is dropped.
    if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send)
    else send()
  } catch (error) {
    showFileError(window, 'open', filePath, error)
  }
}

/**
 * A saved tab with its file as it is on disk now, or null when the file is gone and nothing was unsaved.
 * A draft whose file has changed since keeps the text it started from, so that saving it cannot go unnoticed.
 */
async function restoreTab(tab: SessionTab): Promise<RestoredWindow['tabs'][number] | null> {
  const { draft, base, editorShare } = tab
  const blank = { path: tab.path, name: tab.name, content: '' }
  if (isUntitled(tab.path)) return { document: blank, draft: draft ?? '', conflict: null, editorShare }
  try {
    const document = await readDocument(tab.path)
    if (draft === null || base === undefined || base === document.content) {
      return { document, draft, conflict: null, editorShare }
    }
    return { document: { ...document, content: base }, draft, conflict: document, editorShare }
  } catch {
    return draft === null ? null : { document: blank, draft, conflict: null, editorShare }
  }
}

function syncTabs(window: BrowserWindow, tabs: string[], active?: string): void {
  const state = windows.get(window.id)
  if (!state) return

  state.tabs = tabs
  state.active = active
  for (const [path, unwatch] of state.watchers) {
    if (tabs.includes(path)) continue
    unwatch()
    state.watchers.delete(path)
  }
  for (const path of tabs) {
    if (state.watchers.has(path)) continue
    state.watchers.set(
      path,
      watchDocument(path, async () => {
        try {
          const fresh = await readDocument(path)
          if (!window.isDestroyed()) window.webContents.send('doc:external-change', fresh)
        } catch {
          /* file was removed or is mid-write; the next event will settle it */
        }
      })
    )
  }

  window.setRepresentedFilename(active ?? '')
}

/** The window a new file joins: the given one, else the one the user was last in. */
function targetWindow(preferred?: BrowserWindow): BrowserWindow | undefined {
  if (preferred && !preferred.isDestroyed()) return preferred
  const all = BrowserWindow.getAllWindows()
  return all.find((window) => window.id === lastFocusedId) ?? all[0]
}

/** Looks in the session too, since a window that is still loading has reported no tabs yet. */
function holdsFile(window: BrowserWindow, filePath: string): boolean {
  if (windows.get(window.id)?.tabs.includes(filePath)) return true
  return sessions.get(window.id)?.tabs.some((tab) => tab.path === filePath) ?? false
}

/** `preview` is set for files opened from Finder, which are there to be read. */
function handleFile(filePath: string, preferred?: BrowserWindow, preview = false): void {
  if (!ready) {
    pendingFiles.push(filePath)
    return
  }
  if (!windows.size) newWindow()
  const window =
    BrowserWindow.getAllWindows().find((candidate) => holdsFile(candidate, filePath)) ??
    targetWindow(preferred)
  if (!window) return
  bringForward(window)
  void openInWindow(window, filePath, preview)
}

async function showOpenDialog(window?: BrowserWindow): Promise<void> {
  const owner = window ?? BrowserWindow.getFocusedWindow() ?? undefined
  const current = owner ? windows.get(owner.id)?.active : undefined
  const options: Electron.OpenDialogOptions = {
    // Start where the open document lives, not wherever macOS last left the picker.
    defaultPath: current ? dirname(current) : undefined,
    properties: ['openFile'],
    filters: [{ name: 'Documents', extensions: OPENABLE_EXTENSIONS }]
  }
  const result = owner
    ? await dialog.showOpenDialog(owner, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return
  handleFile(result.filePaths[0], owner)
}

function filesFromArgv(argv: string[]): string[] {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((arg) => !arg.startsWith('-'))
    .filter(isOpenable)
}

disableNameResolution()
app.on('session-created', blockNetwork)

// Must be registered before `ready`, otherwise Finder launches are dropped.
app.on('open-file', (event, filePath) => {
  event.preventDefault()
  handleFile(filePath, undefined, true)
})

app.on('second-instance', (_event, argv) => {
  const files = filesFromArgv(argv)
  if (files.length) files.forEach((file) => handleFile(file, undefined, true))
  else newWindow()
})

app.on('before-quit', () => (quitting = true))
app.on('will-quit', flushSession)

if (!app.requestSingleInstanceLock()) app.quit()

app.whenReady().then(() => {
  blockNetwork(chromiumSession.defaultSession)
  registerIpc()
  buildMenu({
    openDialog: showOpenDialog,
    newFile,
    newWindow,
    newWindowTab,
    mergeAllWindows,
    moveTabToNewWindow,
    selectWindowTab: (step) => {
      const focused = BrowserWindow.getFocusedWindow()
      if (step > 0) focused?.selectNextTab()
      else focused?.selectPreviousTab()
    },
    showTab: (position) =>
      BrowserWindow.getFocusedWindow()?.webContents.send('menu:show-tab', position),
    showWindowTab,
    send: (command) => BrowserWindow.getFocusedWindow()?.webContents.send('menu:command', command)
  })

  ready = true
  const startupFiles = [...pendingFiles, ...filesFromArgv(process.argv)]
  pendingFiles.length = 0

  reopen(loadSession())
  startupFiles.forEach((file) => handleFile(file, undefined, true))

  app.on('activate', () => {
    if (!windows.size) newWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

function registerIpc(): void {
  ipcMain.handle('doc:open-dialog', async (event) => {
    const { window } = stateFor(event)
    await showOpenDialog(window ?? undefined)
  })

  ipcMain.handle('doc:read', async (event, filePath: string): Promise<Document | null> => {
    try {
      return await readDocument(filePath)
    } catch (error) {
      showFileError(stateFor(event).window, 'open', filePath, error)
      return null
    }
  })

  /** The window's saved tabs, from the last launch or from before its renderer reloaded. */
  ipcMain.handle('win:restore', async (event): Promise<RestoredWindow> => {
    const { window, state } = stateFor(event)
    const session = window ? sessions.get(window.id) : undefined
    const queued = state?.queued.splice(0) ?? []
    const newFile = state?.newFile ?? false
    if (state) Object.assign(state, { restored: true, newFile: false })

    const tabs = await Promise.all((session?.tabs ?? []).map(restoreTab))
    const opened = await Promise.all(
      queued.map((path) =>
        readDocument(path).catch((error: unknown) => {
          showFileError(window, 'open', path, error)
          return null
        })
      )
    )
    return {
      tabs: tabs.filter((tab) => tab !== null),
      active: session?.active ?? null,
      view: session?.view ?? null,
      opened: opened.filter((document): document is Document => document !== null),
      newFile
    }
  })

  ipcMain.on('win:session', (event, session: WindowSession) => {
    const { window } = stateFor(event)
    if (!window) return
    sessions.set(window.id, session)
    persistSession()
  })

  ipcMain.handle('win:sync-tabs', (event, tabs: string[], active: string | null) => {
    const { window } = stateFor(event)
    if (window) syncTabs(window, tabs, active ?? undefined)
  })

  ipcMain.handle(
    'doc:save',
    async (event, filePath: string, content: string, base: string | null): Promise<SaveResult> => {
      try {
        return (await writeDocument(filePath, content, base)) ?? 'saved'
      } catch (error) {
        showFileError(stateFor(event).window, 'save', filePath, error)
        return 'failed'
      }
    }
  )

  ipcMain.handle('doc:pick-save-path', async (event, filePath: string | null) => {
    const { window } = stateFor(event)
    if (!window) return null
    const result = await dialog.showSaveDialog(window, {
      defaultPath: filePath ?? 'Untitled.md',
      filters: [{ name: 'Documents', extensions: OPENABLE_EXTENSIONS }]
    })
    return result.canceled || !result.filePath ? null : result.filePath
  })

  ipcMain.handle('win:set-edited', (event, edited: boolean) => {
    const { window, state } = stateFor(event)
    if (state) state.edited = edited
    window?.setDocumentEdited(edited)
  })

  ipcMain.handle('fs:list', async (event, dirPath?: string) => {
    const { state } = stateFor(event)
    const target = dirPath ?? (state?.active ? dirname(state.active) : homedir())
    return listDirectory(target)
  })

  ipcMain.handle('doc:confirm-discard', async (event, name: string) => {
    const { window } = stateFor(event)
    if (!window) return true
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      buttons: ['Discard Changes', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: `Discard unsaved changes to ${name}?`
    })
    return response === 0
  })

  ipcMain.handle('app:set-theme', (_event, theme: 'system' | 'light' | 'dark') => {
    nativeTheme.themeSource = theme
  })

  ipcMain.handle('shell:open-external', (_event, url: string) => openOutside(url))
}
