import { stripAnnotationDefinitions } from './annotations'
import type { JournalEntry, ParseWarning } from './types'

const DATE_HEADER_RE = /(?:^|\n)\[([^\]]+)\] /g
const TIME_FORMAT_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/
const TIME_FORMAT_WITH_SECONDS_AMPM_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{1,2}):(\d{2}):(\d{2}) ([AP]M)$/i
const SENTENCE_SPLITTER_RE = /([.!?\u2026\u203C\u203D\u2047\u2048\u2049\u22EF\uFE52\uFE57]['\u2019"\u201D]?[\]\)]*\s+)|[\uFF01\uFF0E\uFF1F\uFF61\u3002]/

export function parseJournal(text: string): { entries: JournalEntry[], warnings: ParseWarning[] } {
  const entries: JournalEntry[] = []
  const warnings: ParseWarning[] = []
  if (!text.trim()) {
    return { entries, warnings }
  }
  const matches = [...text.matchAll(DATE_HEADER_RE)]

  if (matches.length === 0) {
    warnings.push({
      message: 'No jrnl timestamp headers were found.',
      line: 1,
      severity: 'warning',
    })
    return { entries, warnings }
  }

  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index]
    const dateBlob = match[1]
    const date = parseJrnlTimestamp(dateBlob)
    const headerStart = match.index ?? 0
    const textStart = headerStart + match[0].length
    const textEnd = index + 1 < matches.length ? matches[index + 1].index ?? text.length : text.length

    if (!date) {
      warnings.push({
        message: `Skipped entry with unsupported timestamp "${dateBlob}".`,
        line: lineNumberAt(text, headerStart),
        severity: 'warning',
      })
      continue
    }

    const rawText = text.slice(textStart, textEnd).replace(/^\n/, '')
    if (!rawText.trim()) {
      warnings.push({
        message: `Skipped empty entry at ${dateBlob}.`,
        line: lineNumberAt(text, headerStart),
        severity: 'warning',
      })
      continue
    }

    entries.push(makeEntry({
      date,
      rawText,
      id: `parsed-${headerStart}-${date.getTime()}`,
      source: 'parsed',
    }))
  }

  const firstHeader = matches[0].index ?? 0
  if (text.slice(0, firstHeader).trim()) {
    warnings.push({
      message: 'Skipped text before the first valid-looking entry header.',
      line: 1,
      severity: 'warning',
    })
  }

  entries.sort((left, right) => left.timestampUtc.getTime() - right.timestampUtc.getTime())
  return { entries, warnings }
}

export function createEntryFromRaw(raw: string, now = new Date()): JournalEntry {
  const normalized = raw.replace(/\\n /g, '\n').replace(/\\n/g, '\n').trim()
  const date = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours(),
    now.getUTCMinutes(),
    0,
    0,
  ))
  return makeEntry({
    date,
    rawText: normalized,
    id: `session-new-${date.getTime()}-${randomId()}`,
    source: 'session-new',
  })
}

export function updateEntryRawText(entry: JournalEntry, raw: string): JournalEntry {
  const normalized = raw.replace(/\\n /g, '\n').replace(/\\n/g, '\n').trim()
  return makeEntry({
    date: entry.timestampUtc,
    rawText: normalized,
    id: entry.id,
    source: entry.source,
  })
}

export function formatEntryForJrnl(entry: JournalEntry): string {
  const date = formatUtcTimestamp(entry.timestampUtc)
  const rawText = entry.rawText.replace(/[\s\n]+$/g, '')
  const body = entry.starred ? markFirstLineStarred(rawText) : rawText
  return `[${date}] ${body}\n`
}

function markFirstLineStarred(text: string): string {
  if (text.startsWith('*')) return text
  const newline = text.search(/\r?\n/)
  if (newline < 0) return `${text} *`
  return `${text.slice(0, newline)} *${text.slice(newline)}`
}

function makeEntry(input: {
  date: Date
  rawText: string
  id: string
  source: JournalEntry['source']
}): JournalEntry {
  const lines = input.rawText.split(/\r?\n/)
  const firstLine = lines[0]?.trim() ?? ''
  const starred = firstLine.endsWith('*') || firstLine.startsWith('*') || input.rawText.trim().startsWith('*')
  const rawText = starred
    ? input.rawText.replace(/^\s*\*\s*/, '').replace(/\s*\*\s*(?=\r?\n|$)/, '')
    : input.rawText
  const split = splitEntryText(stripAnnotationDefinitions(rawText))

  return {
    id: input.id,
    timestampUtc: input.date,
    title: split.title,
    body: split.body,
    rawText,
    starred,
    source: input.source,
  }
}

export interface EntryTextSplit {
  title: string
  body: string
  titleStart: number
  titleEnd: number
  bodyStart: number
}

export function splitEntryText(text: string): EntryTextSplit {
  const leftTrimLength = text.match(/^\s*/)?.[0].length ?? 0
  const leftTrimmed = text.slice(leftTrimLength)
  const newlineMatch = /\r?\n/.exec(leftTrimmed)
  const newline = newlineMatch?.index ?? -1
  const newlineLength = newlineMatch?.[0].length ?? 0
  const sentence = SENTENCE_SPLITTER_RE.exec(leftTrimmed)
  const sentenceEnd = sentence ? sentence.index + sentence[0].length : -1
  const splitEnd = getLeadSplitEnd(newline, sentenceEnd)

  if (splitEnd === newline && newline >= 0) {
    return {
      title: leftTrimmed.slice(0, newline).trim(),
      body: leftTrimmed.slice(newline + newlineLength).trim(),
      titleStart: leftTrimLength,
      titleEnd: leftTrimLength + leftTrimmed.slice(0, newline).trimEnd().length,
      bodyStart: leftTrimLength + newline + newlineLength,
    }
  }

  if (splitEnd < 0) {
    const trimmed = leftTrimmed.trim()
    return {
      title: trimmed,
      body: '',
      titleStart: leftTrimLength,
      titleEnd: leftTrimLength + leftTrimmed.trimEnd().length,
      bodyStart: text.length,
    }
  }
  return {
    title: leftTrimmed.slice(0, splitEnd).trim(),
    body: leftTrimmed.slice(splitEnd).trim(),
    titleStart: leftTrimLength,
    titleEnd: leftTrimLength + leftTrimmed.slice(0, splitEnd).trimEnd().length,
    bodyStart: leftTrimLength + splitEnd,
  }
}

function getLeadSplitEnd(newline: number, sentenceEnd: number): number {
  if (newline < 0) return sentenceEnd
  if (sentenceEnd < 0) return newline
  return Math.min(newline, sentenceEnd)
}

function parseJrnlTimestamp(value: string): Date | null {
  const standard = TIME_FORMAT_RE.exec(value)
  if (standard) {
    return validUtcDate({
      year: Number(standard[1]),
      month: Number(standard[2]),
      day: Number(standard[3]),
      hour: Number(standard[4]),
      minute: Number(standard[5]),
      second: 0,
    })
  }

  const withAmPm = TIME_FORMAT_WITH_SECONDS_AMPM_RE.exec(value)
  if (withAmPm) {
    const hour12 = Number(withAmPm[4])
    if (hour12 < 1 || hour12 > 12) return null
    const isPm = withAmPm[7].toUpperCase() === 'PM'
    const hour = (hour12 % 12) + (isPm ? 12 : 0)
    return validUtcDate({
      year: Number(withAmPm[1]),
      month: Number(withAmPm[2]),
      day: Number(withAmPm[3]),
      hour,
      minute: Number(withAmPm[5]),
      second: Number(withAmPm[6]),
    })
  }

  return null
}

function validUtcDate(input: {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}): Date | null {
  const { year, month, day, hour, minute, second } = input
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    return null
  }
  return date
}

function formatUtcTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
}

function lineNumberAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length
}

function randomId(): string {
  return globalThis.crypto?.randomUUID?.() ?? String(Date.now())
}
