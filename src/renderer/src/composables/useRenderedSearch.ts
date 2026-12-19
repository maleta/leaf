import {
  computed,
  nextTick,
  onBeforeUnmount,
  provide,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref,
  type ShallowRef
} from 'vue'
import { readTree, type JsonRecord, type TreeCell } from '../json-records'
import { liveRange, rangeOf, readRenderedText, type RenderedText } from '../rendered-text'
import {
  counterpart,
  findMatches,
  type LocatedMatch,
  type Match,
  type SearchQuery
} from '../text-search'

/** The containers the JSON tree has to expand for the active match to show. */
export const EXPANDED: InjectionKey<ShallowRef<Set<object>>> = Symbol('expanded')

export interface RenderedSearch {
  total: ComputedRef<number>
  active: ComputedRef<number | null>
  /**
   * Notes where the reader is: at the selection, or else at the top of the pane. Returns whether
   * the selection is in here.
   */
  mark: () => boolean
  /** The first match from the marked place. */
  locate: () => LocatedMatch | null
  /** Goes to the first match from the marked place. */
  seek: () => void
  step: (direction: 1 | -1) => void
  /** Brings the active match into view and keeps it there while the document finishes rendering. */
  reveal: () => void
  /** Drops the active match, for a document that has just been swapped in. */
  reset: () => void
  isSettling: () => boolean
}

interface Options {
  query: () => SearchQuery | null
  /** The source match to show as active, or undefined for the preview to step through its own. */
  follow: () => LocatedMatch | null | undefined
  /** Set when the document is shown as a JSON tree. */
  records: () => JsonRecord[] | null
}

const SETTLE_MS = 1000
const EDGE = 40
const CONTENT = '.stream-markdown, .json-tree'

/** Where text starts to be readable; a plain-text file keeps its header over the top of the pane. */
function readingTop(pane: HTMLElement): number {
  const header = pane.matches('.verbatim') ? pane.querySelector('.code-block-header') : null
  return Math.max(pane.getBoundingClientRect().top, header?.getBoundingClientRect().bottom ?? 0)
}

/** Finds text in the rendered document and highlights it without touching the DOM. */
export function useRenderedSearch(root: Ref<HTMLElement | null>, options: Options): RenderedSearch {
  const rendered = shallowRef<RenderedText | null>(null)
  const expanded = shallowRef(new Set<object>())
  provide(EXPANDED, expanded)

  const find = (text: string | undefined): Match[] => {
    const query = options.query()
    return query && text ? findMatches(text, query, true) : []
  }
  const searching = computed(() => options.query() !== null)
  const tree = computed(() => {
    const records = searching.value ? options.records() : null
    return records && readTree(records)
  })
  const visible = computed(() => find(rendered.value?.text))
  /** A tree is searched through its data, since its collapsed branches are not in the DOM. */
  const matches = computed(() => (tree.value ? find(tree.value.text) : visible.value))

  const own = ref<number | null>(null)
  const active = computed(() => {
    const source = options.follow()
    if (source === undefined) {
      return own.value !== null && own.value < matches.value.length ? own.value : null
    }
    const text = (tree.value ?? rendered.value)?.text
    return source && text ? counterpart(source, text, matches.value) : null
  })

  /** Where the match last stepped to starts; a changed query is looked up from there. */
  let lastFrom: number | null = null
  let settleUntil = 0
  let frame = 0
  /** A place in the DOM rather than in the text, so that it outlives a new query or layout. */
  let marked: { node: Node; offset: number } | null = null

  const activeCell = (): TreeCell | undefined => {
    const match = active.value === null ? undefined : matches.value[active.value]
    return match && tree.value?.cells.findLast((cell) => cell.start <= match.from)
  }

  function activeBounds(): StaticRangeInit | null {
    if (active.value === null || !root.value) return null
    const match = matches.value[active.value]
    if (!tree.value) return rendered.value && rangeOf(rendered.value, match)

    const cell = activeCell()
    if (!cell) return null
    const record = root.value.querySelectorAll('.record')[cell.record] ?? root.value
    const element = record
      .querySelector(`.row[data-path="${CSS.escape(cell.path)}"]`)
      ?.querySelector(`.${cell.part}`)
    if (!element) return null
    return rangeOf(readRenderedText(element), {
      from: match.from - cell.start,
      to: match.to - cell.start
    })
  }

  function refresh(): void {
    cancelAnimationFrame(frame)
    frame = 0
    const kept = own.value === null || tree.value ? null : activeBounds()
    const content = root.value?.querySelector(CONTENT)
    rendered.value = content ? readRenderedText(content) : null
    if (!kept || !rendered.value) return
    // Text that rendered late, such as a diagram, shifts the order of the matches after it.
    const node = rendered.value.nodes.indexOf(kept.startContainer as Text)
    if (node < 0) return
    const from = rendered.value.starts[node] + kept.startOffset
    const index = visible.value.findIndex((match) => match.from === from)
    if (index < 0) return
    own.value = index
    if (lastFrom !== null) lastFrom = from
  }

  /** Reads changes to the DOM that are still waiting for their frame. */
  function catchUp(): void {
    if (observer.takeRecords().length || frame) refresh()
  }

  const observer = new MutationObserver(() => {
    frame ||= requestAnimationFrame(() => {
      refresh()
      if (performance.now() > settleUntil) return
      // The text to find may only have been rendered now.
      if (active.value === null && options.follow() === undefined) seek()
      else void settle()
    })
  })

  function scrollToActive(): void {
    const pane = root.value
    const bounds = activeBounds()
    if (!pane || !bounds) return
    // Reaches into code blocks, which scroll sideways on their own.
    bounds.startContainer.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const match = liveRange(bounds).getBoundingClientRect()
    const top = readingTop(pane)
    const { bottom } = pane.getBoundingClientRect()
    if (match.top < top + EDGE || match.bottom > bottom - EDGE) {
      pane.scrollTop += match.top - (top + bottom) / 2
    }
  }

  async function settle(): Promise<void> {
    const cell = activeCell()
    if (cell) {
      expanded.value = new Set(cell.ancestors)
      await nextTick()
    }
    catchUp()
    scrollToActive()
  }

  const isSettling = (): boolean => performance.now() < settleUntil && active.value !== null
  const stopSettling = (): void => void (settleUntil = 0)
  const forgetPlace = (): void => {
    lastFrom = null
    marked = null
  }

  function reveal(): void {
    settleUntil = performance.now() + SETTLE_MS
    void settle()
  }

  function firstVisible(): typeof marked {
    const pane = root.value
    const content = pane?.querySelector(CONTENT)
    if (!pane || !content) return null
    const top = readingTop(pane)
    const row = [...content.querySelectorAll('.row[data-path]')].find(
      (element) => element.getBoundingClientRect().bottom > top
    )
    if (row) return { node: row, offset: 0 }
    const range = document.createRange()
    const node = (rendered.value ?? readRenderedText(content)).nodes.find((text) => {
      range.selectNodeContents(text)
      return range.getBoundingClientRect().bottom > top
    })
    return node ? { node, offset: 0 } : null
  }

  function mark(): boolean {
    const selection = window.getSelection()
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null
    const inside = range !== null && !!root.value?.contains(range.startContainer)
    marked = inside
      ? { node: range.startContainer, offset: range.startOffset }
      : firstVisible()
    lastFrom = null
    return inside
  }

  /** Offset of the marked place in the text that is searched. */
  function markedOffset(): number {
    const place = marked ?? firstVisible()
    if (!place) return 0
    if (tree.value) {
      const row = (place.node instanceof Element ? place.node : place.node.parentElement)?.closest<HTMLElement>('.row')
      const path = row?.dataset.path
      if (!row || path === undefined) return 0
      const line = row.closest('.record')
      const record = line ? [...root.value!.querySelectorAll('.record')].indexOf(line) : 0
      const within = (cell: TreeCell): boolean =>
        cell.path === path || !path || cell.path.startsWith(`${path}.`) || cell.path.startsWith(`${path}[`)
      return tree.value.cells.find((cell) => cell.record === record && within(cell))?.start ?? 0
    }
    if (!rendered.value) return 0
    const { nodes, starts } = rendered.value
    const index = nodes.findIndex((node) => node === place.node || place.node.contains(node))
    return index < 0 ? 0 : starts[index] + (nodes[index] === place.node ? place.offset : 0)
  }

  function firstIndex(): number | null {
    if (!matches.value.length) return null
    const start = lastFrom ?? markedOffset()
    return Math.max(0, matches.value.findIndex((match) => match.from >= start))
  }

  function locate(): LocatedMatch | null {
    catchUp()
    const index = firstIndex()
    const text = (tree.value ?? rendered.value)?.text
    if (index === null || text === undefined) return null
    return { text, match: matches.value[index], rank: index / matches.value.length }
  }

  function seek(): void {
    catchUp()
    settleUntil = performance.now() + SETTLE_MS
    const index = firstIndex()
    own.value = index
    if (index !== null) reveal()
  }

  function reset(): void {
    own.value = null
    lastFrom = null
    settleUntil = 0
  }

  function step(direction: 1 | -1): void {
    const count = matches.value.length
    if (active.value === null) seek()
    else {
      own.value = (active.value + direction + count) % count
      lastFrom = matches.value[own.value].from
      reveal()
    }
  }

  function paint(): void {
    const all = new Highlight()
    const text = rendered.value
    if (text) visible.value.forEach((match) => all.add(new StaticRange(rangeOf(text, match))))
    const bounds = activeBounds()
    const current = bounds ? new Highlight(new StaticRange(bounds)) : new Highlight()
    current.priority = 1
    CSS.highlights.set('find-match', all)
    CSS.highlights.set('find-active', current)
  }

  function stop(): void {
    observer.disconnect()
    cancelAnimationFrame(frame)
    frame = 0
    window.removeEventListener('wheel', stopSettling, true)
    window.removeEventListener('pointerdown', stopSettling, true)
    window.removeEventListener('keydown', stopSettling, true)
    root.value?.removeEventListener('wheel', forgetPlace)
    root.value?.removeEventListener('pointerdown', forgetPlace)
    CSS.highlights.delete('find-match')
    CSS.highlights.delete('find-active')
  }

  function start(): void {
    if (!root.value) return
    refresh()
    observer.observe(root.value, {
      childList: true,
      characterData: true,
      subtree: true,
      attributeFilter: ['open', 'data-collapsed']
    })
    window.addEventListener('wheel', stopSettling, { capture: true, passive: true })
    window.addEventListener('pointerdown', stopSettling, true)
    window.addEventListener('keydown', stopSettling, true)
    root.value.addEventListener('wheel', forgetPlace, { passive: true })
    root.value.addEventListener('pointerdown', forgetPlace)
  }

  watch(
    [searching, root],
    () => {
      stop()
      reset()
      expanded.value = new Set()
      if (searching.value) start()
      else rendered.value = null
    },
    { flush: 'post', immediate: true }
  )
  watch([visible, active, expanded], () => searching.value && paint(), { flush: 'post' })
  onBeforeUnmount(stop)

  return {
    total: computed(() => matches.value.length),
    active,
    mark,
    locate,
    seek,
    step,
    reveal,
    reset,
    isSettling
  }
}
