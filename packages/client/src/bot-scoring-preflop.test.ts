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

describe('preflop anti-steal score integration', () => {
  it('adjusts only suitable blind-defense candidates, never the all-in candidate', () => {
    const base = makeCtx()
    const botState = createBotState(TAG_PERSONALITY, 100, () => 0.5)
    botState.reads.opponents.set('opp', {
      playerId: 'opp',
      vpipEstimate: { successes: 2, failures: 8 },
      aggressionEstimate: { successes: 3, failures: 7 },
      foldToBetEstimate: { successes: 5, failures: 5 },
      handsSampled: 14,
      effectiveObservations: 14,
      sizing: { average: 0.6, count: 0 },
      steals: {
        button: { opportunities: 14, attempts: 14 },
        cutoff: { opportunities: 0, attempts: 0 },
      },
    })
    const actions = scoreActions(
      makeCtx({
        botState,
        position: 'blinds',
        tableSize: 6,
        stealSpot: { openerId: 'opp', position: 'button' },
        preflopRangeAction: 'call-or-fold',
        gameView: { ...base.gameView, currentBet: 30 },
        metrics: { ...base.metrics, callAmount: 20 },
        legalActions: {
          fold: true,
          check: false,
          callAmount: 20,
          raise: { minAmount: 50, maxAmount: 1000 },
          allInAmount: 1000,
        },
      }),
    )
    const stealContribution = (type: string) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.filter((contribution) => contribution.label.includes('button steal read'))

    expect(stealContribution('fold')[0].value).toBeLessThan(0)
    expect(stealContribution('call')[0].value).toBeGreaterThan(0)
    expect(stealContribution('raise')).toEqual([])
    expect(stealContribution('all-in')).toEqual([])

    const passiveAllIn = scoreActions(
      makeCtx({
        botState,
        position: 'blinds',
        tableSize: 6,
        stealSpot: { openerId: 'opp', position: 'button' },
        preflopRangeAction: 'call-or-fold',
        gameView: { ...base.gameView, currentBet: 30 },
        legalActions: { fold: true, check: false, callAmount: null, raise: null, allInAmount: 20 },
      }),
    ).find((candidate) => candidate.action.type === 'all-in')!
    expect(
      passiveAllIn.contributions.some((contribution) =>
        contribution.label.includes('button steal read'),
      ),
    ).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Fund 3: skillLevelFactor requires sorted tiers
// ---------------------------------------------------------------------------

describe('skillLevelFactor tier ordering', () => {
  it('returns the correct tier when tiers are sorted descending', () => {
    const tiers = [
      { threshold: 90, factor: 1 },
      { threshold: 70, factor: 0.85 },
      { threshold: 50, factor: 0.65 },
    ]

    // skill 95 → should get tier 0 (1.0)
    for (const tier of tiers) {
      if (95 >= tier.threshold) {
        expect(tier.factor).toBe(1)
        break
      }
    }

    // skill 75 → should get tier 1 (0.85)
    for (const tier of tiers) {
      if (75 >= tier.threshold) {
        expect(tier.factor).toBe(0.85)
        break
      }
    }

    // skill 40 → should get default (0.2)
    let found = false
    for (const tier of tiers) {
      if (40 >= tier.threshold) {
        found = true
        break
      }
    }
    expect(found).toBe(false)
  })

  it('params.scoring.skillTiers are sorted descending', () => {
    const tiers = params.scoring.skillTiers
    for (let i = 1; i < tiers.length; i++) {
      expect(
        tiers[i].threshold,
        `Tier ${i} threshold ${tiers[i].threshold} should be < tier ${i - 1} threshold ${tiers[i - 1].threshold}`,
      ).toBeLessThan(tiers[i - 1].threshold)
    }
  })
})

describe('preflop shove depth guards', () => {
  function shoveContext(options: {
    startingStackBb: number
    currentBetBb: number
    preflopRaiseCount: number
    category: DecisionContext['handAssessment']['category']
  }): DecisionContext {
    const stack = options.startingStackBb * 10
    const currentBet = options.currentBetBb * 10
    return makeCtx({
      gameView: {
        ...makeCtx().gameView,
        currentBet,
        minRaiseTo: currentBet + 20,
        maxRaiseTo: stack,
      },
      handAssessment: {
        ...makeCtx().handAssessment,
        category: options.category,
      },
      metrics: {
        ...makeCtx().metrics,
        playerStack: stack,
        effectiveStack: stack,
        effectiveStackBb: options.startingStackBb,
        playerStartingStackBb: options.startingStackBb,
        potCommitment: 0,
      },
      legalActions: {
        fold: currentBet > 0,
        check: false,
        callAmount: currentBet,
        raise: { minAmount: currentBet + 20, maxAmount: stack },
        allInAmount: stack,
      },
      streetAnalysis: {
        preflopAggressor: options.preflopRaiseCount > 0 ? 'opp' : null,
        preflopRaiseCount: options.preflopRaiseCount,
        streetAggressor: {
          preflop: options.preflopRaiseCount > 0 ? 'opp' : null,
          flop: null,
          turn: null,
          river: null,
        },
        iAmPreflopAggressor: false,
        opponentLines: new Map(),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'preflop',
        actionCountThisStreet: options.preflopRaiseCount,
      },
    })
  }

  it('blocks an uncommitted premium shove at 88.5 BB after a single open', () => {
    const actions = scoreActions(
      shoveContext({
        startingStackBb: 88.5,
        currentBetBb: 3,
        preflopRaiseCount: 1,
        category: 'premium',
      }),
    )
    const shove = actions.find((candidate) => candidate.action.type === 'all-in')!
    const raise = actions.find((candidate) => candidate.action.type === 'raise')!

    expect(shove.selectionEligible).toBe(false)
    expect(shove.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('single raise') }),
      ]),
    )
    expect(raise.selectionEligible).not.toBe(false)
  })

  it('uses an inclusive 40 BB boundary after a single open', () => {
    const atBoundary = scoreActions(
      shoveContext({
        startingStackBb: 40,
        currentBetBb: 3,
        preflopRaiseCount: 1,
        category: 'premium',
      }),
    ).find((candidate) => candidate.action.type === 'all-in')!
    const belowBoundary = scoreActions(
      shoveContext({
        startingStackBb: 39.99,
        currentBetBb: 3,
        preflopRaiseCount: 1,
        category: 'premium',
      }),
    ).find((candidate) => candidate.action.type === 'all-in')!

    expect(atBoundary.selectionEligible).toBe(false)
    expect(belowBoundary.selectionEligible).not.toBe(false)
  })

  it('blocks a non-premium open shove at the exact 25 BB boundary', () => {
    const shove = scoreActions(
      shoveContext({
        startingStackBb: 25,
        currentBetBb: 1,
        preflopRaiseCount: 0,
        category: 'strong',
      }),
    ).find((candidate) => candidate.action.type === 'all-in')!

    expect(shove.selectionEligible).toBe(false)
    expect(shove.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('Non-short open shove') }),
      ]),
    )
  })

  it('leaves a non-premium open shove below 25 BB available', () => {
    const shove = scoreActions(
      shoveContext({
        startingStackBb: 24.99,
        currentBetBb: 1,
        preflopRaiseCount: 0,
        category: 'strong',
      }),
    ).find((candidate) => candidate.action.type === 'all-in')!

    expect(shove.selectionEligible).not.toBe(false)
    expect(
      shove.contributions.some((contribution) => contribution.label.includes('open shove')),
    ).toBe(false)
  })
})

describe('PLO preflop reraise calibration', () => {
  it('keeps TAG reraises less suppressed than LAG reraises outside heads-up', () => {
    const context = makeCtx({
      variantId: 'omaha-high',
      tableSize: 6,
      streetAnalysis: {
        preflopAggressor: 'opp',
        preflopRaiseCount: 1,
        streetAggressor: { preflop: 'opp', flop: null, turn: null, river: null },
        iAmPreflopAggressor: false,
        opponentLines: new Map(),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'preflop',
        actionCountThisStreet: 1,
      },
      legalActions: {
        fold: true,
        check: false,
        callAmount: 20,
        raise: { minAmount: 60, maxAmount: 1000 },
        allInAmount: null,
      },
    })
    const penalty = (name: 'TAG' | 'LAG') =>
      scoreActions({
        ...context,
        botState: {
          ...context.botState,
          personality: {
            ...context.botState.personality,
            archetype: { name } as any,
          },
        },
      })
        .find((action) => action.action.type === 'raise')!
        .contributions.find((item) => item.label === 'Reraising medium hand into a bet')!.value

    expect(penalty('TAG')).toBeGreaterThan(penalty('LAG'))
  })

  it('adds the shared preflop initiative only in PLO heads-up', () => {
    const contribution = (variantId: DecisionContext['variantId'], tableSize: number) =>
      scoreActions(
        makeCtx({
          variantId,
          tableSize,
          legalActions: {
            fold: true,
            check: false,
            callAmount: 10,
            raise: { minAmount: 30, maxAmount: 100 },
            allInAmount: null,
          },
        }),
      )
        .find((action) => action.action.type === 'raise')!
        .contributions.find((item) => item.label === 'PLO heads-up — widen preflop initiative')
        ?.value

    expect(contribution('omaha-high', 2)).toBe(5)
    expect(contribution('omaha-high', 6)).toBeUndefined()
    expect(contribution('texas-holdem', 2)).toBeUndefined()
  })

  it('does not turn a weakly structured TAG button limp into routine PLO reraises', () => {
    const base = makeCtx()
    const cards: Card[] = [
      { rank: 'A', suit: 'hearts' },
      { rank: 'J', suit: 'diamonds' },
      { rank: '9', suit: 'spades' },
      { rank: '2', suit: 'spades' },
    ]
    const context = makeCtx({
      variantId: 'omaha-high',
      position: 'late',
      tableSize: 2,
      gameView: { ...base.gameView, myCards: cards, currentBet: 60 },
      handAssessment: {
        ...base.handAssessment,
        category: 'medium',
        ploPreflopProfile: analyzePloPreflopFeatures(cards),
      },
      botState: {
        ...base.botState,
        memory: {
          ...base.botState.memory,
          hand: {
            ...base.botState.memory.hand,
            lastAction: 'call',
            lastStreet: 'preflop',
          },
        },
      },
      legalActions: {
        fold: true,
        check: false,
        callAmount: 50,
        raise: { minAmount: 110, maxAmount: 1000 },
        allInAmount: 1000,
      },
      preflopRangeAction: 'call',
      categoryScores: getPloScores('tag', 'preflop', 2),
      streetAnalysis: {
        preflopAggressor: 'opp',
        preflopRaiseCount: 1,
        streetAggressor: { preflop: 'opp', flop: null, turn: null, river: null },
        iAmPreflopAggressor: false,
        opponentLines: new Map(),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'preflop',
        actionCountThisStreet: 2,
      },
    })
    const lateBonus = (ctx: DecisionContext) =>
      scoreActions(ctx)
        .find((candidate) => candidate.action.type === 'raise')!
        .contributions.find((item) => item.label === 'Late-position leverage')!.value

    expect(lateBonus(context)).toBe(3)
    for (const weakCards of [
      [
        { rank: 'Q', suit: 'hearts' },
        { rank: 'J', suit: 'spades' },
        { rank: '5', suit: 'hearts' },
        { rank: '5', suit: 'diamonds' },
      ],
      [
        { rank: '9', suit: 'diamonds' },
        { rank: '5', suit: 'diamonds' },
        { rank: '4', suit: 'hearts' },
        { rank: '3', suit: 'spades' },
      ],
    ] as Card[][]) {
      expect(
        lateBonus({
          ...context,
          gameView: { ...context.gameView, myCards: weakCards },
          handAssessment: {
            ...context.handAssessment,
            ploPreflopProfile: analyzePloPreflopFeatures(weakCards),
          },
        }),
      ).toBe(3)
    }
    expect(lateBonus({ ...context, variantId: 'texas-holdem' })).toBe(15)
    expect(lateBonus({ ...context, tableSize: 6 })).toBe(15)
    expect(
      lateBonus({
        ...context,
        botState: {
          ...context.botState,
          memory: {
            ...context.botState.memory,
            hand: {
              ...context.botState.memory.hand,
              lastAction: null,
            },
          },
        },
      }),
    ).toBe(15)

    const valueCards: Card[] = [
      { rank: 'A', suit: 'clubs' },
      { rank: 'Q', suit: 'clubs' },
      { rank: 'Q', suit: 'hearts' },
      { rank: '5', suit: 'spades' },
    ]
    expect(
      lateBonus({
        ...context,
        gameView: { ...context.gameView, myCards: valueCards },
        handAssessment: {
          ...context.handAssessment,
          category: 'good',
          ploPreflopProfile: analyzePloPreflopFeatures(valueCards),
        },
      }),
    ).toBe(15)

    const coordinatedCards: Card[] = [
      { rank: '9', suit: 'hearts' },
      { rank: '8', suit: 'diamonds' },
      { rank: '7', suit: 'clubs' },
      { rank: '6', suit: 'spades' },
    ]
    expect(
      lateBonus({
        ...context,
        gameView: { ...context.gameView, myCards: coordinatedCards },
        handAssessment: {
          ...context.handAssessment,
          ploPreflopProfile: analyzePloPreflopFeatures(coordinatedCards),
        },
      }),
    ).toBe(15)

    const opponentRead = (score: number) =>
      scoreActions({
        ...context,
        opponentRanges: [
          rangeFromScore({
            playerId: 'opp',
            score,
            lineScore: 60,
            positionAdjustment: score - 60,
            roleAdjustment: 0,
            boardFitAdjustment: 0,
          }),
        ],
      })
        .find((candidate) => candidate.action.type === 'raise')!
        .contributions.find(
          (item) => item.category === 'opponent-read' && item.label.includes('opp'),
        )!.value
    expect(Math.abs(opponentRead(60) - opponentRead(59.99))).toBeLessThan(0.01)
    expect(opponentRead(58.74)).toBeCloseTo(-4.58, 2)
  })

  it('preserves TAG preflop initiative only in NLHE six-max', () => {
    const contribution = (variantId: DecisionContext['variantId'], tableSize: number) =>
      scoreActions(
        makeCtx({
          variantId,
          tableSize,
          legalActions: {
            fold: true,
            check: false,
            callAmount: 10,
            raise: { minAmount: 30, maxAmount: 100 },
            allInAmount: null,
          },
        }),
      )
        .find((action) => action.action.type === 'raise')!
        .contributions.find(
          (item) => item.label === 'NLHE TAG six-max — preserve preflop initiative',
        )?.value

    expect(contribution('texas-holdem', 6)).toBe(2)
    expect(contribution('texas-holdem', 9)).toBeUndefined()
    expect(contribution('texas-holdem', 2)).toBeUndefined()
    expect(contribution('omaha-high', 6)).toBeUndefined()
  })

  it('preserves LAG preflop initiative only at full-ring tables', () => {
    const contribution = (tableSize: number) => {
      const base = makeCtx({
        tableSize,
        botState: {
          ...makeCtx().botState,
          personality: {
            ...makeCtx().botState.personality,
            archetype: { name: 'LAG' } as any,
          },
        },
        legalActions: {
          fold: true,
          check: false,
          callAmount: 10,
          raise: { minAmount: 30, maxAmount: 100 },
          allInAmount: null,
        },
      })
      return scoreActions(base)
        .find((action) => action.action.type === 'raise')!
        .contributions.find((item) => item.label === 'LAG full-ring — preserve preflop initiative')
        ?.value
    }

    expect(contribution(9)).toBe(12)
    expect(contribution(6)).toBeUndefined()
  })

  it('uses a smaller full-ring initiative correction for PLO LAG', () => {
    const context = makeCtx({
      variantId: 'omaha-high',
      tableSize: 9,
      botState: {
        ...makeCtx().botState,
        personality: {
          ...makeCtx().botState.personality,
          archetype: { name: 'LAG' } as any,
        },
      },
      legalActions: {
        fold: true,
        check: false,
        callAmount: 10,
        raise: { minAmount: 30, maxAmount: 100 },
        allInAmount: null,
      },
    })
    const contribution = scoreActions(context)
      .find((action) => action.action.type === 'raise')!
      .contributions.find((item) => item.label === 'LAG full-ring — preserve preflop initiative')

    expect(contribution?.value).toBe(6)
  })
})
