import type { HandResult, Player } from '@cpc/shared'
import { formatChips, type DisplayCurrency } from '../utils/format'

export function HandResultOverlay({
  results,
  players,
  currency,
}: {
  results: HandResult[]
  players: Player[]
  currency: DisplayCurrency
}) {
  if (!results || results.length === 0) return null

  const grouped = results
    .filter((r) => r.amount > 0)
    .reduce((acc, r) => {
      const existing = acc.find((g) => g.playerId === r.playerId)
      if (existing) {
        existing.amount += r.amount
        if (!existing.handName && r.handName) existing.handName = r.handName
      } else {
        acc.push({ ...r })
      }
      return acc
    }, [] as HandResult[])

  return (
    <div
      style={{
        position: 'absolute',
        left: '50%',
        top: '30%',
        transform: 'translate(-50%, -50%)',
        background: 'rgba(0,0,0,0.85)',
        padding: '12px 20px',
        borderRadius: 8,
        zIndex: 50,
        border: '2px solid #f0c040',
      }}
    >
      <div style={{ color: '#f0c040', fontWeight: 'bold', marginBottom: 4 }}>Hand Complete</div>
      {grouped.map((r, i) => {
        const p = players.find((pl) => pl.id === r.playerId)
        return (
          <div key={i} style={{ color: '#fff', fontSize: 14 }}>
            {p?.name === 'You' ? 'You win' : `${p?.name} wins`} {formatChips(r.amount, currency)}{' '}
            {r.handName && `(${r.handName})`}
          </div>
        )
      })}
    </div>
  )
}
