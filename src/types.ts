export type JournalEntrySource = 'parsed' | 'session-new'

export interface JournalEntry {
  id: string
  timestampUtc: Date
  title: string
  body: string
  rawText: string
  starred: boolean
  source: JournalEntrySource
}

export interface ParseWarning {
  message: string
  line: number
  severity: 'warning' | 'error'
}

export interface JournalSession {
  fileName: string
  sourceBytes: Uint8Array | null
  isEncrypted: boolean
  encryptionFormat: 'plaintext' | 'jrnlv2' | 'jrnlv1'
  passwordVerifier: PasswordVerifier | null
  entries: JournalEntry[]
  warnings: ParseWarning[]
}

export interface PasswordVerifier {
  salt: Uint8Array
  hash: Uint8Array
  iterations: number
}
