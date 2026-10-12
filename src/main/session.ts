import { app } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WindowSession } from '../shared/types.js'

const sessionFile = (): string => join(app.getPath('userData'), 'session.json')

/** The windows open at the last quit, with their unsaved text. Empty when there is none. */
export function loadSession(): WindowSession[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(sessionFile(), 'utf8'))
    const windows = (parsed as { windows?: unknown }).windows
    return Array.isArray(windows) ? (windows as WindowSession[]) : []
  } catch {
    return []
  }
}

/** Written through a temp file so a crash mid-write never leaves a truncated session. */
export function saveSession(windows: WindowSession[]): void {
  const target = sessionFile()
  writeFileSync(`${target}.tmp`, JSON.stringify({ windows }), 'utf8')
  renameSync(`${target}.tmp`, target)
}
