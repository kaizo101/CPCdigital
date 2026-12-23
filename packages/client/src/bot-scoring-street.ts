// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { DecisionContext, ScoreContribution } from './bot-decision-types'
import { params } from './bot-params'
import { factor, scoringArchetypeId, skillLevelFactor } from './bot-scoring-common'
import { resolveTableFormat } from './bot-table-format'
import { isAtLeast } from './bot-variant-evaluation'
import { analysisSkillWeight } from './bot-skill-gates'
import { cbetDefenseRaiseCandidateScale, isFacingContinuationBet } from './bot-scoring-defense'
import {
  assessBoardDangers,
  currentStreetAggressionCount,
  detectFlushDanger,
  detectReraiseLevel,
} from './bot-scoring-opponent'

export function streetInitiativeFactors(context: DecisionContext): ScoreContribution[] {
  const analysis = context.streetAnalysis
  if (!analysis) return []

  const skill = context.botState.skill.level
  const skillFactor = skillLevelFactor(skill)

  const result: ScoreContribution[] = []
  const { gameView } = context
  const hand = context.handAssessment

  if (
    gameView.phase === 'flop' &&
    analysis.iAmPreflopAggressor &&
    currentStreetAggressionCount(context) === 0 &&
    context.metrics.callAmount <= 0
  ) {
    result.push(
      factor(
        'position',
        'Continuation bet opportunity',
        Math.round(params.scoring.streetInitiative.cbetOpportunity * skillFactor),
      ),
    )
    if (hand.category === 'air' && context.boardTexture === 'dry') {
      result.push(
        factor('position', 'Bluff C-Bet on dry board as PFA', Math.round(15 * skillFactor)),
      )
    }
    archetypeCbetDiscipline(context, result, skillFactor)
  }

  if ((gameView.phase === 'turn' || gameView.phase === 'river') && analysis.iAmPreflopAggressor) {
    if (analysis.streetAggressor.flop === null && analysis.streetAggressor.turn === null) {
      result.push(
        factor(
          'position',
          'Delayed c-bet after flop checked through',
          Math.round(params.scoring.streetInitiative.delayedCbet * skillFactor),
        ),
      )
    }
    if (gameView.phase === 'turn' && analysis.streetAggressor.flop === context.botId) {
      const barrel = turnBarrelAdjustment(context)
      if (barrel) {
        result.push(
          factor(
            'position',
            barrel.label,
            Math.round(barrel.value * turnTendencyFactor(skillFactor)),
          ),
        )
      }
    }
  }

  if (analysis.opponentShowedWeakness && skillFactor >= 0.3) {
    if (hand.category === 'air') {
      result.push(
        factor(
          'position',
          'Opponent showed weakness — steal opportunity',
          Math.round(params.scoring.streetInitiative.weaknessSteal * skillFactor),
        ),
      )
    }
    if (isAtLeast(hand.category, 'strong')) {
      result.push(
        factor(
          'position',
          'Opponent showed weakness — trap value',
          Math.round(params.scoring.streetInitiative.weaknessTrap * skillFactor),
        ),
      )
    }
  }

  if (analysis.activeOpponents >= 2) {
    const multiwayScale = Math.min(1, (analysis.activeOpponents - 1) / 4)
    if (hand.category === 'weak' || hand.category === 'air') {
      result.push(
        factor(
          'board-texture',
          `${analysis.activeOpponents}-way pot — weak hands lose value`,
          Math.round(params.scoring.streetInitiative.multiwayWeak * multiwayScale),
        ),
      )
    }
    if (hand.category === 'medium') {
      result.push(
        factor(
          'board-texture',
          `${analysis.activeOpponents}-way pot — medium hands cautious`,
          Math.round(params.scoring.streetInitiative.multiwayMedium * multiwayScale),
        ),
      )
    }
  }

  const cbetRaiseCandidateScale = isFacingContinuationBet(context)
    ? cbetDefenseRaiseCandidateScale(context)
    : 0
  if (cbetRaiseCandidateScale > 0) {
    const riskTolerance = context.botState.personality.riskTolerance
    const riskFactor = 1 - (riskTolerance - 50) / 100
    const variant = context.variantId === 'omaha-high' ? 'plo' : 'nlhe'
    const archetype = scoringArchetypeId(context)
    const format = resolveTableFormat(context.tableSize)
    const raiseBase = params.scoring.cbetDefenseRaiseBase[variant][archetype][format]
    result.push(
      factor(
        'position',
        'Defend C-Bet with a raise — apply pressure back',
        Math.round(raiseBase * riskFactor * skillFactor * cbetRaiseCandidateScale),
      ),
    )
  }

  const opponentLines = [...(analysis.opponentLines.values() ?? [])]
  const strongOpponentLines = opponentLines.filter(
    (l) => l.preflop === 'raised' && (l.flop?.startsWith('bet') || l.turn?.startsWith('bet')),
  )
  if (strongOpponentLines.length > 0 && hand.category !== 'premium') {
    result.push(
      factor(
        'position',
        `Opponent shows strength (${strongOpponentLines.length} players)`,
        Math.round(params.scoring.streetInitiative.opponentStrength * skillFactor),
      ),
    )
  }

  const weakOpponentLines = opponentLines.filter(
    (l) =>
      l.flop === 'check-call' ||
      l.turn === 'check-call' ||
      l.flop === 'check-fold' ||
      l.turn === 'check-fold',
  )
  if (weakOpponentLines.length > 0 && weakOpponentLines.length === opponentLines.length) {
    if (hand.category !== 'air') {
      result.push(
        factor(
          'position',
          'All opponents passive — value bet opportunity',
          Math.round(params.scoring.streetInitiative.passiveTableValue * skillFactor),
        ),
      )
    }
  }

  const flushAwareness = detectFlushDanger(context)
  if (flushAwareness > 0 && skillFactor >= 0.3) {
    result.push(
      factor(
        'board-texture',
        `${flushAwareness} suited on board — no redraw`,
        Math.round(
          params.scoring.streetInitiative.flushDangerPerCard * flushAwareness * skillFactor,
        ),
      ),
    )
  }

  const boardDangers = assessBoardDangers(context.gameView)
  for (const danger of boardDangers) {
    result.push(factor('board-texture', danger.label, Math.round(danger.value * skillFactor)))
  }

  const reraiseLevel = detectReraiseLevel(context)
  const aggressionDepthWeight = analysisSkillWeight(skill, 'aggressionDepth')
  if (reraiseLevel >= 1 && aggressionDepthWeight > 0) {
    result.push(
      factor(
        'position',
        `Reraise spot (${reraiseLevel + 1}-bet) — tighten range`,
        (params.scoring.streetInitiative.reraiseBase +
          reraiseLevel * params.scoring.streetInitiative.reraisePerLevel) *
          aggressionDepthWeight,
      ),
    )
  }

  return result
}

export function turnBarrelAdjustment(
  context: DecisionContext,
): { value: number; label: string } | null {
  const analysis = context.streetAnalysis
  const hand = context.handAssessment
  if (
    context.gameView.phase !== 'turn' ||
    !analysis?.iAmPreflopAggressor ||
    analysis.streetAggressor.flop !== context.botId
  )
    return null

  const variant = context.variantId === 'omaha-high' ? 'plo' : 'nlhe'
  const format = resolveTableFormat(context.tableSize)
  const archetype = scoringArchetypeId(context)
  const config = params.scoring.turnBarrelMods[variant][archetype][format]
  const airCandidate =
    hand.category === 'air' &&
    !hand.boardGotWorse &&
    (context.boardTexture === 'dry' || hand.drawTypes.length > 0 || hand.blockerValue >= 10)
  const value = hand.category === 'air' ? (airCandidate ? config.air : 0) : config.nonAir
  if (value === 0) return null

  return {
    value,
    label:
      hand.category === 'air'
        ? 'Double-barrel — selective turn bluff'
        : 'Double-barrel — continue turn pressure',
  }
}

export function turnBarrelCheckFactors(context: DecisionContext): ScoreContribution[] {
  const barrel = turnBarrelAdjustment(context)
  if (!barrel) return []
  const skillFactor = skillLevelFactor(context.botState.skill.level)
  const value = -Math.round(barrel.value * turnTendencyFactor(skillFactor))
  if (value === 0) return []
  return [
    factor(
      'position',
      barrel.value > 0
        ? 'Double-barrel plan — checking surrenders initiative'
        : 'Double-barrel restraint — prefer pot control',
      value,
    ),
  ]
}

export function turnTendencyFactor(skillFactor: number): number {
  return 0.55 + skillFactor * 0.45
}

export function archetypeCbetDiscipline(
  context: DecisionContext,
  result: ScoreContribution[],
  skillFactor: number,
): void {
  const archetypeName = context.botState.personality.archetype.name
  const hand = context.handAssessment
  const isPLO = context.variantId === 'omaha-high'
  const format = resolveTableFormat(context.tableSize)
  const isHU = format === 'heads-up'

  if (hand.category === 'premium' || hand.category === 'strong') return

  let disciplineBase = 0
  if (archetypeName === 'LAG') {
    disciplineBase = isPLO ? -16 : isHU ? 0 : -7
  } else if (archetypeName === 'TAG' && !isPLO && format === 'full-ring') {
    disciplineBase = -5
  } else if (archetypeName === 'Nit') {
    disciplineBase = isHU ? -6 : format === 'six-max' ? -4 : 4
  } else if (archetypeName === 'Calling Station' && !isPLO) {
    disciplineBase = isHU ? 10 : format === 'six-max' ? 3 : 0
  } else {
    return
  }

  const categoryScale = hand.category === 'air' ? 1.3 : hand.category === 'weak' ? 1.1 : 1.0

  result.push(
    factor(
      'personality',
      `${archetypeName} C-Bet discipline — curb over-aggression${isPLO ? ' (PLO)' : ''}${isHU ? ' (HU)' : ''}`,
      Math.round(disciplineBase * categoryScale * skillFactor),
    ),
  )
}
