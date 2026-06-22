export function wipeBytes(bytes: Uint8Array | null | undefined): void {
  if (!bytes) return
  for (let offset = 0; offset < bytes.length; offset += 65_536) {
    globalThis.crypto.getRandomValues(bytes.subarray(offset, offset + 65_536) as Uint8Array<ArrayBuffer>)
  }
  bytes.fill(0)
}

export function wipeSessionLike(value: {
  sourceBytes?: Uint8Array | null
  decryptedBytes?: Uint8Array | null
  text?: string | null
  passwordVerifier?: {
    salt: Uint8Array
    hash: Uint8Array
  } | null
} | null): void {
  if (!value) return
  wipeBytes(value.sourceBytes)
  wipeBytes(value.decryptedBytes)
  wipeBytes(value.passwordVerifier?.salt)
  wipeBytes(value.passwordVerifier?.hash)
  value.sourceBytes = null
  value.decryptedBytes = null
  value.passwordVerifier = null
  value.text = null
}

export function installNoPersistenceGuards(): void {
  // This app intentionally avoids localStorage, sessionStorage, cookies,
  // service workers, analytics, and network APIs at runtime. IndexedDB is used
  // only for encrypted journal snapshots.
}

export function clearSensitiveFormElement(element: HTMLInputElement | HTMLTextAreaElement): void {
  element.value = ''
  element.dispatchEvent(new Event('input', { bubbles: true }))
}
