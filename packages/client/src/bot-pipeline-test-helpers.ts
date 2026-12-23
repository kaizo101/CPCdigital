import { describe, expect, it } from 'vitest'
import type { BettingContext, Card, LegalActions, PlayerAction } from '@cpc/shared'
import { createBotState } from './bot-state'
import { applyDecisionMemory } from './bot-memory'
import { deriveDecisionMetrics } from './bot-decision-metrics'
import { applyPersonalityModifiers, decideAction, scoreActions, type DecisionContext } from './bot-pipeline'
import { applySkillPerception } from './bot-skill-perception'
import { CALLING_STATION_PERSONALITY, LAG_PERSONALITY, TAG_PERSONALITY } from './bot-tag'
import { getNlheScores, getPloScores, NLHE_CATEGORY_SCORES } from './bot-category-scores'
import type { OpponentLine, StreetAnalysis } from './bot-street-analysis'
import { estimateRangeFromLine } from './bot-range-estimation'
import { params } from './bot-params'
import { assessHand } from './nlhe-hand-evaluation'
import { analyzePloPreflopFeatures } from './plo-preflop-features'

export const cards: [Card, Card] = [
  { rank: 'A', suit: 'spades' },
  { rank: 'K', suit: 'spades' },
]

export function context(
  legalActions: LegalActions,
  overrides: Partial<BettingContext> = {},
): DecisionContext {
  const bettingContext: BettingContext = {
    playerId: 'bot',
    totalPot: 100,
    eligiblePot: 100,
    toCall: legalActions.callAmount ?? 0,
    callAmount: legalActions.callAmount ?? 0,
    potOdds: legalActions.callAmount ? legalActions.callAmount / (100 + legalActions.callAmount) : 0,
    toCallPotRatio: legalActions.callAmount ? legalActions.callAmount / 100 : 0,
    potRaiseTo: 300,
    minRaiseTo: legalActions.raise?.minAmount ?? 0,
    maxRaiseTo: legalActions.raise?.maxAmount ?? 1000,
    playerStack: 1000,
    effectiveStack: 1000,
    spr: 10,
    legalActions,
    ...overrides,
  }

  return {
    gameView: {
      myCards: cards,
      board: [],
      pot: bettingContext.totalPot,
      currentBet: bettingContext.toCall,
      minRaiseTo: bettingContext.minRaiseTo,
      maxRaiseTo: bettingContext.maxRaiseTo,
      canRaise: legalActions.raise != null,
      bigBlind: 20,
      smallBlind: 10,
      phase: 'flop',
      players: [],
      dealerIndex: 0,
    },
    botId: 'bot',
    botState: createBotState(TAG_PERSONALITY, 50, () => 0.5),
    variantId: 'texas-holdem',
    position: 'late',
    tableSize: 2,
    activePlayerCount: 2,
    boardTexture: 'neutral',
    handAssessment: {
      category: 'strong',
      rank: 4,
      made: true,
      relativeStrength: 80,
      showdownValue: 75,
      nutPotential: 'strong',
      vulnerability: 30,
      drawQuality: 0,
      cleanOuts: 0,
      blockerValue: 0,
      drawTypes: [],
      equityCollapse: 0,
      boardGotWorse: false,
      strength: 82,
    },
    metrics: deriveDecisionMetrics(bettingContext, 20),
    legalActions,
    categoryScores: NLHE_CATEGORY_SCORES,
  }
}

export function withSizingRead(decisionContext: DecisionContext, potFraction: number): DecisionContext {
  const opponentLine: OpponentLine = {
    playerId: 'villain',
    preflop: 'called',
    flop: 'bet',
    turn: null,
    river: null,
    aggressivePotFractions: { preflop: null, flop: potFraction, turn: null, river: null },
  }
  const streetAnalysis: StreetAnalysis = {
    preflopAggressor: 'villain',
    preflopRaiseCount: 1,
    streetAggressor: { preflop: 'villain', flop: 'villain', turn: null, river: null },
    iAmPreflopAggressor: false,
    opponentLines: new Map([['villain', opponentLine]]),
    activeOpponents: 1,
    opponentShowedWeakness: false,
    opponentCheckRaised: false,
    street: 'flop',
    actionCountThisStreet: 1,
  }
  decisionContext.streetAnalysis = streetAnalysis
  decisionContext.botState.skill.level = 100
  decisionContext.botState.reads.opponents.set('villain', {
    playerId: 'villain',
    vpipEstimate: { successes: 3, failures: 7 },
    aggressionEstimate: { successes: 3, failures: 7 },
    foldToBetEstimate: { successes: 5, failures: 5 },
    handsSampled: 5,
    effectiveObservations: 5,
    sizing: { average: 0.5, count: 4 },
  })
  return decisionContext
}

export function postflopAnalysis(overrides: Partial<StreetAnalysis> = {}): StreetAnalysis {
  return {
    preflopAggressor: 'villain',
    preflopRaiseCount: 1,
    streetAggressor: { preflop: 'villain', flop: 'villain', turn: null, river: null },
    iAmPreflopAggressor: false,
    opponentLines: new Map(),
    activeOpponents: 1,
    opponentShowedWeakness: false,
    opponentCheckRaised: false,
    street: 'flop',
    actionCountThisStreet: 1,
    ...overrides,
  }
}

export function preflopEscalationContext(options: {
  raiseCount: number
  holeCards: Card[]
  category: DecisionContext['handAssessment']['category']
  skill?: number
  lag?: boolean
  potCommitment?: number
  effectiveStackBb?: number
  variantId?: DecisionContext['variantId']
}): DecisionContext {
  const playerStack = (options.effectiveStackBb ?? 100) * 20
  const callAmount = playerStack * 0.3
  const potCommitment = options.potCommitment ?? 0.3
  const voluntaryHandContribution = potCommitment >= 1
    ? playerStack
    : (potCommitment * playerStack) / (1 - potCommitment)
  const legalActions: LegalActions = {
    fold: true,
    check: false,
    callAmount,
    raise: { minAmount: callAmount * 2, maxAmount: playerStack },
    allInAmount: playerStack,
  }
  const result = context(legalActions, {
    effectiveStack: playerStack,
    playerStack,
    playerStartingStack: playerStack + voluntaryHandContribution,
    voluntaryHandContribution,
    spr: 2,
  })
  result.gameView.phase = 'preflop'
  result.gameView.myCards = options.holeCards
  result.gameView.currentBet = callAmount
  result.variantId = options.variantId ?? 'texas-holdem'
  result.handAssessment.category = options.category
  result.preflopRangeAction = options.category === 'premium' ? 'raise' : 'call-or-fold'
  result.streetAnalysis = postflopAnalysis({
    street: 'preflop',
    preflopRaiseCount: options.raiseCount,
  })
  result.botState = createBotState(
    options.lag ? LAG_PERSONALITY : TAG_PERSONALITY,
    options.skill ?? 90,
    () => 0.5,
  )
  if (options.lag) result.botState.personality.aggression = 80
  return result
}

export function escalationValue(context: DecisionContext, type: PlayerAction['type']): number | undefined {
  return scoreActions(context)
    .find(candidate => candidate.action.type === type)
    ?.contributions.find(contribution => contribution.label.includes('-bet model'))
    ?.value
}

export function firstHandDeepShoveContext(holeCards: [Card, Card], category: DecisionContext['handAssessment']['category']): DecisionContext {
  const callAmount = 1980
  const totalPot = 2090
  const legalActions: LegalActions = {
    fold: true, check: false, callAmount, raise: null, allInAmount: callAmount,
  }
  const result = context(legalActions, {
    totalPot, eligiblePot: totalPot, toCall: callAmount, callAmount,
    potOdds: callAmount / (totalPot + callAmount),
    toCallPotRatio: callAmount / totalPot,
    playerStack: callAmount, playerStartingStack: 2000,
    effectiveStack: callAmount, voluntaryHandContribution: 0,
    spr: callAmount / totalPot,
  })
  result.gameView.phase = 'preflop'
  result.gameView.myCards = holeCards
  result.gameView.currentBet = 2000
  result.gameView.bigBlind = 20
  result.position = 'blinds'
  result.tableSize = 6
  result.botState = createBotState(LAG_PERSONALITY, 60, () => 0.5)
  result.handAssessment = {
    ...result.handAssessment,
    category,
    rank: 0,
    made: false,
    strength: category === 'premium' ? 95 : 82,
    nutPotential: category === 'premium' ? 'near-nuts' : 'strong',
  }
  result.preflopRangeAction = category === 'premium' ? 'raise' : 'call'
  result.streetAnalysis = postflopAnalysis({
    street: 'preflop',
    preflopRaiseCount: 2,
    preflopAggressor: 'hero',
    streetAggressor: { preflop: 'hero', flop: null, turn: null, river: null },
    opponentLines: new Map(),
  })
  return result
}

export function freshOpponentFlopBetContext(bet: number, holeCards: [Card, Card]): DecisionContext {
  const startingPot = 100
  const totalPot = startingPot + bet
  const legalActions: LegalActions = {
    fold: true, check: false, callAmount: bet, raise: null, allInAmount: null,
  }
  const result = context(legalActions, {
    totalPot, eligiblePot: totalPot, toCall: bet, callAmount: bet,
    potOdds: bet / (totalPot + bet), toCallPotRatio: bet / totalPot,
    playerStack: 2000, playerStartingStack: 2000, effectiveStack: 2000,
    voluntaryHandContribution: 0, spr: 2000 / totalPot,
  })
  result.gameView.myCards = holeCards
  result.gameView.board = [
    { rank: 'K', suit: 'diamonds' },
    { rank: '7', suit: 'clubs' },
    { rank: '2', suit: 'hearts' },
  ]
  result.handAssessment = assessHand(holeCards, result.gameView.board)
  result.tableSize = 6
  result.botState = createBotState(TAG_PERSONALITY, 80, () => 0.5)
  result.streetAnalysis = postflopAnalysis({
    preflopAggressor: 'villain',
    streetAggressor: { preflop: 'villain', flop: 'villain', turn: null, river: null },
    opponentLines: new Map(),
  })
  return result
}

export function riverBetFoldContext(response: boolean = false): DecisionContext {
  const callAmount = response ? 80 : null
  const legalActions: LegalActions = response
    ? {
        fold: true,
        check: false,
        callAmount,
        raise: { minAmount: 240, maxAmount: 1000 },
        allInAmount: 1000,
      }
    : {
        fold: false,
        check: true,
        callAmount,
        raise: { minAmount: 60, maxAmount: 1000 },
        allInAmount: 1000,
      }
  const result = context(legalActions, {
    totalPot: 200,
    toCall: callAmount ?? 0,
    callAmount: callAmount ?? 0,
    potOdds: callAmount ? callAmount / (200 + callAmount) : 0,
    toCallPotRatio: callAmount ? callAmount / 200 : 0,
    effectiveStack: 1000,
    playerStack: 1000,
    spr: 5,
  })
  result.gameView.phase = 'river'
  result.gameView.board = [
    { rank: 'K', suit: 'clubs' },
    { rank: 'T', suit: 'diamonds' },
    { rank: '7', suit: 'hearts' },
    { rank: '3', suit: 'spades' },
    { rank: '2', suit: 'clubs' },
  ]
  result.gameView.currentBet = callAmount ?? 0
  result.activePlayerCount = 2
  result.botState.skill.level = 90
  result.handAssessment = {
    ...result.handAssessment,
    category: 'medium',
    rank: 3,
    made: true,
    relativeStrength: 65,
    showdownValue: 55,
    nutPotential: 'medium',
    drawTypes: [],
    strength: 62,
  }
  result.streetAnalysis = postflopAnalysis({
    street: 'river',
    streetAggressor: {
      preflop: 'bot',
      flop: 'bot',
      turn: null,
      river: response ? 'villain' : null,
    },
    iBetCurrentStreet: response,
    opponentRaisedMyBetCurrentStreet: response,
    actionCountThisStreet: response ? 2 : 0,
  })
  if (response) result.botState.memory.hand.betFoldStreet = 'river'
  return result
}
