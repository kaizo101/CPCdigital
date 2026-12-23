// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { DecisionContext, ScoreContribution } from './bot-decision-types'
import { params } from './bot-params'
import { clip, factor, skillLevelFactor } from './bot-scoring-common'
import { ploTagHuLimpReraise } from './bot-scoring-preflop'
import {
  estimateOpponentRanges,
  rangeScoreModifier,
  rangeStrengthModifier,
} from './bot-range-estimation'
import { getSizingTell } from './bot-reads'
import { isAtLeast } from './bot-variant-evaluation'

export function rangeBasedFactors(
  action: 'fold' | 'call' | 'raise',
  context: DecisionContext,
): ScoreContribution[] {
  const analysis = context.streetAnalysis
  if (!analysis) return []

  const ranges = context.opponentRanges ?? estimateOpponentRanges(analysis)
  if (ranges.length === 0) return []

  const result: ScoreContribution[] = []

  for (const range of ranges) {
    const mods =
      ploTagHuLimpReraise(context) && range.strength !== 'unknown'
        ? rangeScoreModifier(range.score)
        : rangeStrengthModifier(range.strength)
    const lineValue = action === 'fold' ? mods.fold : action === 'call' ? mods.call : mods.raise
    if (lineValue !== 0) {
      result.push(factor('opponent-read', `${range.summary} ${range.playerId}`, lineValue))
    }

    result.push(...opponentSizingEvidenceFactors(action, context, range.playerId))
  }

  return result
}

export function opponentProfileFactors(
  action: 'fold' | 'call',
  context: DecisionContext,
): ScoreContribution[] {
  const stats = context.opponentStats
  if (!stats || stats.confidence <= 0.5 || context.metrics.toCallPotRatio <= 0) return []

  const hand = context.handAssessment
  const result: ScoreContribution[] = []
  const preflop = context.gameView.phase === 'preflop'
  const weakOrMedium =
    hand.category === 'air' ||
    hand.category === 'weak' ||
    hand.category === 'marginal' ||
    hand.category === 'medium'

  if (stats.aggression < 40 && weakOrMedium) {
    const value = preflop ? 8 : 2
    result.push(
      factor(
        'opponent-read',
        'Normally passive opponent shows aggression',
        action === 'fold' ? value : -value,
      ),
    )
  } else if (stats.aggression > 60 && hand.category === 'medium') {
    const value = preflop ? 4 : 2
    result.push(
      factor(
        'opponent-read',
        'Aggressive opponent can apply wider pressure',
        action === 'fold' ? -value : value,
      ),
    )
  }

  if (action === 'call' && stats.vpip > 40 && isAtLeast(hand.category, 'strong')) {
    result.push(factor('opponent-read', 'Loose opponent can pay off value', 6))
  }

  return result
}

export function detectFlushDanger(context: DecisionContext): number {
  const cards = context.gameView.board
  if (cards.length < 3) return 0

  const suitCounts = new Map<string, number>()
  for (const card of cards) {
    suitCounts.set(card.suit, (suitCounts.get(card.suit) ?? 0) + 1)
  }

  let maxSuit = ''
  let maxCount = 0
  for (const [suit, count] of suitCounts) {
    if (count > maxCount) {
      maxSuit = suit
      maxCount = count
    }
  }

  if (maxCount < 3) return 0

  const playerSuitCount = context.gameView.myCards.filter((c) => c.suit === maxSuit).length
  const holeCardsPerPlayer = context.gameView.myCards.length
  const neededForRedraw = holeCardsPerPlayer >= 4 ? 2 : 1
  if (playerSuitCount >= neededForRedraw) return 0

  return maxCount
}

export function assessBoardDangers(gameView: {
  board: { suit: string; rank: string }[]
}): { label: string; value: number }[] {
  const cards = gameView.board
  if (cards.length < 3) return []

  const dangers: { label: string; value: number }[] = []

  const ranks = cards
    .map((c) => {
      const r: Record<string, number> = {
        '2': 2,
        '3': 3,
        '4': 4,
        '5': 5,
        '6': 6,
        '7': 7,
        '8': 8,
        '9': 9,
        T: 10,
        J: 11,
        Q: 12,
        K: 13,
        A: 14,
      }
      return r[c.rank] ?? 0
    })
    .sort((a, b) => a - b)

  if (ranks.length >= 4) {
    for (let i = 0; i < ranks.length - 3; i++) {
      if (ranks[i + 3] - ranks[i] <= 4) {
        dangers.push({
          label: 'Connected board — straight danger',
          value: params.scoring.boardDangers.connected,
        })
        break
      }
    }
  }

  const rankCounts = new Map<number, number>()
  for (const r of ranks) rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1)
  let pairs = 0
  for (const count of rankCounts.values()) {
    if (count === 2) pairs++
    if (count >= 3) {
      dangers.push({
        label: 'Trips on board — boat danger',
        value: params.scoring.boardDangers.trips,
      })
      break
    }
  }
  if (pairs === 1) {
    dangers.push({
      label: 'Paired board — trips possible',
      value: params.scoring.boardDangers.paired,
    })
  }
  if (pairs >= 2) {
    dangers.push({
      label: 'Two pair on board — full house danger',
      value: params.scoring.boardDangers.twoPair,
    })
  }

  const broadwayCards = ranks.filter((r) => r >= 10).length
  if (broadwayCards >= 3) {
    dangers.push({
      label: `${broadwayCards} broadways — straight/boat possible`,
      value: params.scoring.boardDangers.broadway,
    })
  }

  return dangers
}

export function opponentSizingEvidenceFactors(
  action: 'fold' | 'call' | 'raise',
  context: DecisionContext,
  opponentId: string,
): ScoreContribution[] {
  const analysis = context.streetAnalysis
  if (!analysis || context.gameView.phase === 'preflop' || context.metrics.toCallPotRatio <= 0)
    return []

  const skill = context.botState.skill.level
  if (skill < params.sizingTell.skillGate) return []
  const skillFactor = skillLevelFactor(skill)

  const phase = context.gameView.phase as 'flop' | 'turn' | 'river'
  const streetAggressor = analysis.streetAggressor[phase]
  if (streetAggressor !== opponentId) return []

  const read = context.botState.reads.opponents.get(opponentId)
  const potFraction = analysis.opponentLines.get(opponentId)?.aggressivePotFractions[phase]
  if (!read || potFraction == null) return []

  const tell = getSizingTell(read, potFraction, true)
  if (!tell) return []

  const overbetPenalty =
    tell.kind === 'massive-overbet'
      ? params.sizingTell.overbetPenalty
      : params.sizingTell.moderatePenalty
  const smallBetPressure = Math.abs(params.sizingTell.moderatePenalty)
  const smallBetRaiseFactor = clip(context.botState.personality.aggression / 60, 0.25, 1.25)
  const rawValue =
    tell.kind === 'small-bet'
      ? action === 'fold'
        ? -smallBetPressure
        : action === 'call'
          ? Math.ceil(smallBetPressure / 2)
          : smallBetPressure * smallBetRaiseFactor
      : action === 'fold'
        ? Math.abs(overbetPenalty)
        : action === 'call'
          ? Math.ceil(overbetPenalty / 2)
          : overbetPenalty
  const value = Math.round(rawValue * skillFactor)

  return value === 0
    ? []
    : [
        factor(
          'opponent-read',
          `Opponent ${opponentId}: ${tell.label} (${tell.deviation.toFixed(1)}x)`,
          value,
        ),
      ]
}

export function detectReraiseLevel(context: DecisionContext): number {
  const analysis = context.streetAnalysis
  if (!analysis) return 0
  if (context.gameView.phase === 'preflop') return analysis.preflopRaiseCount

  const phase = context.gameView.phase as 'flop' | 'turn' | 'river'
  const aggression = analysis.streetAggression?.[phase]
  const streetAggressor = aggression?.lastAggressor ?? analysis.streetAggressor[phase]
  if (!streetAggressor) return 0

  if (streetAggressor === context.botId) return 0

  return Math.max(0, (aggression?.aggressiveActionCount ?? 1) - 1)
}

export function currentStreetAggressionCount(context: DecisionContext): number {
  const analysis = context.streetAnalysis
  if (!analysis) return 0
  const phase = context.gameView.phase
  return (
    analysis.streetAggression?.[phase]?.aggressiveActionCount ??
    (analysis.streetAggressor[phase] === null ? 0 : 1)
  )
}
