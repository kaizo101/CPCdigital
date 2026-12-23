import { describe, expect, it } from 'vitest'
import type { Card } from '@cpc/shared'
import { scoreActions } from './bot-action-scoring'
import { params } from './bot-params'
import type { DecisionContext } from './bot-decision-types'
import { createBotState } from './bot-state'
import { CALLING_STATION_PERSONALITY, TAG_PERSONALITY } from './bot-tag'
import { getNlheScores, getPloScores } from './bot-category-scores'
import { assessHand } from './nlhe-hand-evaluation'
import { selectionDiagnostics } from './bot-action-selection'
import { analyzePloPreflopFeatures } from './plo-preflop-features'
import { rangeFromScore } from './bot-range-estimation'

import { makeCtx } from './bot-scoring-test-helpers'

describe('pot commitment versus forced all-in risk', () => {
  function commitmentContext(options: {
    archetype: typeof CALLING_STATION_PERSONALITY | typeof TAG_PERSONALITY
    skill: number
    category?: DecisionContext['handAssessment']['category']
    potCommitment: number
    forcedAllInRatio: number
    potOdds: number
    riskTolerance?: number
    patience?: number
    tilt?: number
  }): DecisionContext {
    const botState = createBotState(options.archetype, options.skill, () => 0.5)
    if (options.riskTolerance != null) botState.personality.riskTolerance = options.riskTolerance
    if (options.patience != null) botState.mentalState.patience = options.patience
    if (options.tilt != null) botState.mentalState.tilt = options.tilt
    const callAmount = options.forcedAllInRatio * 100
    return makeCtx({
      botState,
      gameView: {
        ...makeCtx().gameView,
        phase: 'river',
        pot: 100,
        currentBet: callAmount,
      },
      handAssessment: {
        ...makeCtx().handAssessment,
        category: options.category ?? 'marginal',
        relativeStrength: 40,
        showdownValue: 35,
        strength: 40,
      },
      metrics: {
        ...makeCtx().metrics,
        totalPot: 100,
        callAmount,
        potOdds: options.potOdds,
        toCallPotRatio: callAmount / 100,
        playerStack: 100,
        effectiveStack: 100,
        effectiveStackBb: 5,
        spr: 1,
        potCommitment: options.potCommitment,
        forcedAllInRatio: options.forcedAllInRatio,
        stackDepth: 'short',
      },
      legalActions: {
        fold: true,
        check: false,
        callAmount,
        raise: null,
        allInAmount: null,
      },
    })
  }

  function action(context: DecisionContext, type: 'fold' | 'call') {
    return scoreActions(context).find((candidate) => candidate.action.type === type)!
  }

  it('models sunk-cost tendency for a low-skill Calling Station but not a high-skill TAG', () => {
    const station = commitmentContext({
      archetype: CALLING_STATION_PERSONALITY,
      skill: 20,
      potCommitment: 0.75,
      forcedAllInRatio: 0.2,
      potOdds: 0.1,
      patience: 20,
      tilt: 40,
    })
    const tag = commitmentContext({
      archetype: TAG_PERSONALITY,
      skill: 80,
      potCommitment: 0.75,
      forcedAllInRatio: 0.2,
      potOdds: 0.1,
    })

    expect(action(station, 'call').contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: expect.stringContaining('Voluntary pot commitment'),
          value: expect.any(Number),
        }),
      ]),
    )
    expect(
      action(tag, 'call').contributions.some((contribution) =>
        contribution.label.includes('Voluntary pot commitment'),
      ),
    ).toBe(false)
  })

  it('keeps the exact pot-commitment and skill boundaries stable after rounding', () => {
    const atCommitmentStart = commitmentContext({
      archetype: CALLING_STATION_PERSONALITY,
      skill: 20,
      potCommitment: 0.25,
      forcedAllInRatio: 0.2,
      potOdds: 0.1,
      patience: 50,
      tilt: 0,
    })
    const atFullSkill = commitmentContext({
      archetype: CALLING_STATION_PERSONALITY,
      skill: 20,
      potCommitment: 1,
      forcedAllInRatio: 0.2,
      potOdds: 0.1,
      patience: 50,
      tilt: 0,
    })
    const atZeroSkill = commitmentContext({
      archetype: CALLING_STATION_PERSONALITY,
      skill: 70,
      potCommitment: 1,
      forcedAllInRatio: 0.2,
      potOdds: 0.1,
      patience: 50,
      tilt: 0,
    })
    const commitmentValue = (context: DecisionContext) =>
      action(context, 'call').contributions.find((contribution) =>
        contribution.label.includes('Voluntary pot commitment'),
      )?.value

    expect(commitmentValue(atCommitmentStart)).toBeUndefined()
    expect(commitmentValue(atFullSkill)).toBe(params.scoring.commitmentBehavior.maximumCallBonus)
    expect(commitmentValue(atZeroSkill)).toBeUndefined()
  })

  it('penalizes an expensive forced-all-in bluff catch without inventing pot commitment', () => {
    const context = commitmentContext({
      archetype: CALLING_STATION_PERSONALITY,
      skill: 42,
      potCommitment: 0.075,
      forcedAllInRatio: 1,
      potOdds: 0.48,
      riskTolerance: 82,
      patience: 18,
    })

    const forcedRisk = action(context, 'call').contributions.find(
      (contribution) => contribution.label === 'Forced all-in 100% — variance risk',
    )
    expect(forcedRisk?.value).toBeLessThan(0)
    expect(
      action(context, 'call').contributions.some((contribution) =>
        contribution.label.includes('Voluntary pot commitment'),
      ),
    ).toBe(false)
    expect(action(context, 'fold').utility).toBeGreaterThan(action(context, 'call').utility)
  })

  it('keeps a very cheap short-stack call despite a 100% forced-all-in ratio', () => {
    const context = commitmentContext({
      archetype: CALLING_STATION_PERSONALITY,
      skill: 32,
      potCommitment: 0.56,
      forcedAllInRatio: 1,
      potOdds: 0.048,
      riskTolerance: 98,
      patience: 28,
    })

    expect(
      action(context, 'call').contributions.some((contribution) =>
        contribution.label.includes('Forced all-in'),
      ),
    ).toBe(false)
    expect(action(context, 'call').utility).toBeGreaterThan(action(context, 'fold').utility)

    const ploContext: DecisionContext = {
      ...context,
      variantId: 'omaha-high',
      tableSize: 6,
      categoryScores: getPloScores('calling-station', 'river', 6),
      gameView: {
        ...context.gameView,
        myCards: [
          { rank: 'A', suit: 'clubs' },
          { rank: 'J', suit: 'clubs' },
          { rank: '9', suit: 'hearts' },
          { rank: '8', suit: 'diamonds' },
        ],
        board: [
          { rank: 'K', suit: 'clubs' },
          { rank: 'Q', suit: 'clubs' },
          { rank: '7', suit: 'diamonds' },
          { rank: '3', suit: 'hearts' },
          { rank: '2', suit: 'spades' },
        ],
      },
    }
    expect(
      action(ploContext, 'call').contributions.some((contribution) =>
        contribution.label.includes('Forced all-in'),
      ),
    ).toBe(false)
  })

  it('uses inclusive zero and full boundaries for forced-all-in risk', () => {
    const riskValue = (forcedAllInRatio: number, potOdds: number) => {
      const context = commitmentContext({
        archetype: CALLING_STATION_PERSONALITY,
        skill: 42,
        category: 'marginal',
        potCommitment: 0,
        forcedAllInRatio,
        potOdds,
        riskTolerance: 50,
      })
      return action(context, 'call').contributions.find((contribution) =>
        contribution.label.includes('Forced all-in'),
      )?.value
    }

    expect(riskValue(0.4, 0.4)).toBeUndefined()
    expect(riskValue(1, 0.1)).toBeUndefined()
    expect(riskValue(1, 0.4)).toBe(params.scoring.commitmentBehavior.forcedCategoryPenalty.marginal)
  })

  it('keeps a high-skill TAG rational after investing most of its stack', () => {
    const context = commitmentContext({
      archetype: TAG_PERSONALITY,
      skill: 77,
      potCommitment: 0.79,
      forcedAllInRatio: 1,
      potOdds: 0.056,
      riskTolerance: 43,
    })

    expect(
      action(context, 'call').contributions.some(
        (contribution) =>
          contribution.label.includes('Voluntary pot commitment') ||
          contribution.label.includes('Forced all-in'),
      ),
    ).toBe(false)
    expect(action(context, 'call').utility).toBeGreaterThan(action(context, 'fold').utility)
  })
})

describe('fixed table format versus active players', () => {
  it('does not grant a full-ring pot the heads-up double-barrel boost after folds', () => {
    const base = makeCtx({
      gameView: {
        ...makeCtx().gameView,
        phase: 'turn',
        board: [
          { rank: '2', suit: 'hearts' },
          { rank: '7', suit: 'clubs' },
          { rank: 'K', suit: 'diamonds' },
          { rank: '3', suit: 'spades' },
        ],
      },
      tableSize: 9,
      activePlayerCount: 2,
      legalActions: {
        fold: false,
        check: true,
        callAmount: null,
        raise: { minAmount: 20, maxAmount: 1000 },
        allInAmount: null,
      },
      streetAnalysis: {
        preflopAggressor: 'bot',
        preflopRaiseCount: 1,
        streetAggressor: { preflop: 'bot', flop: 'bot', turn: null, river: null },
        iAmPreflopAggressor: true,
        opponentLines: new Map(),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'turn',
        actionCountThisStreet: 0,
      },
    })
    const contribution = (ctx: DecisionContext) =>
      scoreActions(ctx)
        .find((action) => action.action.type === 'raise')!
        .contributions.find((item) => item.label.startsWith('Double-barrel'))!.value

    expect(contribution(base)).toBe(contribution({ ...base, activePlayerCount: 9 }))
  })
})
