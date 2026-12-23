// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { DecisionContext, ScoreContribution } from './bot-decision-types'
import { params } from './bot-params'
import { hasAnalysisSkill } from './bot-skill-gates'
import { isAtLeast } from './bot-variant-evaluation'
import { getPloSprAdjustments, type PloSprAction } from './plo-spr-strategy'
import { resolveTableFormat } from './bot-table-format'
import {
  factor,
  maxAggressiveStreetCount,
  scoringArchetypeId,
  skillLevelFactor,
} from './bot-scoring-common'
import { ploRiverPartialValueBet, raiseCanonicalizesToAllIn } from './bot-scoring-candidates'

export function ploSprFactors(action: PloSprAction, context: DecisionContext): ScoreContribution[] {
  return getPloSprAdjustments(action, context).map(({ label, value }) =>
    factor('betting-context', label, value),
  )
}

export function ploWrapQualityFactors(
  action: PloSprAction,
  context: DecisionContext,
): ScoreContribution[] {
  const config = params.scoring.ploWrapQualityMods
  if (
    context.variantId !== 'omaha-high' ||
    context.gameView.phase === 'preflop' ||
    !hasAnalysisSkill(context.botState.skill.level, 'wrapDominance')
  )
    return []

  const quality = context.handAssessment.drawTypes.includes('nut-wrap')
    ? 'nut'
    : context.handAssessment.drawTypes.includes('mixed-wrap')
      ? 'mixed'
      : context.handAssessment.drawTypes.includes('second-wrap')
        ? 'second'
        : context.handAssessment.drawTypes.includes('bottom-wrap')
          ? 'bottom'
          : null
  if (!quality) return []

  const qualityConfig = config[quality]
  const baseValue = action === 'all-in' ? qualityConfig.allIn : qualityConfig[action]
  const skillScale = skillLevelFactor(context.botState.skill.level)
  const aggression = Math.max(0, Math.min(1, context.botState.personality.aggression / 100))
  const riskTolerance = Math.max(0, Math.min(1, context.botState.personality.riskTolerance / 100))
  const archetypeScale =
    quality === 'nut'
      ? 0.75 + aggression * 0.5
      : quality === 'second' || quality === 'bottom'
        ? Math.max(config.minimumDisciplineScale, 1 - riskTolerance)
        : 1

  return [
    factor(
      'hand-strength',
      `PLO ${quality} wrap — domination-aware straight outs`,
      Math.round(baseValue * skillScale * archetypeScale),
    ),
  ]
}

export function equityCollapseFactors(
  action: PloSprAction,
  context: DecisionContext,
): ScoreContribution[] {
  const collapse = context.handAssessment.equityCollapse
  if (
    context.variantId !== 'omaha-high' ||
    context.gameView.phase === 'preflop' ||
    !hasAnalysisSkill(context.botState.skill.level, 'boardDynamics') ||
    collapse <= 0 ||
    (action === 'fold' && context.metrics.callAmount <= 0)
  )
    return []

  const config = params.scoring.equityCollapseMods
  const baseValue = action === 'all-in' ? config.allIn : config[action]
  const riskTolerance = Math.max(0, Math.min(1, context.botState.personality.riskTolerance / 100))
  const archetypeScale = Math.max(config.minimumArchetypeScale, 1 - riskTolerance)
  const pressureScale =
    context.metrics.callAmount > 0 ? archetypeScale : config.openActionScale * archetypeScale
  return [
    factor(
      'board-texture',
      `PLO equity collapse ${(collapse * 100).toFixed(0)}% after board transition${pressureScale < 1 ? ' (open action)' : ''}`,
      Math.round(baseValue * collapse * pressureScale),
    ),
  ]
}

export function ploRiverDisciplineFactors(
  action: Exclude<PloSprAction, 'check'>,
  context: DecisionContext,
): ScoreContribution[] {
  const hand = context.handAssessment
  if (
    context.variantId !== 'omaha-high' ||
    context.gameView.phase !== 'river' ||
    !hasAnalysisSkill(context.botState.skill.level, 'riverDiscipline') ||
    context.metrics.callAmount <= 0 ||
    hand.nutPotential === 'nuts' ||
    hand.nutPotential === 'near-nuts' ||
    hand.nutPotential === 'second-nuts' ||
    isAtLeast(hand.category, 'strong')
  )
    return []

  const config = params.scoring.ploRiverDisciplineMods
  const blockerGap = Math.max(0, Math.min(1, 1 - hand.blockerValue / config.blockerThreshold))
  if (blockerGap <= 0) return []

  const riskTolerance = Math.max(0, Math.min(1, context.botState.personality.riskTolerance / 100))
  const archetypeScale = Math.max(config.minimumArchetypeScale, 1 - riskTolerance)
  const pressureStreets = maxAggressiveStreetCount(context)
  const pressureScale = 1 + Math.max(0, pressureStreets - 1) * config.pressureStep
  const overlapScale = hand.equityCollapse > 0 ? config.collapseOverlapScale : 1
  const baseValue = action === 'all-in' ? config.allIn : config[action]
  const value = Math.round(baseValue * blockerGap * archetypeScale * pressureScale * overlapScale)

  return [
    factor(
      'betting-context',
      `PLO river discipline — ${pressureStreets || 1}-street pressure, blocker ${Math.round(hand.blockerValue)}` +
        `${overlapScale < 1 ? ', collapse overlap reduced' : ''}`,
      value,
    ),
  ]
}

export function isPostflopInPosition(context: DecisionContext): boolean {
  const players = context.gameView.players
  const botIndex = players.findIndex((player) => player.id === context.botId)
  const dealerIndex = players.findIndex((player) => player.isDealer)
  const activeActors = players
    .map((player, index) => ({ player, index }))
    .filter(({ player }) => player.status === 'active')
  if (botIndex < 0 || dealerIndex < 0 || activeActors.length < 2) return false

  const postflopOrder = (index: number) =>
    (index - ((dealerIndex + 1) % players.length) + players.length) % players.length
  const latestActionOrder = Math.max(...activeActors.map(({ index }) => postflopOrder(index)))
  return postflopOrder(botIndex) === latestActionOrder
}

export function ploPositionFactors(
  action: PloSprAction,
  context: DecisionContext,
): ScoreContribution[] {
  if (context.variantId !== 'omaha-high' || context.gameView.phase === 'preflop') return []

  const hand = context.handAssessment
  const config = params.scoring.ploPositionMods
  const inPosition = isPostflopInPosition(context)
  const result: ScoreContribution[] = []
  const freeroll =
    hasAnalysisSkill(context.botState.skill.level, 'freeroll') &&
    context.gameView.phase !== 'river' &&
    hand.made &&
    isAtLeast(hand.category, 'good') &&
    hand.drawTypes.length > 0 &&
    hand.cleanOuts >= config.freerollMinCleanOuts &&
    (hand.nutPotential === 'nuts' ||
      hand.nutPotential === 'near-nuts' ||
      hand.nutPotential === 'second-nuts' ||
      hand.nutPotential === 'strong')

  if (freeroll) {
    const aggressionScale =
      0.75 + Math.max(0, Math.min(100, context.botState.personality.aggression)) / 200
    const baseValue =
      action === 'all-in'
        ? config.freerollAllIn
        : {
            fold: config.freerollFold,
            check: config.freerollCheck,
            call: config.freerollCall,
            raise: config.freerollRaise,
          }[action]
    result.push(
      factor(
        'position',
        `PLO freeroll — made ${hand.nutPotential} hand with ${hand.cleanOuts} clean redraw outs`,
        Math.round(baseValue * aggressionScale),
      ),
    )
  } else if (
    action === 'check' &&
    inPosition &&
    context.metrics.callAmount <= 0 &&
    hand.drawTypes.length > 0
  ) {
    result.push(
      factor('position', 'PLO in position — realize thin redraw for free', config.ipCheckEquity),
    )
  }

  const realizableEquity =
    hand.drawTypes.length > 0 ||
    hand.category === 'marginal' ||
    hand.category === 'medium' ||
    hand.category === 'good'
  const riverDefendable =
    context.gameView.phase !== 'river' || hand.blockerValue > 0 || hand.nutPotential === 'strong'
  if (
    action === 'fold' &&
    !inPosition &&
    context.metrics.callAmount > 0 &&
    realizableEquity &&
    riverDefendable
  ) {
    const riskScale =
      0.5 + Math.max(0, Math.min(100, context.botState.personality.riskTolerance)) / 200
    result.push(
      factor(
        'position',
        'PLO out of position — avoid exploitable fold with realizable equity',
        Math.round(config.oopFoldEquity * riskScale),
      ),
    )
  }

  return result
}

export function ploBlockerFactors(
  action: PloSprAction,
  context: DecisionContext,
): ScoreContribution[] {
  const hand = context.handAssessment
  if (
    context.variantId !== 'omaha-high' ||
    context.gameView.phase === 'preflop' ||
    !hasAnalysisSkill(context.botState.skill.level, 'blocker') ||
    hand.blockerValue <= 0
  )
    return []

  const config = params.scoring.ploBlockerMods
  const blockerScale = Math.max(0, Math.min(1, hand.blockerValue / config.nutThreshold))
  const skillScale = skillLevelFactor(context.botState.skill.level)
  const aggression = Math.max(0, Math.min(1, context.botState.personality.aggression / 100))
  const riskTolerance = Math.max(0, Math.min(1, context.botState.personality.riskTolerance / 100))
  const aggressionScale = 0.75 + aggression * 0.5
  const defenseScale = 0.5 + riskTolerance * 0.5
  const valueCandidate = hand.made && isAtLeast(hand.category, 'good')
  const bluffCandidate =
    !valueCandidate &&
    (hand.category === 'air' || hand.category === 'weak' || hand.category === 'marginal')
  const bluffCatchCandidate =
    hand.made || hand.category === 'medium' || hand.category === 'marginal'

  let baseValue = 0
  let archetypeScale = 1
  let role: 'bluff-catch' | 'bluff' | 'value' | null = null

  if (
    (action === 'fold' || action === 'call') &&
    context.metrics.callAmount > 0 &&
    bluffCatchCandidate
  ) {
    baseValue = action === 'fold' ? config.foldDefense : config.callDefense
    archetypeScale = defenseScale
    role = 'bluff-catch'
  } else if (action === 'check' && context.metrics.callAmount <= 0) {
    if (bluffCandidate) {
      baseValue = config.bluffCheck
      archetypeScale = aggressionScale
      role = 'bluff'
    } else if (valueCandidate) {
      baseValue = config.valueCheck
      archetypeScale = aggressionScale
      role = 'value'
    }
  } else if (action === 'raise') {
    if (bluffCandidate) {
      baseValue = config.bluffRaise
      archetypeScale = aggressionScale
      role = 'bluff'
    } else if (valueCandidate) {
      baseValue = config.valueRaise
      archetypeScale = aggressionScale
      role = 'value'
    }
  } else if (action === 'all-in') {
    if (bluffCandidate) {
      baseValue = config.bluffAllIn
      archetypeScale = aggressionScale
      role = 'bluff'
    } else if (valueCandidate) {
      baseValue = config.valueAllIn
      archetypeScale = aggressionScale
      role = 'value'
    }
  }

  if (!role || baseValue === 0) return []
  return [
    factor(
      'hand-strength',
      `PLO blocker ${Math.round(hand.blockerValue)} — ${role}`,
      Math.round(baseValue * blockerScale * skillScale * archetypeScale),
    ),
  ]
}

export function ploProbeBetFactors(
  action: 'check' | 'raise',
  context: DecisionContext,
): ScoreContribution[] {
  const analysis = context.streetAnalysis
  if (
    context.variantId !== 'omaha-high' ||
    (context.gameView.phase !== 'turn' && context.gameView.phase !== 'river') ||
    context.metrics.callAmount > 0 ||
    !analysis
  )
    return []

  const archetype = scoringArchetypeId(context)
  const format = resolveTableFormat(context.tableSize)
  const config = params.scoring.ploProbeBetMods[archetype][format]
  const baseValue = context.gameView.phase === 'turn' ? config.turn : config.river
  if (analysis.activeOpponents !== 1 && !(baseValue < 0 && format === 'full-ring')) return []
  if (analysis.iAmPreflopAggressor && (baseValue >= 0 || context.gameView.phase === 'turn'))
    return []
  if (baseValue === 0) return []

  const hand = context.handAssessment
  if (baseValue < 0 && isAtLeast(hand.category, 'good')) return []
  const candidateScale =
    hand.category === 'premium' || hand.category === 'strong' || hand.category === 'good'
      ? 1
      : hand.category === 'medium'
        ? 0.9
        : hand.category === 'marginal'
          ? 0.75
          : hand.drawTypes.length > 0 || hand.blockerValue > 0
            ? 0.55
            : hand.category === 'weak'
              ? 0.35
              : 0.2
  const streetScale = context.gameView.phase === 'river' ? 1 : 0.8
  const fieldScale = analysis.activeOpponents >= 2 ? 0.65 : 1
  const value = Math.round(baseValue * candidateScale * streetScale * fieldScale)
  if (value === 0) return []

  return [
    factor(
      'position',
      baseValue > 0
        ? 'PLO probe after preflop aggressor checks — deny a free showdown'
        : 'PLO pot control — preserve showdown value after checked aggression',
      action === 'raise' ? value : -value,
    ),
  ]
}

export function ploThinValuePotControlFactors(
  action: 'check' | 'raise',
  context: DecisionContext,
): ScoreContribution[] {
  if (
    context.variantId !== 'omaha-high' ||
    (context.gameView.phase !== 'turn' && context.gameView.phase !== 'river') ||
    context.metrics.callAmount > 0 ||
    context.streetAnalysis?.activeOpponents !== 1 ||
    !context.handAssessment.made ||
    (context.handAssessment.category !== 'medium' && context.handAssessment.category !== 'good')
  )
    return []

  const archetype = scoringArchetypeId(context)
  const format = resolveTableFormat(context.tableSize)
  const config = params.scoring.ploThinValuePotControlMods[archetype][format]
  const baseValue = context.gameView.phase === 'turn' ? config.turn : config.river
  if (baseValue === 0) return []
  const value = Math.round(
    baseValue *
      (context.handAssessment.category === 'good' ? 0.65 : 1) *
      (context.gameView.phase === 'river' ? 1 : 0.75),
  )
  if (value === 0) return []

  return [
    factor(
      'position',
      baseValue > 0
        ? 'PLO thin made-hand value — prefer pot control over a called bet'
        : 'PLO thin made-hand value — seek a callable value bet',
      action === 'check' ? value : -value,
    ),
  ]
}

export function ploSafeRiverStraightValueFactors(
  action: 'check' | 'raise',
  context: DecisionContext,
): ScoreContribution[] {
  const { gameView, handAssessment: hand } = context
  if (
    context.variantId !== 'omaha-high' ||
    gameView.phase !== 'river' ||
    gameView.board.length !== 5 ||
    context.metrics.callAmount > 0 ||
    (context.streetAnalysis?.activeOpponents ?? context.activePlayerCount - 1) !== 1 ||
    !hand.made ||
    hand.rank !== 5 ||
    hand.nutPotential === 'weak' ||
    !context.legalActions.raise ||
    (raiseCanonicalizesToAllIn(context) && ploRiverPartialValueBet(context) == null)
  )
    return []

  const ranks = gameView.board.map((card) => card.rank)
  if (new Set(ranks).size !== 5) return []
  const suitCounts = new Map<string, number>()
  for (const card of gameView.board) {
    suitCounts.set(card.suit, (suitCounts.get(card.suit) ?? 0) + 1)
  }
  if ([...suitCounts.values()].some((count) => count >= 3)) return []

  return [
    factor(
      'hand-strength',
      'PLO clean-board straight — seek a callable river value bet',
      action === 'raise' ? 14 : -7,
    ),
  ]
}

export function ploLateCallFactors(
  action: 'fold' | 'call',
  context: DecisionContext,
): ScoreContribution[] {
  const hand = context.handAssessment
  if (
    context.variantId !== 'omaha-high' ||
    (context.gameView.phase !== 'turn' && context.gameView.phase !== 'river') ||
    context.metrics.callAmount <= 0 ||
    context.streetAnalysis?.activeOpponents !== 1 ||
    hand.category === 'air' ||
    hand.category === 'premium' ||
    hand.category === 'strong' ||
    (hand.category === 'weak' && hand.drawTypes.length === 0 && hand.blockerValue <= 0)
  )
    return []

  const archetype = scoringArchetypeId(context)
  const format = resolveTableFormat(context.tableSize)
  const baseValue = params.scoring.ploLateCallMods[archetype][format]
  if (baseValue === 0) return []
  const categoryScale = hand.category === 'weak' ? 0.45 : hand.category === 'marginal' ? 0.7 : 1
  const priceScale = Math.max(0.35, 1 - Math.max(0, context.metrics.toCallPotRatio))
  const value = Math.round(baseValue * categoryScale * priceScale)
  if (value === 0) return []

  return [
    factor(
      'betting-context',
      'PLO late-street call — realize bounded showdown value',
      action === 'call' ? value : -value,
    ),
  ]
}

export function ploDrawlessWeakCbetScale(context: DecisionContext): number {
  const hand = context.handAssessment
  const boardRanks = context.gameView.board.map((card) => card.rank)
  const pairedOrWet = new Set(boardRanks).size < 3 || context.boardTexture === 'wet'
  // The call/pot ratio uses a pot already containing the bet: a two-thirds-
  // pot first bet appears here as 0.40, not 0.67.
  const expensiveCall = context.metrics.toCallPotRatio >= 0.4
  if (
    context.variantId !== 'omaha-high' ||
    context.gameView.phase !== 'flop' ||
    boardRanks.length !== 3 ||
    !pairedOrWet ||
    (context.streetAnalysis?.activeOpponents ?? 1) < 2 ||
    !expensiveCall ||
    hand.category !== 'weak' ||
    !hand.made ||
    hand.rank > 3 ||
    hand.drawTypes.length > 0 ||
    hand.cleanOuts > 0
  )
    return 1

  return 0.25
}
