// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { DecisionContext, ScoreContribution } from './bot-decision-types'
import { params } from './bot-params'
import { factor, scoringArchetypeId } from './bot-scoring-common'
import { resolveTableFormat } from './bot-table-format'
import { isAtLeast } from './bot-variant-evaluation'
import { ploDrawlessWeakCbetScale } from './bot-scoring-plo'

export function dynamicFoldFactors(context: DecisionContext): ScoreContribution[] {
  const { gameView, handAssessment: hand, metrics, streetAnalysis } = context
  if (gameView.phase === 'preflop' || metrics.toCallPotRatio <= 0) return []

  const result: ScoreContribution[] = []

  const isPLO = context.variantId === 'omaha-high'
  const riskTolerance = context.botState.personality.riskTolerance
  const riskFactor = 1 - (riskTolerance - 50) / 100
  const isLag = context.botState.personality.archetype.name === 'LAG'
  const isNit = context.botState.personality.archetype.name === 'Nit'
  const isCS = context.botState.personality.archetype.name === 'Calling Station'
  const tableFormat = resolveTableFormat(context.tableSize)
  const variantBoost = isPLO ? (isLag ? 0.9 : 1.3) : isLag ? 0.95 : 1.0
  const huMultiplier =
    !isPLO && tableFormat === 'heads-up' ? (isCS ? 3.2 : isLag ? 1.8 : isNit ? 1.0 : 1.7) : 1.0
  const basePenalty = tableFormat === 'full-ring' ? -12 : -21
  const baseCategoryMultiplier: Record<string, number> = isNit
    ? { air: 0.3, weak: 1.0, marginal: 1.0, medium: 1.0, good: 1.2 }
    : isLag
      ? { air: 0.3, weak: 0.75, marginal: 1.0, medium: 1.4, good: 1.6 }
      : { air: 0.35, weak: 0.65, marginal: 0.92, medium: 1.3, good: 1.5 }
  const catMul = baseCategoryMultiplier[hand.category] ?? 1.0

  if (gameView.phase === 'flop') {
    const isPFA = streetAnalysis?.iAmPreflopAggressor
    const handInDefenseRange = isPLO
      ? hand.category === 'air' ||
        hand.category === 'weak' ||
        hand.category === 'marginal' ||
        hand.category === 'medium'
      : tableFormat === 'heads-up'
        ? hand.category === 'air' ||
          hand.category === 'weak' ||
          hand.category === 'marginal' ||
          hand.category === 'medium'
        : hand.category === 'weak' || hand.category === 'marginal' || hand.category === 'medium'
    if (isFacingContinuationBet(context) && handInDefenseRange) {
      result.push(
        factor(
          'betting-context',
          'C-Bet defense — call with equity',
          Math.round(
            basePenalty *
              catMul *
              riskFactor *
              variantBoost *
              huMultiplier *
              ploDrawlessWeakCbetScale(context),
          ),
        ),
      )
    } else if (isPFA && hand.category !== 'air') {
      result.push(
        factor(
          'betting-context',
          'PFA defending flop lead',
          Math.round(-7 * riskFactor * variantBoost),
        ),
      )
    }
  }

  if (
    gameView.phase === 'turn' &&
    metrics.toCallPotRatio > 0 &&
    isAtLeast(hand.category, 'medium')
  ) {
    result.push(
      factor(
        'betting-context',
        'Turn defense — continue with medium+ hands',
        Math.round(-6 * riskFactor),
      ),
    )
  }

  if (!isPLO && metrics.spr <= 3 && isAtLeast(hand.category, 'medium')) {
    result.push(
      factor(
        'betting-context',
        `Low SPR ${metrics.spr.toFixed(2)} — pot committed, defend`,
        Math.round(-14 * riskFactor),
      ),
    )
  } else if (!isPLO && metrics.spr <= 5 && isAtLeast(hand.category, 'marginal')) {
    result.push(
      factor(
        'betting-context',
        `Moderate SPR ${metrics.spr.toFixed(2)} — defend more often`,
        Math.round(-6 * riskFactor),
      ),
    )
  }

  const stats = context.opponentStats
  if (
    stats &&
    stats.confidence > 0.5 &&
    stats.aggression > 55 &&
    isAtLeast(hand.category, 'marginal')
  ) {
    result.push(
      factor(
        'opponent-read',
        'Aggressive opponent — defend wider against pressure',
        Math.round(-4 * riskFactor),
      ),
    )
  }

  return result
}

export function cbetDefenseCallBonus(context: DecisionContext): ScoreContribution[] {
  if (!isFacingContinuationBet(context)) return []
  const candidateScale = cbetDefenseCandidateScale(context, false)
  if (candidateScale <= 0) return []

  const variant = context.variantId === 'omaha-high' ? 'plo' : 'nlhe'
  const archetype = scoringArchetypeId(context)
  const format = resolveTableFormat(context.tableSize)
  const value = Math.round(
    params.scoring.cbetDefenseCallBonus[variant][archetype][format] * candidateScale,
  )
  if (value === 0) return []

  return [
    factor(
      'betting-context',
      value > 0
        ? 'C-Bet defense — continue with realizable equity'
        : 'C-Bet defense — prefer raise or fold over a marginal call',
      value,
    ),
  ]
}

export function cbetDefenseFoldAdjustment(context: DecisionContext): ScoreContribution[] {
  if (!isFacingContinuationBet(context)) return []
  const candidateScale = cbetDefenseCandidateScale(context, false)
  if (candidateScale <= 0) return []
  const variant = context.variantId === 'omaha-high' ? 'plo' : 'nlhe'
  const archetype = scoringArchetypeId(context)
  const format = resolveTableFormat(context.tableSize)
  const callBonus = params.scoring.cbetDefenseCallBonus[variant][archetype][format]
  if (callBonus === 0) return []

  return [
    factor(
      'betting-context',
      callBonus > 0
        ? 'C-Bet defense mix — folding realizable equity too often'
        : 'C-Bet defense mix — disciplined marginal fold',
      -Math.round(callBonus * 0.5 * candidateScale),
    ),
  ]
}

export function nlheFlopDefenseFactors(
  action: 'fold' | 'call',
  context: DecisionContext,
): ScoreContribution[] {
  const hand = context.handAssessment
  if (
    context.variantId !== 'texas-holdem' ||
    context.gameView.phase !== 'flop' ||
    context.metrics.callAmount <= 0 ||
    context.streetAnalysis?.iAmPreflopAggressor ||
    (hand.category !== 'air' &&
      hand.category !== 'weak' &&
      hand.category !== 'marginal' &&
      hand.category !== 'medium')
  )
    return []

  const archetype = scoringArchetypeId(context)
  const format = resolveTableFormat(context.tableSize)
  const baseValue = params.scoring.nlheFlopDefenseMods[archetype][format]
  if (baseValue === 0) return []
  const categoryScale = hand.category === 'air' ? 0.55 : hand.category === 'weak' ? 0.75 : 1
  const value = Math.round(baseValue * categoryScale)
  if (value === 0) return []

  return [
    factor(
      'betting-context',
      'NLHE loose flop defense — continue beyond recognized c-bet lines',
      action === 'call' ? value : -value,
    ),
  ]
}

export function cbetDefenseCandidateScale(
  context: DecisionContext,
  allowBlockerAir: boolean,
): number {
  const hand = context.handAssessment
  const multiwayScale = drawlessUnmadeMultiwayScale(context) * ploDrawlessWeakCbetScale(context)

  if (hand.category === 'air') {
    if (hand.drawTypes.length > 0 || (allowBlockerAir && hand.blockerValue >= 20))
      return multiwayScale

    const format = resolveTableFormat(context.tableSize)
    if (
      context.variantId === 'texas-holdem' &&
      format === 'six-max' &&
      context.streetAnalysis?.activeOpponents === 1 &&
      scoringArchetypeId(context) === 'calling-station'
    )
      return multiwayScale
    if (context.variantId !== 'texas-holdem' || format !== 'heads-up') return 0

    const archetype = scoringArchetypeId(context)
    if (archetype === 'lag') return 0.75 * multiwayScale
    if (archetype === 'calling-station') return multiwayScale
    return 0
  }
  return hand.category === 'weak' || hand.category === 'marginal' || hand.category === 'medium'
    ? multiwayScale
    : 0
}

export function cbetDefenseRaiseCandidateScale(context: DecisionContext): number {
  const hand = context.handAssessment
  const multiwayScale = drawlessUnmadeMultiwayScale(context) * ploDrawlessWeakCbetScale(context)
  if (hand.drawTypes.length > 0) return 1
  if (hand.category === 'air') return cbetDefenseCandidateScale(context, true)
  if (hand.category === 'weak') return (hand.made ? 0.55 : 0.65) * multiwayScale
  if (hand.category === 'marginal') return 0.7 * multiwayScale
  if (hand.category === 'medium') return 0.6 * multiwayScale
  return 0
}

export function drawlessUnmadeMultiwayScale(context: DecisionContext): number {
  const hand = context.handAssessment
  const activeOpponents = context.streetAnalysis?.activeOpponents ?? 1
  const forcedAllIn = context.metrics.forcedAllInRatio >= 1
  const dampCallingStationDefense =
    context.variantId === 'texas-holdem' &&
    !hand.made &&
    hand.drawTypes.length === 0 &&
    (activeOpponents >= 3 || forcedAllIn) &&
    scoringArchetypeId(context) === 'calling-station'
  return dampCallingStationDefense ? 0.25 : 1
}

export function isFacingContinuationBet(context: DecisionContext): boolean {
  const analysis = context.streetAnalysis
  if (
    context.gameView.phase !== 'flop' ||
    context.metrics.toCallPotRatio <= 0 ||
    !analysis ||
    analysis.iAmPreflopAggressor
  )
    return false

  const preflopAggressor = analysis.streetAggressor.preflop
  const flopAggression = analysis.streetAggression?.flop
  if (!flopAggression) {
    return preflopAggressor !== null && analysis.streetAggressor.flop === preflopAggressor
  }
  return (
    preflopAggressor !== null &&
    flopAggression.aggressiveActionCount === 1 &&
    flopAggression.openingAggressor === preflopAggressor &&
    flopAggression.lastAggressor === preflopAggressor
  )
}
