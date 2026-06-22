import CryptoJS from 'crypto-js'
import { wipeBytes } from './security'
import type { PasswordVerifier } from './types'

const JRNL_V2_SALT = new Uint8Array([
  0xf2, 0xd5, 0x71, 0x0e, 0xc1, 0x8d, 0x2e, 0xde,
  0xdc, 0x8e, 0x36, 0x74, 0x89, 0x04, 0xce, 0xf8,
])

export type EncryptionFormat = 'plaintext' | 'jrnlv2' | 'jrnlv1'

export class DecryptionFailedError extends Error {
  constructor() {
    super('Password did not decrypt this journal.')
  }
}

export async function createPasswordVerifier(password: string): Promise<PasswordVerifier> {
  const passwordBytes = new TextEncoder().encode(password)
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  try {
    return {
      salt,
      hash: await derivePasswordVerifierHash(passwordBytes, salt, 100_000),
      iterations: 100_000,
    }
  } finally {
    wipeBytes(passwordBytes)
  }
}

export async function verifyPassword(password: string, verifier: PasswordVerifier): Promise<boolean> {
  const passwordBytes = new TextEncoder().encode(password)
  try {
    const hash = await derivePasswordVerifierHash(passwordBytes, verifier.salt, verifier.iterations)
    try {
      return constantTimeEqual(hash, verifier.hash)
    } finally {
      wipeBytes(hash)
    }
  } finally {
    wipeBytes(passwordBytes)
  }
}

export function looksLikePlaintext(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true
  const sample = bytes.slice(0, Math.min(bytes.length, 4096))
  let suspicious = 0
  for (const byte of sample) {
    if (byte === 0 || (byte < 9) || (byte > 13 && byte < 32)) suspicious += 1
  }
  if (suspicious / sample.length > 0.02) return false

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

export function looksLikeJrnlV2(bytes: Uint8Array): boolean {
  if (bytes.length < 80) return false
  const prefix = new TextDecoder().decode(bytes.slice(0, 6))
  return prefix.startsWith('gAAAA')
}

export async function decryptJournal(bytes: Uint8Array, password: string): Promise<{
  format: Exclude<EncryptionFormat, 'plaintext'>
  plaintext: string
  plaintextBytes: Uint8Array
}> {
  const passwordBytes = new TextEncoder().encode(password)
  try {
    const preferred = looksLikeJrnlV2(bytes) ? ['jrnlv2', 'jrnlv1'] as const : ['jrnlv1', 'jrnlv2'] as const
    for (const format of preferred) {
      try {
        const plaintextBytes = format === 'jrnlv2'
          ? await decryptJrnlV2(bytes, passwordBytes)
          : await decryptJrnlV1(bytes, passwordBytes)
        const plaintext = new TextDecoder('utf-8', { fatal: true }).decode(plaintextBytes)
        return { format, plaintext, plaintextBytes }
      } catch {
        // Try the other supported jrnl encryption format before failing the attempt.
      }
    }
  } finally {
    wipeBytes(passwordBytes)
  }

  throw new DecryptionFailedError()
}

export async function encryptJournal(plaintext: string, password: string): Promise<Uint8Array> {
  const passwordBytes = new TextEncoder().encode(password)
  const plaintextBytes = new TextEncoder().encode(plaintext)
  try {
    const key = await deriveJrnlV2Key(passwordBytes)
    try {
      const signingKey = key.subarray(0, 16)
      const encryptionKey = key.subarray(16, 32)
      const iv = new Uint8Array(16)
      crypto.getRandomValues(iv)

      const cipherText = await aesCbcEncrypt(encryptionKey, iv, plaintextBytes)
      const signedPayload = concatBytes([
        new Uint8Array([0x80]),
        fernetTimestamp(new Date()),
        iv,
        cipherText,
      ])
      const mac = await hmacSha256(signingKey, signedPayload)
      return new TextEncoder().encode(encodeBase64Url(concatBytes([signedPayload, mac])))
    } finally {
      wipeBytes(key)
    }
  } finally {
    wipeBytes(passwordBytes)
    wipeBytes(plaintextBytes)
  }
}

export interface SnapshotPayload {
  fileName: string
  data: string
}

export async function deriveSnapshotEncryptionKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const passwordBytes = new TextEncoder().encode(password)
  try {
    return deriveSnapshotKey(passwordBytes, salt, ['encrypt', 'decrypt'])
  } finally {
    wipeBytes(passwordBytes)
  }
}

export async function encryptSnapshot(
  payload: SnapshotPayload,
  key: CryptoKey,
): Promise<{ iv: Uint8Array, cipherText: Uint8Array }> {
  const plainTextBytes = new TextEncoder().encode(JSON.stringify(payload))
  const iv = new Uint8Array(12)
  crypto.getRandomValues(iv)
  try {
    const cipherText = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ownedBytes(iv) }, key, ownedBytes(plainTextBytes)))
    return { iv, cipherText }
  } finally {
    wipeBytes(plainTextBytes)
  }
}

export async function decryptSnapshot(
  payload: { salt: Uint8Array, iv: Uint8Array, cipherText: Uint8Array },
  password: string,
): Promise<SnapshotPayload> {
  const passwordBytes = new TextEncoder().encode(password)
  try {
    const key = await deriveSnapshotKey(passwordBytes, payload.salt, ['decrypt'])
    const plainText = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ownedBytes(payload.iv) },
      key,
      ownedBytes(payload.cipherText),
    )
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(plainText)
    return JSON.parse(decoded) as SnapshotPayload
  } catch {
    throw new DecryptionFailedError()
  } finally {
    wipeBytes(passwordBytes)
  }
}

async function decryptJrnlV2(tokenBytes: Uint8Array, passwordBytes: Uint8Array): Promise<Uint8Array> {
  const token = decodeBase64Url(new TextDecoder().decode(tokenBytes).trim())
  if (token.length < 73 || token[0] !== 0x80) throw new DecryptionFailedError()

  const key = await deriveJrnlV2Key(passwordBytes)
  try {
    const signingKey = key.subarray(0, 16)
    const encryptionKey = key.subarray(16, 32)
    const signedPayload = token.subarray(0, token.length - 32)
    const expectedMac = token.subarray(token.length - 32)
    const actualMac = await hmacSha256(signingKey, signedPayload)
    try {
      if (!constantTimeEqual(actualMac, expectedMac)) throw new DecryptionFailedError()
    } finally {
      wipeBytes(actualMac)
    }

    const iv = token.subarray(9, 25)
    const cipherText = token.subarray(25, token.length - 32)
    return await aesCbcDecrypt(encryptionKey, iv, cipherText)
  } finally {
    wipeBytes(key)
  }
}

async function deriveJrnlV2Key(passwordBytes: Uint8Array): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey('raw', ownedBytes(passwordBytes), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: ownedBytes(JRNL_V2_SALT),
      iterations: 100_000,
    },
    baseKey,
    256,
  )
  return new Uint8Array(bits)
}

async function derivePasswordVerifierHash(
  passwordBytes: Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey('raw', ownedBytes(passwordBytes), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: ownedBytes(salt),
      iterations,
    },
    baseKey,
    256,
  )
  return new Uint8Array(bits)
}

async function deriveSnapshotKey(
  passwordBytes: Uint8Array,
  salt: Uint8Array,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey('raw', ownedBytes(passwordBytes), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: ownedBytes(salt),
      iterations: 100_000,
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  )
}

async function decryptJrnlV1(bytes: Uint8Array, passwordBytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length <= 16 || bytes.length % 16 !== 0) throw new DecryptionFailedError()
  const keyBuffer = await crypto.subtle.digest('SHA-256', ownedBytes(passwordBytes))
  const key = new Uint8Array(keyBuffer)
  try {
    const iv = bytes.slice(0, 16)
    const cipherText = bytes.slice(16)
    try {
      return await aesCbcDecrypt(key, iv, cipherText)
    } catch {
      return decryptJrnlV1WithoutWebCryptoPadding(key, iv, cipherText)
    }
  } finally {
    wipeBytes(key)
  }
}

function decryptJrnlV1WithoutWebCryptoPadding(key: Uint8Array, iv: Uint8Array, cipherText: Uint8Array): Uint8Array {
  const decrypted = CryptoJS.AES.decrypt(
    CryptoJS.lib.CipherParams.create({ ciphertext: bytesToWordArray(cipherText) }),
    bytesToWordArray(key),
    {
      iv: bytesToWordArray(iv),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.NoPadding,
    },
  )
  const plain = wordArrayToBytes(decrypted)
  const unpadded = stripPkcs7Padding(plain) ?? stripSpacePadding(plain)
  if (!unpadded.length) throw new DecryptionFailedError()
  return unpadded
}

async function aesCbcDecrypt(keyBytes: Uint8Array, iv: Uint8Array, cipherText: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ownedBytes(keyBytes), 'AES-CBC', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: ownedBytes(iv) }, key, ownedBytes(cipherText))
  return new Uint8Array(plain)
}

async function aesCbcEncrypt(keyBytes: Uint8Array, iv: Uint8Array, plainText: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ownedBytes(keyBytes), 'AES-CBC', false, ['encrypt'])
  const cipherText = await crypto.subtle.encrypt({ name: 'AES-CBC', iv: ownedBytes(iv) }, key, ownedBytes(plainText))
  return new Uint8Array(cipherText)
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ownedBytes(keyBytes), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, ownedBytes(data)))
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false
  let diff = 0
  for (let i = 0; i < left.length; i += 1) {
    diff |= left[i] ^ right[i]
  }
  return diff === 0
}

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_')
}

function fernetTimestamp(date: Date): Uint8Array {
  const seconds = Math.floor(date.getTime() / 1000)
  const bytes = new Uint8Array(8)
  let value = BigInt(seconds)
  for (let index = 7; index >= 0; index -= 1) {
    bytes[index] = Number(value & 0xffn)
    value >>= 8n
  }
  return bytes
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const output = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

function ownedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy
}

function bytesToWordArray(bytes: Uint8Array): CryptoJS.lib.WordArray {
  const words: number[] = []
  for (let i = 0; i < bytes.length; i += 1) {
    words[i >>> 2] = (words[i >>> 2] ?? 0) | (bytes[i] << (24 - (i % 4) * 8))
  }
  return CryptoJS.lib.WordArray.create(words, bytes.length)
}

function wordArrayToBytes(wordArray: CryptoJS.lib.WordArray): Uint8Array {
  const bytes = new Uint8Array(wordArray.sigBytes)
  for (let i = 0; i < wordArray.sigBytes; i += 1) {
    bytes[i] = (wordArray.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff
  }
  return bytes
}

function stripPkcs7Padding(bytes: Uint8Array): Uint8Array | null {
  const padding = bytes[bytes.length - 1]
  if (padding < 1 || padding > 16 || padding > bytes.length) return null
  for (let i = bytes.length - padding; i < bytes.length; i += 1) {
    if (bytes[i] !== padding) return null
  }
  return bytes.slice(0, bytes.length - padding)
}

function stripSpacePadding(bytes: Uint8Array): Uint8Array {
  let end = bytes.length
  while (end > 0 && bytes[end - 1] === 32) end -= 1
  return bytes.slice(0, end)
}
