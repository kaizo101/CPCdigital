// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { DecisionContext, ScoreContribution } from './bot-decision-types'
import { params } from './bot-params'
import { factor, skillLevelFactor } from './bot-scoring-common'
import { isAtLeast } from './bot-variant-evaluation'
import { isPostflopInPosition } from './bot-scoring-plo'
import type { PloSprAction } from './plo-spr-strategy'

export function checkRaiseResponseFactors(
  action: Exclude<PloSprAction, 'check'>,
  context: DecisionContext,
): ScoreContribution[] {
  const analysis = context.streetAnalysis
  const config = params.scoring.checkRaiseMods
  if (
    context.gameView.phase === 'preflop' ||
    !analysis?.opponentCheckRaised ||
    context.metrics.callAmount <= 0 ||
    context.botState.skill.level < config.respectSkillGate
  )
    return []

  const hand = context.handAssessment
  const protectedHand =
    context.variantId === 'omaha-high'
      ? hand.category === 'premium' ||
        hand.nutPotential === 'nuts' ||
        hand.nutPotential === 'near-nuts' ||
        hand.nutPotential === 'second-nuts'
      : isAtLeast(hand.category, 'strong')
  const baseValue =
    action === 'fold'
      ? protectedHand
        ? config.foldProtected
        : config.foldRespect
      : action === 'call'
        ? protectedHand
          ? config.callProtected
          : config.callRespect
        : protectedHand
          ? 0
          : action === 'raise'
            ? config.reraiseRespect
            : config.allInRespect
  if (baseValue === 0) return []

  const pressureScale =
    1 + Math.min(config.maxPressureScale - 1, Math.max(0, context.metrics.toCallPotRatio) * 0.5)
  const riskTolerance = Math.max(0, Math.min(1, context.botState.personality.riskTolerance / 100))
  const archetypeScale = 0.75 + (1 - riskTolerance) * 0.5
  const variantScale = context.variantId === 'omaha-high' ? config.ploRespectScale : 1
  const skillScale = skillLevelFactor(context.botState.skill.level)

  return [
    factor(
      'betting-context',
      `Opponent check-raised — ${protectedHand ? 'protected continuation' : 'range-strength respect'}`,
      Math.round(baseValue * pressureScale * archetypeScale * variantScale * skillScale),
    ),
  ]
}

export function checkRaisePlanFactors(
  action: Exclude<PloSprAction, 'fold'>,
  context: DecisionContext,
): ScoreContribution[] {
  const config = params.scoring.checkRaiseMods
  const analysis = context.streetAnalysis
  if (
    context.gameView.phase === 'preflop' ||
    context.botState.skill.level < config.planningSkillGate ||
    !analysis ||
    analysis.activeOpponents !== 1
  )
    return []

  const hand = context.handAssessment
  const valueCandidate =
    hand.made &&
    (isAtLeast(hand.category, 'strong') ||
      hand.nutPotential === 'nuts' ||
      hand.nutPotential === 'near-nuts') &&
    hand.equityCollapse === 0
  const semiBluffCandidate =
    hand.drawTypes.length > 0 &&
    hand.cleanOuts >= (context.variantId === 'omaha-high' ? 8 : 6) &&
    hand.nutPotential !== 'weak'
  if (!valueCandidate && !semiBluffCandidate) return []

  const aggression = Math.max(0, Math.min(1, context.botState.personality.aggression / 100))
  const scale = skillLevelFactor(context.botState.skill.level) * (0.75 + aggression * 0.5)
  const openActionPlan =
    action === 'check' &&
    context.metrics.callAmount <= 0 &&
    !isPostflopInPosition(context) &&
    !analysis.iCheckedCurrentStreet
  const executionOpportunity =
    action !== 'check' &&
    context.metrics.callAmount > 0 &&
    analysis.iCheckedCurrentStreet === true &&
    analysis.iCheckRaisedCurrentStreet !== true &&
    analysis.streetAggressor[context.gameView.phase] !== context.botId
  if (!openActionPlan && !executionOpportunity) return []

  let baseValue = 0
  if (openActionPlan) {
    baseValue = valueCandidate ? config.planCheckValue : config.planCheckDraw
  } else if (action === 'call') {
    baseValue = valueCandidate ? config.executeCallValue : config.executeCallDraw
  } else if (action === 'raise') {
    baseValue = valueCandidate ? config.executeRaiseValue : config.executeRaiseDraw
  } else if (action === 'all-in') {
    baseValue = valueCandidate ? config.executeAllInValue : config.executeAllInDraw
  }
  if (baseValue === 0) return []

  return [
    factor(
      'strategy',
      `Check-raise plan — ${valueCandidate ? 'value trap' : 'nut-draw semi-bluff'}`,
      Math.round(baseValue * scale),
    ),
  ]
}

export function floatDefenseFactors(
  action: Exclude<PloSprAction, 'check'>,
  context: DecisionContext,
): ScoreContribution[] {
  const config = params.scoring.floatDefenseMods
  const floaters = context.streetAnalysis?.turnFloatPlayerIds ?? []
  if (
    context.variantId !== 'texas-holdem' ||
    context.gameView.phase !== 'turn' ||
    floaters.length === 0 ||
    context.metrics.callAmount <= 0 ||
    context.botState.skill.level < config.skillGate
  )
    return []

  const hand = context.handAssessment
  const valueCandidate = hand.made && isAtLeast(hand.category, 'strong')
  const bluffCatchCandidate =
    hand.made &&
    (hand.category === 'marginal' || hand.category === 'medium' || hand.category === 'good')
  const drawCandidate = hand.drawTypes.length > 0 && hand.cleanOuts >= 6
  const blockerBluffCandidate =
    !hand.made &&
    hand.drawTypes.length === 0 &&
    hand.blockerValue >= 30 &&
    context.botState.personality.aggression >= 60
  const defendCandidate = valueCandidate || bluffCatchCandidate || drawCandidate
  if (!defendCandidate && !blockerBluffCandidate) return []

  let baseValue = 0
  if (action === 'fold' && defendCandidate) {
    baseValue = config.foldCandidate
  } else if (action === 'call' && defendCandidate) {
    baseValue = valueCandidate ? config.callValue : config.callCandidate
  } else if (action === 'raise') {
    baseValue = valueCandidate
      ? config.raiseValue
      : blockerBluffCandidate
        ? config.raiseBlockerBluff
        : defendCandidate
          ? config.raiseCandidate
          : 0
  } else if (action === 'all-in' && valueCandidate) {
    baseValue = config.allInValue
  }
  if (baseValue === 0) return []

  const priceScale = Math.max(
    config.largeBetFloor,
    1 - Math.max(0, context.metrics.toCallPotRatio) * 0.5,
  )
  const boardScale = hand.boardGotWorse ? config.worseBoardScale : 1
  const riskTolerance = Math.max(0, Math.min(1, context.botState.personality.riskTolerance / 100))
  const aggression = Math.max(0, Math.min(1, context.botState.personality.aggression / 100))
  const archetypeScale =
    action === 'raise' || action === 'all-in' ? 0.75 + aggression * 0.5 : 0.75 + riskTolerance * 0.5
  const read = context.opponentStats
  const readScale =
    read && read.aggression > 50
      ? 1 + ((read.aggression - 50) / 50) * read.confidence * config.aggressiveReadBoost
      : 1
  const value = Math.round(
    baseValue *
      priceScale *
      boardScale *
      archetypeScale *
      readScale *
      skillLevelFactor(context.botState.skill.level),
  )
  if (value === 0) return []

  return [
    factor(
      'opponent-read',
      `Turn float detected from ${floaters.join(', ')} — ${valueCandidate ? 'protect value' : blockerBluffCandidate ? 'blocker rebluff' : 'controlled defense'}`,
      value,
    ),
  ]
}
