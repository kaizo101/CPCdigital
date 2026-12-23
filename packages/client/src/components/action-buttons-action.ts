import type { PlayerAction } from '@cpc/shared'

export function getAggressiveActionForAmount(
  amount: number,
  canMakeFullRaise: boolean,
): PlayerAction {
  return canMakeFullRaise ? { type: 'raise', amount } : { type: 'all-in' }
}
