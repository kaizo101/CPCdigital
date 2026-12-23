// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import {
  getBettingContextFactors,
  type DecisionActionKind,
} from './bot-decision-metrics'
import type {
  ActionIntent,
  DecisionContext,
  ScoredAction,
  ScoreContribution,
} from './bot-decision-types'
import { isAtLeast } from './bot-variant-evaluation'
import { params } from './bot-params'
import { ploPreflopStructureFactors } from './plo-preflop-strategy'
import { stealDefenseFactors } from './bot-steal-defense'
import { expensiveCallDefenseFactors } from './bot-expensive-call-defense'
import { checkRaisePlanFactors, checkRaiseResponseFactors, floatDefenseFactors } from './bot-scoring-lines'
import { streetInitiativeFactors, turnBarrelCheckFactors } from './bot-scoring-street'
import { aggressiveAllInRiskFactors, forcedAllInRiskFactors, multiwayFactors, potCommitmentFactors, weakCallDownFactors } from './bot-scoring-risk'
import { cbetDefenseCallBonus, cbetDefenseFoldAdjustment, dynamicFoldFactors, nlheFlopDefenseFactors } from './bot-scoring-defense'
import { currentStreetAggressionCount, opponentProfileFactors, rangeBasedFactors } from './bot-scoring-opponent'
import { equityCollapseFactors, ploBlockerFactors, ploLateCallFactors, ploPositionFactors, ploProbeBetFactors, ploRiverDisciplineFactors, ploSafeRiverStraightValueFactors, ploSprFactors, ploThinValuePotControlFactors, ploWrapQualityFactors } from './bot-scoring-plo'
import { calculateRaiseTo, ploRiverPartialValueBet, raiseCanonicalizesToAllIn } from './bot-scoring-candidates'
import { baseContribution, buildAction, factor, strengthScore } from './bot-scoring-common'
import { formatPreflopRaiseFactors, ploTagHuLimpLeverageScale, ploTagHuLimpReraise, preflopEscalationFactors, preflopEscalationOverridesGenericScoring, preflopRaiseDepthBlocked, preflopReraisePenaltyScale, preflopStrategyFactors } from './bot-scoring-preflop'

export function scoreActions(context: DecisionContext): ScoredAction[] {
  const actions: ScoredAction[] = []
  const legal = context.legalActions

  if (legal.check) actions.push(scoreCheck(context))
  if (legal.fold) actions.push(scoreFold(context))
  if (legal.callAmount != null) actions.push(scoreCall(context))
  if (legal.raise && !raiseCanonicalizesToAllIn(context)) actions.push(scoreRaise(context))
  else if (legal.raise) {
    const partialValueBet = ploRiverPartialValueBet(context)
    if (partialValueBet != null) actions.push(scoreRaise(context, partialValueBet))
  }
  if (legal.allInAmount != null) actions.push(scoreAllIn(context))

  return actions
}

function scoreFold(context: DecisionContext): ScoredAction {
  const { gameView, handAssessment: hand, metrics } = context
  const escalationOverridesGenericScoring = preflopEscalationOverridesGenericScoring(context)
  const contributions: ScoreContribution[] = [
    baseContribution(),
    ...(escalationOverridesGenericScoring ? [] : [
      factor('hand-strength', `Fold with ${hand.category}`, context.categoryScores.fold[hand.category]),
      factor('hand-strength', `Strength: ${hand.strength}`, strengthScore('fold', hand.strength)),
    ]),
    ...bettingFactors('fold', context),
    ...expensiveCallDefenseFactors('fold', context),
    ...(escalationOverridesGenericScoring ? [] : preflopStrategyFactors('fold', context)),
    ...preflopEscalationFactors('fold', context),
    ...stealDefenseFactors('fold', context),
  ]

  if (gameView.phase === 'preflop' && context.botState.memory.hand.raisedPreflop && metrics.potOdds <= 0.15) {
    contributions.push(factor('betting-context', 'Overwhelming preflop price after raising', -50))
  }
  contributions.push(...multiwayFactors('fold', context))
  contributions.push(...potCommitmentFactors('fold', context))
  contributions.push(...dynamicFoldFactors(context))
  contributions.push(...cbetDefenseFoldAdjustment(context))
  contributions.push(...nlheFlopDefenseFactors('fold', context))
  contributions.push(...ploSprFactors('fold', context))
  contributions.push(...ploWrapQualityFactors('fold', context))
  contributions.push(...equityCollapseFactors('fold', context))
  contributions.push(...ploRiverDisciplineFactors('fold', context))
  contributions.push(...ploPositionFactors('fold', context))
  contributions.push(...ploBlockerFactors('fold', context))
  contributions.push(...checkRaiseResponseFactors('fold', context))
  contributions.push(...floatDefenseFactors('fold', context))
  contributions.push(...opponentProfileFactors('fold', context))
  contributions.push(...ploLateCallFactors('fold', context))

  contributions.push(...rangeBasedFactors('fold', context))

  return buildAction({ type: 'fold' }, 'fold', contributions)
}

function scoreCheck(context: DecisionContext): ScoredAction {
  const { handAssessment: hand, position, gameView } = context
  const isRiver = gameView.phase === 'river'
  const outOfPosition = position === 'early' || position === 'blinds'
  const intent: ActionIntent = (isAtLeast(hand.category, 'strong'))
    && (!isRiver || outOfPosition)
    ? 'trap'
    : 'pot-control'
  const contributions: ScoreContribution[] = [
    baseContribution(),
    factor('hand-strength', `Check with ${hand.category}`, context.categoryScores.check[hand.category]),
    factor('hand-strength', `Strength: ${hand.strength}`, strengthScore('check', hand.strength)),
    ...preflopStrategyFactors('check', context),
  ]

  const analysis = context.streetAnalysis

  if (hand.drawTypes.length > 0 && gameView.phase !== 'river' && !(analysis && gameView.phase === 'flop' && analysis.iAmPreflopAggressor)) {
    contributions.push(factor('hand-strength', 'Free card for draw', 10))
  }
  if (position === 'late') contributions.push(factor('position', 'Late position information', 10))
  if (isRiver && (isAtLeast(hand.category, 'strong')) && !outOfPosition) {
    contributions.push(factor('hand-strength', 'River check in position misses value', -20))
  }

  if (
    analysis
    && gameView.phase === 'flop'
    && analysis.iAmPreflopAggressor
    && currentStreetAggressionCount(context) === 0
    && context.metrics.callAmount <= 0
  ) {
    if (hand.category !== 'premium' && hand.category !== 'strong') {
      contributions.push(factor('position', 'Check as PFA on flop — c-bet preferred', -30))
    }
  }
  contributions.push(...ploSprFactors('check', context))
  contributions.push(...ploWrapQualityFactors('check', context))
  contributions.push(...equityCollapseFactors('check', context))
  contributions.push(...ploPositionFactors('check', context))
  contributions.push(...ploBlockerFactors('check', context))
  contributions.push(...checkRaisePlanFactors('check', context))
  contributions.push(...turnBarrelCheckFactors(context))
  contributions.push(...ploProbeBetFactors('check', context))
  contributions.push(...ploThinValuePotControlFactors('check', context))
  contributions.push(...ploSafeRiverStraightValueFactors('check', context))

  return buildAction({ type: 'check' }, intent, contributions)
}

function scoreCall(context: DecisionContext, includeStealDefense = true): ScoredAction {
  const { gameView, handAssessment: hand, metrics } = context
  const escalationOverridesGenericScoring = preflopEscalationOverridesGenericScoring(context)
  const isRiver = gameView.phase === 'river'
  const outOfPosition = context.position === 'early' || context.position === 'blinds'
  const intent: ActionIntent = hand.drawTypes.length > 0
    ? 'draw'
    : hand.category === 'medium'
      ? (gameView.phase === 'preflop' ? 'pot-control' : 'bluff-catch')
      : isAtLeast(hand.category, 'strong')
        ? (isRiver && !outOfPosition) ? 'value' : 'trap'
        : 'pot-control'
  const handValue = (isAtLeast(hand.category, 'strong')) && !isRiver
    ? context.categoryScores.call.strong
    : context.categoryScores.call[hand.category]
  const contributions: ScoreContribution[] = [
    baseContribution(),
    ...(escalationOverridesGenericScoring ? [] : [
      factor('hand-strength', `Call with ${hand.category}`, handValue + strengthScore('call', hand.strength)),
    ]),
    ...bettingFactors('call', context),
    ...expensiveCallDefenseFactors('call', context),
    ...(escalationOverridesGenericScoring ? [] : preflopStrategyFactors('call', context)),
    ...preflopEscalationFactors('call', context),
    ...(includeStealDefense ? stealDefenseFactors('call', context) : []),
  ]

  if (gameView.phase === 'preflop' && context.botState.memory.hand.raisedPreflop && metrics.potOdds <= 0.15) {
    contributions.push(factor('betting-context', 'Overwhelming preflop price after raising', 50))
  }
  contributions.push(...multiwayFactors('call', context))
  contributions.push(...potCommitmentFactors('call', context))
  contributions.push(...forcedAllInRiskFactors(context))
  contributions.push(...cbetDefenseCallBonus(context))
  contributions.push(...nlheFlopDefenseFactors('call', context))
  contributions.push(...opponentProfileFactors('call', context))

  contributions.push(...rangeBasedFactors('call', context))
  contributions.push(...weakCallDownFactors(context))
  contributions.push(...ploSprFactors('call', context))
  contributions.push(...ploWrapQualityFactors('call', context))
  contributions.push(...equityCollapseFactors('call', context))
  contributions.push(...ploRiverDisciplineFactors('call', context))
  contributions.push(...ploPositionFactors('call', context))
  contributions.push(...ploBlockerFactors('call', context))
  contributions.push(...checkRaiseResponseFactors('call', context))
  contributions.push(...checkRaisePlanFactors('call', context))
  contributions.push(...floatDefenseFactors('call', context))
  contributions.push(...ploLateCallFactors('call', context))
  contributions.push(...ploPreflopStructureFactors('call', context))

  return buildAction({ type: 'call' }, intent, contributions)
}

function scoreRaise(context: DecisionContext, amount = calculateRaiseTo(context)): ScoredAction {
  const { handAssessment: hand, position, boardTexture } = context
  const intent = aggressiveIntent(context)
  const contributions: ScoreContribution[] = [
    baseContribution(),
    factor('hand-strength', `Raise with ${hand.category}`, (
      hand.category === 'weak'
        ? (hand.drawTypes.length > 0 ? context.categoryScores.raise['weak-draw'] : context.categoryScores.raise['weak-no-draw'])
        : context.categoryScores.raise[hand.category]
    ) + strengthScore('raise', hand.strength)),
    ...bettingFactors('raise', context),
    ...preflopStrategyFactors('raise', context),
    ...formatPreflopRaiseFactors(context),
    ...streetInitiativeFactors(context),
    ...ploProbeBetFactors('raise', context),
    ...ploThinValuePotControlFactors('raise', context),
    ...ploSafeRiverStraightValueFactors('raise', context),
    ...preflopEscalationFactors('raise', context),
    ...stealDefenseFactors('raise', context),
    ...ploPreflopStructureFactors('raise', context),
  ]

  if (hand.relativeStrength > 70) contributions.push(factor('hand-strength', 'High relative strength', params.scoring.raiseBonus.highRelStrength))
  else if (hand.relativeStrength < 30) contributions.push(factor('hand-strength', 'Low relative strength', params.scoring.raiseBonus.lowRelStrength))

  if (hand.nutPotential === 'nuts') contributions.push(factor('hand-strength', 'Nut potential', params.scoring.raiseBonus.nutPotential))
  else if (hand.nutPotential === 'near-nuts') contributions.push(factor('hand-strength', 'Near-nut potential', params.scoring.raiseBonus.nearNutPotential))
  else if (hand.nutPotential === 'second-nuts') contributions.push(factor('hand-strength', 'Second-nut potential', params.scoring.raiseBonus.secondNutPotential))
  if (context.gameView.board.length >= 3 && context.gameView.board.length < 5 && hand.vulnerability > 60) {
    contributions.push(factor('hand-strength', 'Protection against draws', params.scoring.raiseBonus.vulnerability))
  }
  const vulnerablePloMadeHand = context.variantId === 'omaha-high'
    && context.gameView.board.length >= 3
    && context.gameView.board.length < 5
    && hand.made
    && hand.rank >= 4
    && hand.rank <= 6
    && hand.vulnerability > 60
  if (vulnerablePloMadeHand) {
    contributions.push(factor(
      'hand-strength',
      'PLO vulnerable made hand — deny equity',
      boardTexture === 'wet' ? 8 : 6,
    ))
  }
  if (
    context.variantId !== 'omaha-high'
    && context.gameView.board.length < 5
    && hand.boardGotWorse
    && (hand.category === 'medium' || hand.category === 'good' || hand.category === 'strong')
  ) {
    contributions.push(factor('hand-strength', 'Board got more dangerous — protect harder', 8))
  }
  if (hand.drawQuality > 50) contributions.push(factor('hand-strength', 'Strong draw equity', params.scoring.raiseBonus.drawQuality))
  if (hand.cleanOuts >= 8) contributions.push(factor('hand-strength', `${hand.cleanOuts} clean outs`, params.scoring.raiseBonus.cleanOuts))
  if (position === 'late') contributions.push(factor(
    'position', 'Late-position leverage',
    ploTagHuLimpReraise(context)
      ? params.scoring.raiseBonus.latePosition * ploTagHuLimpLeverageScale(context)
      : params.scoring.raiseBonus.latePosition,
  ))
  if (boardTexture === 'dry' && hand.category === 'air') {
    contributions.push(factor('board-texture', 'Dry board supports bluff', params.scoring.raiseBonus.dryBoardBluff))
  }

  contributions.push(...rangeBasedFactors('raise', context))
  contributions.push(...ploSprFactors('raise', context))
  contributions.push(...ploWrapQualityFactors('raise', context))
  contributions.push(...equityCollapseFactors('raise', context))
  contributions.push(...ploRiverDisciplineFactors('raise', context))
  contributions.push(...ploPositionFactors('raise', context))
  contributions.push(...ploBlockerFactors('raise', context))
  contributions.push(...checkRaiseResponseFactors('raise', context))
  contributions.push(...checkRaisePlanFactors('raise', context))
  contributions.push(...floatDefenseFactors('raise', context))

  const scored = buildAction(
    { type: 'raise', amount },
    intent,
    contributions,
  )
  return preflopRaiseDepthBlocked(context)
    ? { ...scored, selectionEligible: false }
    : scored
}

function scoreAllIn(context: DecisionContext): ScoredAction {
  const { gameView, handAssessment: hand, legalActions, metrics } = context
  const allInAmount = legalActions.allInAmount ?? 0
  const passiveAllIn = allInAmount <= gameView.currentBet
  if (passiveAllIn) {
    const call = scoreCall(context, false)
    return { ...call, candidateId: 'all-in:passive-call', action: { type: 'all-in' } }
  }

  const riskFactors = aggressiveAllInRiskFactors(context)
  const contributions: ScoreContribution[] = [
    baseContribution(),
    factor('hand-strength', `All-in with ${hand.category}`, (
      hand.category === 'weak'
        ? (hand.drawTypes.length > 0 ? context.categoryScores.allIn['weak-draw'] : context.categoryScores.allIn['weak-no-draw'])
        : context.categoryScores.allIn[hand.category]
    ) + strengthScore('all-in', hand.strength)),
    ...bettingFactors('raise', context),
    ...preflopStrategyFactors('raise', context),
    ...preflopEscalationFactors('all-in', context),
    ...riskFactors,
  ]

  if (gameView.phase !== 'preflop' && metrics.spr <= 2) {
    contributions.push(factor('betting-context', `Low SPR ${metrics.spr.toFixed(2)}`, params.scoring.allInMods.lowSpr))
  }
  if (gameView.phase !== 'preflop' && metrics.spr >= 6) {
    contributions.push(factor('betting-context', `High SPR ${metrics.spr.toFixed(2)}`, params.scoring.allInMods.highSpr))
  }
  if (metrics.effectiveStackBb >= 100) {
    contributions.push(factor('betting-context', `Deep stack ${metrics.effectiveStackBb.toFixed(0)} BB`, params.scoring.allInMods.deepStack))
  }
  if (metrics.effectiveStack > 0 && metrics.playerStack > metrics.effectiveStack * 2) {
    contributions.push(factor('betting-context', 'Stack greatly exceeds effective stack', params.scoring.allInMods.exceedsEffectiveStack))
  }
  if (context.variantId !== 'omaha-high' && hand.blockerValue >= 30 && hand.category === 'air') {
    contributions.push(factor('hand-strength', 'Relevant blocker', params.scoring.allInMods.blockerValue))
  }
  contributions.push(...ploSprFactors('all-in', context))
  contributions.push(...ploWrapQualityFactors('all-in', context))
  contributions.push(...equityCollapseFactors('all-in', context))
  contributions.push(...ploRiverDisciplineFactors('all-in', context))
  contributions.push(...ploPositionFactors('all-in', context))
  contributions.push(...ploBlockerFactors('all-in', context))
  contributions.push(...checkRaiseResponseFactors('all-in', context))
  contributions.push(...checkRaisePlanFactors('all-in', context))
  contributions.push(...floatDefenseFactors('all-in', context))

  const scored = buildAction({ type: 'all-in' }, aggressiveIntent(context), contributions)
  return riskFactors.length > 0
    ? { ...scored, selectionEligible: false }
    : scored
}

function aggressiveIntent(context: DecisionContext): ActionIntent {
  const hand = context.handAssessment
  if (isAtLeast(hand.category, 'strong')) return 'value'
  if (context.variantId === 'omaha-high' && hand.made && isAtLeast(hand.category, 'good')) return 'value'
  if (hand.category === 'medium' && hand.made && hand.drawTypes.length === 0) return 'value'
  if (hand.drawTypes.length > 0) return 'semi-bluff'
  if (hand.category === 'medium') return 'protection'
  return 'bluff'
}

function bettingFactors(
  action: DecisionActionKind,
  context: DecisionContext,
): ScoreContribution[] {
  return getBettingContextFactors(action, context.metrics, {
    category: context.handAssessment.category,
    hasDraw: context.handAssessment.drawTypes.length > 0,
    nutPotential: context.handAssessment.nutPotential,
  }, {
    phase: context.gameView.phase,
    preflopRaiseCount: context.streetAnalysis?.preflopRaiseCount,
    preflopReraisePenaltyScale: preflopReraisePenaltyScale(context),
    activeOpponents: context.streetAnalysis?.activeOpponents
      ?? Math.max(1, context.activePlayerCount - 1),
  }).map(({ label, value }) => factor('betting-context', label, value))
}
