import { getAggressiveActionLabel } from '../action-display'
import { CompactActionButtons } from './CompactActionButtons'
import { DesktopActionButtons } from './DesktopActionButtons'
import { useRaiseAmountControls } from './useRaiseAmountControls'
import type { ActionButtonsProps } from './action-buttons-types'

export { getAggressiveActionForAmount } from './action-buttons-action'

/** Chooses the existing compact or desktop renderer after deriving amount state. */
export function ActionButtons(props: ActionButtonsProps) {
  const controls = useRaiseAmountControls({
    isMyTurn: props.isMyTurn,
    canAct: props.canAct,
    canRaise: props.canRaise,
    currentBet: props.currentBet,
    bigBlind: props.bigBlind,
    minRaise: props.minRaise,
    maxRaise: props.maxRaise,
    potRaiseTo: props.potRaiseTo,
    stepSize: props.stepSize,
    raiseAmount: props.raiseAmount,
    setRaiseAmount: props.setRaiseAmount,
  })
  if (!props.isMyTurn) return null
  const aggressiveActionLabel = getAggressiveActionLabel(props.currentBet)
  return props.variant !== 'desktop' && props.variant != null ? (
    <CompactActionButtons
      props={props}
      controls={controls}
      aggressiveActionLabel={aggressiveActionLabel}
    />
  ) : (
    <DesktopActionButtons
      props={props}
      controls={controls}
      aggressiveActionLabel={aggressiveActionLabel}
    />
  )
}
