export interface SearchQuery {
  text: string
  matchCase: boolean
}

/** Lines count from 1 and end at \n, \r\n or \r; columns count from 0. */
export interface Position {
  line: number
  column: number
}

export interface Match extends Position {
  from: number
  to: number
}

function pattern(query: SearchQuery, anySpace = false): RegExp {
  const literal = query.text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
  const source = anySpace ? literal.replace(/\s+/g, '[^\\S\\n]+') : literal
  return new RegExp(source, query.matchCase ? 'gu' : 'giu')
}

/**
 * Every occurrence of the query, in document order. With `anySpace` a space stands for any run
 * of spaces within a line, as rendered text shows them all alike.
 */
export function findMatches(text: string, query: SearchQuery, anySpace = false): Match[] {
  if (!query.text) return []
  const matches: Match[] = []
  const breaks = /\r\n?|\n/g
  let line = 1
  let lineStart = 0
  let nextBreak = breaks.exec(text)
  for (const found of text.matchAll(pattern(query, anySpace))) {
    while (nextBreak && nextBreak.index < found.index) {
      line++
      lineStart = breaks.lastIndex
      nextBreak = breaks.exec(text)
    }
    matches.push({
      from: found.index,
      to: found.index + found[0].length,
      line,
      column: found.index - lineStart
    })
  }
  return matches
}

/** Replaces every occurrence; the replacement is literal, so `$&` and the like mean nothing. */
export function replaceMatches(text: string, query: SearchQuery, replacement: string): string {
  return query.text ? text.replace(pattern(query), () => replacement) : text
}

/** Index of the first match at or after the position, or `matches.length` when there is none. */
export function firstMatchFrom(matches: Match[], { line, column }: Position): number {
  const index = matches.findIndex(
    (match) => match.line > line || (match.line === line && match.column >= column)
  )
  return index < 0 ? matches.length : index
}

/** A match together with what is needed to recognise it in another form of its document. */
export interface LocatedMatch {
  text: string
  match: Match
  /** Where it falls among the document's matches, 0..1. */
  rank: number
}

const CONTEXT = 40
/** Surroundings of at least this many letters tell whether two matches belong together at all. */
const TELLING = 20
const UNRELATED = 5

/** The letters and digits around a match, since the markup between them does not survive rendering. */
function surroundings(text: string, { from, to }: Match): { before: string; after: string } {
  const letters = (part: string): string => part.replace(/[^\p{L}\p{N}]+/gu, '')
  return {
    before: letters(text.slice(Math.max(0, from - CONTEXT), from)),
    after: letters(text.slice(to, to + CONTEXT))
  }
}

function sharedStart(a: string, b: string): number {
  let length = 0
  while (length < a.length && a[length] === b[length]) length++
  return length
}

function sharedEnd(a: string, b: string): number {
  let length = 0
  while (length < a.length && length < b.length && a.at(-1 - length) === b.at(-1 - length)) length++
  return length
}

/**
 * Finds a source match among the rendered ones, or the other way round: the match in the most
 * similar surroundings, or the closest in order among equals. Counting alone is off as soon as the
 * query also occurs in markup, such as a link's URL. Null when the match does not show there.
 */
export function counterpart(located: LocatedMatch, text: string, matches: Match[]): number | null {
  const wanted = surroundings(located.text, located.match)
  let best: number | null = null
  let bestScore = -1
  let bestDistance = Infinity
  matches.forEach((match, index) => {
    const { before, after } = surroundings(text, match)
    const score = sharedEnd(wanted.before, before) + sharedStart(wanted.after, after)
    const distance = Math.abs(index / matches.length - located.rank)
    if (score < bestScore || (score === bestScore && distance >= bestDistance)) return
    best = index
    bestScore = score
    bestDistance = distance
  })
  const telling = wanted.before.length + wanted.after.length >= TELLING
  return telling && bestScore < UNRELATED ? null : best
}
