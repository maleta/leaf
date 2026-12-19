<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Compartment,
  EditorState,
  StateEffect,
  type ChangeSpec,
  type Extension
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  highlightActiveLine,
  lineNumbers,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { textLanguage } from '../../../shared/types'
import type { Match, Position } from '../text-search'

const props = defineProps<{
  modelValue: string
  /** Identifies the document; another one gets an undo history of its own. */
  tabId: number
  fileName: string
  isDark: boolean
  fontScale: number
  /** Search results to highlight, in document order. */
  matches: Match[]
  activeMatch: Match | null
}>()
const emit = defineEmits<{
  'update:modelValue': [value: string]
  ready: [scroller: HTMLElement]
}>()

const host = ref<HTMLElement | null>(null)
let view: EditorView | undefined

/** Colours come from CSS variables so the editor follows the app theme. */
const highlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--syntax-heading)', fontWeight: '650' },
  { tag: tags.strong, color: 'var(--syntax-strong)', fontWeight: '650' },
  { tag: tags.emphasis, color: 'var(--syntax-strong)', fontStyle: 'italic' },
  { tag: tags.link, color: 'var(--accent)' },
  { tag: tags.url, color: 'var(--accent)', textDecoration: 'underline' },
  { tag: tags.monospace, color: 'var(--syntax-code)' },
  { tag: tags.quote, color: 'var(--text-dim)', fontStyle: 'italic' },
  { tag: tags.list, color: 'var(--syntax-punct)' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.processingInstruction, tags.meta], color: 'var(--syntax-punct)' },
  { tag: tags.propertyName, color: 'var(--syntax-heading)' },
  { tag: tags.string, color: 'var(--syntax-code)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--syntax-strong)' }
])

const language = new Compartment()
const appearance = new Compartment()

/** Markdown is bundled; other grammars load on demand, and plain text has none. */
async function loadLanguage(fileName: string): Promise<Extension> {
  if (textLanguage(fileName) === null) return markdown({ codeLanguages: languages })
  const description = LanguageDescription.matchFilename(languages, fileName)
  return description ? await description.load() : []
}

async function applyLanguage(): Promise<void> {
  const fileName = props.fileName
  const extension = await loadLanguage(fileName)
  // The file may have changed, or the view been rebuilt, while the grammar loaded.
  if (!view || fileName !== props.fileName) return
  view.dispatch({ effects: language.reconfigure(extension) })
}

const matchesChanged = StateEffect.define<null>()

/** Only the matches on screen are decorated, so a common word in a long file stays cheap. */
function visibleMatches({ visibleRanges, state: { doc } }: EditorView): DecorationSet {
  const marks = visibleRanges.flatMap(({ from, to }) => {
    const first = doc.lineAt(from).number
    const last = doc.lineAt(to).number
    return props.matches.flatMap((match) => {
      if (match.line < first || match.line > last) return []
      const start = doc.line(match.line).from + match.column
      const end = start + match.to - match.from
      if (end < from || start > to) return []
      const name = match === props.activeMatch ? 'find-match find-active' : 'find-match'
      return Decoration.mark({ class: name }).range(start, end)
    })
  })
  return Decoration.set(marks, true)
}

const searchHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = visibleMatches(view)
    }

    update(update: ViewUpdate): void {
      // The matches for an edited text arrive with the next render; until then the old ones move along.
      if (update.docChanged) this.decorations = this.decorations.map(update.changes)
      else if (
        update.viewportChanged ||
        update.transactions.some((transaction) =>
          transaction.effects.some((effect) => effect.is(matchesChanged))
        )
      ) {
        this.decorations = visibleMatches(update.view)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

const theme = (isDark: boolean): Extension =>
  EditorView.theme(
    {
      '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--text)' },
      '.cm-scroller': {
        fontFamily: "'SF Mono', ui-monospace, Menlo, monospace",
        lineHeight: '1.65',
        padding: '18px 0 60px'
      },
      '.cm-content': { caretColor: 'var(--accent)' },
      '.cm-gutters': {
        backgroundColor: 'transparent',
        color: 'var(--text-dim)',
        border: 'none',
        opacity: '0.5'
      },
      '.cm-activeLine': { backgroundColor: 'var(--hover)' },
      '.cm-cursor': { borderLeftColor: 'var(--accent)' },
      '&.cm-focused': { outline: 'none' },
      '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
        backgroundColor: isDark ? 'rgba(91,140,255,0.28)' : 'rgba(47,109,246,0.18)'
      }
    },
    { dark: isDark }
  )

/** Set while the document is brought in line with `modelValue`, which is no edit to report back. */
let receiving = false
/** The text last reported, to recognise it when it comes back as `modelValue`. */
let reported: string | null = null
/** What ends the lines of the file; inside the editor it is always \n. */
let lineBreak = '\n'

/** The more common line ending, which a file that mixes them gets throughout once it is edited. */
function lineBreakOf(text: string): string {
  const all = text.split('\n').length - 1
  const windows = text.split('\r\n').length - 1
  return windows > all - windows ? '\r\n' : '\n'
}

/** The one change that turns a text into another; `at` is where the text starts in the document. */
function difference(text: string, next: string, at: number): ChangeSpec {
  const shortest = Math.min(text.length, next.length)
  let start = 0
  while (start < shortest && text[start] === next[start]) start++
  let end = 0
  while (end < shortest - start && text.at(-1 - end) === next.at(-1 - end)) end++
  return { from: at + start, to: at + text.length - end, insert: next.slice(start, next.length - end) }
}

/** Goes line by line while the lines pair up, so that what lies between two replacements stays put. */
function differences(text: string, next: string): ChangeSpec[] {
  const lines = text.split('\n')
  const nextLines = next.split('\n')
  if (lines.length !== nextLines.length) return [difference(text, next, 0)]
  const changes: ChangeSpec[] = []
  let at = 0
  lines.forEach((line, index) => {
    if (line !== nextLines[index]) changes.push(difference(line, nextLines[index], at))
    at += line.length + 1
  })
  return changes
}

function createState(): EditorState {
  reported = null
  lineBreak = lineBreakOf(props.modelValue)
  return EditorState.create({
    doc: props.modelValue,
    extensions: [
      lineNumbers(),
      history(),
      highlightActiveLine(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      language.of([]),
      syntaxHighlighting(highlight),
      EditorView.lineWrapping,
      appearance.of(theme(props.isDark)),
      searchHighlight,
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || receiving) return
        reported = update.state.doc.sliceString(0, undefined, lineBreak)
        emit('update:modelValue', reported)
      })
    ]
  })
}

function build(): void {
  if (!host.value) return
  view?.destroy()
  view = new EditorView({ parent: host.value, state: createState() })
  emit('ready', view.scrollDOM)
  void applyLanguage()
}

onMounted(build)
onBeforeUnmount(() => view?.destroy())

watch(
  () => props.isDark,
  (isDark) => view?.dispatch({ effects: appearance.reconfigure(theme(isDark)) })
)
watch(() => props.fileName, applyLanguage)

watch(
  () => [props.modelValue, props.tabId] as const,
  ([value, tabId], [, previousId]) => {
    if (!view) return
    if (tabId !== previousId) {
      // With a shared history, undo would bring the previous file's text into this one.
      view.setState(createState())
      void applyLanguage()
      return
    }
    if (value === reported) return
    reported = null
    lineBreak = lineBreakOf(value)
    const current = view.state.doc.toString()
    const next = value.replace(/\r\n?/g, '\n')
    if (next === current) return
    // Changing only what differs keeps the cursor and the scroll position across a replace. A
    // selection would stretch over the changes, for the next key to delete.
    const changes = view.state.changes(differences(current, next))
    const cursor = changes.mapPos(view.state.selection.main.head, -1)
    receiving = true
    view.dispatch({ changes, selection: { anchor: cursor } })
    receiving = false
  }
)

watch(
  () => [props.matches, props.activeMatch],
  () => view?.dispatch({ effects: matchesChanged.of(null) }),
  { flush: 'post' }
)

function cursor(): Position {
  if (!view) return { line: 1, column: 0 }
  const { from } = view.state.selection.main
  const line = view.state.doc.lineAt(from)
  return { line: line.number, column: from - line.from }
}

/** Selects a match and scrolls to it, leaving the focus where it is. */
function reveal(match: Match): void {
  if (!view) return
  const from = view.state.doc.line(match.line).from + match.column
  view.dispatch({
    selection: { anchor: from, head: from + match.to - match.from },
    effects: EditorView.scrollIntoView(from, { y: 'nearest', yMargin: 100 })
  })
}

defineExpose({ focus: () => view?.focus(), cursor, reveal })
</script>

<template>
  <div ref="host" class="editor" :style="{ fontSize: `${13 * fontScale}px` }" />
</template>

<style scoped>
.editor {
  height: 100%;
  overflow: hidden;
}
</style>
