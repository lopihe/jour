import { createPasswordVerifier } from './crypto'
import { parseJournal } from './parser'
import type { JournalSession, PasswordVerifier } from './types'

interface SerializedPasswordVerifier {
  salt: number[]
  hash: number[]
  iterations: number
}

interface SerializedSnapshotPayload {
  version: 2
  fileName: string
  journalText: string
  isEncrypted: boolean
  encryptionFormat: JournalSession['encryptionFormat']
  passwordVerifier: SerializedPasswordVerifier | null
  hasUnexportedChanges: boolean
}

export interface RestoredSnapshotState {
  session: JournalSession
  hasUnexportedChanges: boolean
}

export async function createSessionPasswordVerifier(password: string): Promise<PasswordVerifier> {
  return createPasswordVerifier(password)
}

export function serializeSnapshotPayload(session: JournalSession, hasUnexportedChanges: boolean): string {
  const payload: SerializedSnapshotPayload = {
    version: 2,
    fileName: session.fileName,
    journalText: session.entries
      .slice()
      .sort((left, right) => left.timestampUtc.getTime() - right.timestampUtc.getTime())
      .map((entry) => `[${formatUtcTimestamp(entry.timestampUtc)}] ${entry.starred ? markFirstLineStarred(entry.rawText.replace(/[\s\n]+$/g, '')) : entry.rawText.replace(/[\s\n]+$/g, '')}\n`)
      .join(''),
    isEncrypted: session.isEncrypted,
    encryptionFormat: session.encryptionFormat,
    passwordVerifier: session.passwordVerifier ? {
      salt: Array.from(session.passwordVerifier.salt),
      hash: Array.from(session.passwordVerifier.hash),
      iterations: session.passwordVerifier.iterations,
    } : null,
    hasUnexportedChanges,
  }
  return JSON.stringify(payload)
}

export function deserializeSnapshotPayload(text: string): RestoredSnapshotState {
  const parsed = JSON.parse(text) as {
    version?: number
    fileName?: unknown
    journalText?: unknown
    isEncrypted?: unknown
    encryptionFormat?: unknown
    passwordVerifier?: SerializedPasswordVerifier | null
    hasUnexportedChanges?: unknown
  }
  if ((parsed.version !== 1 && parsed.version !== 2) || typeof parsed.fileName !== 'string' || typeof parsed.journalText !== 'string') {
    throw new Error('Stored journal snapshot is invalid.')
  }

  const { entries, warnings } = parseJournal(parsed.journalText)
  return {
    session: {
      fileName: parsed.fileName,
      sourceBytes: null,
      isEncrypted: parsed.isEncrypted !== false,
      encryptionFormat: parsed.encryptionFormat === 'jrnlv1' ? 'jrnlv1' : parsed.encryptionFormat === 'plaintext' ? 'plaintext' : 'jrnlv2',
      passwordVerifier: parsed.passwordVerifier ? {
        salt: new Uint8Array(parsed.passwordVerifier.salt),
        hash: new Uint8Array(parsed.passwordVerifier.hash),
        iterations: parsed.passwordVerifier.iterations,
      } : null,
      entries,
      warnings,
    },
    hasUnexportedChanges: parsed.version === 2 ? parsed.hasUnexportedChanges === true : false,
  }
}

function formatUtcTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
}

function markFirstLineStarred(text: string): string {
  if (text.startsWith('*')) return text
  const newline = text.search(/\r?\n/)
  if (newline < 0) return `${text} *`
  return `${text.slice(0, newline)} *${text.slice(newline)}`
}
