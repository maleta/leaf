export type JsonRecord = { line: number; value: unknown } | { line: number; error: string }

/** Drops the source echo and the offset from the engine's message; a JSONL line is always line 1 of itself. */
function describe(message: string, singleLine: boolean): string {
  return message
    .replace(/,\s*".*" is not valid JSON$/s, '')
    .replace(/ in JSON at position \d+ \(line (\d+) column (\d+)\)$/, (_, row: string, column: string) =>
      singleLine ? ` at column ${column}` : ` at line ${row}, column ${column}`
    )
    .replace(/ in JSON at position (\d+)$/, ' at position $1')
}

function parse(text: string, line: number, singleLine: boolean): JsonRecord {
  try {
    return { line, value: JSON.parse(text) }
  } catch (error) {
    return { line, error: describe((error as Error).message, singleLine) }
  }
}

/** Parses a JSON document as one record, or JSONL as one record per non-blank line. */
export function parseRecords(source: string, lines: boolean): JsonRecord[] {
  if (!lines) return [parse(source, 1, false)]
  return source
    .split(/\r?\n/)
    .map((text, index) => ({ text, line: index + 1 }))
    .filter(({ text }) => text.trim() !== '')
    .map(({ text, line }) => parse(text, line, true))
}

/** The path of a value inside its parent, as in `build.mac.target[0]`. */
export function childPath(parent: string, key: string | number): string {
  if (typeof key === 'number') return `${parent}[${key}]`
  if (/^[A-Za-z_$][\w$]*$/.test(key)) return parent ? `${parent}.${key}` : key
  return `${parent}[${JSON.stringify(key)}]`
}

/** One key or scalar of the tree, as it reads on screen. */
export interface TreeCell {
  /** Offset of the cell within the tree's text. */
  start: number
  part: 'key' | 'scalar'
  /** Index of the record it belongs to. */
  record: number
  path: string
  /** The containers to expand for the cell to show. */
  ancestors: object[]
}

/** The tree's whole text, collapsed branches included, one cell per line. */
export function readTree(records: JsonRecord[]): { text: string; cells: TreeCell[] } {
  const cells: TreeCell[] = []
  const lines: string[] = []
  let length = 0

  const add = (text: string, cell: Omit<TreeCell, 'start'>): void => {
    cells.push({ ...cell, start: length })
    lines.push(text)
    length += text.length + 1
  }
  const visit = (value: unknown, record: number, path: string, ancestors: object[]): void => {
    if (value === null || typeof value !== 'object') {
      add(JSON.stringify(value), { part: 'scalar', record, path, ancestors })
      return
    }
    const inside = [...ancestors, value]
    const entries = Array.isArray(value) ? value.entries() : Object.entries(value)
    for (const [key, item] of entries) {
      const itemPath = childPath(path, key)
      if (typeof key === 'string') {
        add(`${key}:`, { part: 'key', record, path: itemPath, ancestors: inside })
      }
      visit(item, record, itemPath, inside)
    }
  }
  records.forEach((record, index) => {
    if ('value' in record) visit(record.value, index, '', [])
  })
  return { text: lines.join('\n'), cells }
}
