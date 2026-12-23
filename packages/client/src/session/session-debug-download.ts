import { requestTextFileExport } from '../utils/file-export'
import { safeIdSegment } from './session-export-metadata'
import { serializeSessionDebugJsonlParts } from './session-debug-jsonl'
import type {
  SessionDebugExportV4,
  SessionDebugRecord,
  SessionDebugRecordV2,
  SessionDebugRecordV3,
} from './session-debug-schema'

export function serializeSessionDebugRecord(record: SessionDebugRecord | SessionDebugRecordV2 | SessionDebugRecordV3): string {
  return JSON.stringify(record, null, 2)
}

export function createSessionDebugFilename(exportedAt: string, sessionId?: string): string {
  if (sessionId) return `cpcdigital-session-debug_${safeIdSegment(sessionId)}.json`
  const timestamp = exportedAt.replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')
  return `cpcdigital-session-debug_${timestamp}.json`
}

export function createSessionDebugJsonlFilename(exportedAt: string, sessionId?: string): string {
  if (sessionId) return `cpcdigital-session-debug_${safeIdSegment(sessionId)}.jsonl`
  const timestamp = exportedAt.replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')
  return `cpcdigital-session-debug_${timestamp}.jsonl`
}

export function downloadSessionDebugRecord(record: SessionDebugRecord | SessionDebugRecordV2 | SessionDebugRecordV3): void {
  requestTextFileExport({
    data: serializeSessionDebugRecord(record),
    filename: createSessionDebugFilename(record.exportedAt, record.session.id),
    mimeType: 'application/json',
    title: 'CPCdigital Debug-Session',
    dialogTitle: 'Debug-Session exportieren',
  })
}

export function downloadSessionDebugExport(debugExport: SessionDebugExportV4): Promise<void> {
  return requestTextFileExport({
    data: serializeSessionDebugJsonlParts(debugExport),
    filename: createSessionDebugJsonlFilename(
      debugExport.header.exportedAt,
      debugExport.header.session.id,
    ),
    mimeType: 'application/x-ndjson',
    title: 'CPCdigital Debug-Session',
    dialogTitle: 'Debug-Session exportieren',
  })
}
