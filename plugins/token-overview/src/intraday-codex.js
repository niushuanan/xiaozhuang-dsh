import { createReadStream } from 'node:fs'
import { open, utimes } from 'node:fs/promises'

// These payload bodies do not participate in Tokscale 4.24's usage parser.
// Keep each event in order, including compaction and fork boundary markers.
const LARGE_FIELDS = {
  compacted: ['replacement_history', 'replacement_history_metadata', 'retained_context'],
  response_item: ['output', 'content', 'summary', 'encrypted_content', 'arguments', 'input'],
}
const NEWLINE = Buffer.from('\n')
const RECORD_LIMIT = 16 * 1024 * 1024

function compactLine(line) {
  if (line.length < 1024) return line
  let row
  try { row = JSON.parse(line) }
  catch (error) {
    if (error instanceof SyntaxError) return line
    throw error
  }
  const payload = row?.payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return line
  const fields = Object.hasOwn(LARGE_FIELDS, row.type) ? LARGE_FIELDS[row.type] : undefined
  if (fields) {
    for (const field of fields) delete payload[field]
  } else if (row.type === 'event_msg' && payload.type === 'item_completed' && payload.item && typeof payload.item === 'object') {
    payload.item = { type: payload.item.type }
  } else {
    return line
  }
  return Buffer.from(JSON.stringify(row))
}

/** Update a private, ordered scan copy of an append-only Codex rollout. */
export async function updateRollout(source, target, info, previous, signal, saved) {
  const { dev, ino, birthtimeMs, size, mtimeMs, ctimeMs } = info
  const sameFile = previous?.dev === dev && previous.ino === ino && previous.birthtimeMs === birthtimeMs
  const valid = sameFile && saved?.size === previous.projectedSize && saved.isFile()
    && Math.abs(saved.mtimeMs - previous.mtimeMs) < 1
  if (valid && previous.size === size && previous.mtimeMs === mtimeMs && previous.ctimeMs === ctimeMs) {
    return { checkpoint: previous, changed: false }
  }
  const append = valid && size > previous.size && mtimeMs >= previous.mtimeMs
  let offset = append ? previous.offset : 0
  let projectedSize = append ? previous.projectedSize : 0
  const output = await open(target, append ? 'r+' : 'w', 0o600)
  try {
    if (offset < size) {
      const chunks = []
      let pending = [], pendingLength = 0
      for await (const chunk of createReadStream(source, { start: offset, end: size - 1, signal, highWaterMark: 256 * 1024 })) {
        let start = 0
        for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
          const part = chunk.subarray(start, end)
          const length = pendingLength + part.length
          if (length < RECORD_LIMIT) {
            const line = pending.length ? Buffer.concat([...pending, part], length) : part
            chunks.push(compactLine(line), NEWLINE)
          }
          offset += length + 1
          pending = []
          pendingLength = 0
          start = end + 1
        }
        if (start < chunk.length) {
          pendingLength += chunk.length - start
          if (pendingLength < RECORD_LIMIT) pending.push(chunk.subarray(start))
        }
        if (chunks.length) {
          const content = Buffer.concat(chunks)
          let written = 0
          while (written < content.length) {
            const update = await output.write(content, written, content.length - written, projectedSize)
            written += update.bytesWritten
            projectedSize += update.bytesWritten
          }
          chunks.length = 0
        }
      }
    }
  } finally {
    await output.close()
  }
  // Native accounting uses the source mtime for events without a timestamp.
  await utimes(target, info.atime, mtimeMs / 1000)
  return { checkpoint: { dev, ino, birthtimeMs, size, mtimeMs, ctimeMs, offset, projectedSize }, changed: true }
}
