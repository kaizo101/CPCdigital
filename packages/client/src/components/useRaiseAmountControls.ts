import { useEffect, useRef, useState } from 'react'
import {
  clamp,
  calculateThreeXRaise,
  formatChipInput,
  isMaximumChipAmount,
  parseChipInput,
  roundToCents,
  snapToChipUnit,
} from '../utils/format'

export interface RaiseAmountControlsInput {
  isMyTurn: boolean
  canAct: boolean
  canRaise: boolean
  currentBet: number
  bigBlind: number
  minRaise: number
  maxRaise: number
  potRaiseTo: number
  stepSize: number
  raiseAmount: number
  setRaiseAmount: (amount: number) => void
}

/** UI amount/input state only; the engine remains the source of legal limits. */
export function useRaiseAmountControls(input: RaiseAmountControlsInput) {
  const {
    isMyTurn,
    canAct,
    canRaise,
    currentBet,
    bigBlind,
    minRaise,
    maxRaise,
    potRaiseTo,
    stepSize,
    raiseAmount,
    setRaiseAmount,
  } = input
  const normalizedStep = Math.max(roundToCents(stepSize), 0.01)
  const sliderMax = Math.max(minRaise, maxRaise)
  const canMakeFullRaise = canRaise && maxRaise >= minRaise
  const [raiseInput, setRaiseInput] = useState(() => formatChipInput(raiseAmount || minRaise))
  const [isEditingRaise, setIsEditingRaise] = useState(false)
  const [showRaisePresets, setShowRaisePresets] = useState(false)
  const compactRaiseRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const snapRaise = (amount: number, mode: 'nearest' | 'up' | 'down' = 'nearest') => {
    const bounded = clamp(roundToCents(amount), minRaise, sliderMax)
    return clamp(snapToChipUnit(bounded, minRaise, normalizedStep, mode), minRaise, sliderMax)
  }
  const sliderValue = snapRaise(raiseAmount || minRaise)
  const applyRaise = (amount: number, mode: 'nearest' | 'up' | 'down' = 'nearest') => {
    const nextAmount = snapRaise(amount, mode)
    setRaiseAmount(nextAmount)
    setRaiseInput(formatChipInput(nextAmount))
  }
  const setPotRaise = () => applyRaise(potRaiseTo, 'up')
  const setThreeXRaise = () => applyRaise(calculateThreeXRaise(currentBet, bigBlind), 'up')
  const threeXLabel = currentBet > bigBlind ? '3×' : '3 BB'
  const setMaxRaise = () => applyRaise(sliderMax, 'up')
  const isAllInSelected =
    !canMakeFullRaise || (isMaximumChipAmount(sliderValue, maxRaise) && !canRaise)

  useEffect(() => {
    if (!isEditingRaise) setRaiseInput(formatChipInput(sliderValue))
  }, [sliderValue, isEditingRaise])

  const commitRaiseInput = (): number | null => {
    const parsed = parseChipInput(raiseInput)
    if (parsed == null) {
      setRaiseInput(formatChipInput(sliderValue))
      setIsEditingRaise(false)
      return null
    }

    const committedAmount = snapRaise(parsed)
    setRaiseAmount(committedAmount)
    setRaiseInput(formatChipInput(committedAmount))
    setIsEditingRaise(false)
    return committedAmount
  }

  useEffect(() => {
    if (!isMyTurn || !canAct) return
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const direction = event.deltaY > 0 ? 'down' : 'up'
      applyRaise(sliderValue + (direction === 'up' ? normalizedStep : -normalizedStep), direction)
    }
    window.addEventListener('wheel', handleWheel, { passive: false })
    return () => window.removeEventListener('wheel', handleWheel)
  }, [isMyTurn, canAct, sliderValue, normalizedStep])

  useEffect(() => {
    if (!showRaisePresets) return
    const closePresets = (event: PointerEvent) => {
      if (!compactRaiseRef.current?.contains(event.target as Node)) {
        setShowRaisePresets(false)
      }
    }
    document.addEventListener('pointerdown', closePresets)
    return () => document.removeEventListener('pointerdown', closePresets)
  }, [showRaisePresets])

  return {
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
  }
}
