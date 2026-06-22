export interface AnnotationDocument {
  mainText: string
  content: AnnotationSegment[]
}

export interface AnnotationNode {
  label: string
  content: AnnotationSegment[]
  display: 'inline' | 'block'
}

export type AnnotationSegment = string | AnnotationNode

export function parseAnnotationDocument(text: string): AnnotationDocument {
  const { content } = parseSegments(text, 0, false)
  return {
    mainText: collapseAnnotationSegments(content),
    content,
  }
}

export function stripAnnotationDefinitions(text: string): string {
  return parseAnnotationDocument(text).mainText
}

export function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ')
}

export function collapseAnnotationSegments(content: AnnotationSegment[]): string {
  let output = ''
  for (const segment of content) {
    output += typeof segment === 'string' ? segment : segment.label
  }
  return output
}

export function sliceAnnotationSegments(
  content: AnnotationSegment[],
  start: number,
  end: number,
): AnnotationSegment[] {
  const sliced: AnnotationSegment[] = []
  let cursor = 0

  for (const segment of content) {
    if (cursor >= end) break

    const visible = typeof segment === 'string' ? segment : segment.label
    const nextCursor = cursor + visible.length
    if (nextCursor <= start) {
      cursor = nextCursor
      continue
    }

    const localStart = Math.max(0, start - cursor)
    const localEnd = Math.min(visible.length, end - cursor)
    if (typeof segment === 'string') {
      const piece = segment.slice(localStart, localEnd)
      if (piece) sliced.push(piece)
    } else if (localStart === 0 && localEnd === visible.length) {
      sliced.push(segment)
    } else {
      const piece = segment.label.slice(localStart, localEnd)
      if (piece) sliced.push(piece)
    }

    cursor = nextCursor
  }

  return sliced
}

export function trimAnnotationSegments(content: AnnotationSegment[]): AnnotationSegment[] {
  const trimmed = [...content]
  while (trimmed.length > 0) {
    const first = trimmed[0]
    if (typeof first !== 'string') break
    const next = first.replace(/^\s+/, '')
    if (next) {
      trimmed[0] = next
      break
    }
    trimmed.shift()
  }

  while (trimmed.length > 0) {
    const lastIndex = trimmed.length - 1
    const last = trimmed[lastIndex]
    if (typeof last !== 'string') break
    const next = last.replace(/\s+$/, '')
    if (next) {
      trimmed[lastIndex] = next
      break
    }
    trimmed.pop()
  }

  return trimmed
}

function parseSegments(
  text: string,
  start: number,
  stopAtClosingBracket: boolean,
): { content: AnnotationSegment[], index: number, closed: boolean } {
  const content: AnnotationSegment[] = []
  let buffer = ''
  let index = start

  while (index < text.length) {
    if (text.startsWith('((', index)) {
      const node = parseNode(text, index + 2)
      if (!node) {
        buffer += text.slice(index, index + 2)
        index += 2
        continue
      }

      if (buffer) {
        content.push(buffer)
        buffer = ''
      }
      content.push(node.node)
      index = node.index
      continue
    }

    if (text.startsWith('))', index)) {
      if (stopAtClosingBracket) {
        if (buffer) content.push(buffer)
        return { content, index: index + 2, closed: true }
      }
      buffer += text.slice(index, index + 2)
      index += 2
      continue
    }

    buffer += text[index]
    index += 1
  }

  if (buffer) content.push(buffer)
  return { content, index, closed: false }
}

function parseNode(text: string, start: number): { node: AnnotationNode, index: number } | null {
  const inline = parseInlineNode(text, start)
  if (inline) return inline

  let index = start
  let label = ''

  while (index < text.length) {
    if (text.startsWith('))', index)) {
      const normalized = normalizeLabel(label)
      if (!normalized) return null
      return {
        node: { label: normalized, content: [], display: 'inline' },
        index: index + 2,
      }
    }
    const char = text[index]
    if (char === '\n') break
    if (char === '\r' && text[index + 1] === '\n') break
    label += char
    index += 1
  }

  const normalized = normalizeLabel(label)
  if (!normalized) return null

  if (text[index] === '\r' && text[index + 1] === '\n') {
    index += 2
  } else if (text[index] === '\n') {
    index += 1
  }

  const parsed = parseSegments(text, index, true)
  if (!parsed.closed) return null

  return {
    node: {
      label: normalized,
      content: trimAnnotationSegments(parsed.content),
      display: 'block',
    },
    index: parsed.index,
  }
}

function parseInlineNode(text: string, start: number): { node: AnnotationNode, index: number } | null {
  let cursor = start
  let separatorIndex = -1

  while (cursor < text.length) {
    const char = text[cursor]
    if (char === '\n' || (char === '\r' && text[cursor + 1] === '\n')) return null
    if (text.startsWith('))', cursor)) break
    if (char === '|') {
      separatorIndex = cursor
      break
    }
    cursor += 1
  }

  if (separatorIndex < 0) return null

  const label = normalizeLabel(text.slice(start, separatorIndex))
  if (!label) return null

  let contentStart = separatorIndex + 1
  while (text[contentStart] === ' ' || text[contentStart] === '\t') {
    contentStart += 1
  }

  const parsed = parseSegments(text, contentStart, true)
  if (!parsed.closed) return null

  return {
    node: {
      label,
      content: parsed.content,
      display: 'inline',
    },
    index: parsed.index,
  }
}
