<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import PreviewPane from './components/PreviewPane.vue'
import EditorPane from './components/EditorPane.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import FileTree from './components/FileTree.vue'
import TabBar from './components/TabBar.vue'
import ViewControls from './components/ViewControls.vue'
import EmptyState from './components/EmptyState.vue'
import FindBar from './components/FindBar.vue'
import { useDocument } from './composables/useDocument'
import { useSettings, type ViewMode } from './composables/useSettings'
import { useTypewriter } from './composables/useTypewriter'
import { useSyncScroll } from './composables/useSyncScroll'
import { useScrollMemory } from './composables/useScrollMemory'
import { useSplitWidths } from './composables/useSplitWidths'
import { useFind, type FindMode } from './composables/useFind'
import { followPointer } from './follow-pointer'
import {
  isOpenable,
  isUntitled,
  textLanguage,
  type Document,
  type MenuCommand,
  type WindowSession
} from '../../shared/types'

const settings = useSettings()
/** The folder the file tree last showed, kept after the tree is closed. */
const treeFolder = ref<string | null>(null)
const {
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
} = useDocument(() => treeFolder.value)

const view = ref<ViewMode>(settings.defaultView)
const splitWidths = useSplitWidths()
const editorShare = computed(() => splitWidths.share(path.value))
const settingsOpen = ref(false)
const treeOpen = ref(false)
const dragging = ref(false)

/** Only reset when a document arrives, so editing never restarts the animation. */
const typewriterSource = ref('')
const typewriter = useTypewriter(typewriterSource, {
  enabled: () => settings.renderMode === 'typing' && view.value === 'preview',
  charsPerSecond: () => settings.charsPerSecond
})

const isTyping = typewriter.isTyping
const language = computed(() => textLanguage(name.value))

/** A fence longer than any the text itself starts a line with, so nothing inside can close it. */
function fence(text: string, lang: string): string {
  const longest = (text.match(/^ {0,3}`{3,}/gm) ?? []).reduce(
    (max, run) => Math.max(max, run.trim().length),
    2
  )
  const marker = '`'.repeat(longest + 1)
  return `${marker}${lang}\n${text}\n${marker}`
}

const previewContent = computed(() => {
  const text = isTyping.value ? typewriter.text.value : draft.value
  return language.value ? fence(text, language.value) : text
})

const systemDark = ref(false)
const isDark = computed(() =>
  settings.theme === 'system' ? systemDark.value : settings.theme === 'dark'
)

const previewPane = ref<HTMLElement | null>(null)
const editorPane = ref<HTMLElement | null>(null)
const scroll = useScrollMemory({ preview: previewPane, editor: editorPane })

const resizing = ref(false)

// Syncing while a position is being restored would just fight the restore, and a resize
// reflows both panes, each of which keeps its own place.
const sync = useSyncScroll(
  () =>
    settings.syncScroll &&
    view.value === 'split' &&
    !resizing.value &&
    !scroll.isRestoring() &&
    !preview.value?.isSettling()
)
const registerEditor = sync.register('left')
const registerPreview = sync.register('right')

function onEditorReady(element: HTMLElement): void {
  editorPane.value = element
  registerEditor(element)
}

function onPreviewReady(element: HTMLElement): void {
  previewPane.value = element
  registerPreview(element)
}

const documentFolder = computed(() =>
  path.value && !isUntitled(path.value) ? path.value.slice(0, path.value.lastIndexOf('/')) : null
)

/** The tree swaps the active tab's file; replacing it would drop unsaved edits, so ask first. */
async function openFromTree(filePath: string): Promise<void> {
  if (filePath === path.value) return
  if (hasTab(filePath)) return showTab(filePath)
  if (isDirty.value && !(await window.mdPreview.confirmDiscard(name.value))) return
  const document = await window.mdPreview.read(filePath)
  if (document) receive(document, 'replace')
}

const openDialog = (): void => void window.mdPreview.openDialog()

const editor = ref<InstanceType<typeof EditorPane> | null>(null)
const preview = ref<InstanceType<typeof PreviewPane> | null>(null)

/** A new file is for writing, so it opens in the editor alone with the cursor in it. */
function newFile(): void {
  scroll.remember(path.value)
  typewriter.skip()
  create()
  // A closed untitled tab's number can come back; its width must not.
  if (path.value) splitWidths.forget(path.value)
  setView('editor')
  void nextTick(() => editor.value?.focus())
}

/** `firstView` is the layout for a window's first document. */
function receive(
  document: Document,
  placement: 'tab' | 'replace' = 'tab',
  firstView: ViewMode = settings.defaultView
): void {
  if (hasTab(document.path)) return showTab(document.path)
  const isFirstDocument = path.value === null
  scroll.remember(path.value)
  open(document, placement)
  // Only a window's first document adopts the default layout; picking another
  // file afterwards keeps whatever the user is working in.
  if (isFirstDocument) view.value = firstView
  typewriterSource.value = document.content
  // A typewriter run has to start from the top to be worth watching.
  const willType = settings.renderMode === 'typing' && view.value === 'preview'
  void nextTick(() => scroll.restore(document.path, willType))
}

/** Switching back to a tab shows it as it was left, so no typing it out again. */
function showTab(filePath: string, toTop = false): void {
  if (filePath === path.value) return
  scroll.remember(path.value)
  typewriter.skip()
  activate(filePath)
  void nextTick(() => scroll.restore(filePath, toTop))
}

async function closeTab(filePath: string): Promise<void> {
  const tab = tabs.value.find((candidate) => candidate.path === filePath)
  if (!tab) return
  if (isTabDirty(tab) && !(await window.mdPreview.confirmDiscard(tab.name))) return
  scroll.remember(path.value)
  const wasActive = filePath === path.value
  if (wasActive) typewriter.skip()
  close(filePath)
  const next = path.value
  if (wasActive && next) void nextTick(() => scroll.restore(next))
}

function cycleTab(step: number): void {
  const count = tabs.value.length
  if (count < 2) return
  const index = tabs.value.findIndex((tab) => tab.path === path.value)
  showTab(tabs.value[(index + step + count) % count].path)
}

/** A file opened from Finder is there to be read, so it shows rendered. */
function receiveOpened({ document, preview }: { document: Document; preview: boolean }): void {
  // First the view: it remembers the reading position of the file still on screen.
  if (preview) setView('preview')
  receive(document, 'tab', preview ? 'preview' : undefined)
}

function setView(next: ViewMode): void {
  if (next === view.value) return
  const current = path.value
  // Reflowing into a narrower pane moves the text, so re-anchor afterwards.
  scroll.remember(current)
  view.value = next
  if (next !== 'preview') typewriter.skip()
  if (next === 'preview') {
    editorPane.value = null
    registerEditor(null)
  }
  if (next === 'editor') {
    previewPane.value = null
    registerPreview(null)
  }
  if (current) void nextTick(() => scroll.restore(current))
}

/** Out of the split view a new file goes back to being written, any other to being read. */
function toggleView(): void {
  if (view.value !== 'split') setView('split')
  else setView(active.value?.isNew ? 'editor' : 'preview')
}

const find = useFind({
  tabs,
  path,
  view,
  editor,
  preview,
  showTab: (filePath) => showTab(filePath, true),
  cancelRestore: scroll.cancel
})
const { mode: findMode, query: findQuery, replacement } = find
const findBar = ref<InstanceType<typeof FindBar> | null>(null)

/** Replacing edits the source, so it brings the editor up. */
function openFind(mode: FindMode): void {
  if (path.value === null) return
  typewriter.skip()
  // First the search, which notes the place in the preview before the view changes.
  find.open(mode)
  if (mode === 'replace' && view.value === 'preview') setView('split')
  void nextTick(() => findBar.value?.focus())
}

/** Steps through the matches from anywhere, or opens the search when it is closed. */
function findStep(direction: 1 | -1): void {
  if (findMode.value) find.step(direction)
  else openFind('find')
}

/** The editor takes the focus, so that undo takes the replacement back. */
function replaceAll(): void {
  find.replaceAll()
  editor.value?.focus()
}

function closeFind(): void {
  find.close()
  editor.value?.focus()
}

/** How close to the middle the dragged line gets before it settles there, in pixels. */
const SNAP = 8

/** How long the last reflow of a resize may still scroll the panes, in milliseconds. */
const REFLOW_MS = 150
let reflowTimer: ReturnType<typeof setTimeout> | undefined

function beginResize(): void {
  clearTimeout(reflowTimer)
  resizing.value = true
}

function endResize(): void {
  clearTimeout(reflowTimer)
  reflowTimer = setTimeout(() => (resizing.value = false), REFLOW_MS)
}

function centreDivider(): void {
  if (!path.value) return
  beginResize()
  splitWidths.forget(path.value)
  endResize()
}

/** Drags the line between editor and preview; the width is kept per file. */
function startResize(event: PointerEvent): void {
  const handle = event.currentTarget as HTMLElement
  const panes = handle.parentElement
  const target = path.value
  if (!panes || !target) return
  const bounds = panes.getBoundingClientRect()
  const grip = event.clientX - handle.getBoundingClientRect().left
  beginResize()
  followPointer(
    event,
    (moved) => {
      const width = moved.clientX - grip - bounds.left
      const snapped = Math.abs(width - bounds.width / 2) <= SNAP
      splitWidths.set(target, snapped ? 0.5 : width / bounds.width)
    },
    () => {
      endResize()
      splitWidths.save()
    }
  )
}

/** Counts the saves an open conflict held back; each one makes the bar flash. */
const heldBack = ref(0)

/** Saving an untitled file gives it a path, and its split width goes along. */
async function saveKeepingWidth(write: () => Promise<void>): Promise<void> {
  const before = path.value
  await write()
  if (conflict.value) heldBack.value++
  if (before && path.value && before !== path.value) splitWidths.move(before, path.value)
}

function replay(): void {
  const current = path.value
  setView('preview')
  if (current) void nextTick(() => scroll.restore(current, true))
  typewriterSource.value = draft.value
  typewriter.restart()
}

function adjustFont(delta: number): void {
  settings.fontScale = Math.min(1.6, Math.max(0.8, Number((settings.fontScale + delta).toFixed(2))))
}

const COMMANDS: Record<MenuCommand, () => void> = {
  'new-file': newFile,
  open: openDialog,
  save: () => void saveKeepingWidth(save),
  'save-as': () => void saveKeepingWidth(saveAs),
  find: () => openFind('find'),
  'find-next': () => findStep(1),
  'find-previous': () => findStep(-1),
  replace: () => openFind('replace'),
  'find-everywhere': () => openFind('everywhere'),
  'toggle-split': toggleView,
  'toggle-settings': () => (settingsOpen.value = !settingsOpen.value),
  'toggle-tree': () => (treeOpen.value = !treeOpen.value),
  'close-tab': () => (path.value ? void closeTab(path.value) : window.close()),
  'next-tab': () => cycleTab(1),
  'previous-tab': () => cycleTab(-1),
  'reload-file': () => void reload(),
  'zoom-in': () => adjustFont(0.05),
  'zoom-out': () => adjustFont(-0.05),
  'zoom-reset': () => (settings.fontScale = 1)
}

function onDrop(event: DragEvent): void {
  dragging.value = false
  for (const file of event.dataTransfer?.files ?? []) {
    const filePath = window.mdPreview.pathForFile(file)
    if (!filePath || !isOpenable(filePath)) continue
    void window.mdPreview.read(filePath).then((document) => document && receive(document))
  }
}

/** Links inside rendered markdown belong in the user's browser, not this window. */
function onClick(event: MouseEvent): void {
  const href = (event.target as HTMLElement | null)?.closest('a')?.getAttribute('href')
  if (!href || !/^https?:/i.test(href)) return
  event.preventDefault()
  void window.mdPreview.openExternal(href)
}

/** The window as it should come back on the next launch, unsaved text included. */
const session = (): WindowSession => ({
  tabs: tabs.value.map((tab) => ({
    path: tab.path,
    name: tab.name,
    ...(isUntitled(tab.path) || isTabDirty(tab)
      ? { draft: tab.draft, base: tab.onDisk }
      : { draft: null })
  })),
  active: path.value,
  view: view.value
})

// Until the saved tabs are back, this window's state would overwrite them with nothing.
let restored = false
let sessionTimer: ReturnType<typeof setTimeout> | undefined

function flushSession(): void {
  clearTimeout(sessionTimer)
  if (restored) window.mdPreview.saveSession(session())
}

watch(session, () => {
  clearTimeout(sessionTimer)
  sessionTimer = setTimeout(flushSession, 300)
})

// Typing out a document the user has started editing is only in the way.
watch(draft, () => isTyping.value && typewriter.skip())

// The window title, and with it the native window tab, names the active file.
watchEffect(() => {
  document.title = path.value ? name.value : 'Leaf'
})

watchEffect(() => void window.mdPreview.setTheme(settings.theme))

watchEffect(() => {
  document.documentElement.dataset.theme = isDark.value ? 'dark' : 'light'
})

let disposers: Array<() => void> = []

onMounted(() => {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  systemDark.value = media.matches
  const onScheme = (event: MediaQueryListEvent): boolean => (systemDark.value = event.matches)
  media.addEventListener('change', onScheme)

  void window.mdPreview.restore().then((saved) => {
    saved.tabs.forEach(({ document, draft, conflict }) => {
      open(document, 'tab', draft)
      if (conflict) applyExternal(conflict)
    })
    if (saved.view) setView(saved.view)
    if (saved.active) showTab(saved.active)
    saved.opened.forEach((document) => receiveOpened({ document, preview: true }))
    if (saved.newFile) newFile()
    restored = true
  })
  // Keystrokes still inside the debounce when the window closes.
  window.addEventListener('beforeunload', flushSession)

  disposers = [
    window.mdPreview.onOpened(receiveOpened),
    () => window.removeEventListener('beforeunload', flushSession),
    window.mdPreview.onExternalChange(applyExternal),
    window.mdPreview.onMenuCommand((command) => COMMANDS[command]?.()),
    window.mdPreview.onShowTab((position) => {
      const tab = tabs.value[position - 1]
      if (tab) showTab(tab.path)
    }),
    () => media.removeEventListener('change', onScheme)
  ]
})

onBeforeUnmount(() => disposers.forEach((dispose) => dispose()))
</script>

<template>
  <div
    class="app"
    :class="{ dragging }"
    @click="onClick"
    @dragover.prevent="dragging = true"
    @dragleave="dragging = false"
    @drop.prevent="onDrop"
  >
    <div class="toolbar">
      <TabBar
        :tabs="tabs"
        :active-path="path"
        :is-dirty="isTabDirty"
        @activate="showTab"
        @close="closeTab"
        @new-file="newFile"
      />
      <ViewControls
        :has-file="path !== null"
        :view="view"
        :typing="isTyping"
        :can-replay="settings.renderMode === 'typing'"
        :settings-open="settingsOpen"
        :tree-open="treeOpen"
        @toggle-tree="treeOpen = !treeOpen"
        @toggle-view="toggleView"
        @toggle-settings="settingsOpen = !settingsOpen"
        @replay="replay"
      />
    </div>

    <div v-if="conflict" :key="heldBack" class="banner" role="alert">
      <span>{{ name }} changed on disk while you had unsaved edits.</span>
      <button @click="resolveConflict('disk')">Use disk version</button>
      <button @click="resolveConflict('mine')">Keep mine</button>
    </div>

    <main class="body">
      <FileTree
        v-if="treeOpen"
        :dir="documentFolder"
        :active-path="path"
        @open="openFromTree"
        @navigate="treeFolder = $event"
      />

      <div
        v-if="path !== null"
        class="panes"
        :data-view="view"
        :style="{ '--editor-share': `${editorShare * 100}%` }"
      >
        <EditorPane
          v-if="view !== 'preview'"
          ref="editor"
          v-model="draft"
          class="pane editor-pane"
          :tab-id="active?.id ?? 0"
          :file-name="name"
          :is-dark="isDark"
          :font-scale="settings.fontScale"
          :matches="find.matches.value"
          :active-match="find.activeMatch.value"
          @ready="onEditorReady"
        />
        <div
          v-if="view === 'split'"
          class="divider"
          :data-resizing="resizing"
          :data-centred="editorShare === 0.5"
          role="separator"
          aria-orientation="vertical"
          @pointerdown="startResize"
          @dblclick="centreDivider"
        />
        <PreviewPane
          v-if="view !== 'editor'"
          ref="preview"
          class="pane"
          :content="previewContent"
          :source="draft"
          :language="language"
          :is-dark="isDark"
          :streaming="isTyping"
          :settings="settings"
          :query="find.searching.value"
          :follow="find.followed.value"
          @ready="onPreviewReady"
        />
      </div>
      <EmptyState v-else @open="openDialog" @new-file="newFile" />

      <SettingsPanel v-if="settingsOpen" :settings="settings" @close="settingsOpen = false" />
    </main>

    <FindBar
      v-if="findMode && path !== null"
      ref="findBar"
      v-model:query="findQuery.text"
      v-model:match-case="findQuery.matchCase"
      v-model:replacement="replacement"
      :mode="findMode"
      :total="find.total.value"
      :active-index="find.activeIndex.value"
      :files="find.files.value"
      :active-path="path"
      :active-match="find.activeMatch.value"
      @step="find.step"
      @go-to="find.goTo"
      @replace="find.replace"
      @replace-all="replaceAll"
      @close="closeFind"
    />
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100%;
  position: relative;
}

.app.dragging::after {
  content: '';
  position: absolute;
  inset: 6px;
  border: 2px dashed var(--accent);
  border-radius: 8px;
  pointer-events: none;
}

.toolbar {
  display: flex;
  background: var(--chrome);
  border-bottom: 1px solid var(--chrome-border);
}

.body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.panes {
  display: flex;
  flex: 1;
  min-width: 0;
}

.pane {
  flex: 1;
  min-width: 0;
}

.panes[data-view='split'] .editor-pane {
  flex: 0 0 var(--editor-share);
}

.divider {
  position: relative;
  z-index: 1;
  flex: none;
  width: 1px;
  background: var(--chrome-border);
  cursor: col-resize;
}

.divider::before {
  content: '';
  position: absolute;
  inset: 0 -1px;
  background: color-mix(in srgb, var(--text-dim) 55%, transparent);
  opacity: 0;
  transition: opacity 120ms ease;
}

.divider:hover::before,
.divider[data-resizing='true']::before {
  opacity: 1;
}

/* Shows that the line has settled in the middle. */
.divider[data-resizing='true'][data-centred='true']::before {
  background: var(--accent);
}

/* A wider grip than the visible line. */
.divider::after {
  content: '';
  position: absolute;
  inset: 0 -4px;
}

.banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 14px;
  background: #f7c948;
  color: #3a2c00;
  font-size: 12px;
}

@media (prefers-reduced-motion: no-preference) {
  .banner {
    animation: banner-flash 450ms ease-out;
  }
}

@keyframes banner-flash {
  from {
    background: #ff8a3c;
  }
}

.banner button {
  padding: 3px 10px;
  border: 0;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.14);
  font-size: 11.5px;
  cursor: default;
}
</style>
