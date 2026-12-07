/**
 * The marker an agent writes on a line of its own right before its final conclusion (the
 * operator context asks it to). Claude Code gives no sign of which text ends a turn until after
 * it has streamed, so the agent says so itself; the bridge cuts the stream there and the
 * conclusion goes out as a message of its own. The marker never reaches QQ.
 *
 * Only a marker at the start of a line counts. An agent explaining this very feature writes the
 * marker inside a sentence (in backticks, most likely), and that must stay text rather than cut
 * the reply in two.
 */
export const FINAL_MARKER = '<|final_message|>'

/** Where the marker stood, in the pieces a splitter hands back. */
export const FINAL = Symbol('final')

/**
 * Splits streamed text at markers that open a line. A delta may end partway into one, so a tail
 * that could be its start is held back until the next delta settles it (or flush, at the end of
 * the text).
 */
export class FinalMarkerSplitter {
  private held = ''
  /** Whether the next character begins a line. */
  private lineStart = true

  push(text: string): (string | typeof FINAL)[] {
    let buf = this.held + text
    this.held = ''
    const out: (string | typeof FINAL)[] = []
    let from = 0
    for (;;) {
      const at = buf.indexOf(FINAL_MARKER, from)
      if (at < 0) break
      const opensLine = at === 0 ? this.lineStart : buf[at - 1] === '\n'
      if (!opensLine) {
        from = at + FINAL_MARKER.length
        continue
      }
      if (at > 0) out.push(buf.slice(0, at))
      out.push(FINAL)
      buf = buf.slice(at + FINAL_MARKER.length)
      from = 0
      this.lineStart = true
    }
    // The longest tail that is a proper prefix of the marker, and could open a line, waits for
    // the next delta.
    for (let n = Math.min(buf.length, FINAL_MARKER.length - 1); n > 0; n--) {
      const tail = buf.slice(-n)
      const before = buf.length - n
      const couldOpen = before === 0 ? this.lineStart : buf[before - 1] === '\n'
      if (couldOpen && FINAL_MARKER.startsWith(tail)) {
        this.held = tail
        buf = buf.slice(0, before)
        break
      }
    }
    if (buf) {
      out.push(buf)
      this.lineStart = buf.endsWith('\n')
    }
    return out
  }

  /** The text is over: whatever was held back was only ever text. The next text opens a line. */
  flush(): string {
    const rest = this.held
    this.held = ''
    this.lineStart = true
    return rest
  }
}

/** Text with markers that open a line taken out, for paths that do not stream. */
export function stripFinalMarker(text: string): string {
  return text.replace(/(^|\n)<\|final_message\|>/g, '$1')
}
