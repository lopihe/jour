export type View = 'load' | 'journal' | 'failed'
export type EntryOverlay = { mode: 'create' } | { mode: 'edit', entryId: string }
export type RestoreOverlayContext = 'startup' | 'in-place' | 'manual-closeable'
export type EncryptionOverlay =
  | { mode: 'encrypt' | 'decrypt' | 'load' | 'save', error: string }
  | { mode: 'restore', error: string, context: RestoreOverlayContext }

export interface AnnotationOverlay {
  selectionStart: number
  selectionEnd: number
  label: string
  content: string
}

import type { PersistedJournalSnapshot } from './persistence'
import type { JournalSession } from './types'

export const STATIC_SNAPSHOT_PASSWORD = 'jour-snapshot-static-v1'

export interface AppState {
  booting: boolean
  view: View
  file: File | null
  session: JournalSession | null
  entryOverlay: EntryOverlay | null
  encryptionOverlay: EncryptionOverlay | null
  annotationOverlay: AnnotationOverlay | null
  entryDraftText: string | null
  entryDraftTimestampUtc: Date | null
  passwordAttempts: number
  passwordError: string
  saveStatus: string
  busy: boolean
  hasUnexportedChanges: boolean
  lockedSnapshotHasUnexportedChanges: boolean
  persistedSnapshot: PersistedJournalSnapshot | null
  snapshotKey: CryptoKey | null
  snapshotSalt: Uint8Array | null
}

export function createInitialAppState(): AppState {
  return {
    booting: true,
    view: 'load',
    file: null,
    session: null,
    entryOverlay: null,
    encryptionOverlay: null,
    annotationOverlay: null,
    entryDraftText: null,
    entryDraftTimestampUtc: null,
    passwordAttempts: 0,
    passwordError: '',
    saveStatus: '',
    busy: false,
    hasUnexportedChanges: false,
    lockedSnapshotHasUnexportedChanges: false,
    persistedSnapshot: null,
    snapshotKey: null,
    snapshotSalt: null,
  }
}
