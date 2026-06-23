const DEFAULT_JOURNAL_FILE_NAME = 'journal.txt'
const JOURNAL_FILE_NAME_RE = /^(.*?)(?:-(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}))?(\.[^.]+)?$/

export function normalizeJournalFileName(fileName: string): string {
  const { baseName, extension } = parseJournalFileName(fileName)
  return `${baseName}${extension}`
}

export function buildTimestampedJournalFileName(fileName: string, now = new Date()): string {
  const { baseName, extension } = parseJournalFileName(fileName)
  return `${baseName}-${formatTimestamp(now)}${extension}`
}

function parseJournalFileName(fileName: string): { baseName: string, extension: string } {
  const trimmed = fileName.trim()
  const match = JOURNAL_FILE_NAME_RE.exec(trimmed)
  if (!match) {
    return {
      baseName: 'journal',
      extension: '.txt',
    }
  }

  return {
    baseName: match[1] || 'journal',
    extension: match[3] || DEFAULT_JOURNAL_FILE_NAME.slice(DEFAULT_JOURNAL_FILE_NAME.lastIndexOf('.')),
  }
}

function formatTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join('-') + `-${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
}
