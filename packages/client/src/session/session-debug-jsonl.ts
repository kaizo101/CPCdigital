import { SESSION_DEBUG_SCHEMA_VERSION_V4 } from './session-debug-constants'
import type {
  SessionDebugEndV4,
  SessionDebugExportV4,
  SessionDebugHandV4,
  SessionDebugHeaderV4,
} from './session-debug-schema'

export const SESSION_DEBUG_JSONL_BATCH_BYTES = 256 * 1024

export function *serializeSessionDebugJsonlParts(
  debugExport: SessionDebugExportV4,
  batchBytes = SESSION_DEBUG_JSONL_BATCH_BYTES,
): Generator<string> {
  let batch = ''
  function *records(): Generator<SessionDebugHeaderV4 | SessionDebugHandV4 | SessionDebugEndV4> {
    yield debugExport.header
    yield *debugExport.hands
    yield debugExport.end
  }
  for (const record of records()) {
    const line = `${JSON.stringify(record)}\n`
    if (batch && new Blob([batch, line]).size > batchBytes) {
      yield batch
      batch = ''
    }
    if (new Blob([line]).size > batchBytes) {
      if (batch) yield batch
      batch = ''
      yield line
    } else {
      batch += line
    }
  }
  if (batch) yield batch
}

export function parseSessionDebugJsonl(text: string): SessionDebugExportV4 {
  const records = text.trimEnd().split('\n').map(line => JSON.parse(line) as (
    SessionDebugHeaderV4 | SessionDebugHandV4 | SessionDebugEndV4
  ))
  const header = records[0]
  const end = records.at(-1)
  if (header?.recordType !== 'session' || header.schemaVersion !== SESSION_DEBUG_SCHEMA_VERSION_V4) {
    throw new Error('Invalid or unsupported debug-session header')
  }
  if (end?.recordType !== 'end') throw new Error('Incomplete debug session: end record is missing')
  const hands = records.slice(1, -1)
  if (!hands.every(record => record.recordType === 'hand')) throw new Error('Invalid debug-session record order')
  if (end.handCount !== hands.length) throw new Error('Incomplete debug session: hand count does not match footer')
  const decisionCount = hands.reduce((sum, hand) => sum + hand.botDecisions.length, 0)
  if (end.decisionCount !== decisionCount) throw new Error('Incomplete debug session: decision count does not match footer')
  return { header, hands, end }
}
