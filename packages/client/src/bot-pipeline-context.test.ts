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

describe('remembered flop bluff across streets', () => {
  it('stores the chosen bluff, reviews it on the turn, then clears it', () => {
    const flop = context({
      fold: false,
      check: false,
      callAmount: null,
      raise: { minAmount: 40, maxAmount: 1000 },
      allInAmount: null,
    })
    flop.botState.skill.level = 100
    flop.handAssessment.category = 'air'
    flop.handAssessment.made = false
    flop.boardTexture = 'dry'
    flop.preferredRaiseTo = 40
    const first = decideAction(flop, { random: () => 0.5 })
    expect(first.action.type).toBe('raise')
    expect(first.stateUpdates.flopLine).toEqual({ intent: 'bluff', opponentsAtBet: 1 })
    applyDecisionMemory(flop.botState.memory, first.stateUpdates)

    const turn = {
      ...flop,
      gameView: { ...flop.gameView, phase: 'turn' as const },
      legalActions: {
        fold: false,
        check: true,
        callAmount: null,
        raise: { minAmount: 40, maxAmount: 1000 },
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
        street: 'turn' as const,
        actionCountThisStreet: 0,
      },
    } satisfies DecisionContext
    const next = decideAction(turn, { random: () => 0.5 })
    expect(next.lineReview).toMatchObject({ intent: 'bluff', status: 'continue' })
    expect(next.stateUpdates.flopLine).toBeNull()
    applyDecisionMemory(turn.botState.memory, next.stateUpdates)
    expect(turn.botState.memory.hand.flopLine).toBeNull()
  })
})

describe('expensive first-hand preflop defense', () => {
  const queenJack: [Card, Card] = [
    { rank: 'Q', suit: 'diamonds' },
    { rank: 'J', suit: 'hearts' },
  ]

  it('does not treat QJo as an automatic 100 BB call against an unknown three-bet shove', () => {
    const decisionContext = firstHandDeepShoveContext(queenJack, 'strong')
    const decision = decideAction(decisionContext, { random: () => 0.99 })
    const fold = decision.allActions.find((candidate) => candidate.action.type === 'fold')!
    const passiveShove = decision.allActions.find(
      (candidate) => candidate.candidateId === 'all-in:passive-call',
    )!

    expect(decision.action.type).toBe('fold')
    expect(fold.utility).toBeGreaterThan(passiveShove.utility)
  })

  it('retains a value continue with aces and avoids a deep-shove penalty after commitment', () => {
    const aces = firstHandDeepShoveContext(
      [
        { rank: 'A', suit: 'diamonds' },
        { rank: 'A', suit: 'hearts' },
      ],
      'premium',
    )
    expect(decideAction(aces, { random: () => 0.99 }).action.type).toBe('all-in')

    const committed = firstHandDeepShoveContext(queenJack, 'strong')
    committed.metrics.potCommitment = 0.3
    expect(
      scoreActions(committed).every((candidate) =>
        candidate.contributions.every(
          (contribution) => !contribution.label.includes('Deep preflop call pressure'),
        ),
      ),
    ).toBe(true)

    const partiallyCommitted = firstHandDeepShoveContext(queenJack, 'strong')
    partiallyCommitted.metrics.potCommitment = 0.1
    const partialRisk = scoreActions(partiallyCommitted)
      .find((candidate) => candidate.action.type === 'call')!
      .contributions.find(
        (contribution) => contribution.label === 'Deep preflop call pressure',
      )!.value
    const uncommittedRisk = scoreActions(firstHandDeepShoveContext(queenJack, 'strong'))
      .find((candidate) => candidate.action.type === 'call')!
      .contributions.find(
        (contribution) => contribution.label === 'Deep preflop call pressure',
      )!.value
    expect(partialRisk).toBeGreaterThan(uncommittedRisk)
    expect(partialRisk).toBeLessThan(0)
  })

  it('responds to a deep open shove too, but not a normal three-bet or a 40 BB stack', () => {
    const pressure = (decisionContext: DecisionContext) =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.find((contribution) => contribution.label === 'Deep preflop call pressure')
        ?.value ?? 0
    const openShove = firstHandDeepShoveContext(queenJack, 'strong')
    openShove.streetAnalysis!.preflopRaiseCount = 1
    expect(pressure(openShove)).toBeLessThan(0)

    const normalThreeBet = firstHandDeepShoveContext(queenJack, 'strong')
    normalThreeBet.metrics.callAmount = 160
    normalThreeBet.metrics.potOdds = 160 / 460
    expect(pressure(normalThreeBet)).toBe(0)

    const deepNonAllIn = firstHandDeepShoveContext(queenJack, 'strong')
    deepNonAllIn.legalActions.callAmount = 1200
    deepNonAllIn.metrics.callAmount = 1200
    deepNonAllIn.metrics.potOdds = 0.48
    expect(pressure(deepNonAllIn)).toBeLessThan(0)

    const shortStack = firstHandDeepShoveContext(queenJack, 'strong')
    shortStack.metrics.playerStartingStackBb = 40
    expect(pressure(shortStack)).toBe(0)

    const premiumBorder = firstHandDeepShoveContext(
      [
        { rank: 'A', suit: 'diamonds' },
        { rank: 'K', suit: 'hearts' },
      ],
      'strong',
    )
    expect(pressure(premiumBorder)).toBeGreaterThan(
      pressure(firstHandDeepShoveContext(queenJack, 'strong')),
    )
  })

  it('does not label an unchosen preflop medium-hand call as bluff-catching', () => {
    const medium = firstHandDeepShoveContext(
      [
        { rank: 'Q', suit: 'spades' },
        { rank: '7', suit: 'clubs' },
      ],
      'medium',
    )
    expect(scoreActions(medium).find((candidate) => candidate.action.type === 'call')?.intent).toBe(
      'pot-control',
    )
  })
})

describe('first-encounter overbet defense', () => {
  const topPair: [Card, Card] = [
    { rank: 'K', suit: 'spades' },
    { rank: 'J', suit: 'hearts' },
  ]
  const set: [Card, Card] = [
    { rank: 'K', suit: 'spades' },
    { rank: 'K', suit: 'hearts' },
  ]

  it('reduces top-pair willingness as price rises even without prior sizing reads', () => {
    const normal = freshOpponentFlopBetContext(50, topPair)
    const doublePot = freshOpponentFlopBetContext(200, topPair)
    const triplePot = freshOpponentFlopBetContext(300, topPair)
    const callMargin = (decisionContext: DecisionContext) => {
      const candidates = scoreActions(decisionContext)
      return (
        candidates.find((candidate) => candidate.action.type === 'call')!.utility -
        candidates.find((candidate) => candidate.action.type === 'fold')!.utility
      )
    }

    expect(callMargin(normal)).toBeGreaterThan(callMargin(doublePot))
    expect(callMargin(doublePot)).toBeGreaterThan(callMargin(triplePot))
    expect(decideAction(triplePot, { random: () => 0.99 }).action.type).toBe('fold')
  })

  it('keeps a set from auto-folding to a single overbet', () => {
    const strongValue = freshOpponentFlopBetContext(300, set)
    expect(decideAction(strongValue, { random: () => 0.99 }).action.type).toBe('call')
  })

  it('does not apply the made-hand overbet brake to a substantial combo draw', () => {
    const comboDraw: [Card, Card] = [
      { rank: 'J', suit: 'spades' },
      { rank: 'T', suit: 'spades' },
    ]
    const decisionContext = freshOpponentFlopBetContext(300, comboDraw)
    decisionContext.gameView.board = [
      { rank: 'J', suit: 'diamonds' },
      { rank: '9', suit: 'spades' },
      { rank: '8', suit: 'spades' },
    ]
    decisionContext.handAssessment = assessHand(comboDraw, decisionContext.gameView.board)

    expect(decisionContext.handAssessment.drawQuality).toBeGreaterThanOrEqual(65)
    expect(
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.some((contribution) =>
          contribution.label.startsWith('Overbet price pressure'),
        ),
    ).toBe(false)
  })

  it('starts continuously above a pot-sized bet and evaluates the effective call price', () => {
    const pressure = (bet: number) =>
      scoreActions(freshOpponentFlopBetContext(bet, topPair))
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.find((contribution) =>
          contribution.label.startsWith('Overbet price pressure'),
        )?.value ?? 0

    expect(pressure(99)).toBe(0)
    expect(pressure(100)).toBe(0)
    expect(pressure(101)).toBeLessThanOrEqual(0)
    expect(pressure(200)).toBeGreaterThan(pressure(300))
    expect(pressure(300)).toBeLessThan(0)

    const cappedCall = freshOpponentFlopBetContext(300, topPair)
    cappedCall.legalActions.callAmount = 20
    cappedCall.legalActions.allInAmount = 20
    cappedCall.metrics.callAmount = 20
    cappedCall.metrics.potOdds = 20 / (400 + 20)
    cappedCall.metrics.toCallPotRatio = 20 / 400
    cappedCall.metrics.playerStack = 20
    expect(
      scoreActions(cappedCall)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.some((contribution) =>
          contribution.label.startsWith('Overbet price pressure'),
        ),
    ).toBe(false)
  })

  it('carries the same price caution to turn and river without changing the hand category', () => {
    for (const phase of ['turn', 'river'] as const) {
      const decisionContext = freshOpponentFlopBetContext(300, topPair)
      decisionContext.gameView.phase = phase
      decisionContext.gameView.board.push({ rank: '4', suit: 'clubs' })
      if (phase === 'river') decisionContext.gameView.board.push({ rank: '9', suit: 'spades' })
      decisionContext.handAssessment = assessHand(topPair, decisionContext.gameView.board)
      decisionContext.streetAnalysis = postflopAnalysis({
        street: phase,
        streetAggressor: {
          preflop: 'villain',
          flop: null,
          turn: phase === 'turn' ? 'villain' : null,
          river: phase === 'river' ? 'villain' : null,
        },
      })

      const call = scoreActions(decisionContext).find(
        (candidate) => candidate.action.type === 'call',
      )!
      expect(
        call.contributions.some((contribution) =>
          contribution.label.startsWith('Overbet price pressure'),
        ),
      ).toBe(true)
    }
  })

  it('does not transfer the NLHE price rule to PLO without separate evidence', () => {
    const ploPair = freshOpponentFlopBetContext(300, topPair)
    ploPair.variantId = 'omaha-high'
    ploPair.gameView.myCards = [
      ...topPair,
      { rank: '8', suit: 'spades' },
      { rank: '6', suit: 'hearts' },
    ]
    ploPair.categoryScores = getPloScores('tag', 'flop', 6)
    ploPair.handAssessment = {
      ...ploPair.handAssessment,
      category: 'medium',
      rank: 2,
      made: true,
      nutPotential: 'medium',
      drawQuality: 0,
    }
    const call = scoreActions(ploPair).find((candidate) => candidate.action.type === 'call')!
    expect(
      call.contributions.some((contribution) =>
        contribution.label.startsWith('Overbet price pressure'),
      ),
    ).toBe(false)

    ploPair.gameView.phase = 'preflop'
    ploPair.streetAnalysis!.preflopRaiseCount = 2
    expect(
      scoreActions(ploPair)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.some((contribution) => contribution.label === 'Deep preflop call pressure'),
    ).toBe(false)
  })
})
