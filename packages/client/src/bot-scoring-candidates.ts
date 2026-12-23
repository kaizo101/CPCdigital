// SPDX-FileCopyrightText: 2026 Lukas Schäfer
// SPDX-License-Identifier: AGPL-3.0-only

import type { DecisionContext } from './bot-decision-types'
import { calculateContextualRaiseTo } from './bot-decision-metrics'
import { calculateChipUnit, roundToCents } from './utils/format'

export function calculateRaiseTo(context: DecisionContext): number {
  const preferred =
    context.preferredRaiseTo != null
      ? roundToCents(context.preferredRaiseTo)
      : roundToCents(
          calculateContextualRaiseTo(
            context.metrics,
            {
              category: context.handAssessment.category,
              hasDraw: context.handAssessment.drawTypes.length > 0,
              boardGotWorse: context.handAssessment.boardGotWorse,
              equityCollapse: context.handAssessment.equityCollapse,
            },
            context.boardTexture,
            context.position,
            context.streetAnalysis
              ? {
                  iAmPreflopAggressor: context.streetAnalysis.iAmPreflopAggressor,
                  activeOpponents: context.streetAnalysis.activeOpponents,
                  opponentShowedWeakness: context.streetAnalysis.opponentShowedWeakness,
                  opponentCheckRaised: context.streetAnalysis.opponentCheckRaised,
                }
              : undefined,
            context.botState.skill.level,
            {
              phase: context.gameView.phase,
              preflopRaiseCount: context.streetAnalysis?.preflopRaiseCount,
            },
          ),
        )
  const step = calculateChipUnit(context.gameView.smallBlind, context.gameView.bigBlind)
  return roundToCents(Math.round(preferred / step) * step)
}

export function raiseCanonicalizesToAllIn(context: DecisionContext): boolean {
  const raise = context.legalActions.raise
  const allInAmount = context.legalActions.allInAmount
  if (!raise || allInAmount == null || allInAmount <= context.gameView.currentBet) return false
  return calculateRaiseTo(context) >= raise.maxAmount
}

export function ploRiverPartialValueBet(context: DecisionContext): number | null {
  const { gameView, handAssessment: hand, legalActions } = context
  const raise = legalActions.raise
  if (
    context.variantId !== 'omaha-high' ||
    gameView.phase !== 'river' ||
    !hand.made ||
    hand.rank < 5 ||
    legalActions.callAmount != null ||
    !raise ||
    !raiseCanonicalizesToAllIn(context)
  )
    return null

  const step = calculateChipUnit(gameView.smallBlind, gameView.bigBlind)
  const capped = roundToCents(raise.maxAmount - step)
  if (capped < raise.minAmount) return null
  const proposed = roundToCents(Math.round((gameView.pot * 0.35) / step) * step)
  return Math.max(raise.minAmount, Math.min(capped, proposed))
}
