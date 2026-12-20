export interface Document {
  path: string
  name: string
  content: string
}

/** How a save ended. A file that changed on disk in the meantime is not written but comes back. */
export type SaveResult = 'saved' | 'failed' | Document

export const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'mdx']

/** Formats shown verbatim rather than rendered, mapped to the shiki language that highlights them. */
export const TEXT_EXTENSIONS: Record<string, string> = {
  txt: 'text',
  text: 'text',
  log: 'log',
  json: 'json',
  jsonl: 'jsonl',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  xml: 'xml',
  ini: 'ini',
  conf: 'ini',
  csv: 'csv'
}

/** Extensions the app can open. Everything else is listed but not clickable. */
export const OPENABLE_EXTENSIONS = [...MARKDOWN_EXTENSIONS, ...Object.keys(TEXT_EXTENSIONS)]

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase()
}

export function isOpenable(name: string): boolean {
  return OPENABLE_EXTENSIONS.includes(extensionOf(name))
}

/** The highlighting language for a verbatim document, or null when the file is markdown. */
export function textLanguage(name: string): string | null {
  return TEXT_EXTENSIONS[extensionOf(name)] ?? null
}

export type EntryKind = 'directory' | 'document' | 'other'

export interface DirEntry {
  name: string
  path: string
  kind: EntryKind
  size: number
}

export interface DirListing {
  path: string
  parent: string | null
  entries: DirEntry[]
}

export type MenuCommand =
  | 'new-file'
  | 'open'
  | 'save'
  | 'save-as'
  | 'find'
  | 'find-next'
  | 'find-previous'
  | 'replace'
  | 'find-everywhere'
  | 'toggle-split'
  | 'toggle-settings'
  | 'toggle-tree'
  | 'close-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'reload-file'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'

export const UNTITLED = 'untitled:'

/** Tabs created in the app have a placeholder path until their first save. */
export function isUntitled(path: string): boolean {
  return path.startsWith(UNTITLED)
}

export type ViewMode = 'preview' | 'split' | 'editor'

/** A tab as kept across launches. `draft` is the unsaved text, or null when the tab matches disk. */
export interface SessionTab {
  path: string
  name: string
  draft: string | null
  /** The text on disk that `draft` started from. */
  base?: string
  /** The editor's share of the split view, 0..1, once it has been moved from the middle. */
  editorShare?: number
}

export interface WindowSession {
  tabs: SessionTab[]
  active: string | null
  view: ViewMode
  /** Windows sharing a group come back as tabs of one native window. */
  group?: number
}

/** What a window starts from: its saved tabs, then files opened from Finder while it loaded. */
export interface RestoredWindow {
  /** `conflict` is the file as it is now, when it changed under an unsaved draft. */
  tabs: Array<{
    document: Document
    draft: string | null
    conflict: Document | null
    editorShare?: number
  }>
  active: string | null
  view: ViewMode | null
  opened: Document[]
  /** A new file was asked for while the window loaded. */
  newFile: boolean
}
