import { formatChipInput, formatChips, sanitizeChipInput } from '../utils/format'
import { CompactActionStyles } from './CompactActionStyles'
import { miniControlButton } from './action-buttons-style'
import { getAggressiveActionForAmount } from './action-buttons-action'
import type { ActionButtonsProps, RaiseAmountControls } from './action-buttons-types'

export function CompactActionButtons({
  props,
  controls,
  aggressiveActionLabel,
}: {
  props: ActionButtonsProps
  controls: RaiseAmountControls
  aggressiveActionLabel: string
}) {
  const { variant, canAct, canFold, canCheck, canRaise, toCall, currency, onAction, minRaise } =
    props
  const {
    normalizedStep,
    sliderMax,
    canMakeFullRaise,
    raiseInput,
    setRaiseInput,
    isEditingRaise,
    setIsEditingRaise,
    showRaisePresets,
    setShowRaisePresets,
    compactRaiseRef,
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
  const isAndroidCompact = variant === 'androidCompact'
  const compactPrimaryButton = (disabled = false): React.CSSProperties => ({
    height: '100%',
    minHeight: 44,
    minWidth: 0,
    padding: '5px 7px',
    overflow: 'hidden',
    borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.16)',
    cursor: disabled ? 'not-allowed' : 'pointer',
    background: disabled
      ? '#353a43'
      : 'linear-gradient(180deg, #cf2d20 0%, #8e1d15 58%, #62100c 100%)',
    color: '#fff',
    fontFamily: 'inherit',
    fontSize: isAndroidCompact ? 13 : 11,
    fontWeight: 800,
    lineHeight: 1.1,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    boxShadow: disabled
      ? 'none'
      : 'inset 0 1px 0 rgba(255,255,255,0.16), 0 5px 12px rgba(0,0,0,0.3)',
    opacity: disabled ? 0.52 : 1,
  })
  const adjustRaise = (direction: 'up' | 'down') => {
    applyRaise(sliderValue + (direction === 'up' ? normalizedStep : -normalizedStep), direction)
  }
  const selectPreset = (applyPreset: () => void) => {
    applyPreset()
    setShowRaisePresets(false)
  }
  const startFreeRaiseInput = () => {
    setShowRaisePresets(false)
    setIsEditingRaise(true)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  return (
    <div className="compact-action-bar" data-variant={variant} data-testid="compact-action-bar">
      <CompactActionStyles />

      {isAndroidCompact && (
        <div className="compact-preset-dock" role="group" aria-label="Einsatz-Presets">
          <button
            type="button"
            onClick={setThreeXRaise}
            disabled={!canAct || !canMakeFullRaise}
            style={miniControlButton(!canAct || !canMakeFullRaise)}
          >
            {threeXLabel}
          </button>
          <button
            type="button"
            onClick={setPotRaise}
            disabled={!canAct || !canMakeFullRaise}
            style={miniControlButton(!canAct || !canMakeFullRaise)}
          >
            Pot
          </button>
          <button
            type="button"
            onClick={setMaxRaise}
            disabled={!canAct || !canRaise}
            style={miniControlButton(!canAct || !canRaise)}
          >
            Max
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={() => onAction({ type: 'fold' })}
        disabled={!canAct || !canFold}
        style={compactPrimaryButton(!canAct || !canFold)}
      >
        Fold
      </button>
      <button
        type="button"
        onClick={() => onAction({ type: canCheck ? 'check' : 'call' })}
        disabled={!canAct}
        style={compactPrimaryButton(!canAct)}
      >
        {canCheck ? 'Check' : `Call ${formatChips(toCall, currency)}`}
      </button>
      <button
        type="button"
        onClick={() => {
          setShowRaisePresets(false)
          onAction(isAllInSelected ? { type: 'all-in' } : { type: 'raise', amount: sliderValue })
        }}
        disabled={!canAct || !canRaise}
        style={compactPrimaryButton(!canAct || !canRaise)}
      >
        {isAllInSelected ? 'All-in' : aggressiveActionLabel}
      </button>

      <div className="compact-raise-field" ref={compactRaiseRef}>
        {isAndroidCompact && !isEditingRaise ? (
          <button
            type="button"
            className="compact-raise-input compact-raise-trigger"
            aria-label="Freie Einsatzhöhe eingeben"
            onClick={startFreeRaiseInput}
            disabled={!canAct || !canMakeFullRaise}
          >
            {raiseInput}
          </button>
        ) : (
          <input
            ref={inputRef}
            className="compact-raise-input"
            aria-label="Einsatzhöhe"
            type="text"
            inputMode="decimal"
            value={raiseInput}
            onFocus={(event) => {
              setIsEditingRaise(true)
              if (!isAndroidCompact) setShowRaisePresets(true)
              event.currentTarget.select()
            }}
            onClick={() => {
              if (!isAndroidCompact) setShowRaisePresets(true)
            }}
            onChange={(event) => setRaiseInput(sanitizeChipInput(event.target.value))}
            onBlur={commitRaiseInput}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                const committedAmount = commitRaiseInput()
                setShowRaisePresets(false)
                if (committedAmount != null && canAct && canMakeFullRaise) {
                  onAction(actionForAmount(committedAmount))
                }
              } else if (event.key === 'Escape') {
                setRaiseInput(formatChipInput(sliderValue))
                setIsEditingRaise(false)
                setShowRaisePresets(false)
                event.currentTarget.blur()
              }
            }}
            disabled={!canAct || !canMakeFullRaise}
          />
        )}
        {showRaisePresets && (
          <div
            className="compact-raise-presets"
            data-android="false"
            role="group"
            aria-label="Einsatz-Presets"
          >
            <button
              type="button"
              onClick={() => selectPreset(() => applyRaise(minRaise))}
              style={miniControlButton(false)}
            >
              Min
            </button>
            <button
              type="button"
              onClick={() => selectPreset(setThreeXRaise)}
              style={miniControlButton(false)}
            >
              {threeXLabel}
            </button>
            <button
              type="button"
              onClick={() => selectPreset(setPotRaise)}
              style={miniControlButton(false)}
            >
              Pot
            </button>
            <button
              type="button"
              onClick={() => selectPreset(setMaxRaise)}
              style={miniControlButton(false)}
            >
              Max
            </button>
          </div>
        )}
      </div>

      {isAndroidCompact && (
        <>
          <button
            type="button"
            className="compact-adjust-button"
            aria-label="Einsatz verringern"
            onClick={() => adjustRaise('down')}
            disabled={!canAct || !canMakeFullRaise || sliderValue <= minRaise}
          >
            −
          </button>
          <div className="compact-slider-shell">
            <input
              className="compact-raise-slider"
              aria-label="Einsatzhöhe"
              type="range"
              min={minRaise}
              max={sliderMax}
              step={normalizedStep}
              value={sliderValue}
              disabled={!canAct || !canMakeFullRaise}
              onChange={(event) => applyRaise(Number(event.target.value))}
            />
            <div className="compact-slider-scale" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>
          <button
            type="button"
            className="compact-adjust-button"
            aria-label="Einsatz erhöhen"
            onClick={() => adjustRaise('up')}
            disabled={!canAct || !canMakeFullRaise || sliderValue >= sliderMax}
          >
            +
          </button>
        </>
      )}
    </div>
  )
}
