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

describe('bot utility candidates — postflop-lines', () => {
  it('uses PLO blockers selectively for bluff-catching, bluffs, and value pressure', () => {
    const facingBet: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const defender = context(facingBet)
    defender.variantId = 'omaha-high'
    defender.gameView.phase = 'turn'
    defender.botState.skill.level = 90
    defender.handAssessment = {
      ...defender.handAssessment,
      category: 'medium',
      made: true,
      blockerValue: 30,
    }
    const defense = scoreActions(defender)
    const defenseValue = (type: PlayerAction['type']) =>
      defense
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('PLO blocker'))!.value

    expect(defenseValue('fold')).toBeLessThan(0)
    expect(defenseValue('call')).toBeGreaterThan(0)

    const openAction: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 40, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const aggressor = context(openAction)
    aggressor.variantId = 'omaha-high'
    aggressor.gameView.phase = 'river'
    aggressor.botState.skill.level = 90
    aggressor.handAssessment = {
      ...aggressor.handAssessment,
      category: 'air',
      made: false,
      blockerValue: 30,
    }
    const bluff = scoreActions(aggressor)
    const blockerValue = (actions: ReturnType<typeof scoreActions>, type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('PLO blocker'))!.value

    expect(blockerValue(bluff, 'check')).toBeLessThan(0)
    expect(blockerValue(bluff, 'raise')).toBeGreaterThan(0)
    expect(blockerValue(bluff, 'all-in')).toBeGreaterThan(0)
    expect(
      bluff
        .flatMap((candidate) => candidate.contributions)
        .some((contribution) => contribution.label === 'Relevant blocker'),
    ).toBe(false)

    aggressor.handAssessment = {
      ...aggressor.handAssessment,
      category: 'good',
      made: true,
    }
    const value = scoreActions(aggressor)
    expect(blockerValue(value, 'check')).toBeLessThan(0)
    expect(blockerValue(value, 'raise')).toBeGreaterThan(0)
    expect(blockerValue(value, 'all-in')).toBeGreaterThan(0)
  })

  it('scales PLO blocker actions by blocker quality and gates them by skill and variant', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 40, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const blockerSpot = (
      blockerValue: number,
      skill: number,
      variantId: 'omaha-high' | 'texas-holdem',
    ) => {
      const result = context(legalActions)
      result.variantId = variantId
      result.gameView.phase = 'river'
      result.botState.skill.level = skill
      result.handAssessment = {
        ...result.handAssessment,
        category: 'air',
        made: false,
        blockerValue,
      }
      return result
    }
    const contribution = (decisionContext: DecisionContext) =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'raise')!
        .contributions.find((item) => item.label.includes('PLO blocker'))

    const partial = contribution(blockerSpot(12, 90, 'omaha-high'))!
    const nut = contribution(blockerSpot(30, 90, 'omaha-high'))!
    expect(partial.value).toBeGreaterThan(0)
    expect(partial.value).toBeLessThan(nut.value)
    expect(contribution(blockerSpot(30, 20, 'omaha-high'))).toBeUndefined()
    expect(contribution(blockerSpot(30, 90, 'texas-holdem'))).toBeUndefined()
  })

  it('respects an opponent check-raise without overfolding protected value', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const decisionContext = context(legalActions)
    decisionContext.gameView.phase = 'flop'
    decisionContext.botState.skill.level = 90
    decisionContext.streetAnalysis = postflopAnalysis({ opponentCheckRaised: true })
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      made: true,
      nutPotential: 'medium',
    }
    const respect = scoreActions(decisionContext)
    const respectValue = (type: PlayerAction['type']) =>
      respect
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('Opponent check-raised'))!
        .value

    expect(respectValue('fold')).toBeGreaterThan(0)
    expect(respectValue('call')).toBeLessThan(0)
    expect(respectValue('raise')).toBeLessThan(0)
    expect(respectValue('all-in')).toBeLessThan(0)

    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'strong',
      nutPotential: 'strong',
    }
    const protectedActions = scoreActions(decisionContext)
    const protectedValue = (type: PlayerAction['type']) =>
      protectedActions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('protected continuation'))
        ?.value

    expect(protectedValue('fold')).toBeLessThan(0)
    expect(protectedValue('call')).toBeGreaterThan(0)
    expect(protectedValue('raise')).toBeUndefined()
  })

  it('scales check-raise respect by variant and hides it below the skill gate', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 50,
      raise: null,
      allInAmount: null,
    }
    const spot = (variantId: 'texas-holdem' | 'omaha-high', skill: number) => {
      const result = context(legalActions)
      result.variantId = variantId
      result.gameView.phase = 'turn'
      result.botState.skill.level = skill
      result.streetAnalysis = postflopAnalysis({
        opponentCheckRaised: true,
        street: 'turn',
        streetAggressor: { preflop: 'villain', flop: null, turn: 'villain', river: null },
      })
      result.handAssessment = {
        ...result.handAssessment,
        category: 'medium',
        nutPotential: 'weak',
      }
      return result
    }
    const foldRespect = (decisionContext: DecisionContext) =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'fold')!
        .contributions.find((contribution) => contribution.label.includes('Opponent check-raised'))
        ?.value

    expect(foldRespect(spot('omaha-high', 90))).toBeGreaterThan(
      foldRespect(spot('texas-holdem', 90))!,
    )
    expect(foldRespect(spot('omaha-high', 20))).toBeUndefined()
  })

  it('plans and executes heads-up OOP check-raises for value and nut draws', () => {
    const openActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 40, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const planSpot = (variantId: 'texas-holdem' | 'omaha-high', value: boolean) => {
      const result = context(openActions)
      result.variantId = variantId
      result.gameView.phase = 'flop'
      result.botState.skill.level = 90
      result.streetAnalysis = postflopAnalysis({
        streetAggressor: { preflop: 'villain', flop: null, turn: null, river: null },
        actionCountThisStreet: 0,
      })
      result.handAssessment = {
        ...result.handAssessment,
        category: value ? 'strong' : 'weak',
        made: value,
        nutPotential: value ? 'near-nuts' : 'strong',
        drawTypes: value ? [] : ['nut-flush-draw'],
        cleanOuts: value ? 0 : 9,
      }
      return result
    }
    const planContribution = (decisionContext: DecisionContext, type: PlayerAction['type']) =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('Check-raise plan'))
        ?.value

    for (const variantId of ['texas-holdem', 'omaha-high'] as const) {
      for (const value of [true, false]) {
        const planned = planSpot(variantId, value)
        expect(planContribution(planned, 'check')).toBeGreaterThan(0)

        planned.legalActions = {
          fold: true,
          check: false,
          callAmount: 25,
          raise: { minAmount: 75, maxAmount: 1000 },
          allInAmount: 1000,
        }
        planned.metrics = deriveDecisionMetrics(
          {
            playerId: 'bot',
            totalPot: 100,
            eligiblePot: 100,
            toCall: 25,
            callAmount: 25,
            potOdds: 0.2,
            toCallPotRatio: 0.25,
            potRaiseTo: 300,
            minRaiseTo: 75,
            maxRaiseTo: 1000,
            playerStack: 1000,
            effectiveStack: 1000,
            spr: 10,
            legalActions: planned.legalActions,
          },
          20,
        )
        planned.gameView.currentBet = 25
        planned.streetAnalysis = postflopAnalysis({ iCheckedCurrentStreet: true })

        expect(planContribution(planned, 'call')).toBeLessThan(0)
        expect(planContribution(planned, 'raise')).toBeGreaterThan(0)
        expect(planContribution(planned, 'all-in')).toBeGreaterThan(0)

        planned.streetAnalysis.iCheckRaisedCurrentStreet = true
        expect(planContribution(planned, 'raise')).toBeUndefined()
      }
    }
  })

  it('defends controlled NLHE ranges against a detected turn float', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const decisionContext = context(legalActions)
    decisionContext.gameView.phase = 'turn'
    decisionContext.botState.skill.level = 90
    decisionContext.streetAnalysis = postflopAnalysis({
      street: 'turn',
      streetAggressor: { preflop: 'bot', flop: 'bot', turn: 'villain', river: null },
      iAmPreflopAggressor: true,
      iCheckedCurrentStreet: true,
      turnFloatPlayerIds: ['villain'],
    })
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      made: true,
      boardGotWorse: false,
    }
    const actions = scoreActions(decisionContext)
    const floatValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('Turn float detected'))
        ?.value

    expect(floatValue('fold')).toBeLessThan(0)
    expect(floatValue('call')).toBeGreaterThan(0)
    expect(floatValue('raise')).toBeGreaterThan(0)
    expect(floatValue('all-in')).toBeUndefined()
  })

  it('dampens float defense on worse boards and at worse prices', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: null,
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.gameView.phase = 'turn'
    decisionContext.botState.skill.level = 90
    decisionContext.streetAnalysis = postflopAnalysis({
      street: 'turn',
      streetAggressor: { preflop: 'bot', flop: 'bot', turn: 'villain', river: null },
      turnFloatPlayerIds: ['villain'],
    })
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      made: true,
      boardGotWorse: false,
    }
    const callDefense = () =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.find((contribution) => contribution.label.includes('Turn float detected'))!
        .value

    const stableSmallBet = callDefense()
    decisionContext.handAssessment.boardGotWorse = true
    const worseBoard = callDefense()
    decisionContext.handAssessment.boardGotWorse = false
    decisionContext.metrics.toCallPotRatio = 1
    const largeBet = callDefense()

    expect(worseBoard).toBeGreaterThan(0)
    expect(worseBoard).toBeLessThan(stableSmallBet)
    expect(largeBet).toBeGreaterThan(0)
    expect(largeBet).toBeLessThan(stableSmallBet)
  })

  it('isolates float defense by pattern, skill, variant, and real blocker rebluffs', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: null,
    }
    const floatSpot = () => {
      const result = context(legalActions)
      result.gameView.phase = 'turn'
      result.botState.skill.level = 90
      result.streetAnalysis = postflopAnalysis({
        street: 'turn',
        streetAggressor: { preflop: 'bot', flop: 'bot', turn: 'villain', river: null },
        turnFloatPlayerIds: ['villain'],
      })
      result.handAssessment = {
        ...result.handAssessment,
        category: 'medium',
        made: true,
      }
      return result
    }
    const contribution = (decisionContext: DecisionContext) =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'raise')!
        .contributions.find((item) => item.label.includes('Turn float detected'))

    const noPattern = floatSpot()
    noPattern.streetAnalysis!.turnFloatPlayerIds = []
    expect(contribution(noPattern)).toBeUndefined()

    const lowSkill = floatSpot()
    lowSkill.botState.skill.level = 20
    expect(contribution(lowSkill)).toBeUndefined()

    const plo = floatSpot()
    plo.variantId = 'omaha-high'
    expect(contribution(plo)).toBeUndefined()

    const blockerBluff = floatSpot()
    blockerBluff.botState.personality.aggression = 80
    blockerBluff.handAssessment = {
      ...blockerBluff.handAssessment,
      category: 'air',
      made: false,
      drawTypes: [],
      blockerValue: 30,
    }
    expect(contribution(blockerBluff)).toEqual(
      expect.objectContaining({
        label: expect.stringContaining('blocker rebluff'),
        value: expect.any(Number),
      }),
    )
    expect(contribution(blockerBluff)!.value).toBeGreaterThan(0)
  })

  it('gives a perfect-skill bot exact perception without consuming fair data', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: null,
      allInAmount: null,
    }
    const actual = context(legalActions)
    actual.botState.skill.level = 100
    const perception = applySkillPerception(actual, { random: () => 0.2 })

    expect(perception.errors).toEqual([])
    expect(perception.context).toBe(actual)
  })

  it('does not invent preflop board vulnerability or absent blockers while preserving later random rolls', () => {
    const sample = (phase: 'preflop' | 'flop', variantId: 'texas-holdem' | 'omaha-high') => {
      const actual = context({
        fold: true,
        check: false,
        callAmount: 20,
        raise: { minAmount: 60, maxAmount: 1000 },
        allInAmount: null,
      })
      actual.botState.skill.level = 0
      actual.variantId = variantId
      actual.gameView.phase = phase
      actual.gameView.board =
        phase === 'flop'
          ? [
              { rank: 'K', suit: 'spades' },
              { rank: '8', suit: 'hearts' },
              { rank: '3', suit: 'clubs' },
            ]
          : []
      actual.handAssessment.vulnerability = 0
      actual.handAssessment.blockerValue = 0
      let randomCalls = 0
      const perception = applySkillPerception(actual, {
        random: () => {
          randomCalls++
          return 0.1
        },
      })
      return { perception, randomCalls }
    }

    for (const variant of ['texas-holdem', 'omaha-high'] as const) {
      const preflop = sample('preflop', variant)
      expect(preflop.perception.context.handAssessment.vulnerability).toBe(0)
      expect(preflop.perception.context.handAssessment.blockerValue).toBe(0)
      expect(
        preflop.perception.errors.some(
          (error) => error.field === 'vulnerability' || error.field === 'blocker-value',
        ),
      ).toBe(false)
      expect(preflop.randomCalls).toBe(sample('flop', variant).randomCalls)
    }
    const flop = sample('flop', 'texas-holdem')
    expect(flop.perception.errors.map((error) => error.field)).toEqual(
      expect.arrayContaining(['vulnerability', 'blocker-value']),
    )
  })

  it('never rewards protection against future board draws before the flop', () => {
    const preflop = context({
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    })
    preflop.gameView.phase = 'preflop'
    preflop.handAssessment.vulnerability = 80
    expect(
      scoreActions(preflop)
        .flatMap((action) => action.contributions)
        .some((contribution) => contribution.label === 'Protection against draws'),
    ).toBe(false)
  })
})
