/** Fenced Markdown must remain balanced across QQ's independent messages. */
export type MarkdownFence = { marker: string; info: string }

export function advanceFence(open: MarkdownFence | null, line: string): MarkdownFence | null {
  const match = /^ {0,3}(`{3,}|~{3,})([^\n]*)\n?$/.exec(line)
  if (!match) return open
  const [, marker, tail] = match
  if (open) {
    return marker[0] === open.marker[0] && marker.length >= open.marker.length && !tail.trim()
      ? null : open
  }
  if (marker[0] === '`' && tail.includes('`')) return null
  return { marker, info: tail.trim() }
}

export const openFence = (fence: MarkdownFence) => `${fence.marker}${fence.info}\n`
export const closeFence = (fence: MarkdownFence, atLineStart: boolean) =>
  `${atLineStart ? '' : '\n'}${fence.marker}\n`

/** Split on lines when possible, closing and reopening any carried code block. */
export function chunkMarkdown(text: string, max: number): string[] {
  const chunks: string[] = []
  let fence: MarkdownFence | null = null
  let body = ''
  let hasContent = false
  const suffix = (open: MarkdownFence | null, value: string) =>
    open ? closeFence(open, value.endsWith('\n')) : ''
  const flush = () => {
    if (!hasContent) return
    if (body.trim()) chunks.push(body + suffix(fence, body))
    body = fence ? openFence(fence) : ''
    hasContent = false
  }
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const nextFence = advanceFence(fence, line)
    let rest = line
    while (body.length + rest.length + suffix(nextFence, rest).length > max) {
      if (hasContent && (!fence || body !== openFence(fence))) {
        flush()
        continue
      }
      // A fence line is syntax: splitting it would change how it is parsed.
      if (nextFence !== fence) throw new Error('Markdown fence exceeds QQ message size')
      const room = max - body.length - (fence ? fence.marker.length + 2 : 0)
      if (room <= 0) throw new Error('Markdown fence leaves no room for content')
      // Keep surrogate pairs together at the message boundary.
      const size = /[\uD800-\uDBFF]/.test(rest[room - 1] ?? '') ? room - 1 : room
      if (size <= 0) throw new Error('QQ message size cannot fit a character')
      body += rest.slice(0, size)
      rest = rest.slice(size)
      hasContent = true
      flush()
    }
    body += rest
    hasContent = true
    fence = nextFence
  }
  flush()
  return chunks
}
