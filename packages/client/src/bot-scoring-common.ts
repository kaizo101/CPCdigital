// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { PlayerAction } from '@cpc/shared'
import type {
  ActionIntent,
  DecisionContext,
  ScoredAction,
  ScoreContribution,
} from './bot-decision-types'
import { params } from './bot-params'

export function buildAction(
  action: PlayerAction,
  intent: ActionIntent,
  contributions: ScoreContribution[],
): ScoredAction {
  const rawUtility =
    params.scoring.utilityBaseline +
    contributions.reduce((sum, contribution) => sum + contribution.value, 0)
  const utility = Math.max(0, Math.min(100, rawUtility))
  if (utility !== rawUtility) {
    contributions.push(factor('base', 'Utility cap', utility - rawUtility))
  }
  return { candidateId: candidateIdForAction(action), action, intent, utility, contributions }
}

export function candidateIdForAction(action: PlayerAction): string {
  return action.type === 'raise' ? `raise:${action.amount}` : action.type
}

export function baseContribution(): ScoreContribution {
  return factor('base', 'Neutral action baseline', 0)
}

export function factor(
  category: ScoreContribution['category'],
  label: string,
  value: number,
): ScoreContribution {
  return { category, label, value }
}

export function strengthScore(
  action: 'fold' | 'check' | 'call' | 'raise' | 'all-in',
  strength: number,
): number {
  const w = params.scoring.strengthWeights
  switch (action) {
    case 'fold':
      return clip(Math.round((w.foldNeutral - strength) * 0.15), -8, 8)
    case 'check':
      return clip(Math.round((w.checkNeutral - strength) * 0.1), -5, 5)
    case 'call':
      return clip(Math.round((strength - w.callNeutral) * 0.12), -6, 6)
    case 'raise':
      return clip(Math.round((strength - w.raiseNeutral) * 0.15), -8, 8)
    case 'all-in':
      return clip(Math.round((strength - w.allInNeutral) * 0.15), -10, 10)
  }
}

export function clip(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function skillLevelFactor(skill: number): number {
  for (const tier of params.scoring.skillTiers) {
    if (skill >= tier.threshold) return tier.factor
  }
  return 0.2
}

export function scoringArchetypeId(
  context: DecisionContext,
): 'tag' | 'nit' | 'lag' | 'calling-station' {
  const name = context.botState.personality.archetype.name
  if (name === 'Nit') return 'nit'
  if (name === 'LAG') return 'lag'
  if (name === 'Calling Station') return 'calling-station'
  return 'tag'
}

export function maxAggressiveStreetCount(context: DecisionContext): number {
  if (!context.streetAnalysis) return 0
  return Math.max(
    0,
    ...[...context.streetAnalysis.opponentLines.values()].map(
      (line) =>
        [line.flop, line.turn, line.river].filter(
          (action) =>
            action === 'bet' ||
            action === 'bet-call' ||
            action === 'bet-fold' ||
            action === 'check-raise',
        ).length,
    ),
  )
}
