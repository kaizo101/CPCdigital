import type { PlayerAction } from '@cpc/shared'
import type { DisplayCurrency } from '../utils/format'
import type { useRaiseAmountControls } from './useRaiseAmountControls'

export interface ActionButtonsProps {
  isMyTurn: boolean
  canCheck: boolean
  canRaise: boolean
  canFold: boolean
  canAct: boolean
  toCall: number
  currentBet: number
  minRaise: number
  maxRaise: number
  potRaiseTo: number
  stepSize: number
  bigBlind: number
  raiseAmount: number
  setRaiseAmount: (amount: number) => void
  onAction: (action: PlayerAction) => void
  currency: DisplayCurrency
  variant?: 'desktop' | 'androidCompact' | 'webCompact'
}

export type RaiseAmountControls = ReturnType<typeof useRaiseAmountControls>
