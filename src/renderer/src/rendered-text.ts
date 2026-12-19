import type { Match } from './text-search'

/** Parts of the preview that belong to the interface, or that the reader cannot see. */
const SKIPPED = [
  'button',
  'style',
  'details:not([open]) > :not(summary)',
  '[data-stream-markdown="code-block-header"]',
  '[data-stream-markdown="zoom-controls"]',
  // KaTeX's invisible copy of every formula.
  '.katex-mathml',
  '.json-tree :is(.line-number, .index, .caret, .count, .invalid)'
].join(', ')

/** The visible text of a rendered document, with a line break between blocks. */
export interface RenderedText {
  text: string
  nodes: Text[]
  /** Offset of each node within `text`. */
  starts: number[]
}

export function readRenderedText(root: Element): RenderedText {
  const nodes: Text[] = []
  const starts: number[] = []
  const blocks = new Map<Element, Element>([[root, root]])
  let text = ''
  let block: Element | null = null

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
    if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT
    if (node.matches(SKIPPED)) return NodeFilter.FILTER_REJECT
    const { display } = getComputedStyle(node)
    if (display === 'none') return NodeFilter.FILTER_REJECT
    blocks.set(node, display === 'inline' ? (blocks.get(node.parentElement!) ?? node) : node)
    return NodeFilter.FILTER_ACCEPT
  })
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (node instanceof HTMLBRElement) text += '\n'
    if (!(node instanceof Text)) continue
    const own = blocks.get(node.parentElement!) ?? root
    if (block && own !== block) text += '\n'
    block = own
    nodes.push(node)
    starts.push(text.length)
    // A line break inside a paragraph reads as a space.
    text += node.data.replace(/\n/g, ' ')
  }
  return { text, nodes, starts }
}

/** Index of the node holding the character at `offset`. */
function nodeAt(starts: number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (starts[middle] <= offset) low = middle
    else high = middle - 1
  }
  return low
}

export function rangeOf({ nodes, starts }: RenderedText, { from, to }: Pick<Match, 'from' | 'to'>): StaticRangeInit {
  const first = nodeAt(starts, from)
  const last = nodeAt(starts, to - 1)
  return {
    startContainer: nodes[first],
    startOffset: from - starts[first],
    endContainer: nodes[last],
    endOffset: to - starts[last]
  }
}

export function liveRange(bounds: StaticRangeInit): Range {
  const range = document.createRange()
  range.setStart(bounds.startContainer, bounds.startOffset)
  range.setEnd(bounds.endContainer, bounds.endOffset)
  return range
}
