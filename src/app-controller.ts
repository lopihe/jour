import {
  normalizeLabel,
} from './annotations'
import { createPasswordVerifier, DecryptionFailedError, decryptJournal, deriveSnapshotEncryptionKey, encryptJournal, verifyPassword } from './crypto'
import { buildTimestampedJournalFileName, normalizeJournalFileName } from './filenames'
import { fileNeedsPassword, loadEncryptedJournal, loadPlainJournal } from './journal'
import { createEntryFromRaw, formatEntryForJrnl, updateEntryRawText } from './parser'
import { clearPersistedSnapshot, loadPersistedSnapshot, restorePersistedSnapshot, savePersistedSnapshot } from './persistence'
import { saveBytes } from './save'
import { clearSensitiveFormElement, installNoPersistenceGuards, wipeSessionLike } from './security'
import { deserializeSnapshotPayload, serializeSnapshotPayload } from './snapshot'
import { createInitialAppState, STATIC_SNAPSHOT_PASSWORD, type AppState, type View } from './app-state'
import { renderApp } from './app-view'
import type { JournalEntry, JournalSession } from './types'

const state: AppState = createInitialAppState()

const app = document.querySelector<HTMLDivElement>('#app')
if (!app) throw new Error('Missing app root')
const root = app

export function bootstrapApp(): void {
  installNoPersistenceGuards()
  bindLifecycleCleanup()
  document.addEventListener('keydown', handleOverlayEscape)
  void initializeApp()
}

function render(): void {
  root.innerHTML = renderApp(state)
  bindCurrentView()
  focusCurrentView()
}

function bindCurrentView(): void {
  document.querySelector<HTMLButtonElement>('#closeJournal')?.addEventListener('click', () => {
    if (state.hasUnexportedChanges && !window.confirm('Close the journal without exporting the latest changes?')) return
    wipeAndReset('load')
  })

  document.querySelector<HTMLButtonElement>('#resetApp')?.addEventListener('click', () => {
    wipeAndReset('load')
  })

  document.querySelector<HTMLButtonElement>('#newJournal')?.addEventListener('click', () => {
    void handleNewJournalRequest()
  })

  document.querySelector<HTMLButtonElement>('#openJournal')?.addEventListener('click', () => {
    void handleOpenJournalRequest()
  })

  document.querySelector<HTMLButtonElement>('#toggleEncryption')?.addEventListener('click', () => {
    if (!state.session) return
    state.encryptionOverlay = {
      mode: state.session.isEncrypted ? 'decrypt' : 'encrypt',
      error: '',
    }
    render()
  })

  document.querySelector<HTMLButtonElement>('#saveJournal')?.addEventListener('click', () => {
    void handleSaveRequest()
  })

  document.querySelector<HTMLButtonElement>('#unlockJournal')?.addEventListener('click', () => {
    void restoreLockedSession()
  })

  const input = document.querySelector<HTMLInputElement>('#fileInput')
  input?.addEventListener('change', () => {
    const file = input.files?.[0]
    if (file) void handleFile(file)
  })

  const dropZone = document.querySelector<HTMLElement>('#dropZone')
  dropZone?.addEventListener('dragover', (event) => {
    event.preventDefault()
    dropZone.classList.add('dragging')
  })
  dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('dragging'))
  dropZone?.addEventListener('drop', (event) => {
    event.preventDefault()
    dropZone.classList.remove('dragging')
    const file = event.dataTransfer?.files[0]
    if (file) void handleFile(file)
  })

  document.querySelector<HTMLButtonElement>('#openNewEntry')?.addEventListener('click', () => {
    state.entryOverlay = { mode: 'create' }
    state.entryDraftText = null
    state.entryDraftTimestampUtc = createDraftTimestamp()
    state.annotationOverlay = null
    render()
  })

  document.querySelectorAll<HTMLButtonElement>('.edit-entry').forEach((button) => {
    button.addEventListener('click', () => {
      const entryId = button.dataset.entryId
      if (!entryId) return
      openEditOverlay(entryId)
    })
  })

  document.querySelectorAll<HTMLElement>('.entry').forEach((entry) => {
    entry.addEventListener('dblclick', (event) => {
      const entryId = entry.dataset.entryId
      if (!entryId) return
      if ((event.target as HTMLElement).closest('button')) return
      openEditOverlay(entryId)
    })
  })

  document.querySelectorAll<HTMLButtonElement>('.annotation-toggle').forEach((button) => {
    button.addEventListener('click', () => {
      const annotation = button.closest<HTMLElement>('.annotation')
      const content = annotation?.querySelector<HTMLElement>(':scope > .annotation-content')
      if (!content) return
      const expanded = content.hidden
      content.hidden = !expanded
      button.setAttribute('aria-expanded', String(expanded))
    })
  })

  document.querySelector<HTMLButtonElement>('#closeEntryOverlay')?.addEventListener('click', () => {
    closeEntryOverlay()
  })

  document.querySelector<HTMLButtonElement>('#deleteEntry')?.addEventListener('click', () => {
    void deleteEditingEntry()
  })

  document.querySelector<HTMLButtonElement>('#closeEncryptionOverlay')?.addEventListener('click', () => {
    closeEncryptionOverlay()
  })

  document.querySelector<HTMLElement>('.encryption-overlay')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeEncryptionOverlay()
  })

  document.querySelector<HTMLElement>('.entry-overlay')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeEntryOverlay()
  })

  document.querySelector<HTMLButtonElement>('#annotateSelection')?.addEventListener('click', () => {
    openAnnotationOverlay()
  })

  document.querySelector<HTMLButtonElement>('#startAnnotation')?.addEventListener('click', () => {
    startBlockAnnotation()
  })

  document.querySelector<HTMLButtonElement>('#closeAnnotationOverlay')?.addEventListener('click', () => {
    closeAnnotationOverlay()
  })

  document.querySelector<HTMLElement>('.annotation-overlay')?.addEventListener('click', (event) => {
    if (event.target === event.currentTarget) closeAnnotationOverlay()
  })

  document.querySelector<HTMLFormElement>('#annotationForm')?.addEventListener('submit', (event) => {
    event.preventDefault()
    applyAnnotationOverlay()
  })

  document.querySelector<HTMLFormElement>('#encryptionForm')?.addEventListener('submit', (event) => {
    event.preventDefault()
    void applyEncryptionOverlay()
  })

  document.querySelector<HTMLInputElement>('#encryptionPassword')?.addEventListener('keydown', (event) => {
    const confirmation = document.querySelector<HTMLInputElement>('#encryptionPasswordConfirm')
    if (event.key !== 'Enter' || !confirmation) return
    event.preventDefault()
    confirmation.focus()
  })

  const overlayEntryForm = document.querySelector<HTMLFormElement>('#overlayEntryForm')
  const overlayEntryText = document.querySelector<HTMLTextAreaElement>('#overlayEntryText')
  overlayEntryText?.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.code === 'Space') {
      event.preventDefault()
      startCompactAnnotation()
      return
    }

    if (event.key !== 'Enter') return

    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      startBlockAnnotation()
      return
    }

    event.preventDefault()
    insertIndentedNewline(overlayEntryText)
  })

  overlayEntryForm?.addEventListener('submit', (event) => {
    event.preventDefault()
    if (!state.session || !state.entryOverlay || !overlayEntryText?.value.trim()) return

    if (state.entryOverlay.mode === 'create') {
      const entry = createEntryFromRaw(overlayEntryText.value, state.entryDraftTimestampUtc ?? createDraftTimestamp())
      state.session.entries = sortEntries([...state.session.entries, entry])
    } else {
      const entryId = state.entryOverlay.entryId
      state.session.entries = sortEntries(state.session.entries.map((entry) => (
        entry.id === entryId ? updateEntryRawText(entry, overlayEntryText.value) : entry
      )))
    }

    clearSensitiveFormElement(overlayEntryText)
    state.entryOverlay = null
    state.entryDraftText = null
    state.entryDraftTimestampUtc = null
    state.annotationOverlay = null
    state.hasUnexportedChanges = true
    void persistCurrentSession()
    render()
  })
}

function openEditOverlay(entryId: string): void {
  state.entryOverlay = { mode: 'edit', entryId }
  state.entryDraftText = null
  state.entryDraftTimestampUtc = null
  state.annotationOverlay = null
  render()
}

function createDraftTimestamp(now = new Date()): Date {
  return new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours(),
    now.getUTCMinutes(),
    0,
    0,
  ))
}

function focusCurrentView(): void {
  if (state.encryptionOverlay) {
    document.querySelector<HTMLInputElement>('#encryptionPassword')?.focus()
    return
  }

  if (state.annotationOverlay) {
    document.querySelector<HTMLInputElement>('#annotationLabel')?.focus()
    return
  }

  if (state.entryOverlay) {
    document.querySelector<HTMLTextAreaElement>('#overlayEntryText')?.focus()
    return
  }

  document.querySelector<HTMLButtonElement>('#unlockJournal')?.focus()
}

function createNewJournal(): void {
  wipeSessionLike(state.session)
  state.file = null
  state.session = {
    fileName: normalizeJournalFileName('journal.txt'),
    sourceBytes: null,
    isEncrypted: false,
    encryptionFormat: 'plaintext',
    passwordVerifier: null,
    entries: [],
    warnings: [],
  }
  state.entryOverlay = null
  state.encryptionOverlay = null
  state.annotationOverlay = null
  state.entryDraftText = null
  state.entryDraftTimestampUtc = null
  state.passwordAttempts = 0
  state.passwordError = ''
  state.saveStatus = ''
  state.busy = false
  state.hasUnexportedChanges = false
  state.lockedSnapshotHasUnexportedChanges = false
  state.view = 'journal'
  state.persistedSnapshot = null
  state.snapshotKey = null
  state.snapshotSalt = null
  void persistCurrentSession()
  render()
}

async function handleFile(file: File): Promise<void> {
  wipeSessionLike(state.session)
  state.file = file
  state.session = null
  state.entryOverlay = null
  state.encryptionOverlay = null
  state.annotationOverlay = null
  state.entryDraftText = null
  state.entryDraftTimestampUtc = null
  state.passwordAttempts = 0
  state.passwordError = ''
  state.saveStatus = ''
  state.busy = true
  state.hasUnexportedChanges = false
  state.lockedSnapshotHasUnexportedChanges = false
  state.persistedSnapshot = null
  state.snapshotKey = null
  state.snapshotSalt = null
  render()

  try {
    if (await fileNeedsPassword(file)) {
      state.view = 'load'
      state.encryptionOverlay = { mode: 'load', error: '' }
    } else {
      state.session = await loadPlainJournal(file)
      state.hasUnexportedChanges = false
      await persistCurrentSession()
      state.view = 'journal'
    }
  } catch (error) {
    state.passwordError = error instanceof Error ? error.message : 'The selected file could not be loaded.'
    state.view = 'load'
  } finally {
    state.busy = false
    render()
  }
}

function wipeAndReset(view: View): void {
  wipeSessionLike(state.session)
  state.file = null
  state.session = null
  state.entryOverlay = null
  state.encryptionOverlay = null
  state.annotationOverlay = null
  state.entryDraftText = null
  state.entryDraftTimestampUtc = null
  state.passwordAttempts = 0
  state.passwordError = ''
  state.saveStatus = ''
  state.busy = false
  state.hasUnexportedChanges = false
  state.lockedSnapshotHasUnexportedChanges = false
  state.persistedSnapshot = null
  state.snapshotKey = null
  state.snapshotSalt = null
  state.view = view
  void clearPersistedSnapshot()
  render()
}

function closeEntryOverlay(): void {
  const entryText = document.querySelector<HTMLTextAreaElement>('#overlayEntryText')
  if (entryText) clearSensitiveFormElement(entryText)
  state.entryOverlay = null
  state.annotationOverlay = null
  state.entryDraftText = null
  state.entryDraftTimestampUtc = null
  render()
}

async function deleteEditingEntry(): Promise<void> {
  if (!state.session || !state.entryOverlay || state.entryOverlay.mode !== 'edit') return
  if (!window.confirm('Delete this entry?')) return

  const entryText = document.querySelector<HTMLTextAreaElement>('#overlayEntryText')
  if (entryText) clearSensitiveFormElement(entryText)

  const { entryId } = state.entryOverlay
  state.session.entries = state.session.entries.filter((entry) => entry.id !== entryId)
  state.entryOverlay = null
  state.annotationOverlay = null
  state.entryDraftText = null
  state.entryDraftTimestampUtc = null
  state.hasUnexportedChanges = true
  await persistCurrentSession()
  render()
}

function closeEncryptionOverlay(): void {
  const password = document.querySelector<HTMLInputElement>('#encryptionPassword')
  const confirmation = document.querySelector<HTMLInputElement>('#encryptionPasswordConfirm')
  if (password) clearSensitiveFormElement(password)
  if (confirmation) clearSensitiveFormElement(confirmation)
  if (state.encryptionOverlay?.mode === 'restore') {
    if (state.encryptionOverlay.context === 'manual-closeable') {
      wipeAndReset('load')
    }
    return
  }
  if (state.encryptionOverlay?.mode === 'load') {
    state.file = null
    state.passwordAttempts = 0
    state.passwordError = ''
    state.view = 'load'
  }
  state.encryptionOverlay = null
  render()
}

function closeAnnotationOverlay(): void {
  state.annotationOverlay = null
  render()
}

function openAnnotationOverlay(): void {
  const entryText = document.querySelector<HTMLTextAreaElement>('#overlayEntryText')
  if (!entryText) return

  const selectionStart = entryText.selectionStart
  const selectionEnd = entryText.selectionEnd
  if (selectionStart === selectionEnd) {
    entryText.focus()
    return
  }

  const selectedText = entryText.value.slice(selectionStart, selectionEnd).trim()
  state.entryDraftText = entryText.value
  state.annotationOverlay = {
    selectionStart,
    selectionEnd,
    label: '',
    content: selectedText,
  }
  render()
}

function startBlockAnnotation(): void {
  const entryText = document.querySelector<HTMLTextAreaElement>('#overlayEntryText')
  if (!entryText) return

  const selectionStart = entryText.selectionStart
  const selectionEnd = entryText.selectionEnd
  if (selectionStart === selectionEnd) {
    entryText.focus()
    return
  }

  const selectedText = entryText.value.slice(selectionStart, selectionEnd)
  const label = normalizeAnnotationLabel(selectedText)
  if (!label) {
    entryText.focus()
    return
  }

  const before = entryText.value.slice(0, selectionStart)
  const after = entryText.value.slice(selectionEnd)
  const baseIndent = getLineIndent(entryText.value, selectionStart)
  const contentIndent = `${baseIndent}    `
  const block = `((${label}\n${contentIndent}\n${baseIndent}))`
  const nextValue = `${before}${block}${after}`
  const caret = before.length + label.length + 3 + contentIndent.length

  entryText.value = nextValue
  state.entryDraftText = nextValue
  entryText.focus()
  entryText.setSelectionRange(caret, caret)
}

function startCompactAnnotation(): void {
  const entryText = document.querySelector<HTMLTextAreaElement>('#overlayEntryText')
  if (!entryText) return

  const selectionStart = entryText.selectionStart
  const selectionEnd = entryText.selectionEnd
  if (selectionStart === selectionEnd) {
    entryText.focus()
    return
  }

  const selectedText = entryText.value.slice(selectionStart, selectionEnd)
  const label = normalizeAnnotationLabel(selectedText)
  if (!label) {
    entryText.focus()
    return
  }

  const before = entryText.value.slice(0, selectionStart)
  const after = entryText.value.slice(selectionEnd)
  const annotation = `((${label} | ))`
  const nextValue = `${before}${annotation}${after}`
  const caret = before.length + annotation.length - 2

  entryText.value = nextValue
  state.entryDraftText = nextValue
  entryText.focus()
  entryText.setSelectionRange(caret, caret)
}

function normalizeAnnotationLabel(value: string): string {
  return normalizeLabel(value.replace(/[()\r\n]+/g, ' '))
}

function insertIndentedNewline(entryText: HTMLTextAreaElement): void {
  const { selectionStart, selectionEnd, value } = entryText
  if (shouldReuseExistingEmptyContentLine(value, selectionStart, selectionEnd)) {
    return
  }

  const nextIndent = getNextLineIndent(value, selectionStart)
  entryText.setRangeText(`\n${nextIndent}`, selectionStart, selectionEnd, 'end')
  state.entryDraftText = entryText.value
}

function applyAnnotationOverlay(): void {
  if (!state.annotationOverlay || state.entryDraftText === null) return
  const labelInput = document.querySelector<HTMLInputElement>('#annotationLabel')
  const contentInput = document.querySelector<HTMLTextAreaElement>('#annotationContent')
  if (!labelInput || !contentInput) return

  const label = normalizeLabel(labelInput.value)
  const content = contentInput.value.trim()
  if (!label) {
    labelInput.focus()
    return
  }

  const { selectionStart, selectionEnd } = state.annotationOverlay
  const draft = state.entryDraftText
  const before = draft.slice(0, selectionStart)
  const after = draft.slice(selectionEnd)
  state.entryDraftText = `${before}${buildAnnotationBlock(label, content, getLineIndent(draft, selectionStart))}${after}`
  clearSensitiveFormElement(contentInput)
  clearSensitiveFormElement(labelInput)
  state.annotationOverlay = null
  render()
}

function handleOverlayEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  const cancelButton = document.querySelector<HTMLButtonElement>(
    '.encryption-overlay #closeEncryptionOverlay, .annotation-overlay #closeAnnotationOverlay, .entry-overlay #closeEntryOverlay',
  )
  if (cancelButton) {
    cancelButton.click()
    return
  }
  if (state.view === 'journal' && state.session && !state.busy) {
    void lockCurrentSession()
    return
  }
  if (
    state.view === 'journal'
    && !state.session
    && state.persistedSnapshot
    && !state.persistedSnapshot.requiresPassword
    && !state.lockedSnapshotHasUnexportedChanges
    && !state.busy
  ) {
    wipeAndReset('load')
  }
}

async function applyEncryptionOverlay(): Promise<void> {
  if (!state.encryptionOverlay) return
  const passwordInput = document.querySelector<HTMLInputElement>('#encryptionPassword')
  const confirmationInput = document.querySelector<HTMLInputElement>('#encryptionPasswordConfirm')
  if (!passwordInput) return

  const password = passwordInput.value
  const confirmation = confirmationInput?.value ?? ''

  if (state.encryptionOverlay.mode === 'load') {
    await handleEncryptedFilePassword(passwordInput)
    return
  }

  if (state.encryptionOverlay.mode === 'restore') {
    await handleRestorePassword(passwordInput)
    return
  }

  if (state.encryptionOverlay.mode === 'save') {
    await handleEncryptedSavePassword(passwordInput)
    return
  }

  if (!state.session) return

  if (state.encryptionOverlay.mode === 'encrypt') {
    if (!password) {
      state.encryptionOverlay.error = 'Password is required.'
      render()
      return
    }
    if (password !== confirmation) {
      clearSensitiveFormElement(passwordInput)
      if (confirmationInput) clearSensitiveFormElement(confirmationInput)
      state.encryptionOverlay.error = 'Passwords do not match.'
      render()
      return
    }

    const verifier = await createPasswordVerifier(password)
    const snapshotSalt = randomBytes(16)
    const snapshotKey = await deriveSnapshotEncryptionKey(password, snapshotSalt)
    clearSensitiveFormElement(passwordInput)
    if (confirmationInput) clearSensitiveFormElement(confirmationInput)
    state.session.passwordVerifier = verifier
    state.session.isEncrypted = true
    state.session.encryptionFormat = 'jrnlv2'
    wipeSessionLike({
      sourceBytes: state.session.sourceBytes,
    })
    state.session.sourceBytes = null
    state.snapshotSalt = snapshotSalt
    state.snapshotKey = snapshotKey
    state.hasUnexportedChanges = true
    await persistCurrentSession()
    state.encryptionOverlay = null
    render()
    return
  }

  const verified = await verifySessionPassword(password)
  clearSensitiveFormElement(passwordInput)
  if (!verified) {
    state.encryptionOverlay.error = 'Password did not verify this journal.'
    render()
    return
  }

  wipePasswordVerifier(state.session)
  state.session.isEncrypted = false
  state.session.encryptionFormat = 'plaintext'
  state.snapshotKey = null
  state.snapshotSalt = null
  state.persistedSnapshot = null
  state.hasUnexportedChanges = true
  await persistCurrentSession()
  state.encryptionOverlay = null
  render()
}

async function handleSaveRequest(): Promise<void> {
  if (!state.session || state.busy) return
  state.saveStatus = ''
  if (state.session.isEncrypted) {
    state.encryptionOverlay = { mode: 'save', error: '' }
    render()
    return
  }
  await saveCurrentSession()
}

async function handleEncryptedSavePassword(passwordInput: HTMLInputElement): Promise<void> {
  const password = passwordInput.value
  clearSensitiveFormElement(passwordInput)
  if (!password) {
    if (state.encryptionOverlay) state.encryptionOverlay.error = 'Password is required.'
    render()
    return
  }

  const verified = await verifySessionPassword(password)
  if (!verified) {
    if (state.encryptionOverlay) state.encryptionOverlay.error = 'Password did not verify this journal.'
    render()
    return
  }

  await saveCurrentSession(password)
}

async function saveCurrentSession(password?: string): Promise<void> {
  if (!state.session) return
  state.busy = true
  state.saveStatus = ''
  render()

  try {
    const text = serializeSession(state.session)
    const suggestedName = buildTimestampedJournalFileName(state.session.fileName)
    const bytes = password
      ? await encryptJournal(text, password)
      : new TextEncoder().encode(text)
    try {
      const fileName = await saveBytes(bytes, suggestedName)
      state.session.fileName = normalizeJournalFileName(fileName)
      if (password) {
        wipeSessionLike({
          sourceBytes: state.session.sourceBytes,
        })
        state.session.sourceBytes = bytes.slice()
        state.session.encryptionFormat = 'jrnlv2'
      }
      state.hasUnexportedChanges = false
      await persistCurrentSession()
      state.encryptionOverlay = null
    } finally {
      wipeSessionLike({ sourceBytes: bytes })
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      state.saveStatus = 'save cancelled'
    } else {
      state.saveStatus = error instanceof Error ? error.message : 'save failed'
    }
  } finally {
    state.busy = false
    render()
  }
}

function serializeSession(session: JournalSession): string {
  return sortEntries(session.entries).map(formatEntryForJrnl).join('')
}

async function handleEncryptedFilePassword(passwordInput: HTMLInputElement): Promise<void> {
  if (!state.file || !state.encryptionOverlay) return
  const password = passwordInput.value
  clearSensitiveFormElement(passwordInput)
  state.busy = true
  state.encryptionOverlay.error = ''
  render()

  try {
    state.session = await loadEncryptedJournal(state.file, password)
    state.session.passwordVerifier = await createPasswordVerifier(password)
    state.snapshotSalt = randomBytes(16)
    state.snapshotKey = await deriveSnapshotEncryptionKey(password, state.snapshotSalt)
    state.hasUnexportedChanges = false
    await persistCurrentSession()
    state.view = 'journal'
    state.encryptionOverlay = null
  } catch (error) {
    state.passwordAttempts += 1
    if (state.passwordAttempts >= 3) {
      wipeAndReset('failed')
      return
    }
    state.encryptionOverlay = {
      mode: 'load',
      error: error instanceof DecryptionFailedError
        ? `Incorrect password. ${3 - state.passwordAttempts} attempts remaining.`
        : 'This encrypted journal could not be decrypted.',
    }
  } finally {
    state.busy = false
    render()
  }
}

async function handleRestorePassword(passwordInput: HTMLInputElement): Promise<void> {
  if (!state.persistedSnapshot || !state.encryptionOverlay || state.encryptionOverlay.mode !== 'restore') return
  const password = passwordInput.value
  clearSensitiveFormElement(passwordInput)
  state.busy = true
  state.encryptionOverlay.error = ''
  const restoreContext = state.encryptionOverlay.context
  render()

  try {
    const restored = await restorePersistedSnapshot(state.persistedSnapshot, password)
    const restoredState = deserializeSnapshotPayload(restored.data)
    state.session = restoredState.session
    state.session.fileName = normalizeJournalFileName(restored.fileName || state.persistedSnapshot.fileName)
    state.hasUnexportedChanges = restoredState.hasUnexportedChanges
    state.lockedSnapshotHasUnexportedChanges = false
    if (state.session.isEncrypted && !state.session.passwordVerifier) {
      state.session.passwordVerifier = await createPasswordVerifier(password)
    }
    state.snapshotSalt = state.persistedSnapshot.salt.slice()
    state.snapshotKey = await deriveSnapshotEncryptionKey(password, state.snapshotSalt)
    state.view = 'journal'
    state.encryptionOverlay = null
    state.passwordAttempts = 0
  } catch (error) {
    state.encryptionOverlay = {
      mode: 'restore',
      context: restoreContext,
      error: error instanceof DecryptionFailedError ? 'Incorrect password.' : 'The stored journal snapshot could not be restored.',
    }
  } finally {
    state.busy = false
    render()
  }
}

async function verifySessionPassword(password: string): Promise<boolean> {
  if (!state.session) return false
  if (state.session.passwordVerifier) {
    return verifyPassword(password, state.session.passwordVerifier)
  }
  if (state.session.sourceBytes) {
    try {
      const decrypted = await decryptJournal(state.session.sourceBytes, password)
      wipeSessionLike({ decryptedBytes: decrypted.plaintextBytes, text: decrypted.plaintext })
      return true
    } catch {
      return false
    }
  }
  return false
}

function wipePasswordVerifier(session: JournalSession): void {
  if (!session.passwordVerifier) return
  wipeSessionLike({
    sourceBytes: session.passwordVerifier.salt,
    decryptedBytes: session.passwordVerifier.hash,
  })
  session.passwordVerifier = null
}

function sortEntries(entries: JournalEntry[]): JournalEntry[] {
  return [...entries].sort((left, right) => left.timestampUtc.getTime() - right.timestampUtc.getTime())
}

function bindLifecycleCleanup(): void {
  const cleanup = () => {
    wipeSessionLike(state.session)
    state.snapshotKey = null
  }
  window.addEventListener('pagehide', cleanup)
  window.addEventListener('beforeunload', cleanup)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      void lockCurrentSession()
      return
    }
    if (document.visibilityState === 'visible') {
      void restoreLockedSession()
    }
  })
}

async function initializeApp(): Promise<void> {
  render()
  try {
    const snapshot = await loadPersistedSnapshot()
    if (!snapshot) return
    state.persistedSnapshot = snapshot
    state.snapshotSalt = snapshot.salt.slice()
    if (!snapshot.requiresPassword) {
      const restored = await restorePersistedSnapshot(snapshot, STATIC_SNAPSHOT_PASSWORD)
      const restoredState = deserializeSnapshotPayload(restored.data)
      state.session = restoredState.session
      state.session.fileName = normalizeJournalFileName(restored.fileName || snapshot.fileName)
      state.hasUnexportedChanges = restoredState.hasUnexportedChanges
      state.lockedSnapshotHasUnexportedChanges = false
      state.view = 'journal'
    } else {
      state.encryptionOverlay = { mode: 'restore', context: 'startup', error: '' }
    }
  } catch {
    state.passwordError = 'Stored journal snapshot could not be read.'
  } finally {
    state.booting = false
    render()
  }
}

async function persistCurrentSession(): Promise<void> {
  if (!state.session) return
  if (!state.snapshotSalt) {
    state.snapshotSalt = randomBytes(16)
  }
  const key = state.session.isEncrypted
    ? state.snapshotKey
    : await deriveSnapshotEncryptionKey(STATIC_SNAPSHOT_PASSWORD, state.snapshotSalt)
  if (!key) return

  await savePersistedSnapshot(
    state.session.fileName,
    state.session.isEncrypted,
    {
      fileName: state.session.fileName,
      data: serializeSnapshotPayload(state.session, state.hasUnexportedChanges),
    },
    key,
    state.snapshotSalt,
  )
  state.persistedSnapshot = await loadPersistedSnapshot()
}

async function lockCurrentSession(): Promise<void> {
  if (!state.session) return
  const hasUnexportedChanges = state.hasUnexportedChanges
  const restoreContext = state.session.isEncrypted && !state.hasUnexportedChanges
    ? 'manual-closeable'
    : 'in-place'
  await persistCurrentSession()
  wipeSessionLike(state.session)
  state.file = null
  state.session = null
  state.entryOverlay = null
  state.encryptionOverlay = state.persistedSnapshot?.requiresPassword ? { mode: 'restore', context: restoreContext, error: '' } : null
  state.annotationOverlay = null
  state.entryDraftText = null
  state.entryDraftTimestampUtc = null
  state.passwordAttempts = 0
  state.passwordError = ''
  state.saveStatus = ''
  state.busy = false
  state.hasUnexportedChanges = false
  state.lockedSnapshotHasUnexportedChanges = hasUnexportedChanges
  state.snapshotKey = null
  state.view = 'journal'
  render()
}

async function restoreLockedSession(): Promise<void> {
  if (state.session || state.busy || !state.persistedSnapshot) return
  if (state.persistedSnapshot.requiresPassword) {
    if (state.encryptionOverlay?.mode !== 'restore' || state.encryptionOverlay.context !== 'in-place') {
      state.encryptionOverlay = { mode: 'restore', context: 'in-place', error: '' }
      state.view = 'journal'
      render()
    }
    return
  }

  state.busy = true
  render()
  try {
    const restored = await restorePersistedSnapshot(state.persistedSnapshot, STATIC_SNAPSHOT_PASSWORD)
    const restoredState = deserializeSnapshotPayload(restored.data)
    state.session = restoredState.session
    state.session.fileName = normalizeJournalFileName(restored.fileName || state.persistedSnapshot.fileName)
    state.hasUnexportedChanges = restoredState.hasUnexportedChanges
    state.lockedSnapshotHasUnexportedChanges = false
    state.view = 'journal'
    state.encryptionOverlay = null
    state.passwordAttempts = 0
  } catch {
    state.passwordError = 'Stored journal snapshot could not be read.'
    state.persistedSnapshot = null
    state.snapshotSalt = null
    await clearPersistedSnapshot()
  } finally {
    state.busy = false
    render()
  }
}

async function handleNewJournalRequest(): Promise<void> {
  if (state.session) {
    createNewJournal()
    return
  }
  createNewJournal()
}

async function handleOpenJournalRequest(): Promise<void> {
  if (state.session) return
  requestFileSelection()
}

function requestFileSelection(): void {
  const input = document.querySelector<HTMLInputElement>('#fileInput')
  if (!input) return
  input.value = ''
  input.click()
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

function getLineIndent(text: string, index: number): string {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1
  const line = text.slice(lineStart, index)
  const match = line.match(/^\s*/)
  return match?.[0] ?? ''
}

function getNextLineIndent(text: string, index: number): string {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1
  const lineEnd = text.indexOf('\n', index)
  const currentLine = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd)
  const match = currentLine.match(/^\s*/)
  return match?.[0] ?? ''
}

function shouldReuseExistingEmptyContentLine(text: string, selectionStart: number, selectionEnd: number): boolean {
  if (selectionStart !== selectionEnd) return false
  const lineStart = text.lastIndexOf('\n', selectionStart - 1) + 1
  const lineEnd = text.indexOf('\n', selectionStart)
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd)
  return /^\s*$/.test(line)
}

function buildAnnotationBlock(label: string, content: string, indent: string): string {
  if (!content) {
    return `((${label}\n${indent}    \n${indent}))`
  }
  const indentedContent = content
    .split(/\r?\n/)
    .map((line) => `${indent}    ${line}`)
    .join('\n')
  return `((${label}\n${indentedContent}\n${indent}))`
}
