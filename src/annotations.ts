export interface AnnotationDocument {
  mainText: string
  definitions: Map<string, AnnotationDefinition>
}

export interface AnnotationDefinition {
  label: string
  content: string
}

const DEFINITION_LINE_RE = /^\[([^\]\r\n]+)\]:[ \t]*(.*)$/

export function parseAnnotationDocument(text: string): AnnotationDocument {
  const definitions = new Map<string, AnnotationDefinition>()
  const mainLines: string[] = []
  let current: { label: string, lines: string[] } | null = null
  let inDefinitionBlock = false

  for (const line of text.split(/\r?\n/)) {
    const definition = DEFINITION_LINE_RE.exec(line)

    if (definition) {
      if (current) addDefinition(definitions, current)
      inDefinitionBlock = true
      current = {
        label: normalizeLabel(definition[1]),
        lines: [definition[2]],
      }
      continue
    }

    if (inDefinitionBlock) {
      current?.lines.push(line)
    } else {
      mainLines.push(line)
    }
  }

  if (current) addDefinition(definitions, current)

  return {
    mainText: mainLines.join('\n').trimEnd(),
    definitions,
  }
}

export function stripAnnotationDefinitions(text: string): string {
  return parseAnnotationDocument(text).mainText
}

export function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ')
}

function addDefinition(
  definitions: Map<string, AnnotationDefinition>,
  definition: { label: string, lines: string[] },
): void {
  if (!definition.label || definitions.has(definition.label)) return
  definitions.set(definition.label, {
    label: definition.label,
    content: definition.lines.join('\n').trim(),
  })
}
