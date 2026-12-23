import type {
  DecisionActionHistoryEvent,
  DecisionPosition,
  DecisionSnapshot,
  DecisionVisibleState,
  Card,
  HandEvent,
  HandResult,
  Player,
  PlayerAction,
  PublicGameState,
  TableOptions,
} from '@cpc/shared'
import type { BotDebugDecision, BotDebugProfile } from '../bot-debug'
import type { BotIdentity } from '../bot-identities'
import type { DecisionComplexity } from '../bot-decision-complexity'
import type { DecisionResult } from '../bot-pipeline'
import type { PerceivedOpponentRange } from '../bot-range-estimation'
import type { OpponentLine, StreetAggressionState, BettingStreet } from '../bot-street-analysis'
import type { VariantHandAssessment } from '../bot-variant-evaluation'
import type { ActionIntent, ScoreContribution } from '../bot-decision-types'
import type { BotDecisionTiming } from '../bot-timing'
import type { DisplayCurrency } from '../utils/format'
import {
  SESSION_DEBUG_SCHEMA,
  SESSION_DEBUG_SCHEMA_VERSION,
  SESSION_DEBUG_SCHEMA_VERSION_V3,
  SESSION_DEBUG_SCHEMA_VERSION_V4,
} from './session-debug-constants'

export interface SessionHistoryEvent {
  handNumber: number
  event: HandEvent
}

export interface SessionDecisionSnapshot {
  handNumber: number
  snapshot: DecisionSnapshot
}

export interface SessionDebugRecord {
  schema: typeof SESSION_DEBUG_SCHEMA
  schemaVersion: typeof SESSION_DEBUG_SCHEMA_VERSION
  app: {
    name: 'CPCdigital'
    version: string
  }
  exportedAt: string
  session: {
    id?: string
    startedAt: string
    timeZone?: string
    utcOffsetMinutes?: number
    currentHandNumber: number
    displayCurrency: DisplayCurrency
    config: TableOptions
    players: Player[]
    currentGameState: PublicGameState | null
    lastResults: HandResult[] | null
    pendingRebuyPlayerIds: string[]
  }
  botProfiles: Array<{
    playerId: string
    profile: BotDebugProfile
  }>
  botIdentities: Array<{
    playerId: string
    identity: BotIdentity
  }>
  history: SessionHistoryEvent[]
  decisionSnapshots: SessionDecisionSnapshot[]
  botDecisions: BotDebugDecision[]
}

export interface CompactDecisionSnapshot {
  decisionIndex: number
  handNumber: number
  playerId: string
  visibleState: DecisionVisibleState
  ownCards: { rank: string; suit: string }[]
  bettingContext: {
    playerId: string
    legalActions: {
      fold: boolean
      check: boolean
      callAmount: number | null
      raise: { minAmount: number; maxAmount: number } | null
      allInAmount: number | null
    }
    totalPot: number
    eligiblePot: number
    playerStack?: number
    playerStartingStack?: number
    voluntaryHandContribution?: number
    effectiveStack: number
    toCall: number
    minRaiseTo: number
    maxRaiseTo: number
    spr: number
    potOdds: number
  }
  position: DecisionPosition
  newActionHistoryEvents: DecisionActionHistoryEvent[]
  chosenAction: PlayerAction
  source: 'player' | 'forced'
}

export interface CompactBotDebugDecision {
  sequence: number
  handNumber: number
  playerId: string
  playerName: string
  snapshot: {
    phase: string
    hand: string
    board: string
    potOdds: number
    spr: number
    potCommitment: number
    forcedAllInRatio: number
    tilt: number
    confidence: number
  }
  action: PlayerAction
  scores: string[]
  perceptionErrors: string[]
  complexity: DecisionComplexity
  timing: BotDecisionTiming
}

export interface CompactBotDebugDecisionV3 extends CompactBotDebugDecision {
  chosenCandidateId: string
  candidates: Array<{
    candidateId: string
    action: PlayerAction
    intent: ActionIntent
    utility: number
    selectionEligible: boolean
    contributions: ScoreContribution[]
  }>
  selectionDiagnostics: DecisionResult['selectionDiagnostics']
  analysis: {
    objectiveHandAssessment: VariantHandAssessment
    perceivedHandAssessment: VariantHandAssessment
    objectiveOpponentRanges: PerceivedOpponentRange[]
    perceivedOpponentRanges: PerceivedOpponentRange[]
    street: {
      preflopAggressor: string | null
      preflopRaiseCount: number
      streetAggression?: Record<BettingStreet, StreetAggressionState>
      opponentLines: OpponentLine[]
    } | null
  }
}

export interface SessionDebugRecordV2 {
  schema: 'cpcdigital.session-debug'
  schemaVersion: 2
  app: {
    name: 'CPCdigital'
    version: string
  }
  exportedAt: string
  session: {
    id?: string
    startedAt: string
    timeZone?: string
    utcOffsetMinutes?: number
    currentHandNumber: number
    displayCurrency: DisplayCurrency
    config: TableOptions
    players: Player[]
    currentGameState: PublicGameState | null
    lastResults: HandResult[] | null
    pendingRebuyPlayerIds: string[]
  }
  botProfiles: Array<{
    playerId: string
    profile: BotDebugProfile
  }>
  botIdentities: Array<{
    playerId: string
    identity: BotIdentity
  }>
  history: SessionHistoryEvent[]
  decisionSnapshots: CompactDecisionSnapshot[]
  botDecisions: CompactBotDebugDecision[]
}

export interface SessionDebugRecordV3 extends Omit<SessionDebugRecordV2, 'schemaVersion' | 'botDecisions'> {
  schemaVersion: typeof SESSION_DEBUG_SCHEMA_VERSION_V3
  botDecisions: CompactBotDebugDecisionV3[]
}

export type CompactContributionV4 = [category: number, label: string, value: number]
export type CompactCandidateV4 = [
  candidateId: string,
  action: PlayerAction,
  intent: ActionIntent,
  utility: number,
  selectionEligible: boolean,
  contributions: CompactContributionV4[],
]
export type CompactRangeV4 = [
  playerId: string,
  strength: PerceivedOpponentRange['strength'],
  summary: string,
  score: number,
  lineScore: number,
  positionAdjustment: number,
  roleAdjustment: number,
  boardFitAdjustment: number,
  pairedBoardRank: number | null,
  tripsRepresentation: number | null,
  baseTripsRepresentation: number | null,
  cardRemovalScale: number | null,
  multiwayScale: number | null,
]

export interface CompactBotDebugDecisionV4 {
  sequence: number
  playerId: string
  playerName: string
  snapshot: {
    phase: string
    hand: string
    board: string
    totalPot: number
    eligiblePot: number
    callAmount: number
    potOdds: number
    spr: number
    potCommitment: number
    forcedAllInRatio: number
    tilt: number
    confidence: number
  }
  action: PlayerAction
  chosenCandidateId: string
  /** Present only when a remembered flop bluff is reviewed on the turn. */
  lineReview?: [intent: 'bluff' | 'semi-bluff', status: string, reason: string]
  candidates: CompactCandidateV4[]
  selection: [
    bestUtility: number,
    runnerUpUtility: number | null,
    utilityGap: number | null,
    plausibilityThreshold: number,
    plausibleCandidateCount: number,
  ]
  objectiveHand: VariantHandAssessment
  perceivedHandDelta?: Partial<VariantHandAssessment>
  objectiveRanges: CompactRangeV4[]
  perceivedRangeDeltas?: Array<{
    playerId: string
    changes: Partial<Omit<PerceivedOpponentRange, 'playerId'>>
  }>
  street: {
    preflopAggressor: string | null
    preflopRaiseCount: number
    aggression?: Array<[
      street: BettingStreet,
      aggressiveActionCount: number,
      openingAggressor: string | null,
      lastAggressor: string | null,
      orderedAggressors: string[],
    ]>
    opponentLines: Array<[
      playerId: string,
      positionsFromDealer: number | null,
      positionCategory: string | null,
      preflopRole: string | null,
      preflop: string | null,
      flop: string | null,
      turn: string | null,
      river: string | null,
      preflopPotFraction: number | null,
      flopPotFraction: number | null,
      turnPotFraction: number | null,
      riverPotFraction: number | null,
    ]>
  } | null
  perceptionErrors: Array<[field: string, label: string, actual: number | string | string[], perceived: number | string | string[]]>
  complexity: [
    score: number,
    utilityGap: number | null,
    facingAllIn: boolean,
    chosenAllIn: boolean,
    difficultAllIn: boolean,
    factors: Array<[label: string, value: number]>,
  ]
  timing: [targetReactionMs: number, computationMs: number, remainingDelayMs: number]
}

export interface SessionDebugHandV4 {
  recordType: 'hand'
  handNumber: number
  privateCards: Record<string, Card[]>
  events: HandEvent[]
  botDecisions: CompactBotDebugDecisionV4[]
}

export interface SessionDebugHeaderV4 {
  recordType: 'session'
  schema: typeof SESSION_DEBUG_SCHEMA
  schemaVersion: typeof SESSION_DEBUG_SCHEMA_VERSION_V4
  app: { name: 'CPCdigital'; version: string }
  exportedAt: string
  session: SessionDebugRecordV2['session']
  botProfiles: SessionDebugRecordV2['botProfiles']
  botIdentities: SessionDebugRecordV2['botIdentities']
  encoding: {
    contribution: readonly ['categoryIndex', 'label', 'value']
    scoreCategories: readonly string[]
    candidate: readonly ['candidateId', 'action', 'intent', 'utility', 'selectionEligible', 'contributions']
    selection: readonly ['bestUtility', 'runnerUpUtility', 'utilityGap', 'plausibilityThreshold', 'plausibleCandidateCount']
    range: readonly string[]
    aggression: readonly ['street', 'aggressiveActionCount', 'openingAggressor', 'lastAggressor', 'orderedAggressors']
    opponentLine: readonly string[]
    complexity: readonly ['score', 'utilityGap', 'facingAllIn', 'chosenAllIn', 'difficultAllIn', 'factors']
    timing: readonly ['targetReactionMs', 'computationMs', 'remainingDelayMs']
  }
}

export interface SessionDebugEndV4 {
  recordType: 'end'
  handCount: number
  decisionCount: number
}

export interface SessionDebugExportV4 {
  header: SessionDebugHeaderV4
  hands: readonly SessionDebugHandV4[]
  end: SessionDebugEndV4
}
