<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import type { FileMatches, FindMode } from '../composables/useFind'
import { followPointer } from '../follow-pointer'
import type { Match, Position } from '../text-search'

const props = defineProps<{
  mode: FindMode
  total: number
  activeIndex: number | null
  files: FileMatches[]
  activePath: string | null
  activeMatch: Match | null
}>()
const query = defineModel<string>('query', { required: true })
const matchCase = defineModel<boolean>('matchCase', { required: true })
const replacement = defineModel<string>('replacement', { required: true })

const emit = defineEmits<{
  step: [direction: 1 | -1]
  'go-to': [path: string, match: Position]
  replace: []
  'replace-all': []
  close: []
}>()

const field = ref<HTMLInputElement | null>(null)

function focus(): void {
  field.value?.focus()
  field.value?.select()
}
defineExpose({ focus })

const status = computed(() => {
  if (!query.value) return ''
  if (!props.total) return 'No results'
  const count =
    props.activeIndex === null
      ? `${props.total} ${props.total === 1 ? 'match' : 'matches'}`
      : `${props.activeIndex + 1} of ${props.total}`
  if (props.mode !== 'everywhere') return count
  return `${count} in ${props.files.length} ${props.files.length === 1 ? 'file' : 'files'}`
})

const LISTED_PER_FILE = 200
const LEAD = 40
const TAIL = 160

/** A match with the part of its line around it. */
function excerpt(text: string, match: Match): { before: string; found: string; after: string } {
  const lineStart = match.from - match.column
  const start = Math.max(lineStart, match.from - LEAD)
  const [after] = text.slice(match.to, match.to + TAIL).split(/[\r\n]/, 1)
  return {
    before: (start > lineStart ? '…' : '') + text.slice(start, match.from).trimStart(),
    found: text.slice(match.from, match.to),
    after
  }
}

const results = computed(() =>
  props.mode === 'everywhere'
    ? props.files.map(({ tab, matches }) => ({
        path: tab.path,
        name: tab.name,
        count: matches.length,
        rows: matches
          .slice(0, LISTED_PER_FILE)
          .map((match) => ({ match, ...excerpt(tab.draft, match) }))
      }))
    : []
)

const folded = reactive(new Set<string>())

/** The active match has no row of its own, in a folded file or past the rows that are listed. */
function activeUnlisted(file: { path: string; rows: { match: Match }[] }): boolean {
  const { activeMatch } = props
  if (!activeMatch) return false
  return folded.has(file.path) || !file.rows.some(({ match }) => match === activeMatch)
}

function toggleFile(path: string): void {
  if (!folded.delete(path)) folded.add(path)
}

const HEIGHT_KEY = 'leaf.find-results-height'
const DEFAULT_HEIGHT = 240
const MIN_HEIGHT = 72
/** The share of the window the results may take, so that the document never disappears. */
const MAX_SHARE = 0.7
/** Height kept for the toolbar, the search fields and a few lines of the document, in pixels. */
const RESERVED = 232

const height = ref(Number(localStorage.getItem(HEIGHT_KEY)) || DEFAULT_HEIGHT)
const resizing = ref(false)

function startResize(event: PointerEvent): void {
  if (!list.value) return
  const bottom = event.clientY + list.value.offsetHeight
  resizing.value = true
  followPointer(
    event,
    (moved) => {
      const most = Math.min(window.innerHeight * MAX_SHARE, window.innerHeight - RESERVED)
      height.value = Math.round(Math.min(most, Math.max(MIN_HEIGHT, bottom - moved.clientY)))
    },
    () => {
      resizing.value = false
      localStorage.setItem(HEIGHT_KEY, String(height.value))
    }
  )
}

function resetHeight(): void {
  height.value = DEFAULT_HEIGHT
  localStorage.removeItem(HEIGHT_KEY)
}

const list = ref<HTMLElement | null>(null)
watch(
  () => props.activeMatch,
  () => list.value?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }),
  { flush: 'post' }
)

function onEnter(event: KeyboardEvent): void {
  if (!event.isComposing) emit('step', event.shiftKey ? -1 : 1)
}

function onEnterReplacement(event: KeyboardEvent): void {
  if (event.shiftKey) onEnter(event)
  else if (!event.isComposing) emit('replace')
}

function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing) return
  // A code block or table shown full screen closes first.
  if (!document.querySelector('[data-stream-markdown="modal-body"]')) emit('close')
}
onMounted(() => {
  focus()
  window.addEventListener('keydown', onEscape)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape))
</script>

<template>
  <div class="find" role="search">
    <template v-if="results.length">
      <div
        class="handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize results"
        :data-resizing="resizing"
        @pointerdown="startResize"
        @dblclick="resetHeight"
      />
      <div
        ref="list"
        class="results scroller"
        :style="{
          height: `${height}px`,
          maxHeight: `min(${MAX_SHARE * 100}vh, 100vh - ${RESERVED}px)`
        }"
      >
        <section v-for="file in results" :key="file.path">
          <button
            class="file"
            :title="file.path"
            :aria-expanded="!folded.has(file.path)"
            :data-active="file.path === activePath && activeUnlisted(file)"
            @click="toggleFile(file.path)"
          >
            <span class="caret">▸</span>{{ file.name }} <span class="count">{{ file.count }}</span>
          </button>
          <template v-if="!folded.has(file.path)">
            <button
              v-for="row in file.rows"
              :key="row.match.from"
              class="result"
              :data-active="file.path === activePath && row.match === activeMatch"
              @click="emit('go-to', file.path, row.match)"
            >
              <span class="number">{{ row.match.line }}</span>
              <span class="text">{{ row.before }}<mark>{{ row.found }}</mark>{{ row.after }}</span>
            </button>
            <p v-if="file.count > file.rows.length">
              {{ file.count - file.rows.length }} more in this file
            </p>
          </template>
        </section>
      </div>
    </template>

    <div class="line">
      <div class="field">
        <input
          ref="field"
          v-model="query"
          :placeholder="mode === 'everywhere' ? 'Find in all open files' : 'Find'"
          aria-label="Find"
          spellcheck="false"
          @keydown.enter.prevent="onEnter"
        />
        <button
          class="case"
          :aria-pressed="matchCase"
          aria-label="Match case"
          title="Match case"
          @click="matchCase = !matchCase"
        >
          Aa
        </button>
      </div>
      <button
        class="icon-button"
        :disabled="!total"
        aria-label="Previous match"
        title="Previous match (⇧↩)"
        @click="emit('step', -1)"
      >
        <AppIcon name="up" />
      </button>
      <button
        class="icon-button"
        :disabled="!total"
        aria-label="Next match"
        title="Next match (↩)"
        @click="emit('step', 1)"
      >
        <AppIcon name="down" />
      </button>
      <span class="status" role="status">{{ status }}</span>
      <button class="icon-button" aria-label="Close find" title="Close (esc)" @click="emit('close')">
        <AppIcon name="close" />
      </button>
    </div>

    <div v-if="mode !== 'find'" class="line">
      <div class="field">
        <input
          v-model="replacement"
          placeholder="Replace with"
          aria-label="Replace with"
          spellcheck="false"
          @keydown.enter.prevent="onEnterReplacement"
        />
      </div>
      <button class="action" :disabled="!total" @click="emit('replace')">Replace</button>
      <button class="action" :disabled="!total" @click="emit('replace-all')">
        {{ mode === 'everywhere' ? 'Replace All in Open Files' : 'Replace All' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.find {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: none;
  padding: 6px;
  background: var(--chrome);
  border-top: 1px solid var(--chrome-border);
}

/* The line between the document and the results, with a wider grip than what shows. */
.handle {
  position: absolute;
  inset: -4px 0 auto;
  z-index: 2;
  height: 8px;
  cursor: row-resize;
}

.handle::before {
  content: '';
  position: absolute;
  inset: 2px 0 auto;
  height: 3px;
  background: color-mix(in srgb, var(--text-dim) 55%, transparent);
  opacity: 0;
  transition: opacity 120ms ease;
}

.handle:hover::before,
.handle[data-resizing='true']::before {
  opacity: 1;
}

.line {
  display: flex;
  align-items: center;
  gap: 4px;
}

.field {
  display: flex;
  align-items: center;
  width: 320px;
  min-width: 0;
  height: 26px;
  padding-right: 3px;
  border: 1px solid var(--chrome-border);
  border-radius: 6px;
  background: var(--surface);
}

.field:focus-within {
  border-color: var(--accent);
}

input {
  flex: 1;
  min-width: 0;
  padding: 0 8px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 12.5px;
}

.case {
  padding: 0 5px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-dim);
  font-size: 11.5px;
  line-height: 18px;
}

.case:hover {
  background: var(--hover);
}

.case[aria-pressed='true'] {
  background: var(--accent);
  color: #fff;
}

.icon-button:disabled,
.action:disabled {
  opacity: 0.4;
  pointer-events: none;
}

.status {
  flex: 1;
  min-width: 0;
  padding-left: 6px;
  color: var(--text-dim);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.action {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: var(--active);
  font-size: 12px;
  white-space: nowrap;
}

.action:hover {
  background: var(--active-hover);
}

.results {
  margin: -6px -6px 0;
  padding: 0 6px 6px;
  border-bottom: 1px solid var(--chrome-border);
}

/* Stays in sight while its matches scroll by, so a long file can be folded from anywhere in it. */
.file {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: baseline;
  gap: 6px;
  width: 100%;
  padding: 5px 6px 4px;
  border: 0;
  background: var(--chrome);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
}

.file:hover .caret {
  color: var(--text);
}

.file[data-active='true'] {
  border-radius: 5px;
  background: color-mix(in srgb, var(--text) 11%, var(--chrome));
}

.caret {
  width: 1em;
  flex: none;
  color: var(--text-dim);
  font-size: 0.8em;
  text-align: center;
  transition: transform 0.12s ease;
}

.file[aria-expanded='true'] .caret {
  transform: rotate(90deg);
}

.count,
.results p {
  color: var(--text-dim);
  font-weight: 400;
}

.results p {
  margin: 2px 0 0;
  padding: 0 6px;
  font-size: 11.5px;
}

.result {
  /* The file's name sticks to the top of the list and would cover the row. */
  scroll-margin-top: 28px;
  display: flex;
  gap: 10px;
  width: 100%;
  padding: 2px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  font: 12px/1.5 'SF Mono', ui-monospace, Menlo, monospace;
  text-align: left;
}

.result:hover {
  background: var(--hover);
}

.result[data-active='true'] {
  background: var(--active);
}

.number {
  min-width: 3.5em;
  flex: none;
  text-align: right;
  color: var(--text-dim);
}

.text {
  min-width: 0;
  white-space: pre;
  overflow: hidden;
  text-overflow: ellipsis;
}

mark {
  border-radius: 2px;
  background: var(--find-match);
  color: inherit;
}
</style>
