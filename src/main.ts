import './style.css'
import { normalizeLabel, parseAnnotationDocument } from './annotations'
import { createPasswordVerifier, DecryptionFailedError, decryptJournal, encryptJournal, verifyPassword } from './crypto'
import { fileNeedsPassword, loadEncryptedJournal, loadPlainJournal } from './journal'
import { createEntryFromRaw, formatEntryForJrnl, updateEntryRawText } from './parser'
import { saveBytes } from './save'
import { clearSensitiveFormElement, installNoPersistenceGuards, wipeSessionLike } from './security'
import type { JournalEntry, JournalSession } from './types'

type View = 'load' | 'journal' | 'failed'
type EntryOverlay = { mode: 'create' } | { mode: 'edit', entryId: string }
type EncryptionOverlay = { mode: 'encrypt' | 'decrypt' | 'load' | 'save', error: string }
interface AnnotationOverlay {
  selectionStart: number
  selectionEnd: number
  label: string
  content: string
}

interface AppState {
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
}

const app = document.querySelector<HTMLDivElement>('#app')
if (!app) throw new Error('Missing app root')
const root = app

const state: AppState = {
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
}

installNoPersistenceGuards()
bindLifecycleCleanup()
document.addEventListener('keydown', handleOverlayEscape)
render()

function render(): void {
  root.innerHTML = `
    <main class="shell" data-view="${state.view}">
      <section class="topbar">
        <h1>jour</h1>
        ${state.session ? renderTopbarActions(state.session) : ''}
      </section>
      ${renderBody()}
      ${renderEntryOverlay()}
      ${renderEncryptionOverlay()}
      ${renderAnnotationOverlay()}
    </main>
  `

  bindCurrentView()
  focusCurrentView()
}

function renderTopbarActions(session: JournalSession): string {
  const action = session.isEncrypted ? 'Decrypt journal' : 'Encrypt journal'
  return `
    <div class="topbar-actions">
      <button class="topbar-glyph save-button" id="saveJournal" type="button" title="Save journal" aria-label="Save journal">
        <span aria-hidden="true">⤓</span>
      </button>
      <button class="lock-toggle ${session.isEncrypted ? 'locked' : 'unlocked'}" id="toggleEncryption" type="button" title="${action}" aria-label="${action}" aria-pressed="${session.isEncrypted}">
        ${renderLockIcon(session.isEncrypted)}
      </button>
      <button class="topbar-glyph close-button" id="closeJournal" type="button" title="Close and wipe" aria-label="Close and wipe">
        <span aria-hidden="true">×</span>
      </button>
    </div>
  `
}

function renderLockIcon(locked: boolean): string {
  const shackle = locked
    ? '<path d="M7 10V7a5 5 0 0 1 10 0v3" />'
    : '<path d="M9 10V7.5a3.5 3.5 0 0 1 6.2-2.1" /><path d="M15.8 5.2l2.2-2.2" />'
  return `
    <svg class="lock-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      ${shackle}
      <rect x="5" y="10" width="14" height="10" rx="1.5" />
      <path d="M12 14v3" />
    </svg>
  `
}

function renderBody(): string {
  if (state.view === 'failed') {
    return `
      <section class="empty-state">
        <h2>Journal not loaded</h2>
        <p>The password failed three times. Temporary data was wiped.</p>
        <button id="resetApp" type="button">Choose another file</button>
      </section>
    `
  }

  if (state.view === 'journal' && state.session) {
    return renderJournal(state.session)
  }

  return `
    <section class="load-options">
      <div class="drop-zone" id="dropZone">
        <input id="fileInput" type="file" class="file-input">
        <label for="fileInput">
          <span>open</span>
        </label>
      </div>
      <div class="new-journal-card">
        ${state.passwordError ? `<p class="status error">${escapeHtml(state.passwordError)}</p>` : ''}
        <button id="newJournal" type="button">new</button>
      </div>
    </section>
  `
}

function renderJournal(session: JournalSession): string {
  const allEntries = [...session.entries].reverse()
  return `
    ${session.warnings.length > 0 ? renderWarnings(session) : ''}
    <section class="journal-actions">
      <div class="journal-actions-status">
        ${state.saveStatus ? `<p class="status">${escapeHtml(state.saveStatus)}</p>` : ''}
      </div>
      <div class="journal-actions-center">
        <button id="openNewEntry" type="button">new entry</button>
      </div>
    </section>
    <section class="entries" aria-label="Entries">
      ${allEntries.length > 0 ? allEntries.map(renderEntry).join('') : ''}
    </section>
  `
}

function renderWarnings(session: JournalSession): string {
  return `
    <section class="warnings">
      <ul>
        ${session.warnings.map((warning) => `
          <li><span>Line ${warning.line}</span>${escapeHtml(warning.message)}</li>
        `).join('')}
      </ul>
    </section>
  `
}

function renderEntry(entry: JournalEntry): string {
  const annotationDocument = parseAnnotationDocument(entry.rawText)
  return `
    <article class="entry ${entry.source === 'session-new' ? 'session-new' : ''}" data-entry-id="${escapeHtml(entry.id)}">
      <time datetime="${entry.timestampUtc.toISOString()}">${formatDisplayDate(entry.timestampUtc)}</time>
      <div>
        <h2>${renderAnnotatedText(entry.title, annotationDocument.definitions)}${entry.starred ? ' *' : ''}</h2>
        ${entry.body ? `<p>${renderAnnotatedText(entry.body, annotationDocument.definitions)}</p>` : ''}
      </div>
      <div class="entry-side">
        <button class="ghost-button edit-entry" type="button" data-entry-id="${escapeHtml(entry.id)}">edit</button>
      </div>
    </article>
  `
}

function renderEntryOverlay(): string {
  if (!state.entryOverlay || !state.session) return ''
  const overlay = state.entryOverlay
  const editing = overlay.mode === 'edit'
    ? state.session.entries.find((entry) => entry.id === overlay.entryId) ?? null
    : null
  const text = state.entryDraftText ?? editing?.rawText ?? ''
  const timestampUtc = editing?.timestampUtc ?? state.entryDraftTimestampUtc
  const timestamp = timestampUtc
    ? `<time class="overlay-timestamp" datetime="${timestampUtc.toISOString()}">${formatDisplayDate(timestampUtc)}</time>`
    : ''

  return `
    <section class="overlay entry-overlay" role="dialog" aria-modal="true" aria-label="Entry">
      <div class="overlay-card">
        <form id="overlayEntryForm" autocomplete="off">
          <div class="overlay-header">
            ${timestamp}
            <button class="ghost-button" id="closeEntryOverlay" type="button">no</button>
          </div>
          <textarea id="overlayEntryText" name="entryText" rows="12" autocomplete="off" autocapitalize="sentences" spellcheck="true" aria-label="Entry content">${escapeHtml(text)}</textarea>
          <div class="annotation-toolbar">
            <button class="ghost-button" id="annotateSelection" type="button">Annotate selection</button>
            <button class="ghost-button" id="startAnnotation" type="button">Start annotation</button>
            <button type="submit">yes</button>
          </div>
        </form>
      </div>
    </section>
  `
}

function renderAnnotationOverlay(): string {
  if (!state.annotationOverlay) return ''
  return `
    <section class="overlay annotation-overlay" role="dialog" aria-modal="true" aria-labelledby="annotationOverlayTitle">
      <div class="overlay-card annotation-card">
        <form id="annotationForm" autocomplete="off">
          <div class="overlay-header">
            <h2 id="annotationOverlayTitle">Annotation</h2>
            <button class="ghost-button" id="closeAnnotationOverlay" type="button">no</button>
          </div>
          <label for="annotationLabel">Label</label>
          <input id="annotationLabel" name="annotationLabel" type="text" autocomplete="off" spellcheck="false" value="${escapeHtml(state.annotationOverlay.label)}">
          <label for="annotationContent">Annotation content</label>
          <textarea id="annotationContent" name="annotationContent" rows="8" autocomplete="off" autocapitalize="sentences" spellcheck="true">${escapeHtml(state.annotationOverlay.content)}</textarea>
          <div class="overlay-actions">
            <button type="submit">yes</button>
          </div>
        </form>
      </div>
    </section>
  `
}

function renderEncryptionOverlay(): string {
  if (!state.encryptionOverlay) return ''
  const encrypting = state.encryptionOverlay.mode === 'encrypt'
  const loading = state.encryptionOverlay.mode === 'load'
  const saving = state.encryptionOverlay.mode === 'save'
  const title = encrypting ? 'Set encryption password' : loading ? 'Open encrypted journal' : saving ? 'Save encrypted journal' : 'Confirm password'
  const fallbackStatus = loading
      ? `${3 - state.passwordAttempts} attempts remaining.`
      : ''
  const status = state.encryptionOverlay.error || fallbackStatus
  return `
    <section class="overlay encryption-overlay" role="dialog" aria-modal="true" aria-labelledby="encryptionOverlayTitle">
      <div class="overlay-card encryption-card">
        <form id="encryptionForm" autocomplete="off">
          <div class="overlay-header">
            <h2 id="encryptionOverlayTitle">${title}</h2>
            <button class="ghost-button" id="closeEncryptionOverlay" type="button">no</button>
          </div>
          <label for="encryptionPassword">Password</label>
          <input id="encryptionPassword" name="encryptionPassword" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">
          ${encrypting ? `
            <label for="encryptionPasswordConfirm">Repeat password</label>
            <input id="encryptionPasswordConfirm" name="encryptionPasswordConfirm" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">
          ` : ''}
          ${status ? `<p class="status ${state.encryptionOverlay.error ? 'error' : ''}">${status}</p>` : ''}
          <div class="overlay-actions">
            <button type="submit">yes</button>
          </div>
        </form>
      </div>
    </section>
  `
}

function bindCurrentView(): void {
  document.querySelector<HTMLButtonElement>('#closeJournal')?.addEventListener('click', () => {
    wipeAndReset('load')
  })

  document.querySelector<HTMLButtonElement>('#resetApp')?.addEventListener('click', () => {
    wipeAndReset('load')
  })

  document.querySelector<HTMLButtonElement>('#newJournal')?.addEventListener('click', () => {
    createNewJournal()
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
    startInlineAnnotation()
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
  overlayEntryForm?.addEventListener('submit', (event) => {
    event.preventDefault()
    const entryText = document.querySelector<HTMLTextAreaElement>('#overlayEntryText')
    if (!state.session || !state.entryOverlay || !entryText?.value.trim()) return

    if (state.entryOverlay.mode === 'create') {
      const entry = createEntryFromRaw(entryText.value, state.entryDraftTimestampUtc ?? createDraftTimestamp())
      state.session.entries = sortEntries([...state.session.entries, entry])
    } else {
      const entryId = state.entryOverlay.entryId
      state.session.entries = sortEntries(state.session.entries.map((entry) => (
        entry.id === entryId ? updateEntryRawText(entry, entryText.value) : entry
      )))
    }

    clearSensitiveFormElement(entryText)
    state.entryOverlay = null
    state.entryDraftText = null
    state.entryDraftTimestampUtc = null
    state.annotationOverlay = null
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

}

function createNewJournal(): void {
  wipeSessionLike(state.session)
  state.file = null
  state.session = {
    fileName: 'Untitled journal',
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
  state.view = 'journal'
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
  render()

  try {
    if (await fileNeedsPassword(file)) {
      state.view = 'load'
      state.encryptionOverlay = { mode: 'load', error: '' }
    } else {
      state.session = await loadPlainJournal(file)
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
  state.view = view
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

function closeEncryptionOverlay(): void {
  const password = document.querySelector<HTMLInputElement>('#encryptionPassword')
  const confirmation = document.querySelector<HTMLInputElement>('#encryptionPasswordConfirm')
  if (password) clearSensitiveFormElement(password)
  if (confirmation) clearSensitiveFormElement(confirmation)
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
  const [firstWord = '', ...remainingWords] = selectedText.split(/\s+/)
  state.entryDraftText = entryText.value
  state.annotationOverlay = {
    selectionStart,
    selectionEnd,
    label: normalizeLabel(firstWord.replace(/^[^\w']+|[^\w']+$/g, '')),
    content: remainingWords.join(' '),
  }
  render()
}

function startInlineAnnotation(): void {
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

  const reference = `[${label}]`
  const before = entryText.value.slice(0, selectionStart)
  const after = entryText.value.slice(selectionEnd)
  const body = `${before}${reference}${after}`.trimEnd()
  const separator = body ? '\n\n' : ''
  const definition = `[${label}]: `
  const nextValue = `${body}${separator}${definition}`
  const caret = nextValue.length

  entryText.value = nextValue
  state.entryDraftText = nextValue
  entryText.focus()
  entryText.setSelectionRange(caret, caret)
}

function normalizeAnnotationLabel(value: string): string {
  return normalizeLabel(value.replace(/[\[\]\r\n]+/g, ' '))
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
  const reference = `[${label}]`
  const definition = `[${label}]: ${content}`
  const draft = state.entryDraftText
  const before = draft.slice(0, selectionStart)
  const after = draft.slice(selectionEnd)
  const body = `${before}${reference}${after}`.trimEnd()
  const separator = body ? '\n\n' : ''
  state.entryDraftText = `${body}${separator}${definition}`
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
  cancelButton?.click()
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
    clearSensitiveFormElement(passwordInput)
    if (confirmationInput) clearSensitiveFormElement(confirmationInput)
    state.session.passwordVerifier = verifier
    state.session.isEncrypted = true
    state.session.encryptionFormat = 'jrnlv2'
    wipeSessionLike({
      sourceBytes: state.session.sourceBytes,
    })
    state.session.sourceBytes = null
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
    const bytes = password
      ? await encryptJournal(text, password)
      : new TextEncoder().encode(text)
    try {
      const fileName = await saveBytes(bytes, state.session.fileName)
      state.session.fileName = fileName
      if (password) {
        wipeSessionLike({
          sourceBytes: state.session.sourceBytes,
        })
        state.session.sourceBytes = bytes.slice()
        state.session.encryptionFormat = 'jrnlv2'
      }
      state.saveStatus = `saved ${fileName}`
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
  const cleanup = () => wipeSessionLike(state.session)
  window.addEventListener('pagehide', cleanup)
  window.addEventListener('beforeunload', cleanup)
}

function formatDisplayDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function renderAnnotatedText(
  text: string,
  definitions: Map<string, { content: string }>,
  seen = new Set<string>(),
): string {
  const referenceRe = /\[([^\]\r\n]+)\]/g
  let output = ''
  let cursor = 0

  for (const match of text.matchAll(referenceRe)) {
    const index = match.index ?? 0
    const rawLabel = match[1]
    const label = normalizeLabel(rawLabel)
    output += escapeHtmlWithBreaks(text.slice(cursor, index))

    const definition = definitions.get(label)
    if (!definition) {
      output += escapeHtml(match[0])
    } else if (seen.has(label)) {
      output += `<span class="annotation-cycle">${escapeHtml(label)}</span>`
    } else {
      const nestedSeen = new Set(seen)
      nestedSeen.add(label)
      output += `<span class="annotation"><button class="annotation-toggle" type="button" aria-expanded="false">${escapeHtml(label)}</button><span class="annotation-content" hidden>${renderAnnotatedText(definition.content, definitions, nestedSeen)}</span></span>`
    }

    cursor = index + match[0].length
  }

  output += escapeHtmlWithBreaks(text.slice(cursor))
  return output
}

function escapeHtmlWithBreaks(value: string): string {
  return escapeHtml(value).replace(/\n/g, '<br>')
}
