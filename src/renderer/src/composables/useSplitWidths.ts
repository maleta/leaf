import { reactive } from 'vue'

const STORAGE_KEY = 'leaf.split-widths'
const DEFAULT_SHARE = 0.5
const MIN_SHARE = 0.15
const MAX_SHARE = 0.85

export interface SplitWidths {
  /** The editor's share of the split view for a file, 0..1. */
  share: (path: string | null) => number
  set: (path: string, share: number) => void
  /** Writes the shares to disk; called once a drag ends rather than on every move. */
  save: () => void
  /** Carries a file's share over when it is saved under a new path. */
  move: (from: string, to: string) => void
  forget: (path: string) => void
}

function load(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, number>) : {}
  } catch {
    return {}
  }
}

const shares = reactive<Record<string, number>>(load())

function save(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(shares))
  } catch {
    /* storage unavailable; widths last until the window closes */
  }
}

// Saving writes every file's share, so shares set in another window have to be taken over first.
window.addEventListener('storage', ({ key }) => {
  if (key !== STORAGE_KEY) return
  const stored = load()
  Object.keys(shares).forEach((path) => path in stored || delete shares[path])
  Object.assign(shares, stored)
})

export function useSplitWidths(): SplitWidths {
  return {
    share: (path) => (path !== null ? shares[path] : undefined) ?? DEFAULT_SHARE,
    set: (path, share) => {
      shares[path] = Math.min(MAX_SHARE, Math.max(MIN_SHARE, share))
    },
    save,
    move: (from, to) => {
      if (from === to || shares[from] === undefined) return
      shares[to] = shares[from]
      delete shares[from]
      save()
    },
    forget: (path) => {
      if (shares[path] === undefined) return
      delete shares[path]
      save()
    }
  }
}
