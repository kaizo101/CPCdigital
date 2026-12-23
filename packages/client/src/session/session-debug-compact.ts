import type { BotDebugDecision } from '../bot-debug'
import type { PerceivedOpponentRange } from '../bot-range-estimation'
import type { BettingStreet, StreetAggressionState } from '../bot-street-analysis'
import type {
  CompactBotDebugDecisionV4,
  CompactRangeV4,
  SessionDebugHeaderV4,
} from './session-debug-schema'

const SCORE_CATEGORIES = [
  'base',
  'hand-strength',
  'position',
  'board-texture',
  'betting-context',
  'personality',
  'mental-state',
  'opponent-read',
  'skill-perception',
  'strategy',
] as const

const SCORE_CATEGORY_INDEX = new Map(SCORE_CATEGORIES.map((category, index) => [category, index]))

export function createSessionDebugEncodingV4(): SessionDebugHeaderV4['encoding'] {
  return {
    contribution: ['categoryIndex', 'label', 'value'],
    scoreCategories: SCORE_CATEGORIES,
    candidate: ['candidateId', 'action', 'intent', 'utility', 'selectionEligible', 'contributions'],
    selection: ['bestUtility', 'runnerUpUtility', 'utilityGap', 'plausibilityThreshold', 'plausibleCandidateCount'],
    range: [
      'playerId', 'strength', 'summary', 'score', 'lineScore', 'positionAdjustment',
      'roleAdjustment', 'boardFitAdjustment', 'pairedBoardRank', 'tripsRepresentation',
      'baseTripsRepresentation', 'cardRemovalScale', 'multiwayScale',
    ],
    aggression: ['street', 'aggressiveActionCount', 'openingAggressor', 'lastAggressor', 'orderedAggressors'],
    opponentLine: [
      'playerId', 'positionsFromDealer', 'positionCategory', 'preflopRole', 'preflop',
      'flop', 'turn', 'river', 'preflopPotFraction', 'flopPotFraction',
      'turnPotFraction', 'riverPotFraction',
    ],
    complexity: ['score', 'utilityGap', 'facingAllIn', 'chosenAllIn', 'difficultAllIn', 'factors'],
    timing: ['targetReactionMs', 'computationMs', 'remainingDelayMs'],
  }
}

export function compactBotDebugDecisionV4(decision: BotDebugDecision): CompactBotDebugDecisionV4 {
  const selection = decision.decision.selectionDiagnostics
  const street = decision.decision.objectiveStreetAnalysis
  return {
    sequence: decision.sequence,
    playerId: decision.playerId,
    playerName: decision.playerName,
    snapshot: {
      phase: decision.context.publicState.phase,
      hand: decision.context.ownCards.map(card => `${card.rank}${card.suit[0]}`).join(' '),
      board: decision.context.publicState.communityCards.map(card => `${card.rank}${card.suit[0]}`).join(' ') || '-',
      totalPot: roundDiagnostic(decision.context.bettingContext.totalPot),
      eligiblePot: roundDiagnostic(decision.context.bettingContext.eligiblePot),
      callAmount: roundDiagnostic(decision.context.bettingContext.callAmount),
      potOdds: roundDiagnostic(decision.metrics.potOdds * 100),
      spr: roundDiagnostic(decision.metrics.spr),
      potCommitment: roundDiagnostic(decision.metrics.potCommitment),
      forcedAllInRatio: roundDiagnostic(decision.metrics.forcedAllInRatio),
      tilt: roundDiagnostic(decision.profile.mentalState.tilt),
      confidence: roundDiagnostic(decision.profile.mentalState.confidence),
    },
    action: decision.decision.action,
    chosenCandidateId: decision.decision.chosenCandidateId,
    lineReview: decision.decision.lineReview
      ? [
          decision.decision.lineReview.intent,
          decision.decision.lineReview.status,
          decision.decision.lineReview.reason,
        ]
      : undefined,
    candidates: decision.decision.allActions.map(candidate => [
      candidate.candidateId,
      candidate.action,
      candidate.intent,
      roundDiagnostic(candidate.utility),
      candidate.selectionEligible !== false,
      candidate.contributions
        .filter(contribution => contribution.value !== 0)
        .map(contribution => [
          SCORE_CATEGORY_INDEX.get(contribution.category) ?? 0,
          contribution.label,
          roundDiagnostic(contribution.value),
        ]),
    ]),
    selection: [
      roundDiagnostic(selection.bestUtility),
      roundNullable(selection.runnerUpUtility),
      roundNullable(selection.utilityGap),
      roundDiagnostic(selection.plausibilityThreshold),
      selection.plausibleCandidateCount,
    ],
    objectiveHand: roundDiagnosticObject(decision.decision.objectiveHandAssessment),
    perceivedHandDelta: objectDelta(
      decision.decision.objectiveHandAssessment,
      decision.decision.perceivedHandAssessment,
    ),
    objectiveRanges: decision.decision.objectiveOpponentRanges.map(compactRange),
    perceivedRangeDeltas: rangeDeltas(
      decision.decision.objectiveOpponentRanges,
      decision.decision.perceivedOpponentRanges,
    ),
    street: street ? {
      preflopAggressor: street.preflopAggressor,
      preflopRaiseCount: street.preflopRaiseCount,
      aggression: street.streetAggression
        ? (Object.entries(street.streetAggression) as Array<[BettingStreet, StreetAggressionState]>)
            .filter(([, aggression]) => aggression.aggressiveActionCount > 0)
            .map(([streetName, aggression]) => [
              streetName,
              aggression.aggressiveActionCount,
              aggression.openingAggressor,
              aggression.lastAggressor,
              aggression.orderedAggressors,
            ])
        : undefined,
      opponentLines: [...street.opponentLines.values()].map(line => [
        line.playerId,
        line.position?.positionsFromDealer ?? null,
        line.position?.category ?? null,
        line.preflopRole ?? null,
        line.preflop,
        line.flop,
        line.turn,
        line.river,
        roundNullable(line.aggressivePotFractions.preflop),
        roundNullable(line.aggressivePotFractions.flop),
        roundNullable(line.aggressivePotFractions.turn),
        roundNullable(line.aggressivePotFractions.river),
      ]),
    } : null,
    perceptionErrors: decision.decision.perceptionErrors.map(error => [
      error.field,
      error.label,
      roundDiagnosticValue(error.actual),
      roundDiagnosticValue(error.perceived),
    ]),
    complexity: [
      roundDiagnostic(decision.complexity.score),
      roundNullable(decision.complexity.utilityGap),
      decision.complexity.facingAllIn,
      decision.complexity.chosenAllIn,
      decision.complexity.difficultAllIn,
      decision.complexity.factors.map(factor => [factor.label, roundDiagnostic(factor.value)]),
    ],
    timing: [
      roundDiagnostic(decision.timing.targetReactionMs),
      roundDiagnostic(decision.timing.computationMs),
      roundDiagnostic(decision.timing.remainingDelayMs),
    ],
  }
}

function compactRange(range: PerceivedOpponentRange): CompactRangeV4 {
  return [
    range.playerId,
    range.strength,
    range.summary,
    roundDiagnostic(range.score),
    roundDiagnostic(range.lineScore),
    roundDiagnostic(range.positionAdjustment),
    roundDiagnostic(range.roleAdjustment),
    roundDiagnostic(range.boardFitAdjustment),
    roundNullable(range.pairedBoardRank ?? null),
    roundNullable(range.tripsRepresentation ?? null),
    roundNullable(range.baseTripsRepresentation ?? null),
    roundNullable(range.cardRemovalScale ?? null),
    roundNullable(range.multiwayScale ?? null),
  ]
}

function rangeDeltas(
  objective: readonly PerceivedOpponentRange[],
  perceived: readonly PerceivedOpponentRange[],
): CompactBotDebugDecisionV4['perceivedRangeDeltas'] {
  const objectiveByPlayer = new Map(objective.map(range => [range.playerId, range]))
  const deltas: NonNullable<CompactBotDebugDecisionV4['perceivedRangeDeltas']> = []
  for (const range of perceived) {
    const base = objectiveByPlayer.get(range.playerId)
    if (!base) {
      const { playerId: _playerId, ...changes } = roundDiagnosticObject(range)
      deltas.push({ playerId: range.playerId, changes })
      continue
    }
    const changes = objectDelta(base, range) ?? {}
    delete (changes as Partial<PerceivedOpponentRange>).playerId
    if (Object.keys(changes).length > 0) deltas.push({ playerId: range.playerId, changes })
  }
  return deltas.length > 0 ? deltas : undefined
}

function objectDelta<T extends object>(objective: T, perceived: T): Partial<T> | undefined {
  const delta: Partial<T> = {}
  for (const key of Object.keys(perceived) as Array<keyof T>) {
    if (JSON.stringify(objective[key]) !== JSON.stringify(perceived[key])) {
      delta[key] = roundDiagnosticValue(perceived[key]) as T[keyof T]
    }
  }
  return Object.keys(delta).length > 0 ? delta : undefined
}

function roundDiagnostic(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

function roundNullable(value: number | null): number | null {
  return value == null ? null : roundDiagnostic(value)
}

function roundDiagnosticValue<T>(value: T): T {
  if (typeof value === 'number') return roundDiagnostic(value) as T
  if (Array.isArray(value)) return value.map(item => roundDiagnosticValue(item)) as T
  if (value && typeof value === 'object') return roundDiagnosticObject(value as object) as T
  return value
}

function roundDiagnosticObject<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, roundDiagnosticValue(entry)]),
  ) as T
}
