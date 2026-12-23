import { formatChipInput, formatChips, sanitizeChipInput } from '../utils/format'
import { miniControlButton, primaryActionButton } from './action-buttons-style'
import { getAggressiveActionForAmount } from './action-buttons-action'
import type { ActionButtonsProps, RaiseAmountControls } from './action-buttons-types'

export function DesktopActionButtons({
  props,
  controls,
  aggressiveActionLabel,
}: {
  props: ActionButtonsProps
  controls: RaiseAmountControls
  aggressiveActionLabel: string
}) {
  const { canAct, canFold, canCheck, canRaise, toCall, currency, onAction, minRaise, maxRaise } =
    props
  const {
    normalizedStep,
    sliderMax,
    canMakeFullRaise,
    raiseInput,
    setRaiseInput,
    setIsEditingRaise,
    inputRef,
    snapRaise,
    sliderValue,
    applyRaise,
    setPotRaise,
    setThreeXRaise,
    threeXLabel,
    setMaxRaise,
    isAllInSelected,
    commitRaiseInput,
  } = controls
  const actionForAmount = (amount: number) => getAggressiveActionForAmount(amount, canMakeFullRaise)
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '1fr',
        gap: 10,
        width: 'min(720px, calc(100vw - 36px))',
        padding: '10px 12px 12px',
        background: 'linear-gradient(180deg, rgba(24,24,27,0.98) 0%, rgba(10,10,12,0.98) 100%)',
        border: '1px solid rgba(255,255,255,0.08)',
        borderRadius: 12,
        marginTop: 12,
        boxShadow: '0 18px 34px rgba(0,0,0,0.3)',
      }}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'auto auto auto auto',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <button
          onClick={() => applyRaise(minRaise)}
          disabled={!canAct || !canMakeFullRaise}
          style={miniControlButton(!canAct || !canMakeFullRaise)}
        >
          Min
        </button>
        <button
          onClick={setThreeXRaise}
          disabled={!canAct || !canMakeFullRaise}
          style={miniControlButton(!canAct || !canMakeFullRaise)}
        >
          {threeXLabel}
        </button>
        <button
          onClick={setPotRaise}
          disabled={!canAct || !canMakeFullRaise}
          style={miniControlButton(!canAct || !canMakeFullRaise)}
        >
          Pot
        </button>
        <button
          onClick={setMaxRaise}
          disabled={!canAct || !canRaise}
          style={miniControlButton(!canAct || !canRaise)}
        >
          Max
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '8px 10px',
          borderRadius: 8,
          background: 'rgba(34,34,36,0.78)',
          border: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          value={raiseInput}
          onFocus={(e) => {
            setIsEditingRaise(true)
            e.currentTarget.select()
          }}
          onChange={(e) => {
            setRaiseInput(sanitizeChipInput(e.target.value))
          }}
          onBlur={commitRaiseInput}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              const committedAmount = commitRaiseInput()
              if (committedAmount != null && canAct && canMakeFullRaise) {
                onAction(actionForAmount(committedAmount))
              }
            } else if (e.key === 'Escape') {
              setRaiseInput(formatChipInput(sliderValue))
              setIsEditingRaise(false)
              e.currentTarget.blur()
            }
          }}
          disabled={!canAct || !canMakeFullRaise}
          style={{
            width: 88,
            padding: '7px 8px',
            borderRadius: 4,
            border: '1px solid rgba(255,255,255,0.12)',
            background: canAct ? '#f4f4f4' : '#cfcfcf',
            color: '#111',
            fontSize: 13,
            textAlign: 'center',
          }}
        />
        <input
          type="range"
          min={minRaise}
          max={sliderMax}
          step={normalizedStep}
          value={sliderValue}
          disabled={!canAct || !canMakeFullRaise}
          onChange={(e) => applyRaise(Number(e.target.value))}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (!canAct || !canMakeFullRaise) return
            const keyboardAmount = snapRaise(Number(e.currentTarget.value))
            onAction(actionForAmount(keyboardAmount))
          }}
          style={{ width: '100%' }}
        />
        <div style={{ color: '#8f98a4', fontSize: 10, minWidth: 74, textAlign: 'right' }}>
          {formatChips(sliderValue, currency)}
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: 10,
        }}
      >
        <button
          onClick={() => onAction({ type: 'fold' })}
          disabled={!canAct || !canFold}
          style={primaryActionButton(!canAct || !canFold)}
        >
          Fold
        </button>
        <button
          onClick={() => onAction({ type: canCheck ? 'check' : 'call' })}
          disabled={!canAct}
          style={primaryActionButton(!canAct)}
        >
          {canCheck ? 'Check' : `Call ${formatChips(toCall, currency)}`}
        </button>
        <button
          onClick={() =>
            onAction(isAllInSelected ? { type: 'all-in' } : { type: 'raise', amount: sliderValue })
          }
          disabled={!canAct || !canRaise}
          style={primaryActionButton(!canAct || !canRaise)}
        >
          {isAllInSelected
            ? `All-in ${formatChips(maxRaise, currency)}`
            : `${aggressiveActionLabel} ${formatChips(sliderValue, currency)}`}
        </button>
      </div>
    </div>
  )
}
