import { decryptJournal, looksLikeJrnlV2, looksLikePlaintext } from './crypto'
import { normalizeJournalFileName } from './filenames'
import { parseJournal } from './parser'
import { wipeBytes } from './security'
import type { JournalSession } from './types'

export async function loadPlainJournal(file: File): Promise<JournalSession> {
  const sourceBytes = new Uint8Array(await file.arrayBuffer())
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes)
    const { entries, warnings } = parseJournal(text)
    return {
      fileName: normalizeJournalFileName(file.name),
      sourceBytes: null,
      isEncrypted: false,
      encryptionFormat: 'plaintext',
      passwordVerifier: null,
      entries,
      warnings,
    }
  } finally {
    wipeBytes(sourceBytes)
  }
}

export async function loadEncryptedJournal(file: File, password: string): Promise<JournalSession> {
  const sourceBytes = new Uint8Array(await file.arrayBuffer())
  try {
    const decrypted = await decryptJournal(sourceBytes, password)
    try {
      const { entries, warnings } = parseJournal(decrypted.plaintext)
      return {
        fileName: normalizeJournalFileName(file.name),
        sourceBytes,
        isEncrypted: true,
        encryptionFormat: decrypted.format,
        passwordVerifier: null,
        entries,
        warnings,
      }
    } finally {
      wipeBytes(decrypted.plaintextBytes)
    }
  } catch (error) {
    wipeBytes(sourceBytes)
    throw error
  }
}

export async function fileNeedsPassword(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.slice(0, Math.min(file.size, 4096)).arrayBuffer())
  if (looksLikeJrnlV2(bytes)) return true
  if (!looksLikePlaintext(bytes)) return true
  return false
}
