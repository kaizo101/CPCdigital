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

describe('bot utility candidates — opponent-personality', () => {
  it('applies a large sizing tell consistently to fold, call and raise', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const actions = scoreActions(withSizingRead(context(legalActions), 1.5))
    const sizingValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('Massive overbet'))!.value

    expect(sizingValue('fold')).toBeGreaterThan(0)
    expect(sizingValue('call')).toBeLessThan(0)
    expect(sizingValue('raise')).toBeLessThan(0)
  })

  it('treats an unusually small sizing as attackable instead of strong', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const actions = scoreActions(withSizingRead(context(legalActions), 0.1))
    const sizingValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('Unusually small'))!.value

    expect(sizingValue('fold')).toBeLessThan(0)
    expect(sizingValue('call')).toBeGreaterThan(0)
    expect(sizingValue('raise')).toBeGreaterThan(0)
  })

  it('lets naturally aggressive bots attack small bets more strongly', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const passive = withSizingRead(context(legalActions), 0.1)
    passive.botState.personality.aggression = 20
    const aggressive = withSizingRead(context(legalActions), 0.1)
    aggressive.botState.personality.aggression = 80
    const raiseTell = (candidateContext: DecisionContext) =>
      scoreActions(candidateContext)
        .find((candidate) => candidate.action.type === 'raise')!
        .contributions.find((contribution) => contribution.label.includes('Unusually small'))!.value

    expect(raiseTell(passive)).toBeLessThan(raiseTell(aggressive))
  })

  it('respects aggression from an otherwise passive opponent', () => {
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
      category: 'medium',
      strength: 50,
    }
    decisionContext.opponentStats = {
      vpip: 25,
      aggression: 25,
      foldToBet: 50,
      confidence: 0.8,
    }
    const actions = scoreActions(decisionContext)
    const readValue = (type: PlayerAction['type']) =>
      actions
        .find((candidate) => candidate.action.type === type)!
        .contributions.find((contribution) => contribution.label.includes('passive opponent'))!
        .value

    expect(readValue('fold')).toBeGreaterThan(0)
    expect(readValue('call')).toBeLessThan(0)
  })

  it('keeps personality and skill perception as separate score reasons', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const result = decideAction(context(legalActions), { random: () => 0.5 })
    const raise = result.allActions.find((candidate) => candidate.action.type === 'raise')!

    expect(result.perceptionErrors.length).toBeGreaterThan(0)
    expect(raise.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'personality', label: 'Aggression' }),
        expect.objectContaining({
          category: 'skill-perception',
          label: expect.stringMatching(/→/),
        }),
      ]),
    )
    for (const candidate of result.allActions) {
      const explainedUtility =
        50 + candidate.contributions.reduce((sum, contribution) => sum + contribution.value, 0)
      expect(candidate.utility).toBeCloseTo(explainedUtility)
    }
  })

  it('makes a LAG prefer explainable pressure over a TAG in the same marginal spot', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const tagContext = context(legalActions)
    tagContext.botState = createBotState(TAG_PERSONALITY, 100, () => 0.25)
    tagContext.handAssessment = {
      ...tagContext.handAssessment,
      category: 'air',
      relativeStrength: 15,
      showdownValue: 10,
      nutPotential: 'weak',
    }
    tagContext.boardTexture = 'dry'

    const lagContext: DecisionContext = {
      ...tagContext,
      botState: createBotState(LAG_PERSONALITY, 100, () => 0.25),
      categoryScores: getNlheScores('lag'),
    }
    const tag = decideAction(tagContext, { random: () => 0.5 }).allActions
    const lag = decideAction(lagContext, { random: () => 0.5 }).allActions
    const utility = (actions: typeof tag, action: PlayerAction['type']) =>
      actions.find((candidate) => candidate.action.type === action)!.utility

    expect(utility(lag, 'call')).toBeGreaterThan(utility(tag, 'call'))
    expect(lag.find((candidate) => candidate.action.type === 'raise')!.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'personality', label: 'Aggression' }),
        expect.objectContaining({ category: 'personality', label: 'Bluff frequency' }),
        expect.objectContaining({
          category: 'personality',
          label: 'Risk tolerance affects aggression',
        }),
      ]),
    )
  })

  it('makes a Calling Station prefer bluff-catching calls over folding or initiative', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 20,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const tagContext = context(legalActions)
    tagContext.botState = createBotState(TAG_PERSONALITY, 100, () => 0.25)
    tagContext.handAssessment = {
      ...tagContext.handAssessment,
      category: 'weak',
      relativeStrength: 30,
      showdownValue: 30,
      nutPotential: 'weak',
    }
    const stationContext: DecisionContext = {
      ...tagContext,
      botState: createBotState(CALLING_STATION_PERSONALITY, 100, () => 0.25),
      categoryScores: getNlheScores('calling-station'),
    }
    const tag = decideAction(tagContext, { random: () => 0.5 }).allActions
    const station = decideAction(stationContext, { random: () => 0.5 }).allActions
    const utility = (actions: typeof tag, action: PlayerAction['type']) =>
      actions.find((candidate) => candidate.action.type === action)!.utility

    expect(utility(station, 'call')).toBeGreaterThan(utility(tag, 'call'))
    expect(utility(station, 'fold')).toBeLessThan(utility(tag, 'fold'))
    expect(utility(station, 'raise')).toBeLessThan(utility(tag, 'raise'))
    expect(station.find((candidate) => candidate.action.type === 'raise')!.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: 'personality',
          label: 'Passive style avoids initiative',
          value: expect.any(Number),
        }),
      ]),
    )
  })

  it('does not double-penalize Calling Station value bets with made hands', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.botState = createBotState(CALLING_STATION_PERSONALITY, 100, () => 0.25)
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      made: true,
      drawTypes: [],
    }

    const raise = decideAction(decisionContext, { random: () => 0.5 }).allActions.find(
      (candidate) => candidate.action.type === 'raise',
    )!

    expect(raise.intent).toBe('value')
    expect(raise.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'personality', label: 'Aggression' }),
      ]),
    )
    expect(
      raise.contributions.some(
        (contribution) => contribution.label === 'Passive style avoids initiative',
      ),
    ).toBe(false)
  })

  it('keeps the separate PLO Calling Station initiative model unchanged', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 60, maxAmount: 1000 },
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.botState = createBotState(CALLING_STATION_PERSONALITY, 100, () => 0.25)
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      made: true,
      drawTypes: [],
    }

    const raise = decideAction(decisionContext, { random: () => 0.5 }).allActions.find(
      (candidate) => candidate.action.type === 'raise',
    )!

    expect(
      raise.contributions.some(
        (contribution) => contribution.label === 'Passive style avoids initiative',
      ),
    ).toBe(true)
  })

  it('does not turn Hand #26 board-only trips into a low-skill nut-equity river shove', () => {
    const legalActions: LegalActions = {
      fold: false,
      check: true,
      callAmount: null,
      raise: { minAmount: 0.04, maxAmount: 1 },
      allInAmount: 1,
    }
    const decisionContext = context(legalActions, {
      totalPot: 1.02,
      eligiblePot: 1.02,
      potRaiseTo: 0.87,
      playerStack: 1,
      effectiveStack: 1,
      spr: 0.98,
    })
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.phase = 'river'
    decisionContext.gameView.bigBlind = 0.02
    decisionContext.gameView.board = [
      { rank: 'K', suit: 'hearts' },
      { rank: '2', suit: 'spades' },
      { rank: '2', suit: 'clubs' },
      { rank: '2', suit: 'diamonds' },
      { rank: 'A', suit: 'clubs' },
    ]
    decisionContext.gameView.myCards = [
      { rank: 'Q', suit: 'hearts' },
      { rank: 'T', suit: 'spades' },
      { rank: '8', suit: 'clubs' },
      { rank: '7', suit: 'spades' },
    ]
    decisionContext.botState = createBotState(CALLING_STATION_PERSONALITY, 31, () => 0.5)
    decisionContext.categoryScores = getPloScores('calling-station', 'river', 6)
    decisionContext.tableSize = 6
    decisionContext.activePlayerCount = 3
    decisionContext.metrics = {
      ...decisionContext.metrics,
      totalPot: 1.02,
      playerStack: 1,
      effectiveStack: 1,
      effectiveStackBb: 50,
      playerStartingStackBb: 65.5,
      spr: 0.98,
      potCommitment: 0.236641,
      stackDepth: 'medium',
    }
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'marginal',
      rank: 4,
      made: true,
      relativeStrength: 30,
      showdownValue: 32,
      nutPotential: 'weak',
      vulnerability: 68,
      strength: 32,
    }

    const result = decideAction(decisionContext, { random: () => 0.5 })
    const check = result.allActions.find((candidate) => candidate.action.type === 'check')!
    const shove = result.allActions.find((candidate) => candidate.action.type === 'all-in')!

    expect(result.perceivedHandAssessment.nutPotential).toBe('medium')
    expect(shove.contributions.some((item) => item.label.includes('strong/nut equity'))).toBe(false)
    expect(shove.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: expect.stringContaining('non-strong equity') }),
      ]),
    )
    expect(check.utility).toBeGreaterThan(shove.utility)

    for (const [skill, expectedNutPotential] of [
      [49, 'medium'],
      [50, 'weak'],
      [100, 'weak'],
    ] as const) {
      decisionContext.botState.skill.level = skill
      const boundary = decideAction(decisionContext, { random: () => 0.5 })
      const boundaryShove = boundary.allActions.find(
        (candidate) => candidate.action.type === 'all-in',
      )!
      expect(boundary.perceivedHandAssessment.nutPotential).toBe(expectedNutPotential)
      expect(
        boundaryShove.contributions.some((item) => item.label.includes('strong/nut equity')),
      ).toBe(false)
    }
  })

  it('penalizes weak drawless calls under repeated turn and river pressure', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: null,
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.gameView.phase = 'river'
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'weak',
      made: false,
      drawTypes: [],
    }
    decisionContext.streetAnalysis = {
      preflopAggressor: 'villain',
      preflopRaiseCount: 1,
      streetAggressor: { preflop: 'villain', flop: 'villain', turn: 'villain', river: 'villain' },
      iAmPreflopAggressor: false,
      opponentLines: new Map([
        [
          'villain',
          {
            playerId: 'villain',
            preflop: 'raised',
            flop: 'bet',
            turn: 'bet',
            river: 'bet',
            aggressivePotFractions: { preflop: 3, flop: 0.6, turn: 0.6, river: 0.25 },
          },
        ],
      ]),
      activeOpponents: 1,
      opponentShowedWeakness: false,
      opponentCheckRaised: false,
      street: 'river',
      actionCountThisStreet: 1,
    }

    const call = scoreActions(decisionContext).find(
      (candidate) => candidate.action.type === 'call',
    )!
    expect(call.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: '3-street pressure against weak showdown value',
          value: -18,
        }),
        expect.objectContaining({ label: 'No made hand at showdown', value: -8 }),
      ]),
    )

    decisionContext.variantId = 'omaha-high'
    const ploCall = scoreActions(decisionContext).find(
      (candidate) => candidate.action.type === 'call',
    )!
    const ploDiscipline = ploCall.contributions.find((contribution) =>
      contribution.label.includes('PLO river discipline'),
    )
    expect(ploDiscipline).toEqual(
      expect.objectContaining({
        label: expect.stringContaining('3-street pressure'),
        value: expect.any(Number),
      }),
    )
    expect(ploDiscipline!.value).toBeLessThan(0)

    decisionContext.handAssessment.blockerValue =
      params.scoring.ploRiverDisciplineMods.blockerThreshold
    expect(
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.some((contribution) => contribution.label.includes('PLO river discipline')),
    ).toBe(false)

    decisionContext.handAssessment.blockerValue = 0
    decisionContext.handAssessment.nutPotential = 'near-nuts'
    expect(
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.some((contribution) => contribution.label.includes('PLO river discipline')),
    ).toBe(false)
  })

  it('does not double-count the full river penalty after an equity collapse', () => {
    const legalActions: LegalActions = {
      fold: true,
      check: false,
      callAmount: 25,
      raise: null,
      allInAmount: null,
    }
    const decisionContext = context(legalActions)
    decisionContext.variantId = 'omaha-high'
    decisionContext.gameView.phase = 'river'
    decisionContext.handAssessment = {
      ...decisionContext.handAssessment,
      category: 'medium',
      nutPotential: 'weak',
      blockerValue: 0,
      equityCollapse: 0,
    }
    const disciplineValue = () =>
      scoreActions(decisionContext)
        .find((candidate) => candidate.action.type === 'call')!
        .contributions.find((contribution) => contribution.label.includes('PLO river discipline'))!
        .value

    const withoutCollapse = Math.abs(disciplineValue())
    decisionContext.handAssessment.equityCollapse = 0.8
    const withCollapse = Math.abs(disciplineValue())

    expect(withCollapse).toBeLessThan(withoutCollapse)
  })
})
