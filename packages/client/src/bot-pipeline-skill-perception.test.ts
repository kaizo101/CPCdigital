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

describe('bot utility candidates — skill-perception', () => {
  it('gates PLO4 coordination and nut-suit interpretation continuously at exact skill boundaries', () => {
    const actual = context({
      fold: true,
      check: false,
      callAmount: 20,
      raise: null,
      allInAmount: null,
    })
    actual.variantId = 'omaha-high'
    actual.gameView.phase = 'preflop'
    actual.handAssessment.ploPreflopProfile = analyzePloPreflopFeatures([
      { rank: 'A', suit: 'spades' },
      { rank: 'K', suit: 'spades' },
      { rank: 'Q', suit: 'hearts' },
      { rank: 'J', suit: 'hearts' },
    ])
    const objective = structuredClone(actual.handAssessment.ploPreflopProfile)
    const perceived = (skill: number) => {
      actual.botState.skill.level = skill
      return applySkillPerception(actual, { random: () => 0.5 }).context.handAssessment
        .ploPreflopProfile!
    }

    expect(perceived(39).coordinatedRundown).toBe(0)
    expect(perceived(40).coordinatedRundown).toBe(0)
    expect(perceived(41).coordinatedRundown).toBeCloseTo(1 / 60)
    expect(perceived(49).nutSuitCount).toBe(0)
    expect(perceived(50).nutSuitCount).toBe(0)
    expect(perceived(51).nutSuitCount).toBeCloseTo(1 / 50)
    expect(perceived(100)).toEqual(objective)
    expect(actual.handAssessment.ploPreflopProfile).toEqual(objective)
  })

  it('adds only perceived, deep and late PLO4 preflop score evidence', () => {
    const legal: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const actual = context(legal)
    actual.variantId = 'omaha-high'
    actual.gameView.phase = 'preflop'
    actual.position = 'late'
    actual.metrics.effectiveStackBb = 100
    actual.handAssessment.category = 'good'
    actual.handAssessment.strength = 47
    actual.handAssessment.relativeStrength = 47
    withSizingRead(actual, 0.5)
    const callerLine = actual.streetAnalysis!.opponentLines.get('villain')!
    actual.streetAnalysis!.preflopRaiseCount = 0
    actual.streetAnalysis!.opponentLines = new Map()
    actual.handAssessment.ploPreflopProfile = analyzePloPreflopFeatures([
      { rank: 'K', suit: 'spades' },
      { rank: 'Q', suit: 'hearts' },
      { rank: 'J', suit: 'diamonds' },
      { rank: 'T', suit: 'clubs' },
    ])
    const bonus = (skill: number, action: 'call' | 'raise') => {
      actual.botState.skill.level = skill
      const perceived = applySkillPerception(actual, { random: () => 0.5 }).context
      return scoreActions(perceived)
        .find((candidate) => candidate.action.type === action)!
        .contributions.filter((item) => item.label.includes('PLO4 coordinated'))
        .reduce((sum, item) => sum + item.value, 0)
    }

    expect(bonus(40, 'raise')).toBe(0)
    expect(bonus(100, 'raise')).toBe(3)
    expect(bonus(100, 'call')).toBe(0)
    const raiseUtility = () =>
      scoreActions(applySkillPerception(actual, { random: () => 0.5 }).context).find(
        (candidate) => candidate.action.type === 'raise',
      )!.utility
    const coordinatedUtility = raiseUtility()
    actual.handAssessment.ploPreflopProfile = analyzePloPreflopFeatures([
      { rank: 'A', suit: 'spades' },
      { rank: 'A', suit: 'hearts' },
      { rank: '7', suit: 'diamonds' },
      { rank: '2', suit: 'clubs' },
    ])
    expect(coordinatedUtility - raiseUtility()).toBe(3)
    actual.handAssessment.ploPreflopProfile = analyzePloPreflopFeatures([
      { rank: 'A', suit: 'spades' },
      { rank: 'A', suit: 'hearts' },
      { rank: '7', suit: 'spades' },
      { rank: '2', suit: 'clubs' },
    ])
    expect(raiseUtility()).toBeCloseTo(coordinatedUtility - 2)
    const nutSuitBonus = (skill: number) => {
      actual.botState.skill.level = skill
      const perceived = applySkillPerception(actual, { random: () => 0.5 }).context
      return (
        scoreActions(perceived)
          .find((candidate) => candidate.action.type === 'raise')!
          .contributions.find((item) => item.label.includes('PLO4 ace-high usable suit'))?.value ??
        0
      )
    }
    expect(nutSuitBonus(49)).toBe(0)
    expect(nutSuitBonus(50)).toBe(0)
    expect(nutSuitBonus(51)).toBeCloseTo(1 / 50)
    expect(nutSuitBonus(100)).toBe(1)
    actual.botState.skill.level = 50
    expect(bonus(50, 'raise')).toBe(0)
    actual.botState.skill.level = 100
    actual.handAssessment.ploPreflopProfile = analyzePloPreflopFeatures([
      { rank: 'K', suit: 'spades' },
      { rank: 'Q', suit: 'hearts' },
      { rank: 'J', suit: 'diamonds' },
      { rank: 'T', suit: 'clubs' },
    ])
    actual.streetAnalysis!.preflopRaiseCount = 1
    expect(bonus(100, 'call')).toBe(4)
    expect(bonus(100, 'raise')).toBe(0)
    actual.streetAnalysis!.opponentLines.set('villain', { ...callerLine, preflopRole: 'caller' })
    expect(bonus(100, 'call')).toBe(0)
    actual.streetAnalysis!.opponentLines.clear()
    actual.metrics.effectiveStackBb = 40
    expect(bonus(100, 'call')).toBe(0)
    actual.metrics.effectiveStackBb = 39
    expect(bonus(100, 'call')).toBe(0)
    actual.metrics.effectiveStackBb = 41
    expect(bonus(100, 'call')).toBeCloseTo(4 / 60)
    actual.metrics.effectiveStackBb = 100
    actual.position = 'early'
    expect(bonus(100, 'call')).toBe(0)
    actual.position = 'late'
    actual.variantId = 'texas-holdem'
    expect(bonus(100, 'call')).toBe(0)
  })

  it('models concrete low-skill errors without mutating engine-derived context', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const actual = context(legalActions)
    actual.botState.skill.level = 0
    actual.handAssessment = {
      ...actual.handAssessment,
      relativeStrength: 70,
      drawQuality: 60,
      cleanOuts: 9,
      drawTypes: ['flush-draw'],
    }
    const originalHand = {
      ...actual.handAssessment,
      drawTypes: [...actual.handAssessment.drawTypes],
    }
    const originalMetrics = { ...actual.metrics }

    const perception = applySkillPerception(actual, { random: () => 0.2 })

    expect(perception.errors.map((error) => error.field)).toEqual(
      expect.arrayContaining([
        'relative-strength',
        'draws',
        'clean-outs',
        'pot-odds',
        'bet-size',
        'spr',
      ]),
    )
    expect(perception.context.handAssessment).not.toEqual(originalHand)
    expect(perception.context.metrics).not.toEqual(originalMetrics)
    expect(actual.handAssessment).toEqual(originalHand)
    expect(actual.metrics).toEqual(originalMetrics)
    expect(perception.context.legalActions).toBe(actual.legalActions)
    expect(perception.context.gameView).toBe(actual.gameView)
  })

  it('keeps a missed NLHE flush draw out of personality scoring', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: null,
      allInAmount: null,
    }
    const actual = context(legalActions)
    actual.botState.skill.level = 0
    actual.botState.personality.riskTolerance = 80
    actual.gameView.board = [
      { rank: 'Q', suit: 'spades' },
      { rank: '7', suit: 'spades' },
      { rank: '2', suit: 'diamonds' },
    ]
    actual.handAssessment = {
      ...actual.handAssessment,
      category: 'air',
      made: false,
      drawTypes: ['flush-draw'],
      drawQuality: 45,
    }

    const rng = { random: () => 0.2 }
    const perceived = applySkillPerception(actual, rng)
    expect(perceived.context.handAssessment.drawTypes).toEqual([])
    const expected = applyPersonalityModifiers(scoreActions(perceived.context), perceived.context)
      .find((candidate) => candidate.action.type === 'call')!
      .contributions.find((item) => item.label === 'Risk tolerance affects calling')!.value
    const result = decideAction(actual, { random: () => 0.2 })
    const observed = result.allActions
      .find((candidate) => candidate.action.type === 'call')!
      .contributions.find((item) => item.label === 'Risk tolerance affects calling')!.value

    expect(result.perceptionErrors.some((error) => error.field === 'draws')).toBe(true)
    expect(result.objectiveHandAssessment.drawTypes).toEqual(['flush-draw'])
    expect(result.perceivedHandAssessment.drawTypes).toEqual([])
    expect(expected).toBeCloseTo(1.875)
    expect(observed).toBeCloseTo(1.875)
    expect(observed).toBe(expected)
  })

  it('keeps a missed PLO wrap out of personality scoring', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: null,
      allInAmount: null,
    }
    const actual = context(legalActions)
    actual.variantId = 'omaha-high'
    actual.gameView.myCards = [
      { rank: 'J', suit: 'spades' },
      { rank: 'T', suit: 'hearts' },
      { rank: '8', suit: 'diamonds' },
      { rank: '7', suit: 'clubs' },
    ]
    actual.gameView.board = [
      { rank: '9', suit: 'spades' },
      { rank: '6', suit: 'hearts' },
      { rank: '2', suit: 'diamonds' },
    ]
    actual.botState.skill.level = 20
    actual.botState.personality.riskTolerance = 80
    actual.handAssessment = {
      ...actual.handAssessment,
      category: 'air',
      made: false,
      drawTypes: ['wrap-13+', 'bottom-wrap'],
      drawQuality: 55,
      cleanOuts: 13,
      nutPotential: 'weak',
    }

    const rng = { random: () => 0.2 }
    const perceived = applySkillPerception(actual, rng)
    expect(perceived.context.handAssessment.drawTypes).toEqual([])
    const expected = applyPersonalityModifiers(scoreActions(perceived.context), perceived.context)
      .find((candidate) => candidate.action.type === 'call')!
      .contributions.find((item) => item.label === 'Risk tolerance affects calling')!.value
    const result = decideAction(actual, { random: () => 0.2 })
    const observed = result.allActions
      .find((candidate) => candidate.action.type === 'call')!
      .contributions.find((item) => item.label === 'Risk tolerance affects calling')!.value

    expect(result.perceptionErrors.map((error) => error.field)).toEqual(
      expect.arrayContaining(['wrap-quality', 'draws']),
    )
    expect(result.objectiveHandAssessment.drawTypes).toEqual(['wrap-13+', 'bottom-wrap'])
    expect(result.perceivedHandAssessment.drawTypes).toEqual([])
    expect(expected).toBeCloseTo(0.721153846)
    expect(observed).toBeCloseTo(0.721153846)
    expect(observed).toBe(expected)
  })

  it('makes perception errors smaller as skill rises', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: null,
      allInAmount: null,
    }
    const lowSkill = context(legalActions)
    const highSkill = context(legalActions)
    lowSkill.botState.skill.level = 20
    highSkill.botState.skill.level = 80

    const low = applySkillPerception(lowSkill, { random: () => 0.2 }).context.handAssessment
      .relativeStrength
    const high = applySkillPerception(highSkill, { random: () => 0.2 }).context.handAssessment
      .relativeStrength
    const actual = lowSkill.handAssessment.relativeStrength

    expect(Math.abs(high - actual)).toBeLessThan(Math.abs(low - actual))
  })

  it('reveals position, board fit, and card removal continuously at their exact skill boundaries', () => {
    const spot = (skill: number) => {
      const result = context({
        fold: false,
        check: true,
        callAmount: null,
        raise: null,
        allInAmount: null,
      })
      result.botState.skill.level = skill
      result.gameView.board = [
        { rank: 'K', suit: 'diamonds' },
        { rank: '6', suit: 'clubs' },
        { rank: '6', suit: 'diamonds' },
      ]
      result.gameView.myCards = [
        { rank: '6', suit: 'hearts' },
        { rank: 'A', suit: 'clubs' },
      ]
      result.opponentRanges = [
        estimateRangeFromLine(
          {
            playerId: 'villain',
            preflop: 'raised',
            preflopRole: 'open-raiser',
            position: { positionsFromDealer: 3, category: 'early' },
            flop: null,
            turn: null,
            river: null,
            aggressivePotFractions: { preflop: null, flop: null, turn: null, river: null },
          },
          {
            variantId: 'texas-holdem',
            board: result.gameView.board,
            ownCards: result.gameView.myCards,
            activeOpponents: 1,
          },
        ),
      ]
      return applySkillPerception(result, { random: () => 0.5 }).context.opponentRanges![0]
    }

    const positionAt = spot(40)
    const positionAbove = spot(41)
    expect(positionAt.positionAdjustment).toBe(0)
    expect(positionAbove.positionAdjustment).toBeGreaterThan(0)

    const boardAt = spot(50)
    const boardAbove = spot(51)
    expect(boardAt.boardFitAdjustment).toBe(0)
    expect(Math.abs(boardAbove.boardFitAdjustment)).toBeGreaterThan(0)

    const removalAt = spot(65)
    const removalAbove = spot(66)
    expect(removalAt.tripsRepresentation).toBe(removalAt.baseTripsRepresentation)
    expect(removalAbove.tripsRepresentation).toBeLessThan(removalAbove.baseTripsRepresentation!)
  })

  it('adds no paired-board strategic weight at the exact gate and then increases continuously', () => {
    const cards: [Card, Card] = [
      { rank: 'A', suit: 'clubs' },
      { rank: 'A', suit: 'diamonds' },
    ]
    const board: Card[] = [
      { rank: 'K', suit: 'diamonds' },
      { rank: '6', suit: 'clubs' },
      { rank: '6', suit: 'diamonds' },
      { rank: '7', suit: 'clubs' },
      { rank: 'J', suit: 'hearts' },
    ]
    const spot = (skill: number) => {
      const result = context({
        fold: false,
        check: true,
        callAmount: null,
        raise: null,
        allInAmount: null,
      })
      result.botState.skill.level = skill
      result.gameView.board = board
      result.gameView.myCards = cards
      result.handAssessment = assessHand(cards, board)
      return applySkillPerception(result, { random: () => 0.25 }).context.handAssessment
    }

    const atGate = spot(30)
    const justAbove = spot(31)
    const perfect = spot(100)
    expect(atGate.relativeStrength).toBe(50)
    expect(atGate.showdownValue).toBe(50)
    expect(atGate.strength).toBe(50)
    expect(justAbove.relativeStrength).toBeGreaterThan(atGate.relativeStrength)
    expect(justAbove.relativeStrength).toBeLessThan(perfect.relativeStrength)
    expect(perfect).toEqual(assessHand(cards, board))
  })

  it('gates advanced PLO analysis while preserving the raw out-count signal', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: null,
    }
    const actual = context(legalActions)
    actual.variantId = 'omaha-high'
    actual.gameView.phase = 'turn'
    actual.botState.skill.level = 20
    actual.handAssessment = {
      ...actual.handAssessment,
      category: 'medium',
      rank: 1,
      made: false,
      nutPotential: 'near-nuts',
      blockerValue: 30,
      drawTypes: ['wrap-13+', 'bottom-wrap'],
      cleanOuts: 0,
      equityCollapse: 0.8,
      boardGotWorse: true,
    }
    const original = structuredClone(actual.handAssessment)

    const low = applySkillPerception(actual, { random: () => 0.5 })
    expect(low.context.handAssessment).toEqual(
      expect.objectContaining({
        nutPotential: 'medium',
        blockerValue: 0,
        equityCollapse: 0,
        boardGotWorse: false,
      }),
    )
    expect(low.context.handAssessment.drawTypes).toContain('wrap-13+')
    expect(low.context.handAssessment.drawTypes).not.toContain('bottom-wrap')
    expect(low.context.handAssessment.cleanOuts).toBeGreaterThan(0)
    expect(low.errors.map((error) => error.field)).toEqual(
      expect.arrayContaining(['board-dynamics', 'nut-potential', 'blocker-value', 'wrap-quality']),
    )
    expect(actual.handAssessment).toEqual(original)

    actual.botState.skill.level = 90
    const high = applySkillPerception(actual, { random: () => 0.5 }).context.handAssessment
    expect(high.drawTypes).toContain('bottom-wrap')
    expect(high.nutPotential).toBe('near-nuts')
    expect(high.blockerValue).toBeGreaterThan(0)
    expect(high.equityCollapse).toBe(0.8)
  })

  it('keeps gated PLO scoring absent below its configured analysis depth', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.phase = 'river'
    decisionContext.botState.skill.level = 20
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      nutPotential: 'weak',
      blockerValue: 0,
      equityCollapse: 0.8,
      boardGotWorse: true,
    }

    const labels = scoreActions(decisionContext).flatMap((candidate) =>
      candidate.contributions.map((contribution) => contribution.label),
    )
    expect(labels.some((label) => label.includes('PLO equity collapse'))).toBe(false)
    expect(labels.some((label) => label.includes('PLO river discipline'))).toBe(false)
  })

  it('produces a measurable low-vs-high skill difference in the same bottom-wrap spot', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: null,
    }
    const bottomWrapSpot = (skill: number) => {
      const result = context(legalActions, { spr: 1 })
      result.variantId = 'omaha-high'
      result.gameView.phase = 'flop'
      result.botState.skill.level = skill
      result.handAssessment = {
        ...result.handAssessment,
        category: 'medium',
        rank: 1,
        made: false,
        nutPotential: 'weak',
        drawQuality: 4,
        cleanOuts: 0,
        drawTypes: ['wrap-13+', 'bottom-wrap'],
      }
      return result
    }
    const result = (skill: number) => decideAction(bottomWrapSpot(skill), { random: () => 0.5 })
    const preference = (decision: ReturnType<typeof result>) => {
      const fold = decision.allActions.find((candidate) => candidate.action.type === 'fold')!
      const call = decision.allActions.find((candidate) => candidate.action.type === 'call')!
      return call.utility - fold.utility
    }

    const low = result(20)
    const high = result(90)
    expect(preference(low)).toBeGreaterThan(preference(high))
    expect(low.perceptionErrors.some((error) => error.field === 'wrap-quality')).toBe(true)
    expect(
      high.allActions.some((candidate) =>
        candidate.contributions.some((contribution) =>
          contribution.label.includes('PLO bottom wrap'),
        ),
      ),
    ).toBe(true)
  })
})
