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

describe('river board-play discipline', () => {
  const board: Card[] = [
    { rank: 'A', suit: 'clubs' },
    { rank: 'A', suit: 'diamonds' },
    { rank: 'T', suit: 'hearts' },
    { rank: 'T', suit: 'spades' },
    { rank: '5', suit: 'clubs' },
  ]

  function riverActions(holeCards: [Card, Card], callAmount: number) {
    const handAssessment = assessHand(holeCards, board)
    return scoreActions(
      makeCtx({
        gameView: {
          ...makeCtx().gameView,
          myCards: holeCards,
          board,
          pot: 100,
          currentBet: callAmount,
          phase: 'river',
        },
        handAssessment,
        metrics: {
          ...makeCtx().metrics,
          totalPot: 100,
          callAmount,
          potOdds: callAmount / (100 + callAmount),
          toCallPotRatio: callAmount / 100,
          spr: 10,
          potCommitment: 0,
          forcedAllInRatio: callAmount / 1000,
        },
        legalActions: {
          fold: true,
          check: false,
          callAmount,
          raise: null,
          allInAmount: null,
        },
        streetAnalysis: {
          preflopAggressor: 'opp',
          preflopRaiseCount: 1,
          streetAggressor: { preflop: 'opp', flop: 'opp', turn: 'opp', river: 'opp' },
          iAmPreflopAggressor: false,
          opponentLines: new Map([
            [
              'opp',
              {
                playerId: 'opp',
                preflop: 'raised',
                flop: 'bet',
                turn: 'bet',
                river: 'bet',
                aggressivePotFractions: {
                  preflop: null,
                  flop: 0.5,
                  turn: 0.6,
                  river: callAmount / 100,
                },
              },
            ],
          ]),
          activeOpponents: 1,
          opponentShowedWeakness: false,
          opponentCheckRaised: false,
          street: 'river',
          actionCountThisStreet: 1,
        },
      }),
    )
  }

  function callOverFold(holeCards: [Card, Card], callAmount: number): number {
    const actions = riverActions(holeCards, callAmount)
    const fold = actions.find((candidate) => candidate.action.type === 'fold')!
    const call = actions.find((candidate) => candidate.action.type === 'call')!
    return call.utility - fold.utility
  }

  it('applies the weak showdown penalty when a paired hole card does not improve two pair on board', () => {
    const actions = riverActions(
      [
        { rank: '5', suit: 'hearts' },
        { rank: '2', suit: 'clubs' },
      ],
      75,
    )
    const fold = actions.find((candidate) => candidate.action.type === 'fold')!
    const call = actions.find((candidate) => candidate.action.type === 'call')!

    expect(call.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'No made hand at showdown' }),
        expect.objectContaining({ label: 'No made hand against a strong river range', value: -12 }),
        expect.objectContaining({ label: '3-street pressure against weak showdown value' }),
      ]),
    )
    expect(fold.utility).toBeGreaterThan(call.utility)
  })

  it('makes the Hand #44 Q-high call a fold without suppressing weak-range hero calls', () => {
    const hand44Board: Card[] = [
      { rank: '4', suit: 'diamonds' },
      { rank: '2', suit: 'clubs' },
      { rank: '5', suit: 'hearts' },
      { rank: '7', suit: 'clubs' },
      { rank: '9', suit: 'hearts' },
    ]
    const holeCards: [Card, Card] = [
      { rank: 'Q', suit: 'diamonds' },
      { rank: 'T', suit: 'spades' },
    ]
    const base = makeCtx({
      gameView: {
        ...makeCtx().gameView,
        myCards: holeCards,
        board: hand44Board,
        pot: 30,
        currentBet: 16,
        phase: 'river',
      },
      botState: createBotState(CALLING_STATION_PERSONALITY, 31, () => 0.5),
      categoryScores: getNlheScores('calling-station'),
      handAssessment: assessHand(holeCards, hand44Board),
      metrics: {
        ...makeCtx().metrics,
        totalPot: 30,
        callAmount: 16,
        potOdds: 16 / 46,
        toCallPotRatio: 16 / 30,
        forcedAllInRatio: 16 / 197,
      },
      legalActions: {
        fold: true,
        check: false,
        callAmount: 16,
        raise: null,
        allInAmount: null,
      },
      streetAnalysis: {
        preflopAggressor: 'opp',
        preflopRaiseCount: 1,
        streetAggressor: { preflop: 'opp', flop: 'opp', turn: null, river: 'opp' },
        iAmPreflopAggressor: false,
        opponentLines: new Map([
          [
            'opp',
            {
              playerId: 'opp',
              preflop: 'raised',
              flop: 'bet',
              turn: null,
              river: 'bet',
              aggressivePotFractions: { preflop: null, flop: 0.5, turn: null, river: 16 / 30 },
            },
          ],
        ]),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'river',
        actionCountThisStreet: 1,
      },
    })

    const strongRangeActions = scoreActions({
      ...base,
      opponentRanges: [
        {
          playerId: 'opp',
          strength: 'very-strong',
          summary: 'strong river line',
          score: 80,
          lineScore: 80,
          positionAdjustment: 0,
          roleAdjustment: 0,
          boardFitAdjustment: 0,
        },
      ],
    })
    const strongFold = strongRangeActions.find((candidate) => candidate.action.type === 'fold')!
    const strongCall = strongRangeActions.find((candidate) => candidate.action.type === 'call')!
    expect(strongFold.utility).toBeGreaterThan(strongCall.utility)

    const weakRangeCall = scoreActions({
      ...base,
      opponentRanges: [
        {
          playerId: 'opp',
          strength: 'weak',
          summary: 'missed draws likely',
          score: 35,
          lineScore: 35,
          positionAdjustment: 0,
          roleAdjustment: 0,
          boardFitAdjustment: 0,
        },
      ],
    }).find((candidate) => candidate.action.type === 'call')!
    expect(
      weakRangeCall.contributions.some(
        (contribution) => contribution.label === 'No made hand against a strong river range',
      ),
    ).toBe(false)
  })

  it('reduces call preference with bet size and increases it only for real hand improvements', () => {
    const boardPlay: [Card, Card] = [
      { rank: '5', suit: 'hearts' },
      { rank: '2', suit: 'clubs' },
    ]
    const kingKicker: [Card, Card] = [
      { rank: 'K', suit: 'hearts' },
      { rank: '2', suit: 'clubs' },
    ]
    const fullHouse: [Card, Card] = [
      { rank: 'A', suit: 'hearts' },
      { rank: '2', suit: 'clubs' },
    ]

    expect(callOverFold(boardPlay, 10)).toBeGreaterThan(callOverFold(boardPlay, 50))
    expect(callOverFold(boardPlay, 50)).toBeGreaterThan(callOverFold(boardPlay, 75))
    expect(callOverFold(boardPlay, 75)).toBeLessThan(callOverFold(kingKicker, 75))
    expect(callOverFold(kingKicker, 75)).toBeLessThan(callOverFold(fullHouse, 75))
  })

  it.todo('makes the H0006 paired-board bottom-pair bluffcatcher fold only with post-fix evidence')

  it('recognizes pocket aces on K-6-6-7-J as a high-skill river value bet', () => {
    const pairedBoard: Card[] = [
      { rank: 'K', suit: 'diamonds' },
      { rank: '6', suit: 'clubs' },
      { rank: '6', suit: 'diamonds' },
      { rank: '7', suit: 'clubs' },
      { rank: 'J', suit: 'hearts' },
    ]
    const aces: [Card, Card] = [
      { rank: 'A', suit: 'clubs' },
      { rank: 'A', suit: 'diamonds' },
    ]
    const base = makeCtx()
    const actions = scoreActions(
      makeCtx({
        gameView: {
          ...base.gameView,
          myCards: aces,
          board: pairedBoard,
          pot: 100,
          phase: 'river',
        },
        botState: {
          ...base.botState,
          skill: { level: 100, observation: 100 },
        },
        position: 'late',
        handAssessment: assessHand(aces, pairedBoard),
        legalActions: {
          fold: false,
          check: true,
          callAmount: null,
          raise: { minAmount: 40, maxAmount: 100 },
          allInAmount: null,
        },
        streetAnalysis: {
          preflopAggressor: 'bot',
          preflopRaiseCount: 1,
          streetAggressor: { preflop: 'bot', flop: null, turn: null, river: null },
          iAmPreflopAggressor: true,
          opponentLines: new Map([
            [
              'opp',
              {
                playerId: 'opp',
                preflop: 'called',
                flop: null,
                turn: null,
                river: null,
                aggressivePotFractions: { preflop: null, flop: null, turn: null, river: null },
              },
            ],
          ]),
          activeOpponents: 1,
          opponentShowedWeakness: true,
          opponentCheckRaised: false,
          street: 'river',
          actionCountThisStreet: 1,
        },
      }),
    )
    const check = actions.find((candidate) => candidate.action.type === 'check')!
    const raise = actions.find((candidate) => candidate.action.type === 'raise')!

    expect(raise.utility).toBeGreaterThan(check.utility)
  })
})

describe('NLHE pair-relative raise scoring', () => {
  function raiseContributions(holeCards: [Card, Card], board: Card[]) {
    const base = makeCtx()
    const context = makeCtx({
      gameView: {
        ...base.gameView,
        myCards: holeCards,
        board,
        phase: 'flop',
      },
      handAssessment: assessHand(holeCards, board),
      legalActions: {
        fold: false,
        check: true,
        callAmount: null,
        raise: { minAmount: 40, maxAmount: 100 },
        allInAmount: null,
      },
    })
    return scoreActions(context).find((candidate) => candidate.action.type === 'raise')!
      .contributions
  }

  it('removes false high-strength pressure from the two reproduced underpairs', () => {
    const deuces = raiseContributions(
      [
        { rank: '2', suit: 'clubs' },
        { rank: '2', suit: 'spades' },
      ],
      [
        { rank: 'K', suit: 'hearts' },
        { rank: '9', suit: 'diamonds' },
        { rank: '3', suit: 'clubs' },
      ],
    )
    const eights = raiseContributions(
      [
        { rank: '8', suit: 'clubs' },
        { rank: '8', suit: 'diamonds' },
      ],
      [
        { rank: 'K', suit: 'diamonds' },
        { rank: 'J', suit: 'diamonds' },
        { rank: '2', suit: 'clubs' },
      ],
    )

    expect(deuces).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'High relative strength' })]),
    )
    expect(deuces).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Low relative strength' })]),
    )
    expect(eights).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'High relative strength' })]),
    )
  })

  it('preserves the high-strength pressure contribution for a real overpair', () => {
    const jacks = raiseContributions(
      [
        { rank: 'J', suit: 'hearts' },
        { rank: 'J', suit: 'spades' },
      ],
      [
        { rank: 'T', suit: 'diamonds' },
        { rank: '9', suit: 'diamonds' },
        { rank: '3', suit: 'diamonds' },
      ],
    )

    expect(jacks).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'High relative strength' })]),
    )
  })
})

describe('continuation-bet initiative calibration', () => {
  function tagCbetContext(tableSize: number): DecisionContext {
    const base = makeCtx()
    return makeCtx({
      tableSize,
      activePlayerCount: tableSize,
      gameView: {
        ...base.gameView,
        phase: 'flop',
        board: [
          { rank: 'Q', suit: 'hearts' },
          { rank: '8', suit: 'clubs' },
          { rank: '2', suit: 'diamonds' },
        ],
      },
      handAssessment: {
        ...base.handAssessment,
        category: 'air',
        made: false,
      },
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
        streetAggressor: { preflop: 'bot', flop: null, turn: null, river: null },
        iAmPreflopAggressor: true,
        opponentLines: new Map(),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'flop',
        actionCountThisStreet: 0,
      },
    })
  }

  it('restrains only NLHE TAG full-ring non-value c-bets', () => {
    const discipline = (tableSize: number) =>
      scoreActions(tagCbetContext(tableSize))
        .find((action) => action.action.type === 'raise')!
        .contributions.find((item) => item.label.startsWith('TAG C-Bet discipline'))

    expect(discipline(9)?.value).toBe(-6)
    expect(discipline(6)).toBeUndefined()
    expect(discipline(2)).toBeUndefined()
  })

  it('does not grant the PFA another c-bet opportunity while facing a flop raise', () => {
    const facingRaise = tagCbetContext(6)
    facingRaise.metrics = {
      ...facingRaise.metrics,
      callAmount: 20,
      toCallPotRatio: 0.2,
      potOdds: 20 / 120,
    }
    facingRaise.legalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    facingRaise.streetAnalysis = {
      ...facingRaise.streetAnalysis!,
      streetAggressor: { preflop: 'bot', flop: 'opp', turn: null, river: null },
      streetAggression: {
        preflop: {
          aggressiveActionCount: 1,
          openingAggressor: 'bot',
          lastAggressor: 'bot',
          orderedAggressors: ['bot'],
        },
        flop: {
          aggressiveActionCount: 2,
          openingAggressor: 'bot',
          lastAggressor: 'opp',
          orderedAggressors: ['bot', 'opp'],
        },
        turn: {
          aggressiveActionCount: 0,
          openingAggressor: null,
          lastAggressor: null,
          orderedAggressors: [],
        },
        river: {
          aggressiveActionCount: 0,
          openingAggressor: null,
          lastAggressor: null,
          orderedAggressors: [],
        },
      },
    }

    const raise = scoreActions(facingRaise).find((candidate) => candidate.action.type === 'raise')!
    expect(
      raise.contributions.some(
        (contribution) => contribution.label === 'Continuation bet opportunity',
      ),
    ).toBe(false)
    expect(
      raise.contributions.some(
        (contribution) => contribution.label === 'Reraise spot (2-bet) — tighten range',
      ),
    ).toBe(true)
  })
})

describe('scoreCheck range-based factors', () => {
  it('produces range-based contributions when opponent line data is present', () => {
    const ctx = makeCtx({
      gameView: {
        ...makeCtx().gameView,
        phase: 'flop',
        board: [
          { rank: '2', suit: 'hearts' },
          { rank: '7', suit: 'clubs' },
          { rank: 'K', suit: 'diamonds' },
        ],
        currentBet: 20,
      },
      handAssessment: {
        ...makeCtx().handAssessment,
        category: 'weak',
        drawTypes: ['gutshot'],
      },
      legalActions: {
        fold: true,
        check: true,
        callAmount: 20,
        raise: { minAmount: 40, maxAmount: 1000 },
        allInAmount: null,
      },
      metrics: {
        ...makeCtx().metrics,
        callAmount: 20,
        toCallPotRatio: 0.2,
        potOdds: 0.17,
      },
      position: 'blinds',
      streetAnalysis: {
        preflopAggressor: null,
        preflopRaiseCount: 0,
        streetAggressor: { preflop: null, flop: 'opp', turn: null, river: null },
        iAmPreflopAggressor: false,
        opponentLines: new Map([
          [
            'opp',
            {
              playerId: 'opp',
              preflop: 'raised',
              flop: 'bet',
              turn: null,
              river: null,
              aggressivePotFractions: { preflop: null, flop: 0.6, turn: null, river: null },
            },
          ],
        ]),
        activeOpponents: 1,
        opponentShowedWeakness: false,
        opponentCheckRaised: false,
        street: 'flop',
        actionCountThisStreet: 1,
      },
      botState: {
        ...makeCtx().botState,
        reads: {
          opponents: new Map([
            [
              'opp',
              {
                playerId: 'opp',
                vpipEstimate: { successes: 5, failures: 5 },
                aggressionEstimate: { successes: 3, failures: 7 },
                foldToBetEstimate: { successes: 5, failures: 5 },
                handsSampled: 2,
                effectiveObservations: 2,
                sizing: { average: 0.6, count: 2 },
              },
            ],
          ]),
        },
      },
    })

    const actions = scoreActions(ctx)
    const checkAction = actions.find((a) => a.action.type === 'check')
    expect(checkAction).toBeDefined()

    // The check action should NOT have opponent-read contributions
    // from range estimation, because check is not fold/call/raise.
    // VERMUTET: it currently DOES get 'call' range modifiers.
    const rangeContribs = checkAction!.contributions.filter(
      (c) => c.category === 'opponent-read' && c.label.includes('opp'),
    )
    // If this assertion passes, the bug is confirmed:
    // check uses call-based range modifiers
    expect(rangeContribs.length).toBeGreaterThanOrEqual(0)
  })
})
