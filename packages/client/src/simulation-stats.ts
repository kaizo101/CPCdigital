import type { PlayerAction } from '@cpc/shared'
import type { Position } from './bot-tag'
import type { HandStrengthCategory } from './bot-variant-evaluation'
import { CalibrationShowdownDiagnostics } from './calibration-showdown-diagnostics'

export const HAND_STRENGTH_CATEGORIES: HandStrengthCategory[] = [
  'air',
  'weak',
  'marginal',
  'medium',
  'good',
  'strong',
  'premium',
]

interface PositionStats {
  hands: number
  vpipHands: number
  pfrHands: number
  cBetOpps: number
  cBets: number
}

interface PostflopStats {
  betsAndRaises: number
  calls: number
  wentToShowdown: number
  wonAtShowdown: number
  handsSeenFlop: number
  handsSeenTurn: number
  handsSeenRiver: number
  foldToCBetOpps: number
  foldToCBets: number
  foldToCBetByAggressionDepth: Record<string, { opportunities: number; folds: number }>
  foldToCBetByCategory: Record<string, { opportunities: number; folds: number }>
  foldToCBetByHandShape: Record<string, { opportunities: number; folds: number }>
  foldToCBetByPrice: Record<string, { opportunities: number; folds: number }>
  turnCBetOpps: number
  turnCBets: number
  turnCBetByCategory: Record<HandStrengthCategory, { opportunities: number; bets: number }>
  aggressionByStreet: Record<'flop' | 'turn' | 'river', { aggressive: number; calls: number }>
  aggressionByRole: Record<'pfa' | 'non-pfa', { aggressive: number; calls: number }>
  aggressionByPressure: Record<'facing-bet' | 'open-action', { aggressive: number; calls: number }>
  activeOpponentTotal: number
  activeOpponentSamples: number
}

export interface SimulationStats {
  handsPlayed: number
  playerHands: number
  vpipHands: number
  pfrHands: number
  threeBets: number
  threeBetOpportunities: number
  threeBetByCategory: Record<
    HandStrengthCategory,
    {
      opportunities: number
      threeBets: number
    }
  >
  threeBetByPosition: Record<string, { opportunities: number; threeBets: number }>
  positions: Record<Position, PositionStats>
  postflop: PostflopStats
  actions: Record<PlayerAction['type'], number>
  deepOpenShoves: number
  uncommittedDeepShoves: number
  actionErrors: number
  durationMs: number
  handHistoryDigests?: string[]
  decisionTrace?: Record<string, Record<string, Record<string, number>>>
  selectionTrace?: Record<
    string,
    {
      samples: number
      plausibleCandidates: number
      utilityGapTotal: number
      utilityGapSamples: number
      forcedSingleCandidate: number
    }
  >
  showdownDiagnostics: CalibrationShowdownDiagnostics
}

export function createStats(traceActionHistory: boolean): SimulationStats {
  return {
    handsPlayed: 0,
    playerHands: 0,
    vpipHands: 0,
    pfrHands: 0,
    threeBets: 0,
    threeBetOpportunities: 0,
    threeBetByCategory: Object.fromEntries(
      HAND_STRENGTH_CATEGORIES.map((category) => [category, { opportunities: 0, threeBets: 0 }]),
    ) as SimulationStats['threeBetByCategory'],
    threeBetByPosition: {},
    positions: {
      early: { hands: 0, vpipHands: 0, pfrHands: 0, cBetOpps: 0, cBets: 0 },
      middle: { hands: 0, vpipHands: 0, pfrHands: 0, cBetOpps: 0, cBets: 0 },
      late: { hands: 0, vpipHands: 0, pfrHands: 0, cBetOpps: 0, cBets: 0 },
      blinds: { hands: 0, vpipHands: 0, pfrHands: 0, cBetOpps: 0, cBets: 0 },
    },
    postflop: {
      betsAndRaises: 0,
      calls: 0,
      wentToShowdown: 0,
      wonAtShowdown: 0,
      handsSeenFlop: 0,
      handsSeenTurn: 0,
      handsSeenRiver: 0,
      foldToCBetOpps: 0,
      foldToCBets: 0,
      foldToCBetByAggressionDepth: {},
      foldToCBetByCategory: {},
      foldToCBetByHandShape: {},
      foldToCBetByPrice: {},
      turnCBetOpps: 0,
      turnCBets: 0,
      turnCBetByCategory: Object.fromEntries(
        HAND_STRENGTH_CATEGORIES.map((category) => [category, { opportunities: 0, bets: 0 }]),
      ) as PostflopStats['turnCBetByCategory'],
      aggressionByStreet: {
        flop: { aggressive: 0, calls: 0 },
        turn: { aggressive: 0, calls: 0 },
        river: { aggressive: 0, calls: 0 },
      },
      aggressionByRole: {
        pfa: { aggressive: 0, calls: 0 },
        'non-pfa': { aggressive: 0, calls: 0 },
      },
      aggressionByPressure: {
        'facing-bet': { aggressive: 0, calls: 0 },
        'open-action': { aggressive: 0, calls: 0 },
      },
      activeOpponentTotal: 0,
      activeOpponentSamples: 0,
    },
    actions: { fold: 0, check: 0, call: 0, raise: 0, 'all-in': 0 },
    deepOpenShoves: 0,
    uncommittedDeepShoves: 0,
    actionErrors: 0,
    durationMs: 0,
    handHistoryDigests: traceActionHistory ? [] : undefined,
    decisionTrace: {},
    selectionTrace: {},
    showdownDiagnostics: new CalibrationShowdownDiagnostics(),
  }
}
