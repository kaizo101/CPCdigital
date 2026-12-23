import type { CSSProperties } from 'react'

export const miniControlButton = (disabled = false): CSSProperties => ({
  padding: '7px 14px',
  borderRadius: 6,
  border: '1px solid rgba(120, 33, 28, 0.55)',
  background: disabled ? '#4a5568' : 'linear-gradient(180deg, #c92a1c 0%, #871911 100%)',
  color: '#fff',
  fontSize: 12,
  fontWeight: 700,
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.55 : 1,
})

export const primaryActionButton = (disabled = false): CSSProperties => ({
  minHeight: 56,
  padding: '8px 12px',
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.18)',
  cursor: disabled ? 'not-allowed' : 'pointer',
  background: disabled
    ? '#4a5568'
    : 'linear-gradient(180deg, #cf2d20 0%, #8e1d15 58%, #62100c 100%)',
  color: '#fff',
  fontWeight: 700,
  fontSize: 16,
  lineHeight: 1.15,
  whiteSpace: 'pre-line',
  boxShadow: disabled
    ? 'none'
    : 'inset 0 1px 0 rgba(255,255,255,0.18), 0 10px 22px rgba(0,0,0,0.28)',
  opacity: disabled ? 0.55 : 1,
})
