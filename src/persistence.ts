import { decryptSnapshot, encryptSnapshot, type SnapshotPayload } from './crypto'
import { wipeBytes } from './security'

const DB_NAME = 'jour'
const STORE_NAME = 'journals'
const ACTIVE_JOURNAL_KEY = 'active'
const DB_VERSION = 1

interface SnapshotRecord {
  key: string
  fileName: string
  requiresPassword: boolean
  salt: Uint8Array
  iv: Uint8Array
  cipherText: Uint8Array
  updatedAt: number
}

export interface PersistedJournalSnapshot {
  fileName: string
  requiresPassword: boolean
  salt: Uint8Array
  iv: Uint8Array
  cipherText: Uint8Array
}

export async function loadPersistedSnapshot(): Promise<PersistedJournalSnapshot | null> {
  const db = await openDatabase()
  const record = await request<SnapshotRecord | undefined>(db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(ACTIVE_JOURNAL_KEY))
  if (!record) return null
  return {
    fileName: record.fileName,
    requiresPassword: record.requiresPassword,
    salt: cloneBytes(record.salt),
    iv: cloneBytes(record.iv),
    cipherText: cloneBytes(record.cipherText),
  }
}

export async function savePersistedSnapshot(
  fileName: string,
  requiresPassword: boolean,
  payload: SnapshotPayload,
  key: CryptoKey,
  salt: Uint8Array,
): Promise<void> {
  const db = await openDatabase()
  const encrypted = await encryptSnapshot(payload, key)
  try {
    const record: SnapshotRecord = {
      key: ACTIVE_JOURNAL_KEY,
      fileName,
      requiresPassword,
      salt,
      iv: cloneBytes(encrypted.iv),
      cipherText: cloneBytes(encrypted.cipherText),
      updatedAt: Date.now(),
    }
    await request(db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(record))
  } finally {
    wipeBytes(encrypted.iv)
    wipeBytes(encrypted.cipherText)
  }
}

export async function restorePersistedSnapshot(
  snapshot: PersistedJournalSnapshot,
  password: string,
): Promise<SnapshotPayload> {
  return decryptSnapshot({
    salt: snapshot.salt,
    iv: snapshot.iv,
    cipherText: snapshot.cipherText,
  }, password)
}

export async function clearPersistedSnapshot(): Promise<void> {
  const db = await openDatabase()
  await request(db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).delete(ACTIVE_JOURNAL_KEY))
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const requestHandle = indexedDB.open(DB_NAME, DB_VERSION)
    requestHandle.addEventListener('upgradeneeded', () => {
      const db = requestHandle.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' })
      }
    })
    requestHandle.addEventListener('success', () => resolve(requestHandle.result))
    requestHandle.addEventListener('error', () => reject(requestHandle.error ?? new Error('IndexedDB open failed.')))
  })
}

function request<T>(requestHandle: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    requestHandle.addEventListener('success', () => resolve(requestHandle.result))
    requestHandle.addEventListener('error', () => reject(requestHandle.error ?? new Error('IndexedDB request failed.')))
  })
}

function cloneBytes(bytes: Uint8Array): Uint8Array {
  return bytes.slice()
}
