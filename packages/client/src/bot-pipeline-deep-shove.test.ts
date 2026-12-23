import { describe, expect, it } from 'vitest'
import type { BettingContext, Card, LegalActions, PlayerAction } from '@cpc/shared'
import { createBotState } from './bot-state'
import { applyDecisionMemory } from './bot-memory'
import { deriveDecisionMetrics } from './bot-decision-metrics'
import {
  applyPersonalityModifiers,
  decideAction,
  scoreActions,
  type DecisionContext,
} from './bot-pipeline'
import { applySkillPerception } from './bot-skill-perception'
import { CALLING_STATION_PERSONALITY, LAG_PERSONALITY, TAG_PERSONALITY } from './bot-tag'
import { getNlheScores, getPloScores, NLHE_CATEGORY_SCORES } from './bot-category-scores'
import type { OpponentLine, StreetAnalysis } from './bot-street-analysis'
import { estimateRangeFromLine } from './bot-range-estimation'
import { params } from './bot-params'
import { assessHand } from './nlhe-hand-evaluation'
import { analyzePloPreflopFeatures } from './plo-preflop-features'
import {
  cards,
  context,
  withSizingRead,
  postflopAnalysis,
  preflopEscalationContext,
  escalationValue,
  firstHandDeepShoveContext,
  freshOpponentFlopBetContext,
  riverBetFoldContext,
} from './bot-pipeline-test-helpers'

describe('bot utility candidates — deep-shove', () => {
  it('blocks a non-short open shove at exactly 40 BB without hiding the legal action', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 800 },
      allInAmount: 800,
    }
    const decisionContext = context(legalActions, {
      effectiveStack: 800,
      playerStack: 800,
      playerStartingStack: 800,
      spr: 20,
    })
    decisionContext.gameView.phase = 'preflop'
    decisionContext.handAssessment.category = 'premium'
    decisionContext.preflopRangeAction = 'raise'

    const shove = scoreActions(decisionContext).find(
      (candidate) => candidate.action.type === 'all-in',
    )!

    expect(shove.selectionEligible).toBe(false)
    expect(shove.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('Deep-stack open shove') }),
      ]),
    )
  })

  it('keeps the open-shove depth guard below the exact 40 BB boundary', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 799.8 },
      allInAmount: 799.8,
    }
    const decisionContext = context(legalActions, {
      effectiveStack: 799.8,
      playerStack: 799.8,
      playerStartingStack: 799.8,
      spr: 20,
    })
    decisionContext.gameView.phase = 'preflop'
    decisionContext.handAssessment.category = 'premium'
    decisionContext.preflopRangeAction = 'raise'

    const shove = scoreActions(decisionContext).find(
      (candidate) => candidate.action.type === 'all-in',
    )!

    expect(
      shove.contributions.some((contribution) =>
        contribution.label.includes('Deep-stack open shove'),
      ),
    ).toBe(false)
    expect(shove.selectionEligible).not.toBe(false)
  })

  it('uses the exact 100 BB starting stack when blinds leave only 98.5 BB', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 60,
      raise: { minAmount: 180, maxAmount: 1970 },
      allInAmount: 1970,
    }
    const exactHundred = context(legalActions, {
      effectiveStack: 1970,
      playerStack: 1970,
      playerStartingStack: 2000,
      voluntaryHandContribution: 30,
      spr: 12,
    })
    exactHundred.gameView.phase = 'preflop'
    exactHundred.handAssessment.category = 'premium'
    exactHundred.preflopRangeAction = 'raise'

    const shove = scoreActions(exactHundred).find(
      (candidate) => candidate.action.type === 'all-in',
    )!

    expect(exactHundred.metrics.effectiveStackBb).toBe(98.5)
    expect(exactHundred.metrics.playerStartingStackBb).toBe(100)
    expect(shove.selectionEligible).toBe(false)
    expect(shove.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('Deep stack not committed') }),
      ]),
    )
  })

  it('blocks an uncommitted premium shove below 100 BB after a single open', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 60,
      raise: { minAmount: 180, maxAmount: 1969 },
      allInAmount: 1969,
    }
    const belowHundred = context(legalActions, {
      effectiveStack: 1969,
      playerStack: 1969,
      playerStartingStack: 1999,
      voluntaryHandContribution: 30,
      spr: 12,
    })
    belowHundred.gameView.phase = 'preflop'
    belowHundred.handAssessment.category = 'premium'
    belowHundred.preflopRangeAction = 'raise'

    const shove = scoreActions(belowHundred).find(
      (candidate) => candidate.action.type === 'all-in',
    )!

    expect(belowHundred.metrics.playerStartingStackBb).toBe(99.95)
    expect(
      shove.contributions.some((contribution) =>
        contribution.label.includes('Deep stack not committed'),
      ),
    ).toBe(false)
    expect(shove.selectionEligible).toBe(false)
    expect(shove.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('single raise') }),
      ]),
    )
  })

  it('still permits a premium preflop shove once the stack is meaningfully committed', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 400,
      raise: { minAmount: 800, maxAmount: 2000 },
      allInAmount: 2000,
    }
    const decisionContext = context(legalActions, {
      effectiveStack: 2000,
      playerStack: 2000,
      playerStartingStack: 2500,
      voluntaryHandContribution: 500,
      spr: 4,
    })
    decisionContext.gameView.phase = 'preflop'
    decisionContext.handAssessment.category = 'premium'
    decisionContext.preflopRangeAction = 'raise'

    const shove = scoreActions(decisionContext).find(
      (candidate) => candidate.action.type === 'all-in',
    )!

    expect(shove.utility).toBeGreaterThan(0)
    expect(shove.selectionEligible).not.toBe(false)
    expect(
      shove.contributions.some((contribution) => contribution.label.includes('not committed')),
    ).toBe(false)
  })

  it('does not let LAG personality revive an uncommitted 60 BB shove', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 40,
      raise: { minAmount: 120, maxAmount: 1200 },
      allInAmount: 1200,
    }
    const decisionContext = context(legalActions, {
      effectiveStack: 1200,
      playerStack: 1200,
      spr: 12,
    })
    decisionContext.gameView.phase = 'preflop'
    decisionContext.botState = createBotState(LAG_PERSONALITY, 100, () => 0.25)
    decisionContext.handAssessment.category = 'strong'
    decisionContext.preflopRangeAction = 'raise'

    const result = decideAction(decisionContext, { random: () => 0.99 })
    const shove = result.allActions.find((candidate) => candidate.action.type === 'all-in')!

    expect(shove.selectionEligible).toBe(false)
    expect(shove.utility).toBe(0)
    expect(result.action.type).not.toBe('all-in')
  })

  it('canonicalizes a stack-sized raise into the single explicitly scored all-in candidate', () => {
    const decisionContext = context(
      {
        fold: true,
        check: false,
        callAmount: 20,
        raise: { minAmount: 60, maxAmount: 100 },
        allInAmount: 100,
      },
      {
        playerStack: 100,
        effectiveStack: 100,
        spr: 0.7,
      },
    )
    decisionContext.preferredRaiseTo = 100
    decisionContext.gameView.currentBet = 20
    decisionContext.gameView.maxRaiseTo = 100
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'weak',
      made: true,
      drawTypes: [],
    }

    const result = decideAction(decisionContext, { random: () => 0.99 })
    expect(result.allActions.filter((candidate) => candidate.action.type === 'raise')).toHaveLength(
      0,
    )
    expect(
      result.allActions.filter((candidate) => candidate.action.type === 'all-in'),
    ).toHaveLength(1)
    expect(
      result.allActions.find((candidate) => candidate.candidateId === result.chosenCandidateId),
    ).toBeTruthy()
    if (result.action.type === 'all-in') expect(result.chosenCandidateId).toBe('all-in')
  })

  it('records an aggressive all-in as a bet and a short all-in as a call', () => {
    const aggressiveActions: LegalActions = {
      fold: false,
      check: false,
      callAmount: null,
      raise: null,
      allInAmount: 500,
    }
    const shortCallActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 30,
      raise: null,
      allInAmount: 30,
    }

    expect(
      decideAction(context(aggressiveActions), { random: () => 0 }).stateUpdates.lastAction,
    ).toBe('bet')
    expect(
      decideAction(context(shortCallActions), { random: () => 0 }).stateUpdates.lastAction,
    ).toBe('call')
  })

  it('records an explicit intent and additive reasons for every base score', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'air',
      relativeStrength: 10,
      nutPotential: 'weak',
      strength: 8,
    }
    decisionContext.boardTexture = 'dry'

    const actions = scoreActions(decisionContext)
    const raise = actions.find((candidate) => candidate.action.type === 'raise')!
    const call = actions.find((candidate) => candidate.action.type === 'call')!

    expect(raise.intent).toBe('bluff')
    expect(raise.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: 'hand-strength',
          label: expect.stringMatching(/raise with air/i),
        }),
        expect.objectContaining({ category: 'position' }),
        expect.objectContaining({
          category: 'board-texture',
          label: expect.stringMatching(/bluff/i),
        }),
      ]),
    )
    expect(call.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: 'betting-context',
          label: expect.stringMatching(/pot odds/i),
        }),
        expect.objectContaining({
          category: 'betting-context',
          label: expect.stringMatching(/bet\/pot ratio/i),
        }),
      ]),
    )

    for (const candidate of actions) {
      const explainedUtility = Math.max(
        0,
        Math.min(
          100,
          50 + candidate.contributions.reduce((sum, contribution) => sum + contribution.value, 0),
        ),
      )
      expect(candidate.utility).toBeCloseTo(explainedUtility)
    }
  })
})
