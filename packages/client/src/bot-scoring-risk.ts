// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { DecisionContext, ScoreContribution } from './bot-decision-types'
import { params } from './bot-params'
import { clip, factor, maxAggressiveStreetCount, scoringArchetypeId } from './bot-scoring-common'
import { preflopRaiseDepthBlocked } from './bot-scoring-preflop'
import { estimateOpponentRanges } from './bot-range-estimation'
import {
  calculateForcedAllInSeverity,
  calculateInverseSeverity,
  calculateLinearSeverity,
} from './bot-commitment'

export function aggressiveAllInRiskFactors(context: DecisionContext): ScoreContribution[] {
  const { gameView, handAssessment: hand, metrics } = context
  const preflop = gameView.phase === 'preflop'

  if (preflop) {
    if (preflopRaiseDepthBlocked(context)) {
      const proposedLevel = (context.streetAnalysis?.preflopRaiseCount ?? 0) + 2
      return [
        factor(
          'betting-context',
          `${proposedLevel}-bet shove requires a premium hand`,
          params.scoring.allInMods.uncommittedStrong,
        ),
      ]
    }
    const unopenedOrLimped = gameView.currentBet <= gameView.bigBlind
    const raiseCount = context.streetAnalysis?.preflopRaiseCount ?? 0
    const uncommitted = metrics.potCommitment < 0.25
    const uncommittedForSingleRaise =
      metrics.potCommitment < (hand.category === 'premium' ? 0.2 : 0.25)
    if (
      unopenedOrLimped &&
      metrics.playerStartingStackBb >= 25 &&
      hand.category !== 'premium' &&
      uncommitted
    ) {
      return [
        factor(
          'betting-context',
          `Non-short open shove ${metrics.playerStartingStackBb.toFixed(0)} BB starting stack`,
          params.scoring.allInMods.deepOpenShove,
        ),
      ]
    }
    if (unopenedOrLimped && metrics.playerStartingStackBb >= 40) {
      return [
        factor(
          'betting-context',
          `Deep-stack open shove ${metrics.playerStartingStackBb.toFixed(0)} BB starting stack`,
          params.scoring.allInMods.deepOpenShove,
        ),
      ]
    }
    if (metrics.playerStartingStackBb >= 100 && metrics.potCommitment < 0.2) {
      return [
        factor(
          'betting-context',
          `Deep stack not committed (${metrics.playerStartingStackBb.toFixed(0)} BB starting stack)`,
          params.scoring.allInMods.uncommittedDeep,
        ),
      ]
    }
    if (raiseCount <= 1 && metrics.playerStartingStackBb >= 40 && uncommittedForSingleRaise) {
      return [
        factor(
          'betting-context',
          `Uncommitted shove after a single raise (${metrics.playerStartingStackBb.toFixed(0)} BB starting stack)`,
          params.scoring.allInMods.uncommittedDeep,
        ),
      ]
    }
    if (
      metrics.playerStartingStackBb >= 40 &&
      hand.category !== 'premium' &&
      metrics.potCommitment < 0.25
    ) {
      return [
        factor(
          'betting-context',
          `Stack not committed for shove (${(metrics.potCommitment * 100).toFixed(0)}%)`,
          params.scoring.allInMods.uncommittedStrong,
        ),
      ]
    }
    return []
  }

  if (
    metrics.spr >= 6 &&
    metrics.effectiveStackBb >= 100 &&
    metrics.potCommitment < 0.25 &&
    hand.nutPotential !== 'nuts'
  ) {
    return [
      factor(
        'betting-context',
        `Deep postflop shove without commitment (SPR ${metrics.spr.toFixed(2)})`,
        params.scoring.allInMods.uncommittedPostflop,
      ),
    ]
  }

  return []
}

export function weakCallDownFactors(context: DecisionContext): ScoreContribution[] {
  const { gameView, handAssessment: hand, streetAnalysis } = context
  if (
    context.variantId !== 'texas-holdem' ||
    !streetAnalysis ||
    (gameView.phase !== 'turn' && gameView.phase !== 'river') ||
    (hand.category !== 'air' && hand.category !== 'weak') ||
    hand.drawTypes.length > 0
  )
    return []

  const aggressiveStreetCount = maxAggressiveStreetCount(context)
  const contributions: ScoreContribution[] = []

  if (aggressiveStreetCount >= 2) {
    contributions.push(
      factor(
        'betting-context',
        `${aggressiveStreetCount}-street pressure against weak showdown value`,
        gameView.phase === 'river'
          ? params.scoring.callDownMods.weakRiverPressure
          : params.scoring.callDownMods.weakTurnPressure,
      ),
    )
  }
  if (gameView.phase === 'river' && !hand.made) {
    contributions.push(
      factor(
        'hand-strength',
        'No made hand at showdown',
        params.scoring.callDownMods.riverNoMadeHand,
      ),
    )

    const ranges = context.opponentRanges ?? estimateOpponentRanges(streetAnalysis)
    if (ranges.some((range) => range.strength === 'strong' || range.strength === 'very-strong')) {
      contributions.push(
        factor(
          'opponent-read',
          'No made hand against a strong river range',
          params.scoring.callDownMods.riverNoMadeHandStrongRange,
        ),
      )
    }
  }

  return contributions
}

export function multiwayFactors(
  action: 'fold' | 'call',
  context: DecisionContext,
): ScoreContribution[] {
  const { activePlayerCount, handAssessment: hand } = context
  if (activePlayerCount <= 2 || hand.category !== 'weak') return []

  const multiwayScale = Math.min(1, (activePlayerCount - 2) / 4)
  const base = action === 'fold' ? 15 : -20
  return [
    factor(
      'hand-strength',
      `Weak hand with ${activePlayerCount} active players`,
      Math.round(base * multiwayScale),
    ),
  ]
}

export function potCommitmentFactors(
  action: 'fold' | 'call',
  context: DecisionContext,
): ScoreContribution[] {
  const config = params.scoring.commitmentBehavior
  const { metrics, botState } = context
  if (metrics.potCommitment <= config.minimumPotCommitment) return []

  const commitmentSeverity = calculateLinearSeverity(
    metrics.potCommitment,
    config.minimumPotCommitment,
    1,
  )
  const skillSusceptibility = calculateInverseSeverity(
    botState.skill.level,
    config.skillFullAt,
    config.skillZeroAt,
  )
  const patiencePressure = Math.max(0, 50 - botState.mentalState.patience) / 100
  const mentalMultiplier = clip(
    1 + botState.mentalState.tilt / 200 + patiencePressure,
    1,
    config.maximumMentalMultiplier,
  )
  const susceptibility = clip(
    skillSusceptibility *
      config.archetypeMultiplier[scoringArchetypeId(context)] *
      mentalMultiplier,
    0,
    1,
  )
  const value = Math.round(config.maximumCallBonus * commitmentSeverity * susceptibility)
  if (value === 0) return []

  return [
    factor(
      'betting-context',
      `Voluntary pot commitment ${(metrics.potCommitment * 100).toFixed(0)}% — sunk-cost tendency`,
      action === 'call' ? value : -value,
    ),
  ]
}

export function forcedAllInRiskFactors(context: DecisionContext): ScoreContribution[] {
  const config = params.scoring.commitmentBehavior
  const { metrics, handAssessment: hand, botState } = context
  const categoryPenalty = config.forcedCategoryPenalty[hand.category]
  if (
    categoryPenalty === 0 ||
    metrics.forcedAllInRatio <= config.forcedAllInStart ||
    metrics.potOdds <= config.freePriceThreshold
  )
    return []

  const severity = calculateForcedAllInSeverity(metrics.forcedAllInRatio, metrics.potOdds, config)
  const riskTolerance = clip(botState.personality.riskTolerance / 100, 0, 1)
  const riskScale =
    config.maximumRiskScale - riskTolerance * (config.maximumRiskScale - config.minimumRiskScale)
  const value = Math.round(categoryPenalty * severity.combined * riskScale)
  if (value === 0) return []

  return [
    factor(
      'betting-context',
      `Forced all-in ${(metrics.forcedAllInRatio * 100).toFixed(0)}% — variance risk`,
      value,
    ),
  ]
}
