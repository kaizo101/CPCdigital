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

describe('bot utility candidates — preflop', () => {
  it('records an explicit thin-value river bet-fold plan when the bet is chosen', () => {
    const opening = riverBetFoldContext()
    const decision = decideAction(opening, { random: () => 0.5 })
    const check = decision.allActions.find((candidate) => candidate.action.type === 'check')!
    const bet = decision.allActions.find((candidate) => candidate.action.type === 'raise')!
    const shove = decision.allActions.find((candidate) => candidate.action.type === 'all-in')!
    const planValue = (candidate: typeof bet) =>
      candidate.contributions.find((contribution) =>
        contribution.label.includes('river bet-fold plan'),
      )?.value

    expect(planValue(check)).toBeLessThan(0)
    expect(planValue(bet)).toBeGreaterThan(0)
    expect(planValue(shove)).toBeLessThan(0)
    expect(decision.action.type).toBe('raise')
    expect(decision.stateUpdates.betFoldStreet).toBe('river')
  })

  it('stores the NLHE river bet-fold plan only when that value line was perceived', () => {
    const opening = (skill: number) => {
      const spot = riverBetFoldContext()
      spot.botState.skill.level = skill
      spot.handAssessment.relativeStrength = 55
      spot.botHabits = [
        {
          definition: {
            id: 'test-raise',
            name: 'Test raise',
            description: 'Forces the same legal action',
          },
          fired: true,
          modifier: (action) => [
            {
              category: 'personality',
              label: 'Test action control',
              value: action.action.type === 'raise' ? 100 : -100,
            },
          ],
        },
      ]
      return spot
    }

    const low = decideAction(opening(50), { random: () => 0.5 })
    expect(low.action.type).toBe('raise')
    expect(low.objectiveHandAssessment.relativeStrength).toBe(55)
    expect(low.perceivedHandAssessment.relativeStrength).toBeLessThan(50)
    expect(low.stateUpdates.betFoldStreet).toBeNull()

    const perfect = decideAction(opening(100), { random: () => 0.5 })
    expect(perfect.action.type).toBe('raise')
    expect(perfect.perceivedHandAssessment.relativeStrength).toBe(55)
    expect(perfect.stateUpdates.betFoldStreet).toBe('river')
  })

  it('executes the remembered fold after an opponent raises the thin river value-bet', () => {
    const response = riverBetFoldContext(true)
    const decision = decideAction(response, { random: () => 0.5 })
    const action = (type: PlayerAction['type']) =>
      decision.allActions.find((candidate) => candidate.action.type === type)!
    const planValue = (type: PlayerAction['type']) =>
      action(type).contributions.find((contribution) =>
        contribution.label.includes('opponent raised thin value'),
      )?.value

    expect(planValue('fold')).toBeGreaterThan(0)
    expect(planValue('call')).toBeLessThan(0)
    expect(planValue('raise')).toBeLessThan(0)
    expect(planValue('all-in')).toBeLessThan(0)
    expect(action('raise').selectionEligible).toBe(false)
    expect(action('all-in').selectionEligible).toBe(false)
    expect(action('fold').utility).toBeGreaterThan(action('call').utility)
    expect(decision.action.type).toBe('fold')
    expect(decision.stateUpdates.betFoldStreet).toBeNull()
  })

  it('does not apply bet-fold discipline to protected value, PLO, low skill, or an unproven sequence', () => {
    const contribution = (decisionContext: DecisionContext) =>
      decideAction(decisionContext, { random: () => 0.5 })
        .allActions.flatMap((candidate) => candidate.contributions)
        .find((item) => item.label.includes('river bet-fold plan'))

    const protectedValue = riverBetFoldContext(true)
    protectedValue.handAssessment.category = 'strong'
    protectedValue.handAssessment.nutPotential = 'near-nuts'
    expect(contribution(protectedValue)).toBeUndefined()

    const plo = riverBetFoldContext(true)
    plo.variantId = 'omaha-high'
    expect(contribution(plo)).toBeUndefined()

    const lowSkill = riverBetFoldContext(true)
    lowSkill.botState.skill.level = 20
    expect(contribution(lowSkill)).toBeUndefined()

    const noRaiseSequence = riverBetFoldContext(true)
    noRaiseSequence.streetAnalysis!.opponentRaisedMyBetCurrentStreet = false
    expect(contribution(noRaiseSequence)).toBeUndefined()
  })

  it('polarizes NLHE 4-bets into value and skilled ace-blocker bluffs', () => {
    const aces = preflopEscalationContext({
      raiseCount: 2,
      holeCards: [
        { rank: 'A', suit: 'spades' },
        { rank: 'A', suit: 'hearts' },
      ],
      category: 'premium',
    })
    expect(escalationValue(aces, 'fold')).toBeLessThan(0)
    expect(escalationValue(aces, 'raise')).toBeGreaterThan(0)

    const blockerBluff = preflopEscalationContext({
      raiseCount: 2,
      holeCards: [
        { rank: 'A', suit: 'spades' },
        { rank: '5', suit: 'spades' },
      ],
      category: 'weak',
      lag: true,
      skill: 90,
    })
    expect(escalationValue(blockerBluff, 'raise')).toBeGreaterThan(0)

    blockerBluff.botState.skill.level = 20
    expect(escalationValue(blockerBluff, 'raise')).toBeLessThan(0)
  })

  it('uses commitment-aware 5-bet and fold-to-5-bet boundaries', () => {
    const aces = preflopEscalationContext({
      raiseCount: 3,
      holeCards: [
        { rank: 'A', suit: 'spades' },
        { rank: 'A', suit: 'hearts' },
      ],
      category: 'premium',
    })
    const aceActions = scoreActions(aces)
    expect(escalationValue(aces, 'fold')).toBeLessThan(0)
    expect(escalationValue(aces, 'all-in')).toBeGreaterThan(0)
    expect(
      aceActions.find((candidate) => candidate.action.type === 'all-in')?.selectionEligible,
    ).not.toBe(false)

    const nonCore = preflopEscalationContext({
      raiseCount: 3,
      holeCards: [
        { rank: 'Q', suit: 'spades' },
        { rank: 'J', suit: 'hearts' },
      ],
      category: 'strong',
    })
    const nonCoreActions = scoreActions(nonCore)
    expect(escalationValue(nonCore, 'fold')).toBeGreaterThan(0)
    expect(escalationValue(nonCore, 'call')).toBeLessThan(0)
    expect(escalationValue(nonCore, 'raise')).toBeLessThan(0)
    expect(
      nonCoreActions.find((candidate) => candidate.action.type === 'raise')?.selectionEligible,
    ).toBe(false)
    expect(
      nonCoreActions.find((candidate) => candidate.action.type === 'all-in')?.selectionEligible,
    ).toBe(false)

    nonCore.preflopRangeAction = 'raise'
    const rangeConflictActions = scoreActions(nonCore)
    const rangeConflictFold = rangeConflictActions.find(
      (candidate) => candidate.action.type === 'fold',
    )!
    const rangeConflictCall = rangeConflictActions.find(
      (candidate) => candidate.action.type === 'call',
    )!
    expect(rangeConflictFold.utility).toBeGreaterThan(rangeConflictCall.utility)
    expect(
      rangeConflictFold.contributions.some(
        (contribution) => contribution.label === 'Fold with strong',
      ),
    ).toBe(false)
    expect(
      rangeConflictFold.contributions.some((contribution) =>
        contribution.label.includes('Archetype preflop range'),
      ),
    ).toBe(false)

    const committedBlocker = preflopEscalationContext({
      raiseCount: 3,
      holeCards: [
        { rank: 'A', suit: 'diamonds' },
        { rank: '5', suit: 'diamonds' },
      ],
      category: 'weak',
      lag: true,
      skill: 90,
      potCommitment: 0.3,
    })
    const blockerActions = scoreActions(committedBlocker)
    expect(escalationValue(committedBlocker, 'raise')).toBeGreaterThan(0)
    expect(
      blockerActions.find((candidate) => candidate.action.type === 'raise')?.selectionEligible,
    ).not.toBe(false)
    expect(
      blockerActions.find((candidate) => candidate.action.type === 'all-in')?.selectionEligible,
    ).not.toBe(false)
  })

  it('removes ace-blocker bluffs after a 5-bet and preserves only the value core', () => {
    const blocker = preflopEscalationContext({
      raiseCount: 4,
      holeCards: [
        { rank: 'A', suit: 'clubs' },
        { rank: '4', suit: 'clubs' },
      ],
      category: 'weak',
      lag: true,
      skill: 100,
    })
    const blockerActions = scoreActions(blocker)
    expect(escalationValue(blocker, 'fold')).toBeGreaterThan(0)
    expect(escalationValue(blocker, 'raise')).toBeLessThan(0)
    expect(
      blockerActions.find((candidate) => candidate.action.type === 'raise')?.selectionEligible,
    ).toBe(false)

    const kings = preflopEscalationContext({
      raiseCount: 4,
      holeCards: [
        { rank: 'K', suit: 'clubs' },
        { rank: 'K', suit: 'diamonds' },
      ],
      category: 'premium',
    })
    expect(escalationValue(kings, 'fold')).toBeLessThan(0)
    expect(escalationValue(kings, 'call')).toBeGreaterThan(0)
  })

  it('keeps deep uncommitted escalation shoves ineligible even with pocket aces', () => {
    const deepAces = preflopEscalationContext({
      raiseCount: 3,
      holeCards: [
        { rank: 'A', suit: 'spades' },
        { rank: 'A', suit: 'hearts' },
      ],
      category: 'premium',
      effectiveStackBb: 150,
      potCommitment: 0.1,
    })
    const shove = scoreActions(deepAces).find((candidate) => candidate.action.type === 'all-in')!

    expect(shove.selectionEligible).toBe(false)
    expect(shove.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('Deep stack not committed') }),
      ]),
    )
  })

  it('keeps PLO escalation linear rather than inventing NLHE ace-blocker bluffs', () => {
    const ploCards: Card[] = [
      { rank: 'A', suit: 'spades' },
      { rank: '5', suit: 'spades' },
      { rank: 'K', suit: 'hearts' },
      { rank: 'Q', suit: 'clubs' },
    ]
    const premium = preflopEscalationContext({
      raiseCount: 3,
      holeCards: ploCards,
      category: 'premium',
      variantId: 'omaha-high',
    })
    expect(escalationValue(premium, 'raise')).toBeGreaterThan(0)

    const nonPremium = preflopEscalationContext({
      raiseCount: 3,
      holeCards: ploCards,
      category: 'strong',
      variantId: 'omaha-high',
      lag: true,
      skill: 100,
    })
    expect(escalationValue(nonPremium, 'fold')).toBeGreaterThan(0)
    expect(escalationValue(nonPremium, 'raise')).toBeLessThan(0)
    expect(
      scoreActions(nonPremium).find((candidate) => candidate.action.type === 'raise')
        ?.selectionEligible,
    ).toBe(false)
  })

  it('prices a first-hand deep PLO escalation without making a medium hand an automatic call', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 1080,
      raise: null,
      allInAmount: 2000,
    }
    const realisticPrice: BettingContext = {
      playerId: 'bot',
      totalPot: 2160,
      eligiblePot: 2160,
      toCall: 1080,
      callAmount: 1080,
      potOdds: 1 / 3,
      toCallPotRatio: 0.5,
      potRaiseTo: 2000,
      minRaiseTo: 2700,
      maxRaiseTo: 2000,
      playerStack: 1460,
      playerStartingStack: 2000,
      voluntaryHandContribution: 530,
      effectiveStack: 380,
      spr: 380 / 2160,
      legalActions,
    }
    const makeSpot = (
      holeCards: Card[],
      category: DecisionContext['handAssessment']['category'],
    ) => {
      const decisionContext = preflopEscalationContext({
        raiseCount: 4,
        holeCards,
        category,
        variantId: 'omaha-high',
        skill: 77,
      })
      decisionContext.gameView.currentBet = 1620
      decisionContext.gameView.myCards = holeCards
      decisionContext.legalActions = legalActions
      decisionContext.metrics = deriveDecisionMetrics(realisticPrice, 20)
      decisionContext.categoryScores = getPloScores('tag', 'preflop', 2)
      decisionContext.handAssessment.ploPreflopProfile = analyzePloPreflopFeatures(holeCards)
      decisionContext.botState.memory.hand.raisedPreflop = true
      decisionContext.preflopRangeAction = category === 'premium' ? 'raise' : 'call'
      return decisionContext
    }
    const medium = makeSpot(
      [
        { rank: 'A', suit: 'hearts' },
        { rank: 'J', suit: 'diamonds' },
        { rank: '9', suit: 'spades' },
        { rank: '2', suit: 'spades' },
      ],
      'medium',
    )
    const premium = makeSpot(
      [
        { rank: 'A', suit: 'hearts' },
        { rank: 'A', suit: 'clubs' },
        { rank: 'K', suit: 'hearts' },
        { rank: 'Q', suit: 'clubs' },
      ],
      'premium',
    )
    const utility = (ctx: DecisionContext, type: PlayerAction['type']) =>
      scoreActions(ctx).find((candidate) => candidate.action.type === type)!.utility

    expect(medium.metrics.potCommitment).toBeCloseTo(530 / 2000)
    expect(medium.metrics.forcedAllInRatio).toBeCloseTo(1080 / 1460)
    expect(utility(medium, 'fold')).toBeGreaterThan(utility(medium, 'call'))
    expect(utility(premium, 'call')).toBeGreaterThan(utility(premium, 'fold'))
    expect(
      scoreActions(medium).every((candidate) =>
        candidate.contributions.every(
          (contribution) => contribution.label !== 'Deep preflop call pressure',
        ),
      ),
    ).toBe(true)
  })

  it('does not add escalation factors before a player faces a 3-bet', () => {
    const facingOpen = preflopEscalationContext({
      raiseCount: 1,
      holeCards: [
        { rank: 'A', suit: 'spades' },
        { rank: '5', suit: 'spades' },
      ],
      category: 'weak',
      lag: true,
      skill: 100,
    })
    expect(escalationValue(facingOpen, 'raise')).toBeUndefined()
  })
})
