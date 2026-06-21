interface FileSystemWritable {
  write(data: Blob): Promise<void>
  close(): Promise<void>
}

interface FileSystemWritableHandle {
  name: string
  createWritable(): Promise<FileSystemWritable>
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string
    types?: Array<{
      description: string
      accept: Record<string, string[]>
    }>
  }) => Promise<FileSystemWritableHandle>
}

export async function saveBytes(bytes: Uint8Array, suggestedName: string): Promise<string> {
  const fileName = suggestedName || 'journal.txt'
  const blob = new Blob([ownedArrayBuffer(bytes)], { type: 'application/octet-stream' })
  const picker = (window as SavePickerWindow).showSaveFilePicker

  if (picker) {
    const handle = await picker({
      suggestedName: fileName,
      types: [{
        description: 'jrnl journal',
        accept: { 'text/plain': ['.txt', '.jrnl', '.journal'] },
      }],
    })
    const writable = await handle.createWritable()
    await writable.write(blob)
    await writable.close()
    return handle.name
  }

  downloadBlob(blob, fileName)
  return fileName
}

function ownedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
  copy.set(bytes)
  return copy.buffer
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noreferrer'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
