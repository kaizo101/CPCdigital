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

describe('PLO value-bet candidates and intent', () => {
  it('labels a made good hand without a draw as value, not bluff', () => {
    const base = makeCtx()
    const actions = scoreActions(
      makeCtx({
        variantId: 'omaha-high',
        gameView: { ...base.gameView, phase: 'river' },
        handAssessment: {
          ...base.handAssessment,
          category: 'good',
          rank: 6,
          made: true,
          drawTypes: [],
        },
        legalActions: {
          fold: false,
          check: true,
          callAmount: null,
          raise: { minAmount: 10, maxAmount: 100 },
          allInAmount: 1000,
        },
        preferredRaiseTo: 40,
      }),
    )
    expect(actions.find((candidate) => candidate.action.type === 'raise')?.intent).toBe('value')
  })

  it('retains a smaller PLO river bet when preferred sizing consumes the stack', () => {
    const base = makeCtx()
    const context = makeCtx({
      variantId: 'omaha-high',
      botState: createBotState(CALLING_STATION_PERSONALITY, 34, () => 0.5),
      categoryScores: getPloScores('calling-station', 'river', 6),
      tableSize: 6,
      position: 'late',
      gameView: {
        ...base.gameView,
        phase: 'river',
        pot: 168,
        bigBlind: 2,
        smallBlind: 1,
        board: [
          { rank: '4', suit: 'spades' },
          { rank: 'Q', suit: 'diamonds' },
          { rank: '9', suit: 'clubs' },
          { rank: '8', suit: 'spades' },
          { rank: '2', suit: 'clubs' },
        ],
        players: [
          { id: 'bot', chips: 81, roundBet: 0, status: 'active', isDealer: true },
          { id: 'opp', chips: 300, roundBet: 0, status: 'active', isDealer: false },
        ],
      },
      handAssessment: {
        ...base.handAssessment,
        category: 'medium',
        rank: 5,
        made: true,
        drawTypes: [],
        nutPotential: 'medium',
        strength: 40,
        relativeStrength: 41,
      },
      metrics: {
        ...base.metrics,
        totalPot: 168,
        playerStack: 81,
        effectiveStack: 81,
        spr: 81 / 168,
        minRaiseTo: 2,
        maxRaiseTo: 81,
      },
      legalActions: {
        fold: false,
        check: true,
        callAmount: null,
        raise: { minAmount: 2, maxAmount: 81 },
        allInAmount: 81,
      },
      preferredRaiseTo: 81,
    })
    const actions = scoreActions(context)
    const raise = actions.find((candidate) => candidate.action.type === 'raise')
    expect(raise).toBeDefined()
    expect(raise?.action).toMatchObject({ type: 'raise', amount: expect.any(Number) })
    expect((raise?.action as { amount: number }).amount).toBeLessThan(81)
    expect(raise?.utility).toBeGreaterThanOrEqual(
      actions.find((candidate) => candidate.action.type === 'check')!.utility,
    )
    expect(raise?.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'PLO clean-board straight — seek a callable river value bet',
          value: 14,
        }),
      ]),
    )

    const allInOnly = scoreActions({
      ...context,
      legalActions: { ...context.legalActions, raise: { minAmount: 81, maxAmount: 81 } },
    })
    expect(allInOnly.some((candidate) => candidate.action.type === 'raise')).toBe(false)
    expect(
      allInOnly
        .find((candidate) => candidate.action.type === 'check')!
        .contributions.some(
          (item) => item.label === 'PLO clean-board straight — seek a callable river value bet',
        ),
    ).toBe(false)
  })
})

describe('showdown-flow calibration', () => {
  function openPloContext(
    archetype: 'TAG' | 'LAG',
    tableSize: number,
    activeOpponents: number,
    category: DecisionContext['handAssessment']['category'] = 'marginal',
  ): DecisionContext {
    const base = makeCtx()
    return makeCtx({
      variantId: 'omaha-high',
      tableSize,
      gameView: { ...base.gameView, phase: 'river' },
      botState: {
        ...base.botState,
        personality: {
          ...base.botState.personality,
          archetype: { name: archetype } as any,
        },
      },
      handAssessment: { ...base.handAssessment, category },
      legalActions: {
        fold: false,
        check: true,
        callAmount: null,
        raise: { minAmount: 20, maxAmount: 100 },
        allInAmount: null,
      },
      streetAnalysis: {
        preflopAggressor: 'opp',
        preflopRaiseCount: 1,
        streetAggressor: { preflop: 'opp', flop: null, turn: null, river: null },
        iAmPreflopAggressor: false,
        opponentLines: new Map(),
        activeOpponents,
        opponentShowedWeakness: true,
        opponentCheckRaised: false,
        street: 'river',
        actionCountThisStreet: 0,
      },
    })
  }

  it('turns checked aggression into selective PLO probes', () => {
    const actions = scoreActions(openPloContext('TAG', 2, 1))
    const contribution = (type: 'check' | 'raise') =>
      actions
        .find((action) => action.action.type === type)!
        .contributions.find((item) => item.label.includes('deny a free showdown'))!.value

    expect(contribution('check')).toBeLessThan(0)
    expect(contribution('raise')).toBeGreaterThan(0)
  })

  it('gives PLO LAG multiway pot control without suppressing good value', () => {
    const marginal = scoreActions(openPloContext('LAG', 9, 3))
    const contribution = (type: 'check' | 'raise') =>
      marginal
        .find((action) => action.action.type === type)!
        .contributions.find((item) => item.label.includes('preserve showdown value'))!.value

    expect(contribution('check')).toBeGreaterThan(0)
    expect(contribution('raise')).toBeLessThan(0)

    const good = scoreActions(openPloContext('LAG', 9, 3, 'good'))
    expect(
      good
        .flatMap((action) => action.contributions)
        .some((item) => item.label.includes('preserve showdown value')),
    ).toBe(false)
  })

  it('widens non-cbet NLHE flop defense only for configured Calling Stations', () => {
    const base = makeCtx({
      gameView: { ...makeCtx().gameView, phase: 'flop' },
      tableSize: 2,
      metrics: { ...makeCtx().metrics, callAmount: 20, toCallPotRatio: 0.2 },
      legalActions: {
        fold: true,
        check: false,
        callAmount: 20,
        raise: null,
        allInAmount: null,
      },
      handAssessment: { ...makeCtx().handAssessment, category: 'weak' },
      streetAnalysis: {
        preflopAggressor: null,
        preflopRaiseCount: 0,
        streetAggressor: { preflop: null, flop: 'opp', turn: null, river: null },
        iAmPreflopAggressor: false,
        opponentLines: new Map(),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'flop',
        actionCountThisStreet: 1,
      },
    })
    const labels = (name: 'TAG' | 'Calling Station') =>
      scoreActions({
        ...base,
        botState: {
          ...base.botState,
          personality: {
            ...base.botState.personality,
            archetype: { name } as any,
          },
        },
      }).flatMap((action) => action.contributions.map((item) => item.label))

    expect(labels('Calling Station')).toContain(
      'NLHE loose flop defense — continue beyond recognized c-bet lines',
    )
    expect(labels('TAG')).not.toContain(
      'NLHE loose flop defense — continue beyond recognized c-bet lines',
    )
  })
})

describe('variant-specific board transition scoring', () => {
  it('keeps the legacy protection bonus in NLHE and replaces it in PLO', () => {
    const base = makeCtx({
      gameView: {
        ...makeCtx().gameView,
        phase: 'turn',
        board: [
          { rank: 'K', suit: 'clubs' },
          { rank: '9', suit: 'diamonds' },
          { rank: '2', suit: 'spades' },
          { rank: '4', suit: 'hearts' },
        ],
      },
      legalActions: {
        fold: false,
        check: true,
        callAmount: null,
        raise: { minAmount: 10, maxAmount: 100 },
        allInAmount: null,
      },
      handAssessment: {
        ...makeCtx().handAssessment,
        boardGotWorse: true,
        equityCollapse: 0.8,
      },
    })
    const raiseContributions = (context: DecisionContext) =>
      scoreActions(context).find((action) => action.action.type === 'raise')!.contributions

    expect(raiseContributions(base)).toContainEqual(
      expect.objectContaining({
        label: 'Board got more dangerous — protect harder',
        value: 8,
      }),
    )
    expect(raiseContributions({ ...base, variantId: 'omaha-high' })).toEqual(
      expect.not.arrayContaining([
        expect.objectContaining({ label: 'Board got more dangerous — protect harder' }),
      ]),
    )
  })

  it('never awards future-street protection after the river card is dealt', () => {
    const river = makeCtx({
      gameView: {
        ...makeCtx().gameView,
        phase: 'river',
        board: [
          { rank: 'K', suit: 'clubs' },
          { rank: '9', suit: 'diamonds' },
          { rank: '2', suit: 'spades' },
          { rank: '4', suit: 'hearts' },
          { rank: 'T', suit: 'clubs' },
        ],
      },
      legalActions: {
        fold: false,
        check: true,
        callAmount: null,
        raise: { minAmount: 10, maxAmount: 100 },
        allInAmount: null,
      },
      handAssessment: {
        ...makeCtx().handAssessment,
        category: 'good',
        vulnerability: 80,
        boardGotWorse: true,
      },
    })

    const labels = scoreActions(river)
      .find((action) => action.action.type === 'raise')!
      .contributions.map((contribution) => contribution.label)

    expect(labels).not.toContain('Protection against draws')
    expect(labels).not.toContain('Board got more dangerous — protect harder')
  })
})

// ---------------------------------------------------------------------------
// Fund 2: scoreCheck uses rangeBasedFactors with 'call' action
// ---------------------------------------------------------------------------
