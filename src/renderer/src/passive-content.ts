import type { StreamMarkdownProps } from 'vue-stream-markdown'

type ParserOptions = NonNullable<StreamMarkdownProps['parserOptions']>
type Plugin = NonNullable<ParserOptions['plugins']>[number]
type Tree = Parameters<NonNullable<Plugin['post']>>[0]['tree']
type Node = Tree['nodes'][number]

/** Elements that run, load or submit something, or that reach beyond the document. */
const ACTIVE = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'fencedframe',
  'portal',
  'object',
  'embed',
  'applet',
  'link',
  'meta',
  'base',
  'style',
  'form',
  'template'
])

function keepPassive(nodes: Node[]): Node[] {
  return nodes.filter((node) => {
    if (typeof node === 'string' || node[0] === null) return true
    if (ACTIVE.has(node[0].toLowerCase())) return false
    const [, , ...children] = node
    node.splice(2, children.length, ...keepPassive(children as Node[]))
    return true
  })
}

/** Markdown may contain HTML. What is shown here is for reading, so anything active is left out. */
export const passiveContent: Plugin = {
  name: 'passive-content',
  post(state) {
    state.tree.nodes = keepPassive(state.tree.nodes)
  }
}
