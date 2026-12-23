import type { CSSProperties } from 'react'

const actionButtonStyle = (bg: string, disabled = false): CSSProperties => ({
  padding: '10px 18px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.18)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  background: disabled ? '#4a5568' : `linear-gradient(180deg, ${bg} 0%, rgba(25,25,25,0.98) 100%)`,
  color: '#fff',
  fontWeight: 700,
  fontSize: 13,
  boxShadow: disabled
    ? 'none'
    : 'inset 0 1px 0 rgba(255,255,255,0.15), 0 8px 18px rgba(0,0,0,0.22)',
  opacity: disabled ? 0.55 : 1,
})

export { actionButtonStyle }

export function SessionExportDialog({
  onClose,
  onExportSessionLog,
  onExportDebugRecord,
  debugExporting,
}: {
  onClose: () => void
  onExportSessionLog: () => void
  onExportDebugRecord: () => void | Promise<void>
  debugExporting: boolean
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Session exportieren"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 220,
        display: 'grid',
        placeItems: 'center',
        background: 'rgba(0,0,0,0.72)',
        padding: 16,
      }}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        style={{
          width: 'min(420px, calc(100vw - 32px))',
          border: '1px solid rgba(255,255,255,0.16)',
          borderRadius: 12,
          background: '#11151a',
          padding: 18,
          color: '#e5edf5',
          boxShadow: '0 20px 50px rgba(0,0,0,0.55)',
        }}
      >
        <div style={{ fontSize: 17, fontWeight: 800 }}>Session exportieren</div>
        <div style={{ marginTop: 5, color: '#94a3b8', fontSize: 12 }}>
          Wähle das Format passend zum Zweck.
        </div>
        <div style={{ display: 'grid', gap: 9, marginTop: 15 }}>
          <button
            type="button"
            onClick={() => {
              onClose()
              onExportSessionLog()
            }}
            style={actionButtonStyle('#334155')}
          >
            Hand-History als Text (.txt)
          </button>
          <button
            type="button"
            disabled={debugExporting}
            onClick={() => {
              onClose()
              void onExportDebugRecord()
            }}
            style={actionButtonStyle('#075985', debugExporting)}
          >
            {debugExporting ? 'Debug-Export läuft …' : 'Kompakte Debug-Session (.jsonl)'}
          </button>
          <button type="button" onClick={onClose} style={actionButtonStyle('#30343c')}>
            Abbrechen
          </button>
        </div>
      </div>
    </div>
  )
}
