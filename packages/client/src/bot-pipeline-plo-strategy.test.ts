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

describe('bot utility candidates — plo-strategy', () => {
  it('scores exactly every action exposed by the engine', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: 1000,
    }

    expect(scoreActions(context(legalActions)).map((candidate) => candidate.action.type)).toEqual([
      'fold',
      'call',
      'raise',
      'all-in',
    ])
  })

  it('scores the PLO raise-or-call preflop mix as a weighted choice', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.phase = 'preflop'
    decisionContext.preflopRangeAction = 'raise-or-call'

    const actions = scoreActions(decisionContext)
    const strategyValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.category === 'strategy')!.value

    expect(strategyValue('call')).toBe(3)
    expect(strategyValue('raise')).toBe(17)
  })

  it('scores the PLO call-or-fold preflop mix without adding raises', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.phase = 'preflop'
    decisionContext.preflopRangeAction = 'call-or-fold'

    const actions = scoreActions(decisionContext)
    const strategyValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.category === 'strategy')!.value

    expect(strategyValue('fold')).toBe(2)
    expect(strategyValue('call')).toBe(8)
    expect(strategyValue('raise')).toBe(-12)
  })

  it('adds targeted PLO protection for vulnerable made hands before the river', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 40, maxAmount: 300 },
      allInAmount: 1000,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.board = [
      { rank: 'A', suit: 'spades' },
      { rank: 'Q', suit: 'hearts' },
      { rank: 'J', suit: 'diamonds' },
    ]
    decisionContext.boardTexture = 'wet'
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'good',
      rank: 4,
      made: true,
      vulnerability: 75,
    }

    const raise = scoreActions(decisionContext).find(
      (candidate) => candidate.action.type === 'raise',
    )!

    expect(raise.contributions).toContainEqual(
      expect.objectContaining({
        label: 'PLO vulnerable made hand — deny equity',
        value: 8,
      }),
    )
  })

  it('does not invent actions absent from the engine context', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: null,
      allInAmount: null,
    }

    expect(scoreActions(context(legalActions)).map((candidate) => candidate.action.type)).toEqual([
      'check',
    ])
  })

  it('values a strong-hand shove more at low SPR than deep stacked', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const lowSpr = context(legalActions, { effectiveStack: 150, spr: 1.5 })
    const deep = context(legalActions, { effectiveStack: 2400, playerStack: 2400, spr: 10 })
    const utility = (candidateContext: DecisionContext) =>
      scoreActions(candidateContext).find((candidate) => candidate.action.type === 'all-in')!
        .utility

    expect(utility(lowSpr)).toBeGreaterThan(utility(deep))
  })

  it('uses PLO nut-or-fold evidence instead of the generic low-SPR defense rule', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const decisionContext = context(legalActions, { spr: 1 })
    decisionContext.variantId = 'omaha-high'
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      rank: 3,
      made: true,
      vulnerability: 30,
    }

    const actions = scoreActions(decisionContext)
    const fold = actions.find((candidate) => candidate.action.type === 'fold')!
    const call = actions.find((candidate) => candidate.action.type === 'call')!
    const disciplineWeight =
      1 -
      (decisionContext.botState.personality.riskTolerance / 100) *
        params.scoring.ploSprZones.commitmentRiskReduction

    expect(fold.contributions).toContainEqual(
      expect.objectContaining({
        label: expect.stringContaining('PLO commitment zone'),
        value: Math.round(6 * disciplineWeight),
      }),
    )
    expect(call.contributions).toContainEqual(
      expect.objectContaining({
        label: expect.stringContaining('PLO commitment zone'),
        value: Math.round(-8 * disciplineWeight),
      }),
    )
    expect(
      fold.contributions.some((contribution) =>
        contribution.label.includes('pot committed, defend'),
      ),
    ).toBe(false)
  })

  it('adds protection-zone pressure only to PLO vulnerable made hands', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const plo = context(legalActions, { spr: 5.5 })
    plo.variantId = 'omaha-high'
    plo.handAssessment = {
      ...plo.handAssessment,
      category: 'good',
      rank: 4,
      made: true,
      vulnerability: 75,
    }
    const nlhe = structuredClone(plo)
    nlhe.variantId = 'texas-holdem'

    const ploRaise = scoreActions(plo).find((candidate) => candidate.action.type === 'raise')!
    const nlheRaise = scoreActions(nlhe).find((candidate) => candidate.action.type === 'raise')!
    expect(ploRaise.contributions).toContainEqual(
      expect.objectContaining({
        label: expect.stringContaining('PLO protection zone'),
        value: 12,
      }),
    )
    expect(
      nlheRaise.contributions.some((contribution) =>
        contribution.label.includes('PLO protection zone'),
      ),
    ).toBe(false)
  })

  it('turns PLO equity collapse into graded pot-control and continuation penalties', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const plo = context(legalActions, { spr: 8 })
    plo.variantId = 'omaha-high'
    plo.gameView.phase = 'turn'
    plo.handAssessment = {
      ...plo.handAssessment,
      category: 'good',
      rank: 5,
      made: true,
      equityCollapse: 0.8,
      boardGotWorse: true,
    }

    const actions = scoreActions(plo)
    const collapseValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('PLO equity collapse'))
        ?.value
    const archetypeScale = Math.max(
      params.scoring.equityCollapseMods.minimumArchetypeScale,
      1 - plo.botState.personality.riskTolerance / 100,
    )

    expect(collapseValue('fold')).toBe(Math.round(14 * 0.8 * archetypeScale))
    expect(collapseValue('call')).toBe(Math.round(-14 * 0.8 * archetypeScale))
    expect(collapseValue('raise')).toBe(Math.round(-18 * 0.8 * archetypeScale))
    expect(collapseValue('all-in')).toBe(Math.round(-24 * 0.8 * archetypeScale))

    plo.variantId = 'texas-holdem'
    expect(
      scoreActions(plo).every((candidate) =>
        candidate.contributions.every(
          (contribution) => !contribution.label.includes('PLO equity collapse'),
        ),
      ),
    ).toBe(true)
  })

  it('keeps the equity-collapse signal small when the bot can check behind', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 50, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const plo = context(legalActions, { callAmount: 0, spr: 8 })
    plo.variantId = 'omaha-high'
    plo.gameView.phase = 'turn'
    plo.handAssessment = {
      ...plo.handAssessment,
      category: 'good',
      rank: 5,
      made: true,
      equityCollapse: 0.8,
      boardGotWorse: true,
    }

    const actions = scoreActions(plo)
    const collapseValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('PLO equity collapse'))
        ?.value
    const scale =
      Math.max(
        params.scoring.equityCollapseMods.minimumArchetypeScale,
        1 - plo.botState.personality.riskTolerance / 100,
      ) * params.scoring.equityCollapseMods.openActionScale

    expect(collapseValue('check')).toBe(Math.round(8 * 0.8 * scale))
    expect(collapseValue('raise')).toBe(Math.round(-18 * 0.8 * scale))
    expect(collapseValue('all-in')).toBe(Math.round(-24 * 0.8 * scale))
  })

  it('preserves archetype stickiness through risk-tolerance scaling', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const decisionContext = (riskTolerance: number) => {
      const result = context(legalActions, { spr: 8 })
      result.variantId = 'omaha-high'
      result.gameView.phase = 'turn'
      result.botState.personality.riskTolerance = riskTolerance
      result.handAssessment = {
        ...result.handAssessment,
        equityCollapse: 0.8,
        boardGotWorse: true,
      }
      return result
    }
    const foldCollapse = (riskTolerance: number) =>
      scoreActions(decisionContext(riskTolerance))
        .find((candidate) => candidate.action.type === 'fold')!
        .contributions.find((contribution) => contribution.label.includes('PLO equity collapse'))!
        .value

    expect(foldCollapse(20)).toBeGreaterThan(foldCollapse(90))
  })

  it('uses actual postflop action order for PLO redraw realization', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 50, maxAmount: 1000 },
      allInAmount: null,
    }
    const decisionContext = (botIsDealer: boolean) => {
      const result = context(legalActions)
      result.variantId = 'omaha-high'
      result.gameView.phase = 'turn'
      result.gameView.players = [
        { id: 'bot', chips: 1000, roundBet: 0, status: 'active', isDealer: botIsDealer },
        { id: 'villain', chips: 1000, roundBet: 0, status: 'active', isDealer: !botIsDealer },
      ]
      result.gameView.dealerIndex = botIsDealer ? 0 : 1
      result.handAssessment = {
        ...result.handAssessment,
        category: 'medium',
        drawTypes: ['flush-draw'],
        cleanOuts: 3,
        nutPotential: 'medium',
      }
      return result
    }
    const hasIpRealization = (botIsDealer: boolean) =>
      scoreActions(decisionContext(botIsDealer))
        .find((candidate) => candidate.action.type === 'check')!
        .contributions.some((contribution) => contribution.label.includes('realize thin redraw'))

    expect(hasIpRealization(true)).toBe(true)
    expect(hasIpRealization(false)).toBe(false)
    const nlhe = decisionContext(true)
    nlhe.variantId = 'texas-holdem'
    expect(
      scoreActions(nlhe).every((candidate) =>
        candidate.contributions.every(
          (contribution) => !contribution.label.includes('PLO in position'),
        ),
      ),
    ).toBe(true)
  })

  it('makes realizable PLO equity less fold-prone out of position', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: null,
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.phase = 'turn'
    decisionContext.botState.skill.level = 90
    decisionContext.gameView.players = [
      { id: 'bot', chips: 1000, roundBet: 0, status: 'active', isDealer: false },
      { id: 'villain', chips: 1000, roundBet: 25, status: 'active', isDealer: true },
    ]
    decisionContext.gameView.dealerIndex = 1
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      drawTypes: ['wrap-8+'],
      cleanOuts: 3,
      nutPotential: 'medium',
    }

    const fold = scoreActions(decisionContext).find(
      (candidate) => candidate.action.type === 'fold',
    )!
    const oopFold = fold.contributions.find((contribution) =>
      contribution.label.includes('avoid exploitable fold'),
    )
    expect(oopFold).toEqual(expect.objectContaining({ value: expect.any(Number) }))
    expect(oopFold!.value).toBeLessThan(0)

    decisionContext.gameView.players[0].isDealer = true
    decisionContext.gameView.players[1].isDealer = false
    decisionContext.gameView.dealerIndex = 0
    expect(
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'fold')!
        .contributions.some((contribution) =>
          contribution.label.includes('avoid exploitable fold'),
        ),
    ).toBe(false)
  })

  it('presses made PLO nut equity with a clean redraw as a freeroll', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.phase = 'turn'
    decisionContext.botState.skill.level = 90
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'good',
      rank: 5,
      made: true,
      drawTypes: ['nut-flush-draw'],
      cleanOuts: 8,
      nutPotential: 'near-nuts',
    }
    const actions = scoreActions(decisionContext)
    const freerollValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('PLO freeroll'))!.value

    expect(freerollValue('fold')).toBeLessThan(0)
    expect(freerollValue('call')).toBeGreaterThan(0)
    expect(freerollValue('raise')).toBeGreaterThan(0)
    expect(freerollValue('all-in')).toBeGreaterThan(0)

    decisionContext.gameView.phase = 'river'
    expect(
      scoreActions(decisionContext).every((candidate) =>
        candidate.contributions.every(
          (contribution) => !contribution.label.includes('PLO freeroll'),
        ),
      ),
    ).toBe(true)
  })

  it('scores nut and bottom wraps in opposite directions without erasing skill or archetype', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: { minAmount: 75, maxAmount: 1000 },
      allInAmount: 1000,
    }
    const wrapContext = (quality: 'nut' | 'bottom', skill: number, riskTolerance: number) => {
      const result = context(legalActions)
      result.variantId = 'omaha-high'
      result.gameView.phase = 'flop'
      result.botState.skill.level = skill
      result.botState.personality.riskTolerance = riskTolerance
      result.handAssessment = {
        ...result.handAssessment,
        category: 'medium',
        rank: 1,
        made: false,
        drawTypes: ['wrap-13+', `${quality}-wrap`],
        cleanOuts: quality === 'nut' ? 13 : 0,
      }
      return result
    }
    const wrapValue = (decisionContext: DecisionContext, type: PlayerAction['type']) =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) =>
          contribution.label.includes('domination-aware straight outs'),
        )?.value

    const nut = wrapContext('nut', 90, 50)
    expect(wrapValue(nut, 'fold')).toBeLessThan(0)
    expect(wrapValue(nut, 'call')).toBeGreaterThan(0)
    expect(wrapValue(nut, 'raise')).toBeGreaterThan(0)

    const disciplinedBottom = wrapContext('bottom', 90, 20)
    const stickyBottom = wrapContext('bottom', 90, 90)
    expect(wrapValue(disciplinedBottom, 'fold')).toBeGreaterThan(0)
    expect(wrapValue(disciplinedBottom, 'call')).toBeLessThan(0)
    expect(wrapValue(disciplinedBottom, 'raise')).toBeLessThan(0)
    expect(Math.abs(wrapValue(stickyBottom, 'call')!)).toBeLessThan(
      Math.abs(wrapValue(disciplinedBottom, 'call')!),
    )

    const lowSkill = wrapContext('bottom', 20, 20)
    expect(wrapValue(lowSkill, 'call')).toBeUndefined()
    lowSkill.variantId = 'texas-holdem'
    lowSkill.botState.skill.level = 90
    expect(wrapValue(lowSkill, 'call')).toBeUndefined()
  })
})
