// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { Card } from '@cpc/shared'
import type { DecisionContext, ScoreContribution } from './bot-decision-types'
import { params } from './bot-params'
import { resolveTableFormat } from './bot-table-format'
import { cardsToHandPattern } from './preflop-ranges'
import { isAtLeast } from './bot-variant-evaluation'
import { factor, scoringArchetypeId } from './bot-scoring-common'

export function preflopReraisePenaltyScale(context: DecisionContext): number {
  if (context.variantId !== 'omaha-high') return 0.5
  if (resolveTableFormat(context.tableSize) === 'heads-up') return 0

  const archetype = scoringArchetypeId(context)
  if (archetype === 'tag') return 0.55
  if (archetype === 'calling-station') return 0.5
  return 1
}

export function ploTagHuLimpReraise(context: DecisionContext): boolean {
  const handMemory = context.botState.memory.hand
  return (
    context.variantId === 'omaha-high' &&
    context.gameView.phase === 'preflop' &&
    resolveTableFormat(context.tableSize) === 'heads-up' &&
    scoringArchetypeId(context) === 'tag' &&
    context.position === 'late' &&
    context.streetAnalysis?.preflopRaiseCount === 1 &&
    handMemory.lastAction === 'call' &&
    handMemory.lastStreet === 'preflop'
  )
}

export function ploTagHuLimpLeverageScale(context: DecisionContext): number {
  const hand = context.handAssessment
  if (isAtLeast(hand.category, 'good')) return 1
  const profile = hand.ploPreflopProfile
  return (
    0.2 + 0.8 * Math.min(1, Math.max(profile?.coordinatedRundown ?? 0, profile?.nutSuitCount ?? 0))
  )
}

export function formatPreflopRaiseFactors(context: DecisionContext): ScoreContribution[] {
  if (context.gameView.phase !== 'preflop') return []

  const format = resolveTableFormat(context.tableSize)
  const archetype = scoringArchetypeId(context)
  if (context.variantId === 'texas-holdem' && format === 'six-max' && archetype === 'tag') {
    return [factor('position', 'NLHE TAG six-max — preserve preflop initiative', 2)]
  }
  if (format === 'full-ring' && archetype === 'lag') {
    return [
      factor(
        'position',
        'LAG full-ring — preserve preflop initiative',
        context.variantId === 'omaha-high' ? 6 : 12,
      ),
    ]
  }
  if (format !== 'heads-up') return []

  if (context.variantId !== 'omaha-high') {
    if (archetype === 'calling-station' && (context.streetAnalysis?.preflopRaiseCount ?? 0) >= 1) {
      return [factor('position', 'NLHE calling station heads-up — widen selective reraises', 40)]
    }
    return []
  }

  const bonus =
    archetype === 'tag' ? 5 : archetype === 'lag' ? 9 : archetype === 'calling-station' ? 7 : 6
  return [factor('position', 'PLO heads-up — widen preflop initiative', bonus)]
}

type PreflopEscalationAction = 'fold' | 'call' | 'raise' | 'all-in'

function preflopEscalationProfile(context: DecisionContext): {
  raiseCount: number
  coreValue: boolean
  polarizedBluff: boolean
  committed: boolean
} | null {
  if (context.gameView.phase !== 'preflop') return null
  const raiseCount = context.streetAnalysis?.preflopRaiseCount ?? 0
  if (raiseCount < 2) return null

  const config = params.scoring.preflopEscalationMods
  const cards = context.gameView.myCards
  const pattern =
    context.variantId === 'texas-holdem' && cards.length === 2
      ? cardsToHandPattern(cards as [Card, Card])
      : null
  const deepValueCore = pattern === 'AA' || pattern === 'KK'
  const normalValueCore =
    context.handAssessment.category === 'premium' &&
    context.metrics.effectiveStackBb <= config.maxPolarizedStackBb
  const coreValue = deepValueCore || normalValueCore
  const committed = context.metrics.potCommitment >= config.commitmentGate
  const polarizedBluff =
    context.variantId === 'texas-holdem' &&
    (pattern === 'A5s' || pattern === 'A4s') &&
    context.botState.skill.level >= config.skillGate &&
    context.botState.personality.aggression >= config.aggressionGate &&
    context.metrics.effectiveStackBb <= config.maxPolarizedStackBb

  return { raiseCount, coreValue, polarizedBluff, committed }
}

export function preflopEscalationOverridesGenericScoring(context: DecisionContext): boolean {
  const profile = preflopEscalationProfile(context)
  if (!profile || profile.raiseCount < 3 || profile.coreValue) return false
  return !(profile.raiseCount === 3 && profile.polarizedBluff && profile.committed)
}

export function preflopEscalationFactors(
  action: PreflopEscalationAction,
  context: DecisionContext,
): ScoreContribution[] {
  const profile = preflopEscalationProfile(context)
  if (!profile) return []
  const config = params.scoring.preflopEscalationMods
  const { raiseCount, coreValue, polarizedBluff, committed } = profile
  let value: number
  let rangeLabel: string

  if (raiseCount === 2) {
    const scores = config.fourBet
    rangeLabel = coreValue
      ? 'value core'
      : polarizedBluff
        ? 'polarized ace blocker'
        : 'non-core range'
    if (action === 'fold')
      value = coreValue
        ? scores.valueFold
        : polarizedBluff
          ? scores.polarizedFold
          : scores.defaultFold
    else if (action === 'call')
      value = coreValue
        ? scores.valueCall
        : polarizedBluff
          ? scores.polarizedCall
          : scores.defaultCall
    else if (action === 'raise')
      value = coreValue
        ? scores.valueRaise
        : polarizedBluff
          ? scores.polarizedRaise
          : scores.defaultRaise
    else
      value =
        coreValue && (committed || context.metrics.effectiveStackBb <= config.shortValueStackBb)
          ? scores.valueAllIn
          : scores.defaultAllIn
  } else if (raiseCount === 3) {
    const scores = config.fiveBet
    const committedPolarizedBluff = polarizedBluff && committed
    rangeLabel = coreValue
      ? 'value core'
      : committedPolarizedBluff
        ? 'committed ace-blocker bluff'
        : 'fold-to-5-bet range'
    if (action === 'fold')
      value = coreValue
        ? scores.valueFold
        : committedPolarizedBluff
          ? scores.polarizedFold
          : scores.defaultFold
    else if (action === 'call') value = coreValue ? scores.valueCall : scores.defaultCall
    else if (action === 'raise')
      value = coreValue
        ? scores.valueRaise
        : committedPolarizedBluff
          ? scores.polarizedRaise
          : scores.defaultRaise
    else
      value = coreValue
        ? scores.valueAllIn
        : committedPolarizedBluff
          ? scores.polarizedAllIn
          : scores.defaultAllIn
  } else {
    const scores = config.facingFiveBet
    rangeLabel = coreValue ? 'value core' : 'fold-to-escalation range'
    if (action === 'fold') value = coreValue ? scores.valueFold : scores.defaultFold
    else if (action === 'call') value = coreValue ? scores.valueCall : scores.defaultCall
    else if (action === 'raise')
      value = coreValue
        ? committed
          ? scores.valueRaiseCommitted
          : scores.valueRaiseUncommitted
        : scores.defaultRaise
    else value = coreValue ? scores.valueAllIn : scores.defaultAllIn
  }

  return [factor('strategy', `${raiseCount + 2}-bet model — ${rangeLabel}`, value)]
}

export function preflopRaiseDepthBlocked(context: DecisionContext): boolean {
  const profile = preflopEscalationProfile(context)
  if (!profile || profile.raiseCount < 3) return false
  if (profile.coreValue) return false
  return !(profile.raiseCount === 3 && profile.polarizedBluff && profile.committed)
}

export function preflopStrategyFactors(
  action: 'fold' | 'check' | 'call' | 'raise',
  context: DecisionContext,
): ScoreContribution[] {
  const preferred = context.preflopRangeAction
  if (context.gameView.phase !== 'preflop' || !preferred) return []
  if (context.botState.memory.hand.raisedPreflop && context.metrics.potOdds <= 0.15) {
    if (action === 'fold')
      return [factor('strategy', 'Overwhelming preflop price after raising', -50)]
    if (action === 'raise' && preferred !== 'raise') {
      return [factor('strategy', 'Reraising without premium hand', -35)]
    }
    return [factor('strategy', 'Must defend after raising — call', 15)]
  }

  const isPlo = context.variantId === 'omaha-high'
  const values: Record<typeof preferred, Record<typeof action, number>> = isPlo
    ? {
        fold: { fold: 12, check: 5, call: -15, raise: -20 },
        call: { fold: -10, check: 2, call: 10, raise: 0 },
        'call-or-fold': { fold: 2, check: 2, call: 8, raise: -12 },
        'raise-or-call': { fold: -12, check: -4, call: 3, raise: 17 },
        raise: { fold: -14, check: -8, call: -5, raise: 12 },
      }
    : {
        fold: { fold: 35, check: 15, call: -45, raise: -60 },
        call: { fold: -25, check: 5, call: 30, raise: -25 },
        'call-or-fold': { fold: 15, check: 5, call: 10, raise: -30 },
        'raise-or-call': { fold: -30, check: -10, call: 10, raise: 15 },
        raise: { fold: -35, check: -20, call: -10, raise: 30 },
      }
  return [
    factor('strategy', `Archetype preflop range prefers ${preferred}`, values[preferred][action]),
  ]
}
