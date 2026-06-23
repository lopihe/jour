import { parseAnnotationDocument, sliceAnnotationSegments, type AnnotationNode, type AnnotationSegment } from './annotations'
import { splitEntryText } from './parser'
import type { AppState, EncryptionOverlay } from './app-state'
import type { JournalEntry, JournalSession } from './types'

export function renderApp(state: AppState): string {
  if (state.booting) {
    return '<main class="shell" data-view="boot"></main>'
  }

  const showLockedJournalChrome = state.view === 'journal' && !state.session && !!state.persistedSnapshot

  return `
    <main class="shell" data-view="${state.view}">
      <section class="topbar">
        <h1>jour</h1>
        ${state.session ? renderTopbarActions(state) : showLockedJournalChrome ? renderLockedTopbarActions() : ''}
      </section>
      ${renderBody(state)}
      ${renderEntryOverlay(state)}
      ${renderEncryptionOverlay(state)}
      ${renderAnnotationOverlay(state)}
    </main>
  `
}

function renderTopbarActions(state: AppState): string {
  if (!state.session) return ''
  const action = state.session.isEncrypted ? 'Decrypt journal' : 'Encrypt journal'
  const saveButtonClass = state.hasUnexportedChanges ? 'save-button saved' : 'save-button dirty'
  return `
    <div class="topbar-actions">
      <button class="topbar-glyph ${saveButtonClass}" id="saveJournal" type="button" title="Save journal" aria-label="Save journal">
        <span aria-hidden="true">⤓</span>
      </button>
      <button class="lock-toggle ${state.session.isEncrypted ? 'locked' : 'unlocked'}" id="toggleEncryption" type="button" title="${action}" aria-label="${action}" aria-pressed="${state.session.isEncrypted}">
        ${renderLockIcon(state.session.isEncrypted)}
      </button>
      <button class="topbar-glyph close-button" id="closeJournal" type="button" title="Close and wipe" aria-label="Close and wipe">
        <span aria-hidden="true">×</span>
      </button>
    </div>
  `
}

function renderLockedTopbarActions(): string {
  return `
    <div class="topbar-actions topbar-actions-placeholder" aria-hidden="true">
      <button class="topbar-glyph save-button" type="button" tabindex="-1" disabled>
        <span aria-hidden="true">⤓</span>
      </button>
      <button class="lock-toggle" type="button" tabindex="-1" disabled>
        ${renderLockIcon(false)}
      </button>
      <button class="topbar-glyph close-button" type="button" tabindex="-1" disabled>
        <span aria-hidden="true">×</span>
      </button>
    </div>
  `
}

function renderLockIcon(locked: boolean): string {
  const shackle = locked
    ? '<path d="M7 10V7a5 5 0 0 1 10 0v3" />'
    : '<path d="M17 10V7a5 5 0 0 0-8.6-3.5" /><path d="M8.4 3.5L6 6" />'
  return `
    <svg class="lock-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      ${shackle}
      <rect x="5" y="10" width="14" height="10" rx="1.5" />
      <path d="M12 14v3" />
    </svg>
  `
}

function renderTrashIcon(): string {
  return `
    <svg class="trash-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16" />
      <path d="M9 7V5h6v2" />
      <path d="M7 7l1 12h8l1-12" />
      <path d="M10 11v5" />
      <path d="M14 11v5" />
    </svg>
  `
}

function renderBody(state: AppState): string {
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
    return renderJournal(state.session, state.saveStatus)
  }

  if (state.view === 'journal' && state.persistedSnapshot) {
    return renderLockedJournal(state.persistedSnapshot.requiresPassword)
  }

  return `
    <section class="load-options">
      <div class="drop-zone" id="dropZone">
        <input id="fileInput" type="file" class="file-input">
        <button id="openJournal" type="button">open</button>
      </div>
      <div class="new-journal-card">
        ${state.passwordError ? `<p class="status error">${escapeHtml(state.passwordError)}</p>` : ''}
        <button id="newJournal" type="button">new</button>
      </div>
    </section>
  `
}

function renderJournal(session: JournalSession, saveStatus: string): string {
  const allEntries = [...session.entries].reverse()
  return `
    ${session.warnings.length > 0 ? renderWarnings(session) : ''}
    <section class="journal-actions">
      <div class="journal-actions-status">
        ${saveStatus ? `<p class="status">${escapeHtml(saveStatus)}</p>` : ''}
      </div>
      <div class="journal-actions-center">
        <button id="openNewEntry" type="button">new entry</button>
      </div>
      <div class="journal-actions-end"></div>
    </section>
    <section class="entries" aria-label="Entries">
      ${allEntries.length > 0 ? allEntries.map(renderEntry).join('') : ''}
    </section>
  `
}

function renderLockedJournal(requiresPassword: boolean): string {
  return `
    <section class="journal-actions">
      <div class="journal-actions-status"></div>
      <div class="journal-actions-center">
        ${requiresPassword ? '' : '<button id="unlockJournal" type="button">show entries</button>'}
      </div>
      <div class="journal-actions-end"></div>
    </section>
    <section class="entries" aria-label="Entries"></section>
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
  const split = splitEntryText(annotationDocument.mainText)
  return `
    <article class="entry ${entry.source === 'session-new' ? 'session-new' : ''}" data-entry-id="${escapeHtml(entry.id)}">
      <time datetime="${entry.timestampUtc.toISOString()}">${formatDisplayDate(entry.timestampUtc)}</time>
      <div class="entry-copy">
        ${renderEntryParagraphs(annotationDocument.content, annotationDocument.mainText, split.titleStart, split.titleEnd, entry.starred)}
      </div>
      <div class="entry-side">
        <button class="ghost-button edit-entry" type="button" data-entry-id="${escapeHtml(entry.id)}">edit</button>
      </div>
    </article>
  `
}

function renderEntryOverlay(state: AppState): string {
  if (!state.entryOverlay || !state.session) return ''
  const overlay = state.entryOverlay
  const editing = overlay.mode === 'edit'
    ? state.session.entries.find((entry) => entry.id === overlay.entryId) ?? null
    : null
  const deleting = overlay.mode === 'edit' && editing
    ? `
      <button class="topbar-glyph delete-entry-button" id="deleteEntry" type="button" title="Delete entry" aria-label="Delete entry">
        ${renderTrashIcon()}
      </button>
    `
    : ''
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
            ${deleting}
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

function renderAnnotationOverlay(state: AppState): string {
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

function renderEncryptionOverlay(state: AppState): string {
  if (!state.encryptionOverlay) return ''
  const encrypting = state.encryptionOverlay.mode === 'encrypt'
  const loading = state.encryptionOverlay.mode === 'load'
  const restoreOverlay = state.encryptionOverlay.mode === 'restore' ? state.encryptionOverlay : null
  const canCancel = restoreOverlay ? restoreOverlay.context === 'manual-closeable' : true
  const title = getEncryptionOverlayTitle(state.encryptionOverlay)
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
            ${canCancel ? '<button class="ghost-button" id="closeEncryptionOverlay" type="button">no</button>' : ''}
          </div>
          <label for="encryptionPassword">password</label>
          <input id="encryptionPassword" name="encryptionPassword" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">
          ${encrypting ? `
            <label for="encryptionPasswordConfirm">confirm</label>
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

function getEncryptionOverlayTitle(overlay: EncryptionOverlay): string {
  switch (overlay.mode) {
    case 'encrypt':
      return 'lock journal'
    case 'load':
      return 'unlock journal'
    case 'save':
      return 'lock journal'
    case 'restore':
      return 'unlock journal'
    case 'decrypt':
      return 'confirm'
  }
}

function renderAnnotationSegments(content: AnnotationSegment[], seen = new Set<AnnotationNode>()): string {
  let output = ''
  for (const segment of content) {
    output += typeof segment === 'string' ? escapeHtmlWithBreaks(segment) : renderAnnotationNode(segment, seen)
  }
  return output
}

function renderAnnotationNode(node: AnnotationNode, seen: Set<AnnotationNode>): string {
  if (seen.has(node)) {
    return `<span class="annotation annotation-recursive">${escapeHtmlWithBreaks(node.label)}</span>`
  }

  const nextSeen = new Set(seen)
  nextSeen.add(node)
  const label = escapeHtmlWithBreaks(node.label)
  const inline = node.display === 'inline'
  const content = renderAnnotationSegments(node.content, nextSeen)

  if (inline) {
    return `<span class="annotation">${label}<span class="annotation-inline">${content}</span></span>`
  }

  return `<span class="annotation annotation-block"><span class="annotation-label">${label}</span><span class="annotation-content">${content}</span></span>`
}

function renderEntryParagraphs(
  content: AnnotationSegment[],
  text: string,
  leadStart: number,
  leadEnd: number,
  starred: boolean,
): string {
  const paragraphs = splitParagraphRanges(text)
  if (paragraphs.length === 0) return ''

  let starPending = starred
  return paragraphs.map(({ start, end }) => {
    const paragraphContent = sliceAnnotationSegments(content, start, end)
    if (paragraphContent.length === 0) return ''

    let html = ''
    if (leadStart < end && leadEnd > start) {
      const beforeEnd = Math.min(Math.max(leadStart, start), end)
      const highlightStart = Math.max(start, leadStart)
      const highlightEnd = Math.min(end, leadEnd)

      if (beforeEnd > start) {
        html += renderAnnotationSegments(sliceAnnotationSegments(content, start, beforeEnd))
      }

      const leadContent = sliceAnnotationSegments(content, highlightStart, highlightEnd)
      if (leadContent.length > 0) {
        html += `<span class="entry-lead">${renderAnnotationSegments(leadContent)}${starPending ? ' *' : ''}</span>`
        starPending = false
      }

      if (highlightEnd < end) {
        html += renderAnnotationSegments(sliceAnnotationSegments(content, highlightEnd, end))
      }
    } else {
      html = renderAnnotationSegments(paragraphContent)
    }

    if (starPending && html) {
      html = `${html}<span class="entry-lead"> *</span>`
      starPending = false
    }

    return html ? `<p>${html}</p>` : ''
  }).join('')
}

function splitParagraphRanges(text: string): Array<{ start: number, end: number }> {
  const ranges: Array<{ start: number, end: number }> = []
  const separator = /(?:\r?\n[ \t]*){2,}/g
  let cursor = 0

  for (const match of text.matchAll(separator)) {
    const range = trimRange(text, cursor, match.index ?? cursor)
    if (range) ranges.push(range)
    cursor = (match.index ?? cursor) + match[0].length
  }

  const lastRange = trimRange(text, cursor, text.length)
  if (lastRange) ranges.push(lastRange)
  return ranges
}

function trimRange(text: string, start: number, end: number): { start: number, end: number } | null {
  let nextStart = start
  let nextEnd = end

  while (nextStart < nextEnd && /\s/.test(text[nextStart] ?? '')) nextStart += 1
  while (nextEnd > nextStart && /\s/.test(text[nextEnd - 1] ?? '')) nextEnd -= 1

  return nextStart < nextEnd ? { start: nextStart, end: nextEnd } : null
}

function formatDisplayDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function escapeHtmlWithBreaks(value: string): string {
  return escapeHtml(value).replace(/\n/g, '<br>')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}
