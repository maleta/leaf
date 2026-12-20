import { computed, ref, watch, type ComputedRef, type Ref, type WritableComputedRef } from 'vue'
import { isUntitled, UNTITLED, type Document } from '../../../shared/types'

export interface Tab {
  /** Stays the same when the tab is saved under another path. */
  id: number
  /** Began as a new file in Leaf, saved since or not. */
  isNew: boolean
  path: string
  name: string
  onDisk: string
  /** The live buffer: what the editor holds and the preview renders. */
  draft: string
  /** The editor's share of the split view, 0..1. It goes with the tab, so a closed file leaves no record. */
  editorShare?: number
  /** Set when the file changed on disk while the buffer had unsaved edits. */
  conflict: Document | null
}

export interface DocumentStore {
  tabs: Ref<Tab[]>
  active: ComputedRef<Tab | null>
  path: ComputedRef<string | null>
  name: ComputedRef<string>
  draft: WritableComputedRef<string>
  isDirty: ComputedRef<boolean>
  conflict: ComputedRef<Document | null>
  hasTab: (path: string) => boolean
  isTabDirty: (tab: Tab) => boolean
  /**
   * Focuses the document's tab if it is open, else adds a tab or replaces the active one.
   * `draft` is unsaved text to show instead of the file's content.
   */
  open: (document: Document, placement: 'tab' | 'replace', draft?: string | null) => void
  /** Adds an empty, unsaved tab after the active one. */
  create: () => void
  activate: (path: string) => void
  close: (path: string) => void
  applyExternal: (document: Document) => void
  resolveConflict: (keep: 'disk' | 'mine') => void
  save: () => Promise<void>
  saveAs: () => Promise<void>
  reload: () => Promise<void>
}

/** `newFileFolder` is where the save dialog starts for a file that has never been saved. */
export function useDocument(newFileFolder: () => string | null): DocumentStore {
  const tabs = ref<Tab[]>([])
  const activePath = ref<string | null>(null)

  const active = computed(() => tabs.value.find((tab) => tab.path === activePath.value) ?? null)
  const path = computed(() => active.value?.path ?? null)
  const name = computed(() => active.value?.name ?? 'Untitled')
  const conflict = computed(() => active.value?.conflict ?? null)
  const draft = computed({
    get: () => active.value?.draft ?? '',
    set: (value) => {
      if (active.value) active.value.draft = value
    }
  })

  const isTabDirty = (tab: Tab): boolean => tab.draft !== tab.onDisk
  const isDirty = computed(() => (active.value ? isTabDirty(active.value) : false))
  const anyDirty = computed(() => tabs.value.some(isTabDirty))

  watch(anyDirty, (dirty) => void window.mdPreview.setEdited(dirty))
  watch(
    () => [tabs.value.map((tab) => tab.path), activePath.value] as const,
    ([paths, current]) =>
      void window.mdPreview.syncTabs(
        paths.filter((tabPath) => !isUntitled(tabPath)),
        current && !isUntitled(current) ? current : null
      )
  )

  const find = (path: string): Tab | undefined => tabs.value.find((tab) => tab.path === path)
  const hasTab = (path: string): boolean => find(path) !== undefined

  let nextId = 1
  const fresh = (document: Document, draft: string | null): Tab => ({
    id: nextId++,
    isNew: isUntitled(document.path),
    path: document.path,
    name: document.name,
    onDisk: document.content,
    draft: draft ?? document.content,
    conflict: null
  })

  const open = (document: Document, placement: 'tab' | 'replace', draft: string | null = null): void => {
    if (!hasTab(document.path)) {
      const tab = fresh(document, draft)
      const index = tabs.value.findIndex((other) => other.path === activePath.value)
      if (placement === 'replace' && index >= 0) tabs.value.splice(index, 1, tab)
      else tabs.value.splice(index + 1, 0, tab)
    }
    activePath.value = document.path
  }

  /** Numbered past every open untitled tab, including ones restored from the last launch. */
  const create = (): void => {
    const numbers = tabs.value
      .filter((tab) => isUntitled(tab.path))
      .map((tab) => Number(tab.path.slice(UNTITLED.length)) || 0)
    const next = Math.max(0, ...numbers) + 1
    open({ path: `${UNTITLED}${next}`, name: 'Untitled', content: '' }, 'tab')
  }

  const activate = (path: string): void => {
    if (hasTab(path)) activePath.value = path
  }

  /** Closing the active tab moves to its right-hand neighbour, or the left one at the end. */
  const close = (path: string): void => {
    const index = tabs.value.findIndex((tab) => tab.path === path)
    if (index < 0) return
    tabs.value.splice(index, 1)
    if (activePath.value !== path) return
    activePath.value = tabs.value[Math.min(index, tabs.value.length - 1)]?.path ?? null
  }

  const replaceContent = (tab: Tab, document: Document): void => {
    tab.onDisk = document.content
    tab.draft = document.content
    tab.conflict = null
  }

  const applyExternal = (document: Document): void => {
    const tab = find(document.path)
    if (!tab) return
    if (document.content === tab.onDisk) {
      tab.conflict = null
      return
    }
    if (isTabDirty(tab)) {
      tab.conflict = document
      return
    }
    replaceContent(tab, document)
  }

  const resolveConflict = (keep: 'disk' | 'mine'): void => {
    const tab = active.value
    const incoming = tab?.conflict
    if (!tab || !incoming) return
    tab.conflict = null
    if (keep === 'disk') replaceContent(tab, incoming)
    else tab.onDisk = incoming.content
  }

  /** Returns whether the text is on disk now; a change it would have overwritten becomes a conflict. */
  const write = async (tab: Tab, target: string, base: string | null): Promise<boolean> => {
    const content = tab.draft
    const result = await window.mdPreview.save(target, content, base)
    if (result === 'failed') return false
    if (result !== 'saved') {
      tab.conflict = result
      return false
    }
    tab.onDisk = content
    tab.conflict = null
    return true
  }

  const save = async (): Promise<void> => {
    const tab = active.value
    if (!tab) return
    if (isUntitled(tab.path)) return saveAs()
    await write(tab, tab.path, tab.onDisk)
  }

  const saveAs = async (): Promise<void> => {
    const tab = active.value
    if (!tab) return
    const folder = newFileFolder()
    const defaultPath = isUntitled(tab.path) ? folder && `${folder}/Untitled.md` : tab.path
    const target = await window.mdPreview.pickSavePath(defaultPath)
    if (!target) return
    if (target === tab.path) {
      await write(tab, target, tab.onDisk)
      return
    }
    const replaced = find(target)
    if (replaced && isTabDirty(replaced) && !(await window.mdPreview.confirmDiscard(replaced.name))) {
      return
    }
    if (!(await write(tab, target, null))) return
    // The file under that name was just overwritten, so a tab still showing it is stale.
    tabs.value = tabs.value.filter((other) => other.path !== target)
    Object.assign(tab, { path: target, name: target.split('/').pop() ?? target })
    activePath.value = target
  }

  const reload = async (): Promise<void> => {
    const tab = active.value
    if (!tab || isUntitled(tab.path)) return
    if (isTabDirty(tab) && !(await window.mdPreview.confirmDiscard(tab.name))) return
    const document = await window.mdPreview.read(tab.path)
    if (document) replaceContent(tab, document)
  }

  return {
    tabs,
    active,
    path,
    name,
    draft,
    isDirty,
    conflict,
    hasTab,
    isTabDirty,
    open,
    create,
    activate,
    close,
    applyExternal,
    resolveConflict,
    save,
    saveAs,
    reload
  }
}
