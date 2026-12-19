import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type {
  DirListing,
  Document,
  MenuCommand,
  RestoredWindow,
  SaveResult,
  WindowSession
} from '../shared/types'

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => handler(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.off(channel, listener)
}

const api = {
  openDialog: (): Promise<void> => ipcRenderer.invoke('doc:open-dialog'),
  /** Null when the file cannot be read; the user has been told by then. */
  read: (filePath: string): Promise<Document | null> => ipcRenderer.invoke('doc:read', filePath),
  restore: (): Promise<RestoredWindow> => ipcRenderer.invoke('win:restore'),
  saveSession: (session: WindowSession): void => ipcRenderer.send('win:session', session),
  syncTabs: (tabs: string[], active: string | null): Promise<void> =>
    ipcRenderer.invoke('win:sync-tabs', tabs, active),
  /** `base` is the text the edits started from, or null to replace whatever is there. */
  save: (filePath: string, content: string, base: string | null): Promise<SaveResult> =>
    ipcRenderer.invoke('doc:save', filePath, content, base),
  pickSavePath: (suggested: string | null): Promise<string | null> =>
    ipcRenderer.invoke('doc:pick-save-path', suggested),
  listDirectory: (dirPath?: string): Promise<DirListing> => ipcRenderer.invoke('fs:list', dirPath),
  confirmDiscard: (name: string): Promise<boolean> =>
    ipcRenderer.invoke('doc:confirm-discard', name),
  setEdited: (edited: boolean): Promise<void> => ipcRenderer.invoke('win:set-edited', edited),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:open-external', url),
  /** The title bar and native window tabs follow Leaf's theme rather than the system's. */
  setTheme: (theme: 'system' | 'light' | 'dark'): Promise<void> =>
    ipcRenderer.invoke('app:set-theme', theme),
  /** Electron no longer exposes File.path in the renderer. */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),

  onOpened: (handler: (opened: { document: Document; preview: boolean }) => void) =>
    subscribe('doc:opened', handler),
  onExternalChange: (handler: (document: Document) => void) =>
    subscribe('doc:external-change', handler),
  onMenuCommand: (handler: (command: MenuCommand) => void) => subscribe('menu:command', handler),
  /** A 1-based tab position from Cmd+1…9. */
  onShowTab: (handler: (position: number) => void) => subscribe('menu:show-tab', handler)
}

export type MdPreviewApi = typeof api

contextBridge.exposeInMainWorld('mdPreview', api)
