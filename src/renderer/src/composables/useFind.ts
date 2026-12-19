import { computed, nextTick, reactive, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { ViewMode } from '../../../shared/types'
import {
  counterpart,
  findMatches,
  firstMatchFrom,
  replaceMatches,
  type LocatedMatch,
  type Match,
  type Position,
  type SearchQuery
} from '../text-search'
import type { Tab } from './useDocument'

/** `everywhere` finds and replaces in every open tab, the others only in the active one. */
export type FindMode = 'find' | 'replace' | 'everywhere'

export interface FileMatches {
  tab: Tab
  matches: Match[]
}

/** What the search needs from the editor. */
export interface EditorSearch {
  cursor: () => Position
  reveal: (match: Match) => void
}

/** What the search needs from the preview. */
export interface PreviewSearch {
  total: number
  active: number | null
  mark: () => boolean
  locate: () => LocatedMatch | null
  seek: () => void
  step: (direction: 1 | -1) => void
  reveal: () => void
  reset: () => void
}

interface Options {
  tabs: Ref<Tab[]>
  path: Ref<string | null>
  view: Ref<ViewMode>
  editor: Ref<EditorSearch | null>
  preview: Ref<PreviewSearch | null>
  /** Switches to another tab, leaving it scrolled to the top. */
  showTab: (path: string) => void
  /** Stops a remembered scroll position from being restored over a match. */
  cancelRestore: () => void
}

export interface Find {
  mode: Ref<FindMode | null>
  query: SearchQuery
  replacement: Ref<string>
  /** The query while there is something to look for. */
  searching: ComputedRef<SearchQuery | null>
  files: ComputedRef<FileMatches[]>
  /** The active tab's matches. */
  matches: ComputedRef<Match[]>
  activeMatch: ComputedRef<Match | null>
  /** The match the preview mirrors; undefined while it searches its own rendered text. */
  followed: ComputedRef<LocatedMatch | null | undefined>
  total: ComputedRef<number>
  activeIndex: ComputedRef<number | null>
  open: (mode: FindMode) => void
  close: () => void
  step: (direction: 1 | -1) => void
  goTo: (path: string, match: Position) => void
  replace: () => void
  replaceAll: () => void
}

/**
 * Find and replace over the source of the open tabs. Only a plain find in the rendered view
 * is left to the preview, so that it stops at nothing the reader cannot see.
 */
export function useFind({ tabs, path, view, editor, preview, showTab, cancelRestore }: Options): Find {
  const mode = ref<FindMode | null>(null)
  const query = reactive<SearchQuery>({ text: '', matchCase: false })
  const replacement = ref('')
  type Place = Position & { path: string }
  const place = ref<Place | null>(null)
  /** Where a changed query is looked up from: where the search was opened, or last stepped to. */
  let origin: Place | null = null
  /** The search was called up from the preview and has yet to find its place in the source. */
  let fromPreview = false

  const searching = computed(() => (mode.value && query.text ? { ...query } : null))
  const inSource = computed(() => view.value !== 'preview' || mode.value !== 'find')

  const files = computed((): FileMatches[] => {
    const wanted = searching.value
    if (!wanted || !inSource.value) return []
    return tabs.value
      .filter((tab) => mode.value === 'everywhere' || tab.path === path.value)
      .map((tab) => ({ tab, matches: findMatches(tab.draft, wanted) }))
      .filter(({ matches }) => matches.length > 0)
  })
  const count = (list: FileMatches[]): number =>
    list.reduce((sum, { matches }) => sum + matches.length, 0)

  const matches = computed(
    () => files.value.find(({ tab }) => tab.path === path.value)?.matches ?? []
  )
  /** How many matches the tabs before the active one hold. */
  const before = computed(() => {
    const order = tabs.value.findIndex((tab) => tab.path === path.value)
    const earlier = new Set(tabs.value.slice(0, order).map((tab) => tab.path))
    return count(files.value.filter(({ tab }) => earlier.has(tab.path)))
  })
  const placeInFile = computed(() => {
    if (!place.value || place.value.path !== path.value) return null
    const index = firstMatchFrom(matches.value, place.value)
    return index < matches.value.length ? index : null
  })
  const activeMatch = computed(() =>
    placeInFile.value === null ? null : matches.value[placeInFile.value]
  )

  const total = computed(() =>
    inSource.value ? count(files.value) : (preview.value?.total ?? 0)
  )
  const activeIndex = computed(() => {
    if (!inSource.value) return preview.value?.active ?? null
    return placeInFile.value === null ? null : before.value + placeInFile.value
  })
  const followed = computed(() => {
    if (!inSource.value) return undefined
    if (!activeMatch.value || placeInFile.value === null) return null
    const text = tabs.value.find((tab) => tab.path === path.value)?.draft ?? ''
    return { text, match: activeMatch.value, rank: placeInFile.value / matches.value.length }
  })

  async function goTo(tabPath: string, { line, column }: Position): Promise<void> {
    if (tabPath !== path.value) showTab(tabPath)
    place.value = { path: tabPath, line, column }
    // The panes take over the new text and matches on the next render.
    await nextTick()
    cancelRestore()
    if (activeMatch.value) editor.value?.reveal(activeMatch.value)
    preview.value?.reveal()
  }

  function goToIndex(index: number): void {
    let rest = (index + total.value) % total.value
    for (const { tab, matches } of files.value) {
      if (rest < matches.length) return void goTo(tab.path, matches[rest])
      rest -= matches.length
    }
  }

  /** Where the next search step starts when no match is active. */
  function start(): Position {
    if (place.value && place.value.path === path.value) return place.value
    return editor.value?.cursor() ?? { line: 1, column: 0 }
  }

  /** The source match for the one the reader had in front of them in the preview. */
  function placeInPreview(): Position | null {
    const seen = preview.value?.locate()
    const text = tabs.value.find((tab) => tab.path === path.value)?.draft
    const index = seen && text !== undefined ? counterpart(seen, text, matches.value) : null
    return index === null ? null : matches.value[index]
  }

  function findOrigin(): Position {
    if (origin?.path === path.value) return origin
    const seen = fromPreview ? placeInPreview() : null
    const { line, column } = seen ?? start()
    // Nothing to go by in the preview yet, so the next query gets another try.
    if (path.value !== null && (seen || !fromPreview)) origin = { path: path.value, line, column }
    return { line, column }
  }

  const indexFrom = (position: Position): number =>
    before.value + firstMatchFrom(matches.value, position)

  function step(direction: 1 | -1): void {
    origin = null
    fromPreview = false
    if (!inSource.value) return preview.value?.step(direction)
    if (!total.value) return
    if (activeIndex.value !== null) return goToIndex(activeIndex.value + direction)
    goToIndex(indexFrom(start()) - (direction === 1 ? 0 : 1))
  }

  function open(next: FindMode): void {
    const selected = window.getSelection()?.toString() ?? ''
    // From inside the search fields the search carries on where it is.
    if (!(document.activeElement instanceof HTMLInputElement)) {
      place.value = null
      origin = null
      fromPreview = preview.value?.mark() || view.value === 'preview'
      if (selected && !/[\r\n]/.test(selected)) query.text = selected
    }
    mode.value = next
  }

  function replace(): void {
    const match = activeMatch.value
    const tab = tabs.value.find(({ path: tabPath }) => tabPath === path.value)
    if (!match || !tab) return step(1)
    tab.draft = tab.draft.slice(0, match.from) + replacement.value + tab.draft.slice(match.to)
    const after = { line: match.line, column: match.column + replacement.value.length }
    place.value = { path: tab.path, ...after }
    origin = null
    if (total.value) goToIndex(indexFrom(after))
  }

  function replaceAll(): void {
    const wanted = searching.value
    if (!wanted) return
    for (const { tab } of files.value) {
      tab.draft = replaceMatches(tab.draft, wanted, replacement.value)
    }
  }

  watch(path, () => preview.value?.reset())

  // Searching every tab only lists the matches, so that typing does not flip through files.
  watch(
    searching,
    async (wanted) => {
      if (!wanted || mode.value === 'everywhere') return
      // The preview only starts reading its text once this update is through.
      await nextTick()
      if (searching.value !== wanted) return
      if (!inSource.value) {
        cancelRestore()
        preview.value?.seek()
        return
      }
      if (total.value) goToIndex(indexFrom(findOrigin()))
    },
    { flush: 'post' }
  )

  return {
    mode,
    query,
    replacement,
    searching,
    files,
    matches,
    activeMatch,
    followed,
    total,
    activeIndex,
    open,
    close: () => void (mode.value = null),
    step,
    goTo: (tabPath, match) => void goTo(tabPath, match),
    replace,
    replaceAll
  }
}
