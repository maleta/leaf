<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import type { FileMatches, FindMode } from '../composables/useFind'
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
  if (!props.mode.everywhere) return count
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
  props.mode.everywhere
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

const list = ref<HTMLElement | null>(null)
watch(
  () => props.activeMatch,
  () => list.value?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }),
  { flush: 'post' }
)

function onEnter(event: KeyboardEvent): void {
  if (!event.isComposing) emit('step', event.shiftKey ? -1 : 1)
}

function onEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !event.isComposing) emit('close')
}
onMounted(() => {
  focus()
  window.addEventListener('keydown', onEscape)
})
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape))
</script>

<template>
  <div class="find" role="search">
    <div class="line">
      <div class="field">
        <input
          ref="field"
          v-model="query"
          :placeholder="mode.everywhere ? 'Find in all open files' : 'Find'"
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

    <div v-if="mode.replacing" class="line">
      <div class="field">
        <input
          v-model="replacement"
          placeholder="Replace with"
          aria-label="Replace with"
          spellcheck="false"
          @keydown.enter.prevent="!$event.isComposing && emit('replace')"
        />
      </div>
      <button class="action" :disabled="!total" @click="emit('replace')">Replace</button>
      <button class="action" :disabled="!total" @click="emit('replace-all')">
        {{ mode.everywhere ? 'Replace All in Open Files' : 'Replace All' }}
      </button>
    </div>

    <div v-if="results.length" ref="list" class="results scroller">
      <section v-for="file in results" :key="file.path">
        <h4 :title="file.path">
          {{ file.name }} <span>{{ file.count }}</span>
        </h4>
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
      </section>
    </div>
  </div>
</template>

<style scoped>
.find {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: none;
  padding: 6px;
  background: var(--chrome);
  border-bottom: 1px solid var(--chrome-border);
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
  max-height: 34vh;
  margin: 0 -6px -6px;
  padding: 2px 6px 6px;
  border-top: 1px solid var(--chrome-border);
}

h4 {
  margin: 6px 0 2px;
  padding: 0 6px;
  font-size: 12px;
  font-weight: 600;
}

h4 span,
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
